import cron from 'node-cron';
import fs from 'node:fs';
import {
  addPublishingLog,
  db,
  UPLOADS_DIR,
  type StoredAgentConfig,
  type StoredIgAccount,
  type StoredScheduledJob,
  type StoredVideo,
} from './db';
import { isGeminiConfigured } from './gemini';
import { getAppBaseUrl, publishReelToInstagram, syncInstagramAccountAnalytics } from './meta';
import { decryptSecret, resolveConfinedPath, signMediaUrlToken } from './security';
import {
  runAutonomousPipeline,
  type AccountSnapshotForAgents,
  type VoiceProfile,
} from '../skills/instagram-agent/orchestrator';
import {
  checkFacelessEnvironment,
  type FacelessEnvReport,
} from '../skills/faceless-shorts/selftest';

let schedulerStarted = false;
let isProcessingQueue = false;
let isProcessingAutopilot = false;

export const DEFAULT_VOICE_PROFILE: VoiceProfile = {
  brandName: 'Creator Studio',
  niche: 'Tech & Creator Education',
  language: 'English',
  country: 'India',
  targetAudience: 'Creators & Young Professionals',
  toneRules: 'Direct, conversational, concrete proof, short spoken sentences, zero hype.',
  bannedWords: 'game-changer, unlock your potential, delve into, tapestry, revolutionize',
  ctaKeyword: 'GUIDE',
  sampleLines: '',
};

export function parseVoiceProfile(raw: string | null | undefined): VoiceProfile {
  try {
    const parsed = JSON.parse(raw || '{}') as Partial<VoiceProfile>;
    return {
      brandName: parsed.brandName || DEFAULT_VOICE_PROFILE.brandName,
      niche: parsed.niche || DEFAULT_VOICE_PROFILE.niche,
      language: parsed.language || DEFAULT_VOICE_PROFILE.language,
      country: parsed.country || DEFAULT_VOICE_PROFILE.country,
      targetAudience: parsed.targetAudience || DEFAULT_VOICE_PROFILE.targetAudience,
      toneRules: parsed.toneRules || DEFAULT_VOICE_PROFILE.toneRules,
      bannedWords: parsed.bannedWords ?? DEFAULT_VOICE_PROFILE.bannedWords,
      ctaKeyword: parsed.ctaKeyword || DEFAULT_VOICE_PROFILE.ctaKeyword,
      sampleLines: parsed.sampleLines || '',
    };
  } catch {
    return { ...DEFAULT_VOICE_PROFILE };
  }
}

export async function loadAccountSnapshotForAgents(uid: string): Promise<AccountSnapshotForAgents> {
  const row = db.prepare(`SELECT * FROM ig_tokens WHERE user_id = ?`).get(uid) as StoredIgAccount | undefined;
  if (!row) {
    return { connected: false };
  }
  let recentMedia: AccountSnapshotForAgents['recentMedia'] = [];
  try {
    const token = decryptSecret(row.encrypted_token);
    const synced = await syncInstagramAccountAnalytics(row.ig_user_id, token);
    recentMedia = synced.media.slice(0, 15).map((m) => ({
      id: m.id,
      caption: m.caption,
      mediaProductType: m.mediaProductType,
      timestamp: m.timestamp,
      likeCount: m.likeCount,
      commentsCount: m.commentsCount,
      plays: m.plays,
      reach: m.reach,
      saved: m.saved,
      shares: m.shares,
    }));
  } catch {
    // Use stored profile metadata if live insight refresh is rate-limited or token needs re-auth
  }

  return {
    connected: true,
    username: row.username,
    name: row.name || '',
    biography: row.biography || '',
    followersCount: row.followers_count,
    followsCount: row.follows_count,
    mediaCount: row.media_count,
    recentMedia,
  };
}

