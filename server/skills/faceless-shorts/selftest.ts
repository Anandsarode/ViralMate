import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FacelessScriptLine, FacelessStyleId } from '../../../shared/facelessCanvasEngine';
import { UPLOADS_DIR } from '../../lib/db';
import { isGeminiConfigured } from '../../lib/gemini';
import { findHeadlessChromeBinary, renderFacelessShortMp4 } from './renderer';
import { estimateFacelessTiming, FACELESS_STYLES } from './timing';
import { mixNarrationWithMusic } from './voice';

const execFileAsync = promisify(execFile);

export interface FacelessEnvCheckItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface FacelessEnvReport {
  allSet: boolean;
  checkedAt: string;
  checks: FacelessEnvCheckItem[];
}

export interface VolumeDetectMetrics {
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  audible: boolean;
}

/**
 * Pure parser for FFmpeg `-af volumedetect` stderr output (ported from selftest.sh).
 * Audio is considered audible when mean_volume > -50 dB.
 */
export function parseVolumeDetectOutput(stderr: string): VolumeDetectMetrics {
  const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
  const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
  const meanVolumeDb = meanMatch ? Number(meanMatch[1]) : null;
  const maxVolumeDb = maxMatch ? Number(maxMatch[1]) : null;
  const audible = meanVolumeDb !== null && Number.isFinite(meanVolumeDb) && meanVolumeDb > -50;
  return { meanVolumeDb, maxVolumeDb, audible };
}

/**
 * Runs real FFmpeg `volumedetect` on an MP4/WAV file to verify audio is present and not silent.
 */
export async function measureMediaVolumeDb(mediaPath: string): Promise<VolumeDetectMetrics> {
  const { stderr } = await execFileAsync(
    'ffmpeg',
    ['-v', 'info', '-i', mediaPath, '-af', 'volumedetect', '-vn', '-f', 'null', '-'],
    { timeout: 25_000, maxBuffer: 4 * 1024 * 1024 }
  );
  return parseVolumeDetectOutput(stderr || '');
}

/**
 * Faithful Node/web port of setup.sh:
 * Verifies Node.js 22+, FFmpeg + FFprobe, Headless Chrome binary, uploads directory, and Gemini API readiness.
 */
export async function checkFacelessEnvironment(): Promise<FacelessEnvReport> {
  const checks: FacelessEnvCheckItem[] = [];

  // 1. Node.js 22+
  const majorNode = Number(process.versions.node.split('.')[0] || 0);
  checks.push({
    id: 'node',
    label: 'Node.js Runtime (22+)',
    ok: majorNode >= 22,
    detail: majorNode >= 22 ? `v${process.versions.node} ready` : `Found v${process.versions.node}; Node 22+ required`,
  });

  // 2. FFmpeg + FFprobe
  try {
    const [ffOut, fpOut] = await Promise.all([
      execFileAsync('ffmpeg', ['-version'], { timeout: 5000 }),
      execFileAsync('ffprobe', ['-version'], { timeout: 5000 }),
    ]);
    const ffLine = (ffOut.stdout || '').split('\n')[0]?.trim() || 'ffmpeg ok';
    const hasProbe = Boolean((fpOut.stdout || '').trim());
    checks.push({
      id: 'ffmpeg',
      label: 'FFmpeg & FFprobe Encoder',
      ok: hasProbe,
      detail: ffLine.slice(0, 80),
    });
  } catch (err) {
    checks.push({
      id: 'ffmpeg',
      label: 'FFmpeg & FFprobe Encoder',
      ok: false,
      detail: err instanceof Error ? err.message : 'ffmpeg/ffprobe missing',
    });
  }

  // 3. Headless Chrome / Chromium binary
  try {
    const chromePath = findHeadlessChromeBinary();
    checks.push({
      id: 'chrome',
      label: 'Headless Chrome Frame Engine',
      ok: true,
      detail: path.basename(chromePath),
    });
  } catch (err) {
    checks.push({
      id: 'chrome',
      label: 'Headless Chrome Frame Engine',
      ok: false,
      detail: err instanceof Error ? err.message : 'Headless Chrome missing',
    });
  }

  // 4. Uploads storage writable
  let uploadsOk = false;
  let uploadsDetail = 'Uploads directory unavailable';
  try {
    await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });
    await fs.promises.access(UPLOADS_DIR, fs.constants.W_OK);
    uploadsOk = true;
    uploadsDetail = 'Media storage writable';
  } catch (err) {
    uploadsDetail = err instanceof Error ? err.message : 'Storage not writable';
  }
  checks.push({
    id: 'storage',
    label: 'Video & Contact Sheet Storage',
    ok: uploadsOk,
    detail: uploadsDetail,
  });

  // 5. Gemini API (Scriptwriter + TTS)
  const geminiReady = isGeminiConfigured();
  checks.push({
    id: 'gemini',
    label: 'AI Script & Voiceover Engine',
    ok: geminiReady,
    detail: geminiReady ? 'API key configured on server' : 'Missing GEMINI_API_KEY in server secrets',
  });

  return {
    allSet: checks.every((c) => c.ok),
    checkedAt: new Date().toISOString(),
    checks,
  };
}

