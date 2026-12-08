import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { requireAuth, type AuthenticatedRequest } from './server/lib/auth';
import {
  addPublishingLog,
  db,
  UPLOADS_DIR,
  type StoredAgentConfig,
  type StoredAgentRun,
  type StoredFacelessProject,
  type StoredIgAccount,
  type StoredPublishingLog,
  type StoredScheduledJob,
  type StoredVideo,
} from './server/lib/db';
import {
  analyzeVideoWithGemini,
  askGrowthAssistantWithGemini,
  enhanceVideoCopyWithGemini,
  generateAlgorithmReportWithGemini,
  isGeminiConfigured,
  researchCompetitorPublicWithGemini,
  researchTrendsWithGemini,
  type CopyEnhancementGoal,
  type VideoAnalysisResult,
} from './server/lib/gemini';
import {
  enhanceVideoWithFfmpeg,
  getEnhancementPresetConfig,
} from './server/lib/videoProcessor';
import {
  buildInstagramOAuthUrl,
  exchangeCodeAndDiscoverInstagramAccount,
  getMetaCallbackUrl,
  getMetaConfigStatus,
  syncInstagramAccountAnalytics,
} from './server/lib/meta';
import {
  DEFAULT_VOICE_PROFILE,
  executeScheduledJob,
  loadAccountSnapshotForAgents,
  parseVoiceProfile,
  startPublishingScheduler,
} from './server/lib/scheduler';
import {
  executeAgentSkill,
  INSTALLED_SKILLS,
  runAutonomousPipeline,
  type AgentSkillId,
  type VoiceProfile,
} from './server/skills/instagram-agent/orchestrator';
import {
  buildBeatSheet,
  detectHumanScore,
  getHooksData,
  getProfileRubric,
  getSlopLexicon,
  humanizeText,
  lintCaption,
  rankHooks,
} from './server/skills/instagram-agent/tools';
import {
  abortChunkUpload,
  ALLOWED_VIDEO_MIMES,
  appendChunk,
  finalizeChunkUpload,
  initChunkUpload,
} from './server/lib/chunkUpload';
import {
  decryptSecret,
  encryptSecret,
  isValidId,
  resolveConfinedPath,
  sanitizeInstagramUsername,
  signMediaUrlToken,
  signOAuthState,
  verifyMediaUrlToken,
  verifyOAuthState,
} from './server/lib/security';
import {
  estimateFacelessTiming,
  FACELESS_STYLES,
  FACELESS_VOICES,
  recommendFacelessStyle,
  type FacelessVoiceId,
} from './server/skills/faceless-shorts/timing';
import {
  generateFacelessScriptWithGemini,
  type FacelessScriptMetadata,
} from './server/skills/faceless-shorts/scriptGenerator';
import {
  mixNarrationWithMusic,
  processUserRecordingAudio,
  synthesizeFacelessNarration,
} from './server/skills/faceless-shorts/voice';
import { renderFacelessShortMp4 } from './server/skills/faceless-shorts/renderer';
import {
  checkFacelessEnvironment,
  measureMediaVolumeDb,
  runFacelessPipelineSelftest,
} from './server/skills/faceless-shorts/selftest';
import type {
  FacelessRenderPayload,
  FacelessScriptLine,
  FacelessStyleId,
  FacelessTimedLine,
  FacelessWordTiming,
} from './shared/facelessCanvasEngine';

const PORT = Number(process.env.PORT || 3000);

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.mp4';
    const safeExt = ['.mp4', '.mov', '.webm', '.m4v'].includes(ext) ? ext : '.mp4';
    cb(null, `vid_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`);
  },
});

const uploadMiddleware = multer({
  storage: uploadStorage,
  limits: {
    fileSize: 250 * 1024 * 1024, // 250 MB upload cap for fast server handling
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_VIDEO_MIMES.has(file.mimetype)) {
      cb(new Error('Unsupported video format. Upload MP4, MOV (QuickTime), or WebM video files.'));
      return;
    }
    cb(null, true);
  },
});

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/webm',
  'audio/ogg',
]);

const voiceUploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.wav';
    const safeExt = ['.mp3', '.wav', '.m4a', '.webm', '.ogg', '.aac'].includes(ext) ? ext : '.wav';
    cb(null, `voice_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`);
  },
});