export async function executeScheduledJob(job: StoredScheduledJob): Promise<{
  status: 'published' | 'failed';
  igMediaId?: string;
  permalink?: string;
  errorMessage?: string;
}> {
  const now = Date.now();
  db.prepare(
    `UPDATE scheduled_jobs SET status = 'processing', attempts = attempts + 1, updated_at = ? WHERE id = ?`
  ).run(now, job.id);

  const account = db
    .prepare(`SELECT * FROM ig_tokens WHERE user_id = ?`)
    .get(job.user_id) as StoredIgAccount | undefined;

  if (!account) {
    const errorMessage = 'No connected Instagram Professional account found for this user.';
    db.prepare(
      `UPDATE scheduled_jobs SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
    ).run(errorMessage, Date.now(), job.id);
    addPublishingLog({
      user_id: job.user_id,
      job_id: job.id,
      action: 'publish_reel',
      status: 'error',
      http_status: 400,
      message: errorMessage,
    });
    return { status: 'failed', errorMessage };
  }

  const video = db
    .prepare(`SELECT * FROM uploaded_videos WHERE id = ? AND user_id = ?`)
    .get(job.video_id, job.user_id) as StoredVideo | undefined;

  if (!video) {
    const errorMessage = 'Uploaded video file is missing from server storage.';
    db.prepare(
      `UPDATE scheduled_jobs SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
    ).run(errorMessage, Date.now(), job.id);
    addPublishingLog({
      user_id: job.user_id,
      job_id: job.id,
      action: 'publish_reel',
      status: 'error',
      http_status: 404,
      message: errorMessage,
    });
    return { status: 'failed', errorMessage };
  }

  try {
    const filePath = resolveConfinedPath(UPLOADS_DIR, video.stored_filename);
    if (!fs.existsSync(filePath)) {
      throw new Error('Video binary no longer exists on server disk.');
    }

    const accessToken = decryptSecret(account.encrypted_token);
    const { exp, sig } = signMediaUrlToken(video.id, 1800);
    const baseUrl = getAppBaseUrl();
    const videoPublicUrl = `${baseUrl}/api/media/stream/${encodeURIComponent(video.id)}?exp=${exp}&sig=${encodeURIComponent(sig)}`;

    let hashtags: string[] = [];
    try {
      hashtags = JSON.parse(job.hashtags_json) as string[];
    } catch {
      hashtags = [];
    }
    const fullCaption = [job.caption.trim(), hashtags.join(' ').trim()].filter(Boolean).join('\n\n').slice(0, 2200);

    const published = await publishReelToInstagram(account.ig_user_id, accessToken, videoPublicUrl, fullCaption);

    db.prepare(
      `UPDATE scheduled_jobs
       SET status = 'published', ig_container_id = ?, ig_media_id = ?, permalink = ?, error_message = NULL, updated_at = ?
       WHERE id = ?`
    ).run(published.igContainerId, published.igMediaId, published.permalink, Date.now(), job.id);

    addPublishingLog({
      user_id: job.user_id,
      job_id: job.id,
      action: 'publish_reel',
      status: 'success',
      http_status: 200,
      message: `Published Reel to @${account.username} (Media ID: ${published.igMediaId})`,
    });

    return {
      status: 'published',
      igMediaId: published.igMediaId,
      permalink: published.permalink,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Meta publishing API failed.';
    const httpStatus = (err as { httpStatus?: number })?.httpStatus ?? 500;
    db.prepare(
      `UPDATE scheduled_jobs SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
    ).run(errorMessage.slice(0, 1000), Date.now(), job.id);
    addPublishingLog({
      user_id: job.user_id,
      job_id: job.id,
      action: 'publish_reel',
      status: 'error',
      http_status: httpStatus,
      message: errorMessage,
    });
    return { status: 'failed', errorMessage };
  }
}

export async function processDueScheduledJobs(): Promise<void> {
  if (isProcessingQueue) return;
  isProcessingQueue = true;
  try {
    const nowIso = new Date().toISOString();
    const dueJobs = db
      .prepare(
        `SELECT * FROM scheduled_jobs
         WHERE status = 'scheduled' AND scheduled_for_iso <= ?
         ORDER BY scheduled_for_iso ASC
         LIMIT 5`
      )
      .all(nowIso) as StoredScheduledJob[];

    for (const job of dueJobs) {
      await executeScheduledJob(job);
    }
  } finally {
    isProcessingQueue = false;
  }
}

export async function processDueAutopilotAgents(): Promise<void> {
  if (isProcessingAutopilot || !isGeminiConfigured()) return;
  isProcessingAutopilot = true;
  try {
    const now = Date.now();
    const dueConfigs = db
      .prepare(
        `SELECT * FROM agent_configs
         WHERE autopilot_enabled = 1 AND (next_run_at IS NULL OR next_run_at <= ?)
         ORDER BY next_run_at ASC
         LIMIT 3`
      )
      .all(now) as StoredAgentConfig[];

    for (const cfg of dueConfigs) {
      const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const intervalMs = cfg.cadence === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
      const nextRunAt = Date.now() + intervalMs;

      db.prepare(
        `INSERT INTO agent_runs (id, user_id, run_type, skill_id, trigger_source, status, summary, created_at)
         VALUES (?, ?, 'pipeline', NULL, 'autopilot', 'running', 'Autonomous backend skill chain in progress...', ?)`
      ).run(runId, cfg.user_id, now);

      db.prepare(`UPDATE agent_configs SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE user_id = ?`).run(
        now,
        nextRunAt,
        now,
        cfg.user_id
      );

      try {
        const voice = parseVoiceProfile(cfg.voice_json);
        const account = await loadAccountSnapshotForAgents(cfg.user_id);
        const report = await runAutonomousPipeline({
          runId,
          triggerSource: 'autopilot',
          focusTopic: cfg.focus_topic || voice.niche,
          voice,
          account,
        });

        db.prepare(
          `UPDATE agent_runs
           SET status = 'completed', summary = ?, overall_human_score = ?, result_json = ?, completed_at = ?
           WHERE id = ?`
        ).run(report.summary, report.overallHumanScore, JSON.stringify(report), Date.now(), runId);

        addPublishingLog({
          user_id: cfg.user_id,
          job_id: null,
          action: 'autopilot_agents',
          status: 'success',
          http_status: 200,
          message: report.summary,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Autonomous agent run failed.';
        db.prepare(
          `UPDATE agent_runs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?`
        ).run(msg.slice(0, 1000), Date.now(), runId);
      }
    }
  } finally {
    isProcessingAutopilot = false;
  }
}

let latestDailyHealthReport: FacelessEnvReport | null = null;

export function getLatestDailyHealthReport(): FacelessEnvReport | null {
  return latestDailyHealthReport;
}

export async function runDailyEnvironmentCheck(): Promise<FacelessEnvReport> {
  const report = await checkFacelessEnvironment();
  latestDailyHealthReport = report;
  if (!report.allSet) {
    const failed = report.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`);
    console.warn('[VIRALMATE Daily Check] Issues detected:', failed.join(' | '));
  }
  return report;
}

export function startPublishingScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  // Run initial readiness check silently on startup
  void runDailyEnvironmentCheck();
  // Run every minute to process scheduled publishing jobs server-side
  cron.schedule('* * * * *', () => {
    void processDueScheduledJobs();
  });
  // Run every 15 minutes to execute due autonomous backend agent pipelines silently
  cron.schedule('*/15 * * * *', () => {
    void processDueAutopilotAgents();
  });
  // Run daily pipeline health & dependency verification at 04:00
  cron.schedule('0 4 * * *', () => {
    void runDailyEnvironmentCheck();
  });
}