export interface StyleSelftestResult {
  style: FacelessStyleId;
  styleName: string;
  ok: boolean;
  durationMs: number;
  mp4Bytes: number;
  contactSheetBytes: number;
  framesRendered: number;
  meanVolumeDb: number | null;
  width: number;
  height: number;
  error?: string;
}

export interface FacelessSelftestReport {
  passed: boolean;
  checkedAt: string;
  totalDurationMs: number;
  passedCount: number;
  totalCount: number;
  results: StyleSelftestResult[];
}

const SELFTEST_LINES: FacelessScriptLine[] = [
  {
    text: 'Pipeline audio and frame verification check.',
    caps: 'Pipeline *AUDIO | and *FRAME check',
    gap: 0.15,
    motif: 'xray_body',
    badgeText: 'QA CHECK',
  },
];

/**
 * Faithful Node/web port of selftest.sh:
 * Verifies every requested style end-to-end (timing -> music bed -> Chrome frame capture ->
 * H.264/AAC 9:16 MP4 -> 4x3 QA contact sheet -> FFmpeg volumedetect > -50 dB) and cleans up temp files.
 */
export async function runFacelessPipelineSelftest(
  requestedStyles?: FacelessStyleId[]
): Promise<FacelessSelftestReport> {
  const startedAll = Date.now();
  const validSet = new Set(FACELESS_STYLES.map((s) => s.id));
  const styles: FacelessStyleId[] =
    requestedStyles && requestedStyles.length > 0
      ? requestedStyles.filter((s) => validSet.has(s))
      : FACELESS_STYLES.map((s) => s.id);

  const tmpRoot = path.join(os.tmpdir(), `viralmate_selftest_${Date.now()}`);
  await fs.promises.mkdir(tmpRoot, { recursive: true });

  const results: StyleSelftestResult[] = [];

  try {
    for (const style of styles) {
      const styleMeta = FACELESS_STYLES.find((s) => s.id === style)!;
      const t0 = Date.now();
      const styleDir = path.join(tmpRoot, style);
      const mixWav = path.join(styleDir, 'mix.wav');
      const outMp4 = path.join(styleDir, 'selftest.mp4');
      const outSheet = path.join(styleDir, 'sheet.jpg');

      try {
        await fs.promises.mkdir(styleDir, { recursive: true });
        const timing = estimateFacelessTiming({
          lines: SELFTEST_LINES,
          speed: 1.15,
          lead: 0.15,
          gap: 0.15,
          outro: 0.25,
        });

        await mixNarrationWithMusic({
          durationSec: timing.duration,
          style,
          musicMode: 'built-in',
          outputWavPath: mixWav,
        });

        const rendered = await renderFacelessShortMp4({
          payload: {
            title: `${styleMeta.name} QA`,
            style,
            duration: timing.duration,
            lines: SELFTEST_LINES,
            timedLines: timing.lines,
            words: timing.words,
          },
          mixedAudioWavPath: mixWav,
          outputMp4Path: outMp4,
          contactSheetPath: outSheet,
          fps: 10,
        });

        const sheetStat = await fs.promises.stat(outSheet);
        const volume = await measureMediaVolumeDb(outMp4);
        const ok =
          rendered.sizeBytes > 8_000 &&
          sheetStat.size > 5_000 &&
          rendered.width === 720 &&
          rendered.height === 1280 &&
          volume.audible;

        results.push({
          style,
          styleName: styleMeta.name,
          ok,
          durationMs: Date.now() - t0,
          mp4Bytes: rendered.sizeBytes,
          contactSheetBytes: sheetStat.size,
          framesRendered: rendered.framesRendered,
          meanVolumeDb: volume.meanVolumeDb,
          width: rendered.width,
          height: rendered.height,
          error: ok
            ? undefined
            : !volume.audible
              ? `Clip audio below -50 dB threshold (${volume.meanVolumeDb ?? 'unknown'} dB)`
              : 'Output MP4 or QA sheet below expected size',
        });
      } catch (err) {
        results.push({
          style,
          styleName: styleMeta.name,
          ok: false,
          durationMs: Date.now() - t0,
          mp4Bytes: 0,
          contactSheetBytes: 0,
          framesRendered: 0,
          meanVolumeDb: null,
          width: 0,
          height: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        await fs.promises.rm(styleDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  } finally {
    await fs.promises.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  const passedCount = results.filter((r) => r.ok).length;
  return {
    passed: results.length > 0 && passedCount === results.length,
    checkedAt: new Date().toISOString(),
    totalDurationMs: Date.now() - startedAll,
    passedCount,
    totalCount: results.length,
    results,
  };
}
