import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  enhanceVideoWithFfmpeg,
  getEnhancementPresetConfig,
  prepareAiWatchVideo,
  probeVideoMetadata,
  selectAiWatchFps,
} from './videoProcessor';
import { normalizeVideoAnalysisResult } from './gemini';

const execFileAsync = promisify(execFile);

test('selectAiWatchFps scales framerate cleanly by clip duration', () => {
  assert.equal(selectAiWatchFps(15), 3);
  assert.equal(selectAiWatchFps(60), 2);
  assert.equal(selectAiWatchFps(120), 1.5);
  assert.equal(selectAiWatchFps(400), 1);
  assert.equal(selectAiWatchFps(0), 2);
});

test('getEnhancementPresetConfig resolves valid presets and falls back safely', () => {
  assert.equal(getEnhancementPresetConfig('cinematic_punch').id, 'cinematic_punch');
  assert.equal(getEnhancementPresetConfig('crisp_voice').id, 'crisp_voice');
  assert.equal(getEnhancementPresetConfig('unknown_preset').id, 'auto_balanced');
  assert.equal(getEnhancementPresetConfig(undefined).id, 'auto_balanced');
});

test('normalizeVideoAnalysisResult safely fills missing fields and normalizes hashtags', () => {
  const result = normalizeVideoAnalysisResult(
    {
      reelTitle: 'How to Fix Slow Reels Uploads',
      openingHook: 'Stop letting 70 MB videos time out on upload.',
      description: 'Use compact AI inspection streams while keeping your HD master intact.',
      hashtags: ['reelsgrowth', '#InstagramTips', 'reelsgrowth'],
      videoEnhancementPlan: {
        overallQualityScore: 140,
        hookStrengthScore: -10,
        visualEnhancements: ['Lift exposure slightly in shadows'],
        audioEnhancements: ['Normalize voice to -14 LUFS'],
        pacingAndRetentionFixes: ['Trim 1.5s silence at the start'],
        recommendedPreset: 'invalid_preset' as unknown as 'auto_balanced',
        presetReason: 'Balanced output',
      },
    },
    'Tech & AI Tools',
    'English'
  );

  assert.equal(result.caption, result.description);
  assert.deepEqual(result.hashtags, ['#reelsgrowth', '#InstagramTips']);
  assert.equal(result.videoEnhancementPlan.overallQualityScore, 100);
  assert.equal(result.videoEnhancementPlan.hookStrengthScore, 0);
  assert.equal(result.videoEnhancementPlan.recommendedPreset, 'auto_balanced');
  assert.equal(result.contentCategory, 'Tech & AI Tools');
});

test('probeVideoMetadata, prepareAiWatchVideo, and enhanceVideoWithFfmpeg process a real MP4 clip', async () => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vm-vidtest-'));
  const sampleMp4 = path.join(tmpDir, 'sample.mp4');
  const enhancedMp4 = path.join(tmpDir, 'sample_enhanced.mp4');

  try {
    await execFileAsync('ffmpeg', [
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
      sampleMp4,
    ]);

    const probe = await probeVideoMetadata(sampleMp4);
    assert.ok(probe.durationSec >= 1.8 && probe.durationSec <= 2.5);
    assert.equal(probe.width, 360);
    assert.equal(probe.height, 640);
    assert.equal(probe.hasAudio, true);

    const prepared = await prepareAiWatchVideo(sampleMp4, 'video/mp4', tmpDir);
    assert.equal(prepared.filePath, sampleMp4);
    assert.equal(prepared.isTemporary, false);

    const enhanced = await enhanceVideoWithFfmpeg({
      inputPath: sampleMp4,
      outputPath: enhancedMp4,
      preset: 'crisp_voice',
    });
    assert.ok(enhanced.sizeBytes > 1000);
    assert.equal(enhanced.presetUsed.id, 'crisp_voice');
    assert.equal(fs.existsSync(enhancedMp4), true);
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});
