import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveConfinedPath } from './security';

export const MAX_VIDEO_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB
export const RECOMMENDED_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB (well below Cloud Run's 32 MiB limit)
export const MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per chunk request
const SESSION_TTL_MS = 30 * 60 * 1000;

export const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/3gpp',
  'video/mpeg',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/x-m4v',
  '.3gp': 'video/3gpp',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
};

export interface ChunkUploadSession {
  uploadId: string;
  userId: string;
  originalName: string;
  storedFilename: string;
  filePath: string;
  mimeType: string;
  expectedBytes: number;
  receivedBytes: number;
  nextChunkIndex: number;
  createdAt: number;
  updatedAt: number;
}

const sessions = new Map<string, ChunkUploadSession>();

export function normalizeVideoMimeType(mimeType: string | undefined, originalName: string): string {
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_VIDEO_MIMES.has(cleanMime)) {
    return cleanMime;
  }
  const ext = path.extname(originalName || '').toLowerCase();
  return EXT_TO_MIME[ext] || '';
}

function cleanupExpiredSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.updatedAt > SESSION_TTL_MS) {
      sessions.delete(id);
      fs.promises.unlink(session.filePath).catch(() => {
        // Ignore cleanup failure
      });
    }
  }
}

export function initChunkUpload(params: {
  userId: string;
  originalName: string;
  mimeType?: string;
  sizeBytes: number;
  uploadsDir: string;
}): { uploadId: string; chunkSize: number; maxBytes: number; mimeType: string } {
  cleanupExpiredSessions();

  const originalName = (params.originalName || 'reel.mp4').trim().slice(0, 255);
  const resolvedMime = normalizeVideoMimeType(params.mimeType, originalName);
  if (!resolvedMime) {
    throw new Error('Unsupported video format. Upload MP4, MOV (QuickTime), WebM, M4V, or 3GP video files.');
  }

  const sizeBytes = Number(params.sizeBytes);
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error('Video file appears to be empty.');
  }
  if (sizeBytes > MAX_VIDEO_UPLOAD_BYTES) {
    throw new Error(
      `Video file exceeds the ${Math.round(MAX_VIDEO_UPLOAD_BYTES / (1024 * 1024))} MB maximum upload limit.`
    );
  }

  const rawExt = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const safeExt = Object.prototype.hasOwnProperty.call(EXT_TO_MIME, rawExt) ? rawExt : '.mp4';
  const uploadId = `upl_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const storedFilename = `vid_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`;
  const filePath = resolveConfinedPath(params.uploadsDir, storedFilename);

  fs.mkdirSync(params.uploadsDir, { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(0));

  const now = Date.now();
  sessions.set(uploadId, {
    uploadId,
    userId: params.userId,
    originalName,
    storedFilename,
    filePath,
    mimeType: resolvedMime,
    expectedBytes: sizeBytes,
    receivedBytes: 0,
    nextChunkIndex: 0,
    createdAt: now,
    updatedAt: now,
  });

  return {
    uploadId,
    chunkSize: RECOMMENDED_CHUNK_BYTES,
    maxBytes: MAX_VIDEO_UPLOAD_BYTES,
    mimeType: resolvedMime,
  };
}

export async function appendChunk(params: {
  uploadId: string;
  userId: string;
  chunkIndex: number;
  data: Buffer;
}): Promise<{ receivedBytes: number; expectedBytes: number; progress: number }> {
  const session = sessions.get(params.uploadId);
  if (!session || session.userId !== params.userId) {
    throw new Error('Upload session not found or expired. Please try uploading again.');
  }
  if (!Number.isInteger(params.chunkIndex) || params.chunkIndex !== session.nextChunkIndex) {
    throw new Error(
      `Unexpected chunk order (received #${params.chunkIndex}, expected #${session.nextChunkIndex}).`
    );
  }
  if (!Buffer.isBuffer(params.data) || params.data.length === 0) {
    throw new Error('Received empty upload chunk.');
  }
  if (params.data.length > MAX_CHUNK_BYTES) {
    throw new Error('Single upload chunk exceeds server limit.');
  }
  if (session.receivedBytes + params.data.length > session.expectedBytes) {
    throw new Error('Uploaded bytes exceed declared file size.');
  }

  await fs.promises.appendFile(session.filePath, params.data);
  session.receivedBytes += params.data.length;
  session.nextChunkIndex += 1;
  session.updatedAt = Date.now();

  const progress = Math.min(100, Math.round((session.receivedBytes / session.expectedBytes) * 100));
  return {
    receivedBytes: session.receivedBytes,
    expectedBytes: session.expectedBytes,
    progress,
  };
}

export async function finalizeChunkUpload(params: {
  uploadId: string;
  userId: string;
}): Promise<{
  originalName: string;
  storedFilename: string;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
}> {
  const session = sessions.get(params.uploadId);
  if (!session || session.userId !== params.userId) {
    throw new Error('Upload session not found or expired. Please try uploading again.');
  }
  if (session.receivedBytes !== session.expectedBytes) {
    throw new Error(
      `Upload incomplete (${session.receivedBytes} of ${session.expectedBytes} bytes received).`
    );
  }

  const stat = await fs.promises.stat(session.filePath);
  if (stat.size !== session.expectedBytes) {
    throw new Error('Assembled video file size did not match uploaded size. Please retry.');
  }

  sessions.delete(params.uploadId);
  return {
    originalName: session.originalName,
    storedFilename: session.storedFilename,
    filePath: session.filePath,
    mimeType: session.mimeType,
    sizeBytes: session.expectedBytes,
  };
}

export async function abortChunkUpload(params: { uploadId: string; userId: string }): Promise<void> {
  const session = sessions.get(params.uploadId);
  if (!session || session.userId !== params.userId) return;
  sessions.delete(params.uploadId);
  await fs.promises.unlink(session.filePath).catch(() => {
    // Ignore cleanup failure
  });
}
