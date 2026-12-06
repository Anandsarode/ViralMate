import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type VideoEnhancementPreset =
  | 'auto_balanced'
  | 'cinematic_punch'
  | 'bright_clean'
  | 'crisp_voice';

export interface VideoProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  hasAudio: boolean;
  videoCodec: string;
}

export interface EnhancementPresetConfig {
  id: VideoEnhancementPreset;
  label: string;
  summary: string;
  videoFilter: string;
  audioFilter: string;
  crf: number;
}

export const ENHANCEMENT_PRESETS: Record<VideoEnhancementPreset, EnhancementPresetConfig> = {
  auto_balanced: {
    id: 'auto_balanced',
    label: 'Auto Balanced (Reels Ready)',
    summary: 'Balances exposure, adds crisp clarity, and normalizes audio to Instagram -14 LUFS.',
    videoFilter:
      'scale=trunc(iw/2)*2:trunc(ih/2)*2,eq=contrast=1.06:brightness=0.02:saturation=1.10,unsharp=5:5:0.5:5:5:0.0',
    audioFilter: 'highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11',
    crf: 21,
  },
  cinematic_punch: {
    id: 'cinematic_punch',
    label: 'Cinematic Punch',
    summary: 'Deepens contrast and color vibrancy with crisp sharpening and balanced loudness.',
    videoFilter:
      'scale=trunc(iw/2)*2:trunc(ih/2)*2,eq=contrast=1.12:brightness=0.01:saturation=1.16:gamma=0.98,unsharp=5:5:0.7:5:5:0.0',
    audioFilter: 'highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11',
    crf: 20,
  },
  bright_clean: {
    id: 'bright_clean',
    label: 'Bright & Clean',
    summary: 'Lifts dim lighting and shadows while keeping skin tones clean and natural.',
    videoFilter:
      'scale=trunc(iw/2)*2:trunc(ih/2)*2,eq=contrast=1.05:brightness=0.05:saturation=1.07:gamma=1.07,unsharp=3:3:0.4:3:3:0.0',
    audioFilter: 'highpass=f=75,loudnorm=I=-14:TP=-1.5:LRA=11',
    crf: 21,
  },
  crisp_voice: {
    id: 'crisp_voice',
    label: 'Crisp Talking-Head & Voice',
    summary: 'Applies vocal compression, low-rumble filtering, -14 LUFS loudness, and subtle visual polish.',
    videoFilter:
      'scale=trunc(iw/2)*2:trunc(ih/2)*2,eq=contrast=1.05:brightness=0.02:saturation=1.08,unsharp=5:5:0.45:5:5:0.0',
    audioFilter:
      'highpass=f=85,acompressor=threshold=-18dB:ratio=3:attack=5:release=60,loudnorm=I=-14:TP=-1.5:LRA=9',
    crf: 21,
  },
};

export function getEnhancementPresetConfig(preset?: string): EnhancementPresetConfig {
  if (preset && Object.prototype.hasOwnProperty.call(ENHANCEMENT_PRESETS, preset)) {
    return ENHANCEMENT_PRESETS[preset as VideoEnhancementPreset];
  }
  return ENHANCEMENT_PRESETS.auto_balanced;
}

/**
 * Picks an optimal low-bandwidth framerate for Gemini multimodal video inspection
 * so even 2-10 minute HD videos compress cleanly under 10 MB while keeping all scene changes & full audio.
 */
export function selectAiWatchFps(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 2;
  if (durationSec <= 35) return 3;
  if (durationSec <= 90) return 2;
  if (durationSec <= 240) return 1.5;
  return 1;
}

export async function probeVideoMetadata(filePath: string): Promise<VideoProbeInfo> {
  const stat = await fs.promises.stat(filePath);
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration,size:stream=codec_type,codec_name,width,height',
        '-of',
        'json',
        filePath,
      ],
      { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout || '{}') as {
      format?: { duration?: string; size?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;
    };
    const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    return {
      durationSec: Number(parsed.format?.duration) || 0,
      width: Number(videoStream?.width) || 0,
      height: Number(videoStream?.height) || 0,
      sizeBytes: stat.size,
      hasAudio: Boolean(audioStream),
      videoCodec: videoStream?.codec_name || 'unknown',
    };
  } catch {
    return {
      durationSec: 0,
      width: 0,
      height: 0,
      sizeBytes: stat.size,
      hasAudio: true,
      videoCodec: 'unknown',
    };
  }
}