const voiceUploadMiddleware = multer({
  storage: voiceUploadStorage,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB max audio upload
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_AUDIO_MIMES.has(file.mimetype) && !file.mimetype.startsWith('audio/')) {
      cb(new Error('Unsupported audio format. Upload WAV, MP3, M4A, OGG, or WebM voice recordings.'));
      return;
    }
    cb(null, true);
  },
});

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Public health & configuration status (never exposes secrets)
  app.get('/api/health', async (req, res) => {
    const meta = getMetaConfigStatus();
    const base = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      geminiConfigured: isGeminiConfigured(),
      metaConfigured: meta.configured,
      uploadsWritable: fs.existsSync(UPLOADS_DIR),
    };
    if (req.query.check === 'video') {
      const ip = req.ip || req.socket.remoteAddress || '';
      const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
      if (!isLoopback) {
        res.status(403).json({ error: 'Local diagnostic check only.' });
        return;
      }
      const started = Date.now();
      const tmpClip = path.join('/tmp', `vm_probe_${Date.now()}.mp4`);
      try {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        await promisify(execFile)('ffmpeg', [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=duration=2:size=360x640:rate=24',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=2',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-shortest',
          tmpClip,
        ]);
        const analysis = await analyzeVideoWithGemini(tmpClip, 'video/mp4', {
          title: 'Quick diagnostic clip',
          category: 'Tech & AI Tools',
          language: 'English',
        });
        const enhancedCopy = await enhanceVideoCopyWithGemini({
          subject: analysis.subject,
          mainTopic: analysis.mainTopic,
          speechSummary: analysis.speechSummary,
          visualScenes: analysis.visualScenes,
          language: 'English',
          goal: 'auto_optimize',
          currentTitle: analysis.reelTitle,
          currentHook: analysis.openingHook,
          currentCaption: analysis.caption,
          currentHashtags: analysis.hashtags,
          currentCta: analysis.cta,
        });
        res.json({
          ...base,
          videoProbe: {
            ok: Boolean(analysis.reelTitle && analysis.caption && enhancedCopy.reelTitle),
            durationMs: Date.now() - started,
            reelTitle: analysis.reelTitle,
            enhancedTitle: enhancedCopy.reelTitle,
            recommendedPreset: analysis.videoEnhancementPlan.recommendedPreset,
            improvementsCount: enhancedCopy.improvementsApplied.length,
          },
        });
      } catch (err) {
        res.json({
          ...base,
          videoProbe: {
            ok: false,
            durationMs: Date.now() - started,
            error: err instanceof Error ? err.message : String(err),
          },
        });
      } finally {
        await fs.promises.unlink(tmpClip).catch(() => {});
      }
      return;
    }
    if (req.query.check === 'faceless') {
      const ip = req.ip || req.socket.remoteAddress || '';
      const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
      if (!isLoopback) {
        res.status(403).json({ error: 'Local diagnostic check only.' });
        return;
      }
      const started = Date.now();
      const tmpDir = path.join('/tmp', `vm_faceless_probe_${Date.now()}`);
      const ttsWav = path.join(tmpDir, 'tts.wav');
      const mixedWav = path.join(tmpDir, 'mixed.wav');
      const outMp4 = path.join(tmpDir, 'short.mp4');
      const outSheet = path.join(tmpDir, 'sheet.jpg');
      try {
        await fs.promises.mkdir(tmpDir, { recursive: true });
        const generated = await generateFacelessScriptWithGemini({
          topic: 'What happens to your body if you stop sleeping for 24 hours',
          style: 'deep-dive',
          targetDurationSec: 20,
          language: 'English',
        });
        const sampleLines = generated.lines.slice(0, 2);
        const narrated = await synthesizeFacelessNarration({
          lines: sampleLines,
          voice: generated.recommendedVoice,
          lead: 0.25,
          gap: 0.2,
          outro: 0.4,
          outputWavPath: ttsWav,
        });
        await mixNarrationWithMusic({
          narrationWavPath: narrated.wavPath,
          durationSec: narrated.duration,
          style: generated.style,
          musicMode: 'built-in',
          outputWavPath: mixedWav,
        });
        const rendered = await renderFacelessShortMp4({
          payload: {
            title: generated.title,
            style: generated.style,
            duration: narrated.duration,
            endHandle: '@viralmate',
            lines: sampleLines,
            timedLines: narrated.timedLines,
            words: narrated.words,
          },
          mixedAudioWavPath: mixedWav,
          outputMp4Path: outMp4,
          contactSheetPath: outSheet,
          fps: 12,
        });
        const sheetStat = await fs.promises.stat(outSheet);
        res.json({
          ...base,
          facelessProbe: {
            ok: rendered.sizeBytes > 10_000 && sheetStat.size > 5_000,
            durationMs: Date.now() - started,
            title: generated.title,
            style: generated.style,
            generatedCuts: generated.lines.length,
            renderedDurationSec: rendered.durationSec,
            mp4Bytes: rendered.sizeBytes,
            contactSheetBytes: sheetStat.size,
            framesRendered: rendered.framesRendered,
          },
        });
      } catch (err) {
        res.json({
          ...base,
          facelessProbe: {
            ok: false,
            durationMs: Date.now() - started,
            error: err instanceof Error ? err.message : String(err),
          },
        });
      } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
      return;
    }
    if (req.query.check === 'selftest') {
      const ip = req.ip || req.socket.remoteAddress || '';
      const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
      if (!isLoopback) {
        res.status(403).json({ error: 'Local diagnostic check only.' });
        return;
      }
      const envReport = await checkFacelessEnvironment();
      const selftest = await runFacelessPipelineSelftest();
      res.json({
        ...base,
        setupCheck: envReport,
        selftest,
      });
      return;
    }
    if (req.query.check !== 'ai') {
      res.json(base);
      return;
    }
    try {
      const probe = await askGrowthAssistantWithGemini({
        question: 'Reply with a single concise sentence confirming VIRALMATE AI is online.',
        history: [],
        accountContext: { connected: false },
        preferences: { country: 'India', language: 'English', niche: 'Creator', timezone: 'Asia/Kolkata' },
      });
      res.json({
        ...base,
        aiProbe: {
          ok: Boolean(probe.answer),
          modelUsed: probe.modelUsed,
          searchGroundingUsed: probe.searchGroundingUsed,
          answerPreview: probe.answer.slice(0, 140),
        },
      });
    } catch (err) {
      res.json({
        ...base,
        aiProbe: {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
  });

  app.get('/api/meta/config-status', (_req, res) => {
    res.json(getMetaConfigStatus());
  });

  // Public Firebase Firestore readiness probe (server-side so browser never logs 404 resource errors)
  app.get('/api/firebase/status', async (_req, res) => {
    try {
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (!fs.existsSync(cfgPath)) {
        res.json({
          ready: false,
          missingDatabase: false,
          projectId: '',
          databaseId: '(default)',
          message: 'firebase-applet-config.json is missing.',
        });
        return;
      }
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        apiKey?: string;
        firestoreDatabaseId?: string;
      };
      const projectId = cfg.projectId || '';
      const databaseId = cfg.firestoreDatabaseId || '(default)';
      const apiKey = cfg.apiKey || '';

      if (!projectId || !apiKey) {
        res.json({
          ready: false,
          missingDatabase: false,
          projectId,
          databaseId,
          message: 'Firebase projectId or apiKey is missing in firebase-applet-config.json.',
        });
        return;
      }

      const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents/test/connection?key=${encodeURIComponent(apiKey)}`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const probeRes = await fetch(probeUrl, { signal: controller.signal });
        if (probeRes.status === 404) {
          const body = (await probeRes.json().catch(() => ({}))) as { error?: { message?: string } };
          if (body.error?.message?.toLowerCase().includes('does not exist')) {
            res.json({
              ready: false,
              missingDatabase: true,
              projectId,
              databaseId,
              message: `Firestore database "${databaseId}" has not been created yet in Firebase project "${projectId}".`,
            });
            return;
          }
        }
        res.json({
          ready: true,
          missingDatabase: false,
          projectId,
          databaseId,
        });
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      res.json({
        ready: false,
        missingDatabase: false,
        projectId: '',
        databaseId: '(default)',
        message: err instanceof Error ? err.message : 'Unable to verify Firestore database status.',
      });
    }
  });

  // Diagnostics endpoint (authenticated) for daily error & queue checks
  app.get('/api/diagnostics', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const meta = getMetaConfigStatus();
    const account = db.prepare(`SELECT username, account_type, token_expires_at, last_synced_at, missing_permissions FROM ig_tokens WHERE user_id = ?`).get(uid) as
      | { username: string; account_type: string; token_expires_at: number | null; last_synced_at: number | null; missing_permissions: string }
      | undefined;
    const jobCounts = db
      .prepare(`SELECT status, COUNT(*) as count FROM scheduled_jobs WHERE user_id = ? GROUP BY status`)
      .all(uid) as Array<{ status: string; count: number }>;
    const recentErrors = db
      .prepare(`SELECT * FROM publishing_logs WHERE user_id = ? AND status = 'error' ORDER BY created_at DESC LIMIT 10`)
      .all(uid) as StoredPublishingLog[];

    const tokenExpiresInDays =
      account?.token_expires_at ? Math.round((account.token_expires_at - Date.now()) / (1000 * 60 * 60 * 24)) : null;

    res.json({
      checkedAt: new Date().toISOString(),
      checks: [
        {
          id: 'gemini_api',
          label: 'Gemini Multimodal Engine',
          ok: isGeminiConfigured(),
          detail: isGeminiConfigured()
            ? 'Server-side Gemini API key active.'
            : 'GEMINI_API_KEY missing in server environment.',
        },
        {
          id: 'meta_oauth',
          label: 'Meta Graph API Credentials',
          ok: meta.configured,
          detail: meta.configured
            ? `Meta App configured (${meta.apiVersion}). Callback: ${meta.callbackUrl}`
            : 'META_APP_ID and META_APP_SECRET required in Settings > Secrets.',
        },
        {
          id: 'instagram_connection',
          label: 'Instagram Account Connection',
          ok: Boolean(account),
          detail: account
            ? `Connected to @${account.username} (${account.account_type})${tokenExpiresInDays !== null ? ` · Token expires in ~${tokenExpiresInDays} days` : ''}`
            : 'No Instagram Professional account connected yet.',
        },
        {
          id: 'scheduler_queue',
          label: 'Backend Publishing Scheduler',
          ok: true,
          detail: `Active background cron queue · ${jobCounts.map((j) => `${j.count} ${j.status}`).join(', ') || '0 queued jobs'}`,
        },
      ],
      recentErrors,
    });
  });

  // Meta OAuth: generate provider authorization URL (opened directly in popup)
  app.get('/api/meta/auth-url', requireAuth, (req: AuthenticatedRequest, res) => {
    const meta = getMetaConfigStatus();
    if (!meta.configured) {
      res.status(400).json({
        error: 'Meta Graph API credentials (META_APP_ID and META_APP_SECRET) are not configured on the server.',
        setupRequired: true,
        config: meta,
      });
      return;
    }
    const redirectUri = getMetaCallbackUrl();
    const state = signOAuthState(req.user!.uid, 600);
    const url = buildInstagramOAuthUrl(state, redirectUri);
    res.json({ url, redirectUri });
  });

  // Meta OAuth callback (handles trailing and non-trailing slash)
  const handleMetaCallback = async (req: express.Request, res: express.Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error_description === 'string'
      ? req.query.error_description
      : typeof req.query.error === 'string'
        ? req.query.error
        : '';

    const sendPopupResponse = (payload: Record<string, unknown>, message: string) => {
      const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html>
<head><title>VIRALMATE AI — Instagram Authorization</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;background:#0f172a;color:#f8fafc;">
<p>${message.replace(/[<>&]/g, '')}</p>
<script>
  try {
    if (window.opener) {
      window.opener.postMessage(${safeJson}, '*');
      window.close();
    } else {
      window.location.href = '/';
    }
  } catch (e) {
    window.location.href = '/';
  }
</script>
</body>
</html>`);
    };

    if (oauthError) {
      sendPopupResponse(
        { type: 'META_OAUTH_ERROR', error: oauthError },
        'Instagram authorization was cancelled or declined. You may close this window.'
      );
      return;
    }

    const verifiedState = verifyOAuthState(state);
    if (!verifiedState || !code) {
      sendPopupResponse(
        { type: 'META_OAUTH_ERROR', error: 'Invalid or expired OAuth state parameter.' },
        'Authorization session expired. Please try connecting again.'
      );
      return;
    }

    try {
      const redirectUri = getMetaCallbackUrl();
      const connected = await exchangeCodeAndDiscoverInstagramAccount(code, redirectUri);
      const encryptedToken = encryptSecret(connected.accessToken);
      const now = Date.now();

      db.prepare(
        `INSERT INTO ig_tokens (
          user_id, ig_user_id, page_id, username, name, biography, profile_picture_url,
          account_type, followers_count, follows_count, media_count,
          encrypted_token, token_expires_at, granted_permissions, missing_permissions,
          last_synced_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          ig_user_id = excluded.ig_user_id,
          page_id = excluded.page_id,
          username = excluded.username,
          name = excluded.name,
          biography = excluded.biography,
          profile_picture_url = excluded.profile_picture_url,
          account_type = excluded.account_type,
          followers_count = excluded.followers_count,
          follows_count = excluded.follows_count,
          media_count = excluded.media_count,
          encrypted_token = excluded.encrypted_token,
          token_expires_at = excluded.token_expires_at,
          granted_permissions = excluded.granted_permissions,
          missing_permissions = excluded.missing_permissions,
          last_synced_at = excluded.last_synced_at,
          updated_at = excluded.updated_at`
      ).run(
        verifiedState.uid,
        connected.igUserId,
        connected.pageId,
        connected.username,
        connected.name,
        connected.biography,
        connected.profilePictureUrl,
        connected.accountType,
        connected.followersCount,
        connected.followsCount,
        connected.mediaCount,
        encryptedToken,
        connected.expiresAt,
        JSON.stringify(connected.grantedPermissions),
        JSON.stringify(connected.missingPermissions),
        now,
        now
      );

      addPublishingLog({
        user_id: verifiedState.uid,
        job_id: null,
        action: 'connect_instagram',
        status: 'success',
        http_status: 200,
        message: `Connected Instagram ${connected.accountType} account @${connected.username}.`,
      });

      sendPopupResponse(
        { type: 'META_OAUTH_SUCCESS', username: connected.username },
        'Instagram account connected successfully. Closing window...'
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to connect Instagram account.';
      addPublishingLog({
        user_id: verifiedState.uid,
        job_id: null,
        action: 'connect_instagram',
        status: 'error',
        http_status: 400,
        message,
      });
      sendPopupResponse({ type: 'META_OAUTH_ERROR', error: message }, message);
    }
  };

  app.get(['/api/auth/instagram/callback', '/api/auth/instagram/callback/'], handleMetaCallback);

  // Get connected Instagram account (sanitized — never returns access tokens)
  app.get('/api/instagram/account', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const row = db.prepare(`SELECT * FROM ig_tokens WHERE user_id = ?`).get(uid) as StoredIgAccount | undefined;
    if (!row) {
      res.json({ connected: false, account: null });
      return;
    }
    res.json({
      connected: true,
      account: {
        igUserId: row.ig_user_id,
        username: row.username,
        name: row.name || '',
        biography: row.biography || '',
        profilePictureUrl: row.profile_picture_url || '',
        accountType: row.account_type,
        followersCount: row.followers_count,
        followsCount: row.follows_count,
        mediaCount: row.media_count,
        grantedPermissions: JSON.parse(row.granted_permissions || '[]') as string[],
        missingPermissions: JSON.parse(row.missing_permissions || '[]') as string[],
        tokenExpiresAt: row.token_expires_at ? new Date(row.token_expires_at).toISOString() : null,
        lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
      },
    });
  });

  // Disconnect Instagram account
  app.delete('/api/instagram/account', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    db.prepare(`DELETE FROM ig_tokens WHERE user_id = ?`).run(uid);
    addPublishingLog({
      user_id: uid,
      job_id: null,
      action: 'disconnect_instagram',
      status: 'info',
      http_status: 200,
      message: 'Disconnected Instagram account and purged encrypted server OAuth token.',
    });
    res.json({ disconnected: true });
  });

  // Sync live Instagram account insights & Reels from Meta Graph API
  app.post('/api/instagram/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const row = db.prepare(`SELECT * FROM ig_tokens WHERE user_id = ?`).get(uid) as StoredIgAccount | undefined;
    if (!row) {
      res.status(400).json({ error: 'Connect an Instagram Professional account first.' });
      return;
    }
    try {
      const token = decryptSecret(row.encrypted_token);
      const synced = await syncInstagramAccountAnalytics(row.ig_user_id, token);
      db.prepare(
        `UPDATE ig_tokens
         SET username = ?, name = ?, biography = ?, profile_picture_url = ?,
             followers_count = ?, follows_count = ?, media_count = ?,
             last_synced_at = ?, updated_at = ?
         WHERE user_id = ?`
      ).run(
        synced.profile.username,
        synced.profile.name,
        synced.profile.biography,
        synced.profile.profilePictureUrl,
        synced.profile.followersCount,
        synced.profile.followsCount,
        synced.profile.mediaCount,
        Date.now(),
        Date.now(),
        uid
      );
      res.json(synced);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to sync Instagram insights.';
      res.status(502).json({ error: message });
    }
  });

  // Signed media stream route for Meta Graph API video_url ingestion (validates HMAC token)
  app.get('/api/media/stream/:videoId', (req, res) => {
    const videoId = req.params.videoId;
    const exp = Number(req.query.exp);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

    if (!isValidId(videoId) || !verifyMediaUrlToken(videoId, exp, sig)) {
      res.status(403).json({ error: 'Invalid or expired media signature.' });
      return;
    }

    const video = db.prepare(`SELECT * FROM uploaded_videos WHERE id = ?`).get(videoId) as StoredVideo | undefined;
    if (!video) {
      res.status(404).json({ error: 'Media not found.' });
      return;
    }

    try {
      const fullPath = resolveConfinedPath(UPLOADS_DIR, video.stored_filename);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Media file missing.' });
        return;
      }
      res.setHeader('Content-Type', video.mime_type);
      if (req.query.download === '1') {
        const cleanDownloadName = (video.original_name || 'short.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');
        res.setHeader('Content-Disposition', `attachment; filename="${cleanDownloadName}"`);
      }
      res.sendFile(fullPath);
    } catch {
      res.status(403).json({ error: 'Invalid media path.' });
    }
  });

  // Chunked video upload (4 MB chunks) — supports videos up to 250 MB without hitting Cloud Run's 32 MiB single-request limit
  app.post('/api/videos/upload/init', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { originalName, mimeType, sizeBytes } = req.body as {
      originalName?: string;
      mimeType?: string;
      sizeBytes?: number;
    };
    try {
      const session = initChunkUpload({
        userId: uid,
        originalName: typeof originalName === 'string' ? originalName : 'reel.mp4',
        mimeType: typeof mimeType === 'string' ? mimeType : '',
        sizeBytes: Number(sizeBytes),
        uploadsDir: UPLOADS_DIR,
      });
      res.json(session);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to initialize video upload.' });
    }
  });

  app.post(
    '/api/videos/upload/:uploadId/chunk',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    async (req: AuthenticatedRequest, res) => {
      const uid = req.user!.uid;
      const { uploadId } = req.params;
      if (!isValidId(uploadId)) {
        res.status(400).json({ error: 'Invalid upload session ID.' });
        return;
      }
      const chunkIndex = Number(req.headers['x-chunk-index']);
      const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      try {
        const result = await appendChunk({
          uploadId,
          userId: uid,
          chunkIndex,
          data,
        });
        res.json({ uploadId, chunkIndex, ...result });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Chunk upload failed.' });
      }
    }
  );

  interface AsyncVideoJob {
    jobId: string;
    type: 'analyze' | 'enhance';
    userId: string;
    videoId: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    status: 'processing' | 'completed' | 'failed';
    stage: string;
    progress: number;
    analysis?: VideoAnalysisResult;
    enhancedVideo?: {
      enhancedVideoId: string;
      previewUrl: string;
      downloadUrl: string;
      sizeBytes: number;
      presetId: string;
      presetLabel: string;
      presetSummary: string;
    };
    error?: string;
    updatedAt: number;
  }

  const videoJobs = new Map<string, AsyncVideoJob>();

  const pruneExpiredVideoJobs = () => {
    const cutoff = Date.now() - 45 * 60 * 1000;
    for (const [id, job] of videoJobs.entries()) {
      if (job.updatedAt < cutoff) {
        videoJobs.delete(id);
      }
    }
  };

  const startAsyncVideoAnalysisJob = (params: {
    userId: string;
    videoId: string;
    filePath: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    title: string;
    category: string;
    language: string;
    customInstructions: string;
  }): AsyncVideoJob => {
    pruneExpiredVideoJobs();
    const jobId = `vjob_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const job: AsyncVideoJob = {
      jobId,
      type: 'analyze',
      userId: params.userId,
      videoId: params.videoId,
      originalName: params.originalName,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      status: 'processing',
      stage: 'Preparing video stream for AI visual & audio inspection...',
      progress: 10,
      updatedAt: Date.now(),
    };
    videoJobs.set(jobId, job);

    void (async () => {
      try {
        const analysis = await analyzeVideoWithGemini(params.filePath, params.mimeType, {
          title: params.title,
          category: params.category,
          language: params.language,
          customInstructions: params.customInstructions,
          onStage: (stage, progress) => {
            job.stage = stage;
            job.progress = progress;
            job.updatedAt = Date.now();
          },
        });
        job.analysis = analysis;
        job.status = 'completed';
        job.stage = 'Video analysis & Reel kit ready.';
        job.progress = 100;
        job.updatedAt = Date.now();
      } catch (err) {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : 'Gemini video analysis failed.';
        job.stage = 'Analysis failed.';
        job.updatedAt = Date.now();
      }
    })();

    return job;
  };

  app.post('/api/videos/upload/:uploadId/complete', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { uploadId } = req.params;
    if (!isValidId(uploadId)) {
      res.status(400).json({ error: 'Invalid upload session ID.' });
      return;
    }

    let finalized: Awaited<ReturnType<typeof finalizeChunkUpload>>;
    try {
      finalized = await finalizeChunkUpload({ uploadId, userId: uid });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to finalize video upload.' });
      return;
    }

    const videoId = `vid_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const body = req.body as Record<string, unknown>;
    const title = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 160)
      : finalized.originalName;
    const category = typeof body.category === 'string' && body.category.trim()
      ? body.category.trim().slice(0, 80)
      : 'General';
    const language = typeof body.language === 'string' && body.language.trim()
      ? body.language.trim().slice(0, 64)
      : 'English';
    const customInstructions =
      typeof body.customInstructions === 'string' ? body.customInstructions.trim().slice(0, 1500) : '';

    db.prepare(
      `INSERT INTO uploaded_videos (id, user_id, original_name, stored_filename, mime_type, size_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      videoId,
      uid,
      finalized.originalName.slice(0, 255),
      finalized.storedFilename,
      finalized.mimeType,
      finalized.sizeBytes,
      Date.now()
    );

    const job = startAsyncVideoAnalysisJob({
      userId: uid,
      videoId,
      filePath: finalized.filePath,
      originalName: finalized.originalName,
      mimeType: finalized.mimeType,
      sizeBytes: finalized.sizeBytes,
      title,
      category,
      language,
      customInstructions,
    });

    res.status(202).json({
      jobId: job.jobId,
      videoId,
      originalName: finalized.originalName,
      mimeType: finalized.mimeType,
      sizeBytes: finalized.sizeBytes,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
    });
  });

  // Poll async video analysis or AI video enhancement job status
  app.get('/api/videos/jobs/:jobId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { jobId } = req.params;
    if (!isValidId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const job = videoJobs.get(jobId);
    if (!job || job.userId !== uid) {
      res.status(404).json({ error: 'Video job not found or expired. Please start again.' });
      return;
    }
    res.json({
      jobId: job.jobId,
      type: job.type,
      videoId: job.videoId,
      originalName: job.originalName,
      mimeType: job.mimeType,
      sizeBytes: job.sizeBytes,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      analysis: job.analysis,
      enhancedVideo: job.enhancedVideo,
      error: job.error,
    });
  });

  // Re-analyze an already-uploaded video without re-uploading it
  app.post('/api/videos/:videoId/reanalyze', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { videoId } = req.params;
    if (!isValidId(videoId)) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const video = db
      .prepare(`SELECT * FROM uploaded_videos WHERE id = ? AND user_id = ?`)
      .get(videoId, uid) as StoredVideo | undefined;
    if (!video) {
      res.status(404).json({ error: 'Uploaded video not found.' });
      return;
    }

    let filePath: string;
    try {
      filePath = resolveConfinedPath(UPLOADS_DIR, video.stored_filename);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Video file is no longer available on disk. Please upload again.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid video path.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 160) : video.original_name;
    const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim().slice(0, 80) : 'General';
    const language = typeof body.language === 'string' && body.language.trim() ? body.language.trim().slice(0, 64) : 'English';
    const customInstructions =
      typeof body.customInstructions === 'string' ? body.customInstructions.trim().slice(0, 1500) : '';

    const job = startAsyncVideoAnalysisJob({
      userId: uid,
      videoId: video.id,
      filePath,
      originalName: video.original_name,
      mimeType: video.mime_type,
      sizeBytes: video.size_bytes,
      title,
      category,
      language,
      customInstructions,
    });

    res.status(202).json({
      jobId: job.jobId,
      videoId: video.id,
      originalName: video.original_name,
      mimeType: video.mime_type,
      sizeBytes: video.size_bytes,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
    });
  });

  // Real AI Self-Enhance for Video Title, Opening Hook, Description/Caption, Hashtags & CTA
  app.post('/api/ai/enhance-video-kit', requireAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const currentCaption = typeof body.currentCaption === 'string' ? body.currentCaption.trim() : '';
    const currentTitle = typeof body.currentTitle === 'string' ? body.currentTitle.trim() : '';
    if (!currentCaption && !currentTitle) {
      res.status(400).json({ error: 'Analyze a video or enter a draft title/description first.' });
      return;
    }

    const validGoals = new Set<CopyEnhancementGoal>([
      'auto_optimize',
      'viral_hook',
      'saves_shares',
      'human_tone',
      'seo_discovery',
    ]);
    const requestedGoal = typeof body.goal === 'string' ? (body.goal as CopyEnhancementGoal) : 'auto_optimize';
    const goal: CopyEnhancementGoal = validGoals.has(requestedGoal) ? requestedGoal : 'auto_optimize';

    try {
      const result = await enhanceVideoCopyWithGemini({
        subject: typeof body.subject === 'string' ? body.subject.slice(0, 400) : 'Instagram Reel',
        mainTopic: typeof body.mainTopic === 'string' ? body.mainTopic.slice(0, 300) : currentTitle || 'Reel Video',
        speechSummary: typeof body.speechSummary === 'string' ? body.speechSummary.slice(0, 1500) : '',
        visualScenes: Array.isArray(body.visualScenes)
          ? body.visualScenes.filter((s): s is string => typeof s === 'string').slice(0, 12)
          : [],
        language: typeof body.language === 'string' && body.language.trim() ? body.language.trim().slice(0, 64) : 'English',
        goal,
        currentTitle: currentTitle.slice(0, 180),
        currentHook: typeof body.currentHook === 'string' ? body.currentHook.trim().slice(0, 400) : '',
        currentCaption: currentCaption.slice(0, 2200),
        currentHashtags: Array.isArray(body.currentHashtags)
          ? body.currentHashtags.filter((h): h is string => typeof h === 'string').slice(0, 30)
          : [],
        currentCta: typeof body.currentCta === 'string' ? body.currentCta.trim().slice(0, 300) : '',
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI copy enhancement failed.';
      res.status(502).json({ error: message });
    }
  });

  // Real FFmpeg AI Self-Enhance Video (color/exposure/clarity + -14 LUFS Instagram audio mastering)
  app.post('/api/videos/:videoId/enhance', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { videoId } = req.params;
    if (!isValidId(videoId)) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }

    const video = db
      .prepare(`SELECT * FROM uploaded_videos WHERE id = ? AND user_id = ?`)
      .get(videoId, uid) as StoredVideo | undefined;
    if (!video) {
      res.status(404).json({ error: 'Uploaded video not found.' });
      return;
    }

    let inputPath: string;
    try {
      inputPath = resolveConfinedPath(UPLOADS_DIR, video.stored_filename);
      if (!fs.existsSync(inputPath)) {
        res.status(404).json({ error: 'Source video file missing from server storage.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid video path.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const presetConfig = getEnhancementPresetConfig(typeof body.preset === 'string' ? body.preset : 'auto_balanced');

    pruneExpiredVideoJobs();
    const jobId = `venh_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const enhancedVideoId = `vid_enh_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const storedFilename = `${enhancedVideoId}.mp4`;
    const outputPath = resolveConfinedPath(UPLOADS_DIR, storedFilename);

    const job: AsyncVideoJob = {
      jobId,
      type: 'enhance',
      userId: uid,
      videoId: video.id,
      originalName: video.original_name,
      mimeType: 'video/mp4',
      sizeBytes: video.size_bytes,
      status: 'processing',
      stage: `Applying ${presetConfig.label} visual & audio mastering...`,
      progress: 25,
      updatedAt: Date.now(),
    };
    videoJobs.set(jobId, job);

    void (async () => {
      try {
        const result = await enhanceVideoWithFfmpeg({
          inputPath,
          outputPath,
          preset: presetConfig.id,
        });

        const enhancedOriginalName = `${video.original_name.replace(/\.[^/.]+$/, '')}_enhanced.mp4`.slice(0, 255);
        db.prepare(
          `INSERT INTO uploaded_videos (id, user_id, original_name, stored_filename, mime_type, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(enhancedVideoId, uid, enhancedOriginalName, storedFilename, 'video/mp4', result.sizeBytes, Date.now());

        const { exp, sig } = signMediaUrlToken(enhancedVideoId, 7200);
        const signedUrl = `/api/media/stream/${encodeURIComponent(enhancedVideoId)}?exp=${exp}&sig=${encodeURIComponent(sig)}`;

        job.enhancedVideo = {
          enhancedVideoId,
          previewUrl: signedUrl,
          downloadUrl: signedUrl,
          sizeBytes: result.sizeBytes,
          presetId: result.presetUsed.id,
          presetLabel: result.presetUsed.label,
          presetSummary: result.presetUsed.summary,
        };
        job.status = 'completed';
        job.stage = 'AI-enhanced video ready for preview, download & publishing.';
        job.progress = 100;
        job.updatedAt = Date.now();
      } catch (err) {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : 'Video enhancement failed.';
        job.stage = 'Enhancement failed.';
        job.updatedAt = Date.now();
      }
    })();

    res.status(202).json({
      jobId: job.jobId,
      videoId: video.id,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
    });
  });

  app.delete('/api/videos/upload/:uploadId', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { uploadId } = req.params;
    if (isValidId(uploadId)) {
      await abortChunkUpload({ uploadId, userId: uid });
    }
    res.json({ aborted: true });
  });

  // Upload video & run Gemini multimodal analysis (legacy single-request endpoint for small clips)
  app.post('/api/ai/analyze-video', requireAuth, (req: AuthenticatedRequest, res) => {
    uploadMiddleware.single('video')(req, res, async (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({ error: uploadErr instanceof Error ? uploadErr.message : 'Video upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Please select a video file (MP4, MOV, or WebM) to analyze.' });
        return;
      }

      const uid = req.user!.uid;
      const videoId = `vid_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const title = typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 160) : req.file.originalname;
      const category = typeof req.body.category === 'string' ? req.body.category.trim().slice(0, 80) : 'General';
      const language = typeof req.body.language === 'string' ? req.body.language.trim().slice(0, 64) : 'English';
      const customInstructions =
        typeof req.body.customInstructions === 'string' ? req.body.customInstructions.trim().slice(0, 1500) : '';

      db.prepare(
        `INSERT INTO uploaded_videos (id, user_id, original_name, stored_filename, mime_type, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        videoId,
        uid,
        req.file.originalname.slice(0, 255),
        req.file.filename,
        req.file.mimetype,
        req.file.size,
        Date.now()
      );

      try {
        const analysis = await analyzeVideoWithGemini(req.file.path, req.file.mimetype, {
          title,
          category,
          language,
          customInstructions,
        });

        res.json({
          videoId,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          sizeBytes: req.file.size,
          analysis,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gemini video analysis failed.';
        res.status(502).json({ error: message, videoId });
      }
    });
  });

  // Real-time search-grounded Trend Research
  app.post('/api/ai/trends', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { country, targetAudience, language, niche, industry, ageGroup } = req.body as Record<string, string>;
    if (!country?.trim() || !niche?.trim() || !language?.trim()) {
      res.status(400).json({ error: 'Country, niche, and content language are required.' });
      return;
    }
    try {
      const report = await researchTrendsWithGemini({
        country: country.trim().slice(0, 80),
        targetAudience: (targetAudience || 'Instagram Reels viewers').trim().slice(0, 160),
        language: language.trim().slice(0, 64),
        niche: niche.trim().slice(0, 120),
        industry: (industry || niche).trim().slice(0, 120),
        ageGroup: (ageGroup || '18-34').trim().slice(0, 64),
      });
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Trend research failed.';
      res.status(502).json({ error: message });
    }
  });

  // Algorithm & Account Growth Report (uses connected real metrics)
  app.post('/api/ai/algorithm-report', requireAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      accountUsername?: string;
      followersCount?: number;
      reach28d?: number;
      impressions28d?: number;
      engagementRate?: number;
      niche?: string;
      mediaSnapshots?: Array<{
        caption: string;
        mediaProductType: string;
        timestamp: string;
        likeCount: number;
        commentsCount: number;
        reach: number | null;
        plays: number | null;
        saved: number | null;
        shares: number | null;
        avgWatchTimeMs: number | null;
      }>;
    };

    if (!body.accountUsername || !Array.isArray(body.mediaSnapshots) || body.mediaSnapshots.length === 0) {
      res.status(400).json({
        error: 'Connect and sync your Instagram Professional account with at least one published post or Reel before generating an account algorithm report.',
      });
      return;
    }

    try {
      const report = await generateAlgorithmReportWithGemini({
        accountUsername: body.accountUsername,
        followersCount: Number(body.followersCount) || 0,
        reach28d: Number(body.reach28d) || 0,
        impressions28d: Number(body.impressions28d) || 0,
        engagementRate: Number(body.engagementRate) || 0,
        niche: body.niche || 'Creator',
        mediaSnapshots: body.mediaSnapshots,
      });
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Algorithm report generation failed.';
      res.status(502).json({ error: message });
    }
  });

  // Competitor Public Research (publicly accessible search data only)
  app.post('/api/ai/competitor-research', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { username, niche } = req.body as { username?: string; niche?: string };
    const cleanUsername = sanitizeInstagramUsername(username || '');
    if (!cleanUsername) {
      res.status(400).json({ error: 'Enter a valid public Instagram username (letters, numbers, periods, underscores).' });
      return;
    }
    try {
      const result = await researchCompetitorPublicWithGemini(cleanUsername, (niche || 'General').trim().slice(0, 120));
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Competitor public research failed.';
      res.status(502).json({ error: message });
    }
  });

  // AI Growth Assistant
  app.post('/api/ai/assistant', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { question, history, accountContext, preferences, recentTrends } = req.body as {
      question?: string;
      history?: Array<{ role: 'user' | 'model'; text: string }>;
      accountContext?: {
        connected: boolean;
        username?: string;
        followersCount?: number;
        reach28d?: number;
        engagementRate?: number;
        recentMedia?: Array<{
          caption: string;
          likeCount: number;
          commentsCount: number;
          reach: number | null;
          plays: number | null;
          saved: number | null;
          shares: number | null;
          timestamp: string;
        }>;
      };
      preferences?: { country: string; language: string; niche: string; timezone: string };
      recentTrends?: Array<{ trendName: string; freshness: string }>;
    };

    if (!question?.trim()) {
      res.status(400).json({ error: 'Please enter a question for the Growth Assistant.' });
      return;
    }

    try {
      const reply = await askGrowthAssistantWithGemini({
        question: question.trim().slice(0, 2000),
        history: Array.isArray(history) ? history.slice(-10) : [],
        accountContext: accountContext || { connected: false },
        preferences: preferences || {
          country: 'India',
          language: 'English',
          niche: 'Creator',
          timezone: 'UTC',
        },
        recentTrends: Array.isArray(recentTrends) ? recentTrends.slice(0, 8) : [],
      });
      res.json(reply);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Growth Assistant failed to respond.';
      res.status(502).json({ error: message });
    }
  });

  // Publish Now via official Meta Reels Container API
  app.post('/api/publishing/publish-now', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { videoId, title, caption, hashtags, firestorePostId, timezone } = req.body as {
      videoId?: string;
      title?: string;
      caption?: string;
      hashtags?: string[];
      firestorePostId?: string;
      timezone?: string;
    };

    if (!videoId || !isValidId(videoId)) {
      res.status(400).json({ error: 'A valid uploaded video is required to publish a Reel.' });
      return;
    }
    if (!caption?.trim()) {
      res.status(400).json({ error: 'Caption is required before publishing.' });
      return;
    }

    const account = db.prepare(`SELECT * FROM ig_tokens WHERE user_id = ?`).get(uid) as StoredIgAccount | undefined;
    if (!account) {
      res.status(400).json({
        error: 'Instagram account is not connected. Connect your Instagram Business or Creator account via Meta OAuth before publishing.',
      });
      return;
    }

    const jobId = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = Date.now();
    const nowIso = new Date().toISOString();
    const cleanTags = Array.isArray(hashtags) ? hashtags.slice(0, 30).map((t) => String(t).trim()).filter(Boolean) : [];

    db.prepare(
      `INSERT INTO scheduled_jobs (
        id, user_id, firestore_post_id, video_id, ig_user_id, title, caption, hashtags_json,
        scheduled_for_iso, timezone, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?)`
    ).run(
      jobId,
      uid,
      firestorePostId || null,
      videoId,
      account.ig_user_id,
      (title || 'Instagram Reel').trim().slice(0, 180),
      caption.trim().slice(0, 2200),
      JSON.stringify(cleanTags),
      nowIso,
      timezone || 'UTC',
      now,
      now
    );

    const job = db.prepare(`SELECT * FROM scheduled_jobs WHERE id = ?`).get(jobId) as StoredScheduledJob;
    const result = await executeScheduledJob(job);

    if (result.status === 'failed') {
      res.status(502).json({
        jobId,
        status: 'failed',
        error: result.errorMessage,
      });
      return;
    }

    res.json({
      jobId,
      status: 'published',
      igMediaId: result.igMediaId,
      permalink: result.permalink,
    });
  });

  // Schedule Reel for automatic backend publishing (runs via node-cron even when browser is closed)
  app.post('/api/publishing/schedule', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { videoId, title, caption, hashtags, scheduledForIso, timezone, firestorePostId } = req.body as {
      videoId?: string;
      title?: string;
      caption?: string;
      hashtags?: string[];
      scheduledForIso?: string;
      timezone?: string;
      firestorePostId?: string;
    };

    if (!videoId || !isValidId(videoId)) {
      res.status(400).json({ error: 'A valid uploaded video is required to schedule a Reel.' });
      return;
    }
    if (!caption?.trim() || !scheduledForIso) {
      res.status(400).json({ error: 'Caption and scheduled date/time are required.' });
      return;
    }
    const parsedTime = Date.parse(scheduledForIso);
    if (!Number.isFinite(parsedTime) || parsedTime <= Date.now()) {
      res.status(400).json({ error: 'Scheduled time must be a valid future date and time.' });
      return;
    }

    const account = db.prepare(`SELECT * FROM ig_tokens WHERE user_id = ?`).get(uid) as StoredIgAccount | undefined;
    if (!account) {
      res.status(400).json({
        error: 'Connect your Instagram Professional account via Meta OAuth before scheduling automatic publishing.',
      });
      return;
    }

    const jobId = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = Date.now();
    const cleanTags = Array.isArray(hashtags) ? hashtags.slice(0, 30).map((t) => String(t).trim()).filter(Boolean) : [];

    db.prepare(
      `INSERT INTO scheduled_jobs (
        id, user_id, firestore_post_id, video_id, ig_user_id, title, caption, hashtags_json,
        scheduled_for_iso, timezone, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)`
    ).run(
      jobId,
      uid,
      firestorePostId || null,
      videoId,
      account.ig_user_id,
      (title || 'Scheduled Reel').trim().slice(0, 180),
      caption.trim().slice(0, 2200),
      JSON.stringify(cleanTags),
      new Date(parsedTime).toISOString(),
      timezone || 'UTC',
      now,
      now
    );

    addPublishingLog({
      user_id: uid,
      job_id: jobId,
      action: 'schedule_reel',
      status: 'info',
      http_status: 200,
      message: `Scheduled Reel "${(title || 'Scheduled Reel').slice(0, 80)}" for ${new Date(parsedTime).toISOString()} (${timezone || 'UTC'}).`,
    });

    res.json({
      jobId,
      status: 'scheduled',
      scheduledForIso: new Date(parsedTime).toISOString(),
    });
  });

  // Update scheduled job time (e.g. from drag-and-drop calendar reschedule)
  app.patch('/api/publishing/jobs/:jobId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { jobId } = req.params;
    const { scheduledForIso, timezone } = req.body as { scheduledForIso?: string; timezone?: string };
    if (!isValidId(jobId) || !scheduledForIso) {
      res.status(400).json({ error: 'Valid job ID and scheduledForIso required.' });
      return;
    }
    const existing = db
      .prepare(`SELECT * FROM scheduled_jobs WHERE (id = ? OR firestore_post_id = ?) AND user_id = ?`)
      .get(jobId, jobId, uid) as StoredScheduledJob | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Scheduled job not found.' });
      return;
    }
    if (existing.status === 'published' || existing.status === 'processing') {
      res.status(409).json({ error: `Cannot reschedule a job in "${existing.status}" state.` });
      return;
    }
    db.prepare(`UPDATE scheduled_jobs SET scheduled_for_iso = ?, timezone = ?, updated_at = ? WHERE id = ?`).run(
      scheduledForIso,
      timezone || existing.timezone,
      Date.now(),
      existing.id
    );
    res.json({ updated: true, id: existing.id, scheduledForIso });
  });

  // List backend scheduler jobs & publishing logs for current user
  app.get('/api/publishing/jobs', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const jobs = db
      .prepare(`SELECT * FROM scheduled_jobs WHERE user_id = ? ORDER BY scheduled_for_iso DESC LIMIT 50`)
      .all(uid) as StoredScheduledJob[];
    const logs = db
      .prepare(`SELECT * FROM publishing_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`)
      .all(uid) as StoredPublishingLog[];
    res.json({ jobs, logs });
  });

  // ---------------------------------------------------------------------------
  // INSTALLED 13-SKILL INSTAGRAM AGENT SUITE & AUTONOMOUS PIPELINE ROUTES
  // ---------------------------------------------------------------------------
  const VALID_SKILL_IDS = new Set<string>(INSTALLED_SKILLS.map((s) => s.id));

  app.get('/api/agents/catalog', (_req, res) => {
    const hooks = getHooksData();
    const slop = getSlopLexicon();
    const rubric = getProfileRubric();
    res.json({
      skills: INSTALLED_SKILLS,
      stats: {
        skillCount: INSTALLED_SKILLS.length,
        hookFormulaCount: hooks.hooks.length,
        slopTermsCount: slop.words.length + slop.phrases.length,
        invisibleClassesCount: slop.invisible.length,
        structuralTellsCount: slop.structures.length,
        rubricChecksCount: rubric.items.length,
      },
      defaultVoice: DEFAULT_VOICE_PROFILE,
    });
  });

  app.get('/api/agents/state', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const cfg = db.prepare(`SELECT * FROM agent_configs WHERE user_id = ?`).get(uid) as StoredAgentConfig | undefined;
    const runs = db
      .prepare(`SELECT * FROM agent_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(uid) as StoredAgentRun[];

    res.json({
      config: {
        autopilotEnabled: Boolean(cfg?.autopilot_enabled),
        cadence: cfg?.cadence || 'daily',
        focusTopic: cfg?.focus_topic || '',
        voice: parseVoiceProfile(cfg?.voice_json),
        lastRunAt: cfg?.last_run_at ? new Date(cfg.last_run_at).toISOString() : null,
        nextRunAt: cfg?.next_run_at ? new Date(cfg.next_run_at).toISOString() : null,
      },
      runs: runs.map((r) => {
        let parsedResult: unknown = null;
        try {
          parsedResult = JSON.parse(r.result_json);
        } catch {
          parsedResult = null;
        }
        return {
          id: r.id,
          runType: r.run_type,
          skillId: r.skill_id,
          triggerSource: r.trigger_source,
          status: r.status,
          summary: r.summary,
          overallHumanScore: r.overall_human_score,
          result: parsedResult,
          errorMessage: r.error_message,
          createdAt: new Date(r.created_at).toISOString(),
          completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
        };
      }),
    });
  });

  app.put('/api/agents/config', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const body = req.body as {
      autopilotEnabled?: boolean;
      cadence?: 'daily' | 'weekly';
      focusTopic?: string;
      voice?: Partial<VoiceProfile>;
    };

    const existing = db.prepare(`SELECT * FROM agent_configs WHERE user_id = ?`).get(uid) as StoredAgentConfig | undefined;
    const prevVoice = parseVoiceProfile(existing?.voice_json);
    const nextVoice: VoiceProfile = {
      brandName: String(body.voice?.brandName ?? prevVoice.brandName).trim().slice(0, 120),
      niche: String(body.voice?.niche ?? prevVoice.niche).trim().slice(0, 120),
      language: String(body.voice?.language ?? prevVoice.language).trim().slice(0, 64),
      country: String(body.voice?.country ?? prevVoice.country).trim().slice(0, 80),
      targetAudience: String(body.voice?.targetAudience ?? prevVoice.targetAudience).trim().slice(0, 160),
      toneRules: String(body.voice?.toneRules ?? prevVoice.toneRules).trim().slice(0, 500),
      bannedWords: String(body.voice?.bannedWords ?? prevVoice.bannedWords).trim().slice(0, 400),
      ctaKeyword: String(body.voice?.ctaKeyword ?? prevVoice.ctaKeyword).trim().slice(0, 40),
      sampleLines: String(body.voice?.sampleLines ?? prevVoice.sampleLines).trim().slice(0, 2000),
    };

    const autopilotEnabled = body.autopilotEnabled !== undefined ? (body.autopilotEnabled ? 1 : 0) : (existing?.autopilot_enabled ?? 0);
    const cadence: 'daily' | 'weekly' = body.cadence === 'weekly' ? 'weekly' : 'daily';
    const focusTopic = String(body.focusTopic ?? existing?.focus_topic ?? '').trim().slice(0, 200);
    const now = Date.now();
    const intervalMs = cadence === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const nextRunAt = autopilotEnabled ? (existing?.next_run_at && existing.next_run_at > now ? existing.next_run_at : now + intervalMs) : null;

    db.prepare(
      `INSERT INTO agent_configs (user_id, autopilot_enabled, cadence, focus_topic, voice_json, last_run_at, next_run_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         autopilot_enabled = excluded.autopilot_enabled,
         cadence = excluded.cadence,
         focus_topic = excluded.focus_topic,
         voice_json = excluded.voice_json,
         next_run_at = excluded.next_run_at,
         updated_at = excluded.updated_at`
    ).run(uid, autopilotEnabled, cadence, focusTopic, JSON.stringify(nextVoice), existing?.last_run_at ?? null, nextRunAt, now);

    res.json({
      saved: true,
      config: {
        autopilotEnabled: Boolean(autopilotEnabled),
        cadence,
        focusTopic,
        voice: nextVoice,
        lastRunAt: existing?.last_run_at ? new Date(existing.last_run_at).toISOString() : null,
        nextRunAt: nextRunAt ? new Date(nextRunAt).toISOString() : null,
      },
    });
  });

  // Deterministic local scorer (instant, stateless, zero LLM cost): Hook score, Beat sheet, 125-char Caption Lint, Humanizer/Detector
  app.post('/api/agents/quick-score', (req, res) => {
    const body = req.body as {
      mode?: 'hook' | 'beats' | 'caption' | 'human';
      text?: string;
      targetSec?: number;
      keywords?: string[];
    };
    const text = String(body.text || '').trim();
    if (!text) {
      res.status(400).json({ error: 'Enter text to score.' });
      return;
    }

    if (body.mode === 'hook') {
      const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 15);
      res.json({ mode: 'hook', ranked: rankHooks(lines) });
      return;
    }
    if (body.mode === 'beats') {
      const targetSec = Number(body.targetSec) > 5 ? Math.min(120, Number(body.targetSec)) : 30;
      res.json({ mode: 'beats', beatSheet: buildBeatSheet(text, targetSec) });
      return;
    }
    if (body.mode === 'caption') {
      const kws = Array.isArray(body.keywords) ? body.keywords.map(String) : [];
      res.json({ mode: 'caption', captionLint: lintCaption(text, kws) });
      return;
    }

    const before = detectHumanScore(text);
    const cleaned = humanizeText(text);
    const after = detectHumanScore(cleaned.cleaned);
    res.json({ mode: 'human', before, cleaned, after });
  });

  // Execute a single installed Instagram Agent skill (with automatic /ig-human gate)
  app.post('/api/agents/run-skill', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { skillId, input } = req.body as { skillId?: string; input?: Record<string, unknown> };
    if (!skillId || !VALID_SKILL_IDS.has(skillId)) {
      res.status(400).json({ error: 'Invalid Instagram agent skill ID.' });
      return;
    }

    const cfg = db.prepare(`SELECT * FROM agent_configs WHERE user_id = ?`).get(uid) as StoredAgentConfig | undefined;
    const voice = parseVoiceProfile(cfg?.voice_json);
    const account = await loadAccountSnapshotForAgents(uid);
    const runId = `skill_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = Date.now();

    try {
      const result = await executeAgentSkill({
        skillId: skillId as AgentSkillId,
        input: input && typeof input === 'object' ? input : {},
        voice,
        account,
      });

      db.prepare(
        `INSERT INTO agent_runs (id, user_id, run_type, skill_id, trigger_source, status, summary, overall_human_score, result_json, created_at, completed_at)
         VALUES (?, ?, 'single_skill', ?, 'manual', 'completed', ?, ?, ?, ?, ?)`
      ).run(
        runId,
        uid,
        skillId,
        result.summary.slice(0, 1000),
        result.qualityGate.humanAfter?.overall ?? null,
        JSON.stringify(result),
        now,
        Date.now()
      );

      res.json({ runId, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Skill execution failed.';
      db.prepare(
        `INSERT INTO agent_runs (id, user_id, run_type, skill_id, trigger_source, status, summary, error_message, created_at, completed_at)
         VALUES (?, ?, 'single_skill', ?, 'manual', 'failed', 'Skill execution failed', ?, ?, ?)`
      ).run(runId, uid, skillId, message.slice(0, 1000), now, Date.now());
      res.status(502).json({ error: message, runId });
    }
  });

  // Execute the full interconnected Autonomous Pipeline (chains audit -> profile -> viral -> plan -> reel -> carousel -> story -> dm -> comment -> humanizer)
  app.post('/api/agents/run-pipeline', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const { focusTopic } = req.body as { focusTopic?: string };
    const cfg = db.prepare(`SELECT * FROM agent_configs WHERE user_id = ?`).get(uid) as StoredAgentConfig | undefined;
    const voice = parseVoiceProfile(cfg?.voice_json);
    const account = await loadAccountSnapshotForAgents(uid);
    const runId = `pipe_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = Date.now();

    db.prepare(
      `INSERT INTO agent_runs (id, user_id, run_type, skill_id, trigger_source, status, summary, created_at)
       VALUES (?, ?, 'pipeline', NULL, 'manual', 'running', 'Running interconnected 13-skill backend chain...', ?)`
    ).run(runId, uid, now);

    try {
      const report = await runAutonomousPipeline({
        runId,
        triggerSource: 'manual',
        focusTopic: typeof focusTopic === 'string' && focusTopic.trim() ? focusTopic.trim() : cfg?.focus_topic || voice.niche,
        voice,
        account,
      });

      db.prepare(
        `UPDATE agent_runs
         SET status = 'completed', summary = ?, overall_human_score = ?, result_json = ?, completed_at = ?
         WHERE id = ?`
      ).run(report.summary, report.overallHumanScore, JSON.stringify(report), Date.now(), runId);

      addPublishingLog({
        user_id: uid,
        job_id: null,
        action: 'autonomous_pipeline',
        status: 'success',
        http_status: 200,
        message: report.summary,
      });

      res.json({ runId, report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Autonomous pipeline failed.';
      db.prepare(
        `UPDATE agent_runs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?`
      ).run(message.slice(0, 1000), Date.now(), runId);
      res.status(502).json({ error: message, runId });
    }
  });

  // =========================================================================
  // FACELESS SHORTS STUDIO (6 visual styles, Gemini Script, Gemini 3.8 TTS,
  // Own-Recording Sync, Headless Chrome + FFmpeg 9:16 MP4, QA Contact Sheet)
  // =========================================================================

  interface FacelessRenderJobState {
    jobId: string;
    projectId: string;
    userId: string;
    status: 'processing' | 'completed' | 'failed';
    stage: string;
    progress: number;
    videoId?: string;
    previewUrl?: string;
    downloadUrl?: string;
    contactSheetUrl?: string;
    durationSec?: number;
    sizeBytes?: number;
    meanVolumeDb?: number | null;
    audioVerified?: boolean;
    timing?: {
      duration: number;
      estimated: boolean;
      lines: FacelessTimedLine[];
      words: FacelessWordTiming[];
    };
    error?: string;
    updatedAt: number;
  }

  const facelessJobs = new Map<string, FacelessRenderJobState>();

  function serializeFacelessProject(row: StoredFacelessProject) {
    let lines: FacelessScriptLine[] = [];
    let timing: {
      duration: number;
      estimated: boolean;
      lines: FacelessTimedLine[];
      words: FacelessWordTiming[];
    } = { duration: 0, estimated: true, lines: [], words: [] };
    let metadata: FacelessScriptMetadata = {
      reelTitle: row.title,
      openingHook: '',
      description: '',
      hashtags: [],
      youtubeTags: [],
      sources: [],
    };
    try {
      lines = JSON.parse(row.script_json || '[]') as FacelessScriptLine[];
    } catch {
      lines = [];
    }
    try {
      const parsedTiming = JSON.parse(row.timing_json || '{}');
      if (parsedTiming && Array.isArray(parsedTiming.lines)) {
        timing = parsedTiming;
      }
    } catch {
      // keep default
    }
    try {
      const parsedMeta = JSON.parse(row.metadata_json || '{}');
      if (parsedMeta && typeof parsedMeta === 'object') {
        metadata = { ...metadata, ...parsedMeta };
      }
    } catch {
      // keep default
    }

    let previewUrl: string | null = null;
    let downloadUrl: string | null = null;
    if (row.video_id) {
      const token = signMediaUrlToken(row.video_id, 6 * 3600);
      previewUrl = `/api/media/stream/${row.video_id}?exp=${token.exp}&sig=${token.sig}`;
      downloadUrl = `/api/media/stream/${row.video_id}?exp=${token.exp}&sig=${token.sig}&download=1`;
    }

    let contactSheetUrl: string | null = null;
    if (row.contact_sheet_filename) {
      const sheetToken = signMediaUrlToken(`sheet_${row.id}`, 6 * 3600);
      contactSheetUrl = `/api/faceless/sheet/${row.id}?exp=${sheetToken.exp}&sig=${sheetToken.sig}`;
    }

    return {
      id: row.id,
      title: row.title,
      topic: row.topic,
      style: row.style as FacelessStyleId,
      voiceId: row.voice_id as FacelessVoiceId,
      voiceMode: row.voice_mode,
      hasVoiceRecording: Boolean(row.voice_recording_filename),
      musicMode: row.music_mode,
      speed: row.speed,
      language: row.language,
      endHandle: row.end_handle,
      lines,
      timing,
      metadata,
      videoId: row.video_id,
      previewUrl,
      downloadUrl,
      contactSheetUrl,
      status: row.status,
      errorMessage: row.error_message,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  app.get('/api/faceless/catalog', (_req, res) => {
    res.json({
      styles: FACELESS_STYLES,
      voices: FACELESS_VOICES,
    });
  });

  // Web port of setup.sh: verifies Node 22+, FFmpeg/FFprobe, Headless Chrome, storage, and AI readiness
  app.get('/api/faceless/setup-check', async (_req, res) => {
    try {
      const report = await checkFacelessEnvironment();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Environment check failed.' });
    }
  });

  // Web port of selftest.sh: runs real end-to-end 9:16 MP4 + QA sheet + volumedetect verification across styles
  app.post('/api/faceless/selftest', requireAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body as { styles?: FacelessStyleId[] };
    try {
      const requested = Array.isArray(body?.styles) ? body.styles : undefined;
      const report = await runFacelessPipelineSelftest(requested);
      addPublishingLog({
        user_id: req.user!.uid,
        job_id: null,
        action: 'faceless_selftest',
        status: report.passed ? 'success' : 'error',
        http_status: 200,
        message: `Faceless Shorts pipeline selftest: ${report.passedCount}/${report.totalCount} styles passed in ${(report.totalDurationMs / 1000).toFixed(1)}s.`,
      });
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Pipeline selftest failed.' });
    }
  });

  // Web port of new_video.sh: instantly scaffolds a fresh editable project in any of the 6 styles
  app.post('/api/faceless/projects', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const body = req.body as {
      title?: string;
      topic?: string;
      style?: FacelessStyleId;
      language?: string;
      endHandle?: string;
    };
    const style: FacelessStyleId =
      body.style && FACELESS_STYLES.some((s) => s.id === body.style) ? body.style : 'deep-dive';
    const styleMeta = FACELESS_STYLES.find((s) => s.id === style) || FACELESS_STYLES[0];
    const topic = String(body.topic || '').trim().slice(0, 200);
    const title = String(body.title || topic || `Untitled ${styleMeta.name} Short`).trim().slice(0, 140);
    const language = String(body.language || 'English').trim().slice(0, 64) || 'English';
    const endHandle = String(body.endHandle || '').trim().slice(0, 40);

    const starterLines: FacelessScriptLine[] = [
      {
        text: topic || 'Write your opening hook here.',
        caps: topic ? `${topic.split(/\s+/).slice(0, 4).join(' ')}` : 'Write your *OPENING | hook *here',
        gap: 0.28,
        motif: style === 'night-file' ? 'spotlight_figure' : style === 'paper-atlas' ? 'map_route' : style === 'stick-story' ? 'survival_step' : style === 'tall-tale' ? 'cartoon_story' : 'xray_body',
        badgeText: style === 'stick-story' ? 'STEP 01' : style === 'paper-atlas' ? 'TIMELINE' : '',
        visualNote: 'Opening cut',
      },
    ];
    const timing = estimateFacelessTiming({
      lines: starterLines,
      speed: 1.0,
      lead: 0.4,
      gap: 0.28,
      outro: 0.9,
    });
    const metadata: FacelessScriptMetadata = {
      reelTitle: title,
      openingHook: starterLines[0].text,
      description: '',
      hashtags: [],
      youtubeTags: [],
      sources: [],
    };

    const now = Date.now();
    const projectId = `fl_${now}_${crypto.randomBytes(5).toString('hex')}`;
    db.prepare(
      `INSERT INTO faceless_projects
         (id, user_id, title, topic, style, voice_id, voice_mode, music_mode, speed, language,
          end_handle, script_json, timing_json, metadata_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ai', 'built-in', 1.0, ?, ?, ?, ?, ?, 'draft', ?, ?)`
    ).run(
      projectId,
      uid,
      title,
      topic || title,
      style,
      styleMeta.defaultVoice,
      language,
      endHandle,
      JSON.stringify(starterLines),
      JSON.stringify(timing),
      JSON.stringify(metadata),
      now,
      now
    );

    const created = db
      .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
      .get(projectId, uid) as StoredFacelessProject;
    res.status(201).json({ project: serializeFacelessProject(created) });
  });

  app.get('/api/faceless/projects', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const rows = db
      .prepare(`SELECT * FROM faceless_projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30`)
      .all(uid) as StoredFacelessProject[];
    res.json({
      projects: rows.map(serializeFacelessProject),
    });
  });

  app.post('/api/faceless/generate-script', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const body = req.body as {
      projectId?: string;
      topic?: string;
      style?: FacelessStyleId;
      targetDurationSec?: number;
      language?: string;
      endHandle?: string;
      customNotes?: string;
      voiceId?: FacelessVoiceId;
      voiceMode?: 'ai' | 'recording' | 'captions-only';
      musicMode?: 'built-in' | 'none';
      speed?: number;
    };

    const topic = String(body.topic || '').trim();
    if (!topic) {
      res.status(400).json({ error: 'Enter a topic for your Faceless Short.' });
      return;
    }

    try {
      const style = body.style && FACELESS_STYLES.some((s) => s.id === body.style)
        ? body.style
        : recommendFacelessStyle(topic);
      const speed = typeof body.speed === 'number' && body.speed >= 0.8 && body.speed <= 1.35 ? body.speed : 1.0;

      const generated = await generateFacelessScriptWithGemini({
        topic,
        style,
        targetDurationSec: Number(body.targetDurationSec) || 35,
        language: body.language || 'English',
        endHandle: body.endHandle || '',
        customNotes: body.customNotes || '',
        speed,
      });

      const voiceId: FacelessVoiceId =
        body.voiceId && FACELESS_VOICES.some((v) => v.id === body.voiceId)
          ? body.voiceId
          : generated.recommendedVoice;
      const voiceMode: 'ai' | 'recording' | 'captions-only' =
        body.voiceMode === 'recording' || body.voiceMode === 'captions-only' ? body.voiceMode : 'ai';
      const musicMode: 'built-in' | 'none' = body.musicMode === 'none' ? 'none' : 'built-in';

      const now = Date.now();
      const projectId =
        body.projectId && isValidId(body.projectId)
          ? body.projectId
          : `fl_${now}_${crypto.randomBytes(5).toString('hex')}`;

      const existing = db
        .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
        .get(projectId, uid) as StoredFacelessProject | undefined;

      if (existing) {
        db.prepare(
          `UPDATE faceless_projects
           SET title = ?, topic = ?, style = ?, voice_id = ?, voice_mode = ?, music_mode = ?,
               speed = ?, language = ?, end_handle = ?, script_json = ?, timing_json = ?,
               metadata_json = ?, status = 'draft', error_message = NULL, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(
          generated.title,
          generated.topic,
          generated.style,
          voiceId,
          voiceMode,
          musicMode,
          speed,
          generated.language,
          generated.endHandle,
          JSON.stringify(generated.lines),
          JSON.stringify(generated.previewTiming),
          JSON.stringify(generated.metadata),
          now,
          projectId,
          uid
        );
      } else {
        db.prepare(
          `INSERT INTO faceless_projects
             (id, user_id, title, topic, style, voice_id, voice_mode, music_mode, speed, language,
              end_handle, script_json, timing_json, metadata_json, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
        ).run(
          projectId,
          uid,
          generated.title,
          generated.topic,
          generated.style,
          voiceId,
          voiceMode,
          musicMode,
          speed,
          generated.language,
          generated.endHandle,
          JSON.stringify(generated.lines),
          JSON.stringify(generated.previewTiming),
          JSON.stringify(generated.metadata),
          now,
          now
        );
      }

      const saved = db
        .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
        .get(projectId, uid) as StoredFacelessProject;
      res.json({ project: serializeFacelessProject(saved) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate Faceless Short script.';
      res.status(502).json({ error: message });
    }
  });

  app.put('/api/faceless/projects/:projectId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const projectId = req.params.projectId;
    if (!isValidId(projectId)) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }

    const existing = db
      .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
      .get(projectId, uid) as StoredFacelessProject | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Faceless project not found.' });
      return;
    }

    const body = req.body as {
      title?: string;
      style?: FacelessStyleId;
      voiceId?: FacelessVoiceId;
      voiceMode?: 'ai' | 'recording' | 'captions-only';
      musicMode?: 'built-in' | 'none';
      speed?: number;
      endHandle?: string;
      lines?: FacelessScriptLine[];
      metadata?: Partial<FacelessScriptMetadata>;
    };

    const nextTitle = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 140) : existing.title;
    const nextStyle =
      body.style && FACELESS_STYLES.some((s) => s.id === body.style) ? body.style : (existing.style as FacelessStyleId);
    const nextVoiceId =
      body.voiceId && FACELESS_VOICES.some((v) => v.id === body.voiceId) ? body.voiceId : existing.voice_id;
    const nextVoiceMode =
      body.voiceMode === 'ai' || body.voiceMode === 'recording' || body.voiceMode === 'captions-only'
        ? body.voiceMode
        : existing.voice_mode;
    const nextMusicMode = body.musicMode === 'built-in' || body.musicMode === 'none' ? body.musicMode : existing.music_mode;
    const nextSpeed =
      typeof body.speed === 'number' && body.speed >= 0.8 && body.speed <= 1.35 ? body.speed : existing.speed;
    const nextEndHandle =
      typeof body.endHandle === 'string' ? body.endHandle.trim().slice(0, 40) : existing.end_handle;

    let nextLines: FacelessScriptLine[];
    try {
      nextLines = Array.isArray(body.lines) && body.lines.length > 0
        ? body.lines.slice(0, 24)
        : (JSON.parse(existing.script_json || '[]') as FacelessScriptLine[]);
    } catch {
      nextLines = [];
    }

    let prevMeta: FacelessScriptMetadata = {
      reelTitle: nextTitle,
      openingHook: '',
      description: '',
      hashtags: [],
      youtubeTags: [],
      sources: [],
    };
    try {
      prevMeta = { ...prevMeta, ...JSON.parse(existing.metadata_json || '{}') };
    } catch {
      // ignore
    }
    const nextMeta = body.metadata ? { ...prevMeta, ...body.metadata } : prevMeta;

    const recomputedTiming = estimateFacelessTiming({
      lines: nextLines,
      speed: nextSpeed,
      lead: 0.4,
      gap: 0.28,
      outro: 0.9,
    });

    db.prepare(
      `UPDATE faceless_projects
       SET title = ?, style = ?, voice_id = ?, voice_mode = ?, music_mode = ?, speed = ?,
           end_handle = ?, script_json = ?, timing_json = ?, metadata_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      nextTitle,
      nextStyle,
      nextVoiceId,
      nextVoiceMode,
      nextMusicMode,
      nextSpeed,
      nextEndHandle,
      JSON.stringify(nextLines),
      JSON.stringify(recomputedTiming),
      JSON.stringify(nextMeta),
      Date.now(),
      projectId,
      uid
    );

    const updated = db
      .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
      .get(projectId, uid) as StoredFacelessProject;
    res.json({ project: serializeFacelessProject(updated) });
  });

  app.post(
    '/api/faceless/projects/:projectId/voice-upload',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      voiceUploadMiddleware.single('audio')(req, res, (uploadErr) => {
        if (uploadErr) {
          res.status(400).json({ error: uploadErr instanceof Error ? uploadErr.message : 'Audio upload failed.' });
          return;
        }
        const uid = req.user!.uid;
        const projectId = req.params.projectId;
        if (!isValidId(projectId)) {
          if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
          res.status(400).json({ error: 'Invalid project ID.' });
          return;
        }
        const existing = db
          .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
          .get(projectId, uid) as StoredFacelessProject | undefined;
        if (!existing || !req.file) {
          if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
          res.status(404).json({ error: 'Faceless project or audio file not found.' });
          return;
        }

        if (existing.voice_recording_filename) {
          try {
            const oldPath = resolveConfinedPath(UPLOADS_DIR, existing.voice_recording_filename);
            fs.promises.unlink(oldPath).catch(() => {});
          } catch {
            // ignore
          }
        }

        db.prepare(
          `UPDATE faceless_projects SET voice_recording_filename = ?, voice_mode = 'recording', updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(req.file.filename, Date.now(), projectId, uid);

        const updated = db
          .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
          .get(projectId, uid) as StoredFacelessProject;
        res.json({ project: serializeFacelessProject(updated) });
      });
    }
  );

  app.post('/api/faceless/projects/:projectId/render', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const projectId = req.params.projectId;
    if (!isValidId(projectId)) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }

    const project = db
      .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
      .get(projectId, uid) as StoredFacelessProject | undefined;
    if (!project) {
      res.status(404).json({ error: 'Faceless project not found.' });
      return;
    }

    let lines: FacelessScriptLine[] = [];
    try {
      lines = JSON.parse(project.script_json || '[]') as FacelessScriptLine[];
    } catch {
      lines = [];
    }
    if (lines.length === 0) {
      res.status(400).json({ error: 'Generate or add at least one script cut before rendering.' });
      return;
    }

    if (project.voice_mode === 'recording' && !project.voice_recording_filename) {
      res.status(400).json({ error: 'Upload your voiceover recording first, or switch to AI Voice / Captions Only.' });
      return;
    }

    const jobId = `fljob_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const jobState: FacelessRenderJobState = {
      jobId,
      projectId,
      userId: uid,
      status: 'processing',
      stage: 'Starting Faceless Short production pipeline...',
      progress: 5,
      updatedAt: Date.now(),
    };
    facelessJobs.set(jobId, jobState);

    db.prepare(`UPDATE faceless_projects SET status = 'rendering', error_message = NULL, updated_at = ? WHERE id = ?`).run(
      Date.now(),
      projectId
    );

    const setStage = (stage: string, progress: number) => {
      jobState.stage = stage;
      jobState.progress = progress;
      jobState.updatedAt = Date.now();
    };

    // Execute real production pipeline asynchronously
    (async () => {
      const workDir = path.join('/tmp', `viralmate_faceless_${jobId}`);
      const ttsWavPath = path.join(workDir, 'narration.wav');
      const mixedWavPath = path.join(workDir, 'mixed.wav');

      const mp4Filename = `faceless_${Date.now()}_${crypto.randomBytes(5).toString('hex')}.mp4`;
      const sheetFilename = `sheet_${projectId}_${Date.now()}.jpg`;
      const outputMp4Path = path.join(UPLOADS_DIR, mp4Filename);
      const outputSheetPath = path.join(UPLOADS_DIR, sheetFilename);

      try {
        await fs.promises.mkdir(workDir, { recursive: true });

        let narrationWavPath: string | undefined;
        let finalTiming: {
          duration: number;
          estimated: boolean;
          lines: FacelessTimedLine[];
          words: FacelessWordTiming[];
        };

        if (project.voice_mode === 'ai') {
          setStage('Recording real AI voiceover with Gemini 3.8 TTS...', 12);
          const narrated = await synthesizeFacelessNarration({
            lines,
            voice: (project.voice_id as FacelessVoiceId) || 'Charon',
            lead: 0.4,
            gap: 0.28,
            outro: 0.9,
            outputWavPath: ttsWavPath,
            onStage: setStage,
          });
          narrationWavPath = narrated.wavPath;
          finalTiming = {
            duration: narrated.duration,
            estimated: false,
            lines: narrated.timedLines,
            words: narrated.words,
          };
        } else if (project.voice_mode === 'recording' && project.voice_recording_filename) {
          setStage('Syncing your uploaded voice recording to script cuts...', 25);
          const recPath = resolveConfinedPath(UPLOADS_DIR, project.voice_recording_filename);
          const synced = await processUserRecordingAudio({
            inputPath: recPath,
            lines,
            outputWavPath: ttsWavPath,
            outro: 0.85,
          });
          narrationWavPath = synced.wavPath;
          finalTiming = {
            duration: synced.duration,
            estimated: false,
            lines: synced.timedLines,
            words: synced.words,
          };
        } else {
          setStage('Calculating captions-only pacing timeline...', 25);
          finalTiming = estimateFacelessTiming({
            lines,
            speed: project.speed || 1.0,
            lead: 0.4,
            gap: 0.28,
            outro: 0.9,
          });
        }

        setStage(
          project.music_mode === 'built-in'
            ? 'Mixing style-matched ambient bed & normalizing audio (-14 LUFS)...'
            : 'Normalizing audio stream (-14 LUFS)...',
          48
        );
        await mixNarrationWithMusic({
          narrationWavPath,
          durationSec: finalTiming.duration,
          style: project.style as FacelessStyleId,
          musicMode: project.music_mode,
          outputWavPath: mixedWavPath,
        });

        const renderPayload: FacelessRenderPayload = {
          title: project.title,
          style: project.style as FacelessStyleId,
          duration: finalTiming.duration,
          endHandle: project.end_handle || undefined,
          lines,
          timedLines: finalTiming.lines,
          words: finalTiming.words,
        };

        const rendered = await renderFacelessShortMp4({
          payload: renderPayload,
          mixedAudioWavPath: mixedWavPath,
          outputMp4Path,
          contactSheetPath: outputSheetPath,
          fps: 15,
          onStage: setStage,
        });

        // Automated Audio QA check (ported from selftest.sh volumedetect gate)
        setStage('Running FFmpeg audio loudness & frame QA check...', 97);
        const volumeMetrics = await measureMediaVolumeDb(outputMp4Path).catch(() => ({
          meanVolumeDb: null,
          maxVolumeDb: null,
          audible: false,
        }));
        const expectsAudio = project.voice_mode !== 'captions-only' || project.music_mode === 'built-in';
        if (expectsAudio && !volumeMetrics.audible) {
          throw new Error(
            `Audio QA check failed: rendered clip appears silent (${volumeMetrics.meanVolumeDb ?? 'unknown'} dB). Please retry rendering.`
          );
        }

        // Register rendered MP4 in uploaded_videos so it works directly with Publish Now & Content Calendar
        const videoId = `vid_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
        const safeSlug = project.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 48) || 'faceless-short';

        db.prepare(
          `INSERT INTO uploaded_videos (id, user_id, original_name, stored_filename, mime_type, size_bytes, created_at)
           VALUES (?, ?, ?, ?, 'video/mp4', ?, ?)`
        ).run(videoId, uid, `${safeSlug}.mp4`, mp4Filename, rendered.sizeBytes, Date.now());

        // Remove older contact sheet if replacing
        if (project.contact_sheet_filename) {
          try {
            const oldSheet = resolveConfinedPath(UPLOADS_DIR, project.contact_sheet_filename);
            await fs.promises.unlink(oldSheet).catch(() => {});
          } catch {
            // ignore
          }
        }

        db.prepare(
          `UPDATE faceless_projects
           SET timing_json = ?, video_id = ?, contact_sheet_filename = ?, status = 'ready',
               error_message = NULL, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(JSON.stringify(finalTiming), videoId, sheetFilename, Date.now(), projectId, uid);

        addPublishingLog({
          user_id: uid,
          job_id: null,
          action: 'faceless_render',
          status: 'success',
          http_status: 200,
          message: `Rendered 9:16 Faceless Short "${project.title}" (${project.style}, ${rendered.durationSec.toFixed(1)}s, ${(rendered.sizeBytes / (1024 * 1024)).toFixed(2)} MB, audio ${volumeMetrics.meanVolumeDb !== null ? `${volumeMetrics.meanVolumeDb.toFixed(1)} dB` : 'verified'}).`,
        });

        const mediaToken = signMediaUrlToken(videoId, 6 * 3600);
        const sheetToken = signMediaUrlToken(`sheet_${projectId}`, 6 * 3600);

        jobState.status = 'completed';
        jobState.stage = '9:16 MP4, Audio QA & Contact Sheet ready!';
        jobState.progress = 100;
        jobState.videoId = videoId;
        jobState.previewUrl = `/api/media/stream/${videoId}?exp=${mediaToken.exp}&sig=${mediaToken.sig}`;
        jobState.downloadUrl = `/api/media/stream/${videoId}?exp=${mediaToken.exp}&sig=${mediaToken.sig}&download=1`;
        jobState.contactSheetUrl = `/api/faceless/sheet/${projectId}?exp=${sheetToken.exp}&sig=${sheetToken.sig}`;
        jobState.durationSec = rendered.durationSec;
        jobState.sizeBytes = rendered.sizeBytes;
        jobState.meanVolumeDb = volumeMetrics.meanVolumeDb;
        jobState.audioVerified = volumeMetrics.audible || !expectsAudio;
        jobState.timing = finalTiming;
        jobState.updatedAt = Date.now();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Faceless Short rendering failed.';
        jobState.status = 'failed';
        jobState.stage = 'Render failed';
        jobState.error = message;
        jobState.updatedAt = Date.now();
        db.prepare(
          `UPDATE faceless_projects SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(message.slice(0, 800), Date.now(), projectId, uid);
        await fs.promises.unlink(outputMp4Path).catch(() => {});
        await fs.promises.unlink(outputSheetPath).catch(() => {});
      } finally {
        await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    })();

    res.status(202).json({ jobId, status: 'processing' });
  });

  app.get('/api/faceless/jobs/:jobId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const job = facelessJobs.get(req.params.jobId);
    if (!job || job.userId !== uid) {
      res.status(404).json({ error: 'Render job not found or expired.' });
      return;
    }
    res.json(job);
  });

  app.get('/api/faceless/sheet/:projectId', (req, res) => {
    const projectId = req.params.projectId;
    const exp = Number(req.query.exp);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

    if (!isValidId(projectId) || !verifyMediaUrlToken(`sheet_${projectId}`, exp, sig)) {
      res.status(403).json({ error: 'Invalid or expired QA sheet signature.' });
      return;
    }

    const project = db
      .prepare(`SELECT contact_sheet_filename FROM faceless_projects WHERE id = ?`)
      .get(projectId) as { contact_sheet_filename: string | null } | undefined;
    if (!project?.contact_sheet_filename) {
      res.status(404).json({ error: 'QA contact sheet not found.' });
      return;
    }

    try {
      const fullPath = resolveConfinedPath(UPLOADS_DIR, project.contact_sheet_filename);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'QA contact sheet file missing.' });
        return;
      }
      res.setHeader('Content-Type', 'image/jpeg');
      res.sendFile(fullPath);
    } catch {
      res.status(403).json({ error: 'Invalid sheet path.' });
    }
  });

  app.delete('/api/faceless/projects/:projectId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.user!.uid;
    const projectId = req.params.projectId;
    if (!isValidId(projectId)) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }
    const existing = db
      .prepare(`SELECT * FROM faceless_projects WHERE id = ? AND user_id = ?`)
      .get(projectId, uid) as StoredFacelessProject | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    if (existing.contact_sheet_filename) {
      try {
        fs.promises.unlink(resolveConfinedPath(UPLOADS_DIR, existing.contact_sheet_filename)).catch(() => {});
      } catch {
        // ignore
      }
    }
    if (existing.voice_recording_filename) {
      try {
        fs.promises.unlink(resolveConfinedPath(UPLOADS_DIR, existing.voice_recording_filename)).catch(() => {});
      } catch {
        // ignore
      }
    }

    db.prepare(`DELETE FROM faceless_projects WHERE id = ? AND user_id = ?`).run(projectId, uid);
    res.json({ deleted: true });
  });

  // Start background node-cron publishing & autonomous agent scheduler
  startPublishingScheduler();

  // Mount Vite in dev or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    // HMR is disabled in this environment; serve a clean WebSocket-free /@vite/client shim
    // so Vite CSS injection (updateStyle/removeStyle) and import.meta.hot work with zero WS errors.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VIRALMATE AI server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start VIRALMATE AI server:', err);
  process.exit(1);
});
