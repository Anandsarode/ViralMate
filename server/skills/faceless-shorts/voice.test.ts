import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWavPcm, normalizePcm, parseWavPcm, trimSilencePcm } from './voice';

test('encodeWavPcm and parseWavPcm round-trip mono 24kHz PCM accurately', () => {
  const input = new Int16Array([0, 1200, -4500, 18000, -22000, 400]);
  const wavBuf = encodeWavPcm(input, 24000);
  assert.equal(wavBuf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wavBuf.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wavBuf.length, 44 + input.length * 2);

  const parsed = parseWavPcm(wavBuf);
  assert.equal(parsed.sampleRate, 24000);
  assert.equal(parsed.channels, 1);
  assert.equal(parsed.samples.length, input.length);
  for (let i = 0; i < input.length; i++) {
    assert.equal(parsed.samples[i], input[i]);
  }
});

test('trimSilencePcm removes leading and trailing dead air while keeping speech intact', () => {
  const sr = 1000; // 1000 Hz for compact test array
  const samples = new Int16Array(1000); // 1 second
  for (let i = 300; i < 650; i++) {
    samples[i] = Math.round(Math.sin(i * 0.2) * 14000);
  }
  const trimmed = trimSilencePcm(samples, sr, 0.01, 0.04);
  assert.ok(trimmed.length < samples.length);
  assert.ok(trimmed.length >= 350 && trimmed.length <= 440);
});

test('normalizePcm scales quiet speech to target peak ratio without clipping', () => {
  const samples = new Int16Array([0, 1000, -2000, 500]);
  const norm = normalizePcm(samples, 0.85);
  const maxAbs = Math.max(...Array.from(norm).map((v) => Math.abs(v)));
  assert.ok(maxAbs >= 27000 && maxAbs <= 29000);
});