export interface PreparedAiWatchVideo {
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  isTemporary: boolean;
  probe: VideoProbeInfo;
}

const DIRECT_INLINE_MAX_BYTES = 8 * 1024 * 1024; // 8 MB

/**
 * Prepares a fast, lightweight MP4 copy for Gemini multimodal analysis when the source video is large
 * or in a non-MP4 container, preserving full spoken audio and scene coverage while leaving the original untouched.
 */
export async function prepareAiWatchVideo(
  inputPath: string,
  mimeType: string,
  tempDir: string
): Promise<PreparedAiWatchVideo> {
  const probe = await probeVideoMetadata(inputPath);
  const isStandardMp4 = mimeType === 'video/mp4';

  if (isStandardMp4 && probe.sizeBytes <= DIRECT_INLINE_MAX_BYTES) {
    return {
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: probe.sizeBytes,
      isTemporary: false,
      probe,
    };
  }

  fs.mkdirSync(tempDir, { recursive: true });
  const tempPath = path.join(tempDir, `aiwatch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`);
  const targetFps = selectAiWatchFps(probe.durationSec);

  const args = [
    '-y',
    '-i',
    inputPath,
    '-vf',
    `fps=${targetFps},scale='min(480,iw)':'min(480,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '30',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
  ];

  if (probe.hasAudio) {
    args.push('-c:a', 'aac', '-ac', '1', '-ar', '22050', '-b:a', '48k');
  } else {
    args.push('-an');
  }

  args.push(tempPath);

  try {
    await execFileAsync('ffmpeg', args, { timeout: 90_000, maxBuffer: 4 * 1024 * 1024 });
    const stat = await fs.promises.stat(tempPath);
    if (stat.size > 0) {
      return {
        filePath: tempPath,
        mimeType: 'video/mp4',
        sizeBytes: stat.size,
        isTemporary: true,
        probe,
      };
    }
  } catch {
    await fs.promises.unlink(tempPath).catch(() => {});
  }

  return {
    filePath: inputPath,
    mimeType,
    sizeBytes: probe.sizeBytes,
    isTemporary: false,
    probe,
  };
}

/**
 * Runs real FFmpeg visual & audio enhancement on an uploaded Reel video using the selected AI preset,
 * producing an Instagram-ready H.264/AAC MP4 (+faststart, -14 LUFS loudness).
 */
export async function enhanceVideoWithFfmpeg(params: {
  inputPath: string;
  outputPath: string;
  preset?: string;
}): Promise<{
  outputPath: string;
  sizeBytes: number;
  presetUsed: EnhancementPresetConfig;
  probe: VideoProbeInfo;
}> {
  const presetConfig = getEnhancementPresetConfig(params.preset);
  const probe = await probeVideoMetadata(params.inputPath);

  const args = [
    '-y',
    '-i',
    params.inputPath,
    '-vf',
    presetConfig.videoFilter,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    String(presetConfig.crf),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
  ];

  if (probe.hasAudio) {
    args.push('-af', presetConfig.audioFilter, '-c:a', 'aac', '-b:a', '128k', '-ar', '44100');
  } else {
    args.push('-an');
  }

  args.push(params.outputPath);

  try {
    await execFileAsync('ffmpeg', args, { timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
  } catch (err) {
    await fs.promises.unlink(params.outputPath).catch(() => {});
    const message = err instanceof Error ? err.message : 'FFmpeg enhancement failed.';
    throw new Error(`Video enhancement failed: ${message.slice(0, 220)}`);
  }

  const stat = await fs.promises.stat(params.outputPath);
  if (stat.size <= 0) {
    await fs.promises.unlink(params.outputPath).catch(() => {});
    throw new Error('Enhanced video output was empty.');
  }

  return {
    outputPath: params.outputPath,
    sizeBytes: stat.size,
    presetUsed: presetConfig,
    probe,
  };
}
