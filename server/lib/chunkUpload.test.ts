import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  abortChunkUpload,
  appendChunk,
  finalizeChunkUpload,
  initChunkUpload,
  MAX_VIDEO_UPLOAD_BYTES,
  normalizeVideoMimeType,
} from './chunkUpload';

test('normalizeVideoMimeType handles explicit MIME and mobile empty MIME fallback by extension', () => {
  assert.equal(normalizeVideoMimeType('video/mp4; codecs="avc1"', 'clip.mp4'), 'video/mp4');
  assert.equal(normalizeVideoMimeType('', 'sauteli_beti.MP4'), 'video/mp4');
  assert.equal(normalizeVideoMimeType('application/octet-stream', 'reel.mov'), 'video/quicktime');
  assert.equal(normalizeVideoMimeType('image/png', 'photo.png'), '');
});

test('chunked upload assembles multi-chunk binary video faithfully and enforces user ownership', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'viralmate-chunk-test-'));
  try {
    const part1 = Buffer.from('00000018ftypmp42-first-chunk-');
    const part2 = Buffer.from('second-chunk-payload-999999');
    const full = Buffer.concat([part1, part2]);

    const { uploadId, mimeType } = initChunkUpload({
      userId: 'user_alpha',
      originalName: 'sauteli_beti.mp4',
      mimeType: '',
      sizeBytes: full.length,
      uploadsDir: tmpDir,
    });
    assert.equal(mimeType, 'video/mp4');

    // Different user must be rejected
    await assert.rejects(
      () => appendChunk({ uploadId, userId: 'user_attacker', chunkIndex: 0, data: part1 }),
      /not found or expired/i
    );

    // Out-of-order chunk must be rejected
    await assert.rejects(
      () => appendChunk({ uploadId, userId: 'user_alpha', chunkIndex: 1, data: part2 }),
      /Unexpected chunk order/i
    );

    const r1 = await appendChunk({ uploadId, userId: 'user_alpha', chunkIndex: 0, data: part1 });
    assert.equal(r1.receivedBytes, part1.length);

    const r2 = await appendChunk({ uploadId, userId: 'user_alpha', chunkIndex: 1, data: part2 });
    assert.equal(r2.receivedBytes, full.length);
    assert.equal(r2.progress, 100);

    const finalized = await finalizeChunkUpload({ uploadId, userId: 'user_alpha' });
    assert.equal(finalized.sizeBytes, full.length);
    const written = fs.readFileSync(finalized.filePath);
    assert.deepEqual(written, full);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('chunked upload enforces max file size and cleans up aborted partial files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'viralmate-chunk-abort-'));
  try {
    assert.throws(
      () =>
        initChunkUpload({
          userId: 'user_alpha',
          originalName: 'huge.mp4',
          mimeType: 'video/mp4',
          sizeBytes: MAX_VIDEO_UPLOAD_BYTES + 1,
          uploadsDir: tmpDir,
        }),
      /maximum upload limit/i
    );

    const { uploadId } = initChunkUpload({
      userId: 'user_alpha',
      originalName: 'cancel_me.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 100,
      uploadsDir: tmpDir,
    });
    await appendChunk({ uploadId, userId: 'user_alpha', chunkIndex: 0, data: Buffer.alloc(20, 1) });
    assert.equal(fs.readdirSync(tmpDir).length, 1);

    await abortChunkUpload({ uploadId, userId: 'user_alpha' });
    assert.equal(fs.readdirSync(tmpDir).length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
