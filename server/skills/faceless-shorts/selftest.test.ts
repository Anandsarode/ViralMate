import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFacelessEnvironment, parseVolumeDetectOutput } from './selftest';

test('parseVolumeDetectOutput parses audible FFmpeg volumedetect output accurately', () => {
  const stderr = `
[Parsed_volumedetect_0 @ 0x55] n_samples: 176400
[Parsed_volumedetect_0 @ 0x55] mean_volume: -16.4 dB
[Parsed_volumedetect_0 @ 0x55] max_volume: -1.5 dB
`;
  const parsed = parseVolumeDetectOutput(stderr);
  assert.equal(parsed.meanVolumeDb, -16.4);
  assert.equal(parsed.maxVolumeDb, -1.5);
  assert.equal(parsed.audible, true);
});

test('parseVolumeDetectOutput flags silent clips below -50 dB threshold', () => {
  const stderr = `[Parsed_volumedetect_0 @ 0x55] mean_volume: -91.0 dB\n[Parsed_volumedetect_0 @ 0x55] max_volume: -91.0 dB`;
  const parsed = parseVolumeDetectOutput(stderr);
  assert.equal(parsed.meanVolumeDb, -91.0);
  assert.equal(parsed.audible, false);
});

test('checkFacelessEnvironment detects Node 22+, FFmpeg, Headless Chrome, and writable uploads dir', async () => {
  const report = await checkFacelessEnvironment();
  const byId = new Map(report.checks.map((c) => [c.id, c]));
  assert.equal(byId.get('node')?.ok, true);
  assert.equal(byId.get('ffmpeg')?.ok, true);
  assert.equal(byId.get('chrome')?.ok, true);
  assert.equal(byId.get('storage')?.ok, true);
});
