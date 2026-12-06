import { auth } from './firebase';

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to use this feature.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
  };
}

export function extractFriendlyApiError(rawText: string, status: number, fallbackPrefix = 'Request failed'): string {
  const trimmed = (rawText || '').trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
      let msg =
        typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : typeof parsed.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : '';
      if (msg) {
        const innerJsonIdx = msg.indexOf('{');
        if (innerJsonIdx !== -1) {
          try {
            const inner = JSON.parse(msg.slice(innerJsonIdx)) as { error?: { message?: string } };
            if (inner.error?.message) {
              msg = inner.error.message.trim();
            }
          } catch {
            // Keep outer message
          }
        }
        return msg;
      }
    } catch {
      // Not JSON — check for proxy HTML error pages (e.g. Cloud Run 413 / 502 / 504)
    }

    if (/<html|<!doctype|<body|<head/i.test(trimmed)) {
      if (status === 413) {
        return 'The uploaded video chunk was rejected as too large by the server proxy. Please try again with a smaller file (under 250 MB).';
      }
      if (status === 502 || status === 503 || status === 504) {
        return 'The server took too long to process this request. Please retry in a moment.';
      }
      const titleMatch = trimmed.match(/<title[^>]*>([^<]+)<\/title>/i);
      if (titleMatch?.[1]?.trim()) {
        return `${fallbackPrefix}: ${titleMatch[1].trim()}`;
      }
      return `${fallbackPrefix} (HTTP ${status})`;
    }

    return trimmed.slice(0, 300);
  }
  return `${fallbackPrefix} (HTTP ${status})`;
}

export async function apiJson<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    requireAuth?: boolean;
  } = {}
): Promise<T> {
  const { method = 'GET', body, requireAuth = true } = options;
  const headers: Record<string, string> = {};

  if (requireAuth) {
    Object.assign(headers, await getAuthHeaders());
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(extractFriendlyApiError(text, res.status, 'Request failed'));
  }

  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    return {} as T;
  }
}

export async function apiUpload<T>(url: string, formData: FormData): Promise<T> {
  const headers = await getAuthHeaders();
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: formData,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(extractFriendlyApiError(text, res.status, 'Upload failed'));
  }
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    return {} as T;
  }
}

export interface VideoUploadProgress {
  phase: 'uploading' | 'analyzing';
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  stage?: string;
}

export interface VideoJobPollResponse<TAnalysis = unknown> {
  jobId: string;
  type: 'analyze' | 'enhance';
  videoId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'processing' | 'completed' | 'failed';
  stage: string;
  progress: number;
  analysis?: TAnalysis;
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
}

export async function pollVideoJob<TAnalysis = unknown>(
  jobId: string,
  onUpdate?: (job: VideoJobPollResponse<TAnalysis>) => void,
  timeoutMs = 240_000
): Promise<VideoJobPollResponse<TAnalysis>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = await apiJson<VideoJobPollResponse<TAnalysis>>(`/api/videos/jobs/${encodeURIComponent(jobId)}`);
    onUpdate?.(job);
    if (job.status === 'completed') {
      return job;
    }
    if (job.status === 'failed') {
      throw new Error(job.error || 'Video processing job failed.');
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('Video processing timed out. Please try again with a shorter or compressed clip.');
}

export async function apiChunkedVideoAnalyze<TAnalysis>(
  file: File,
  metadata: {
    title: string;
    category: string;
    language: string;
    customInstructions: string;
  },
  onProgress?: (progress: VideoUploadProgress) => void
): Promise<{
  videoId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  analysis: TAnalysis;
}> {
  const initRes = await apiJson<{
    uploadId: string;
    chunkSize: number;
    maxBytes: number;
    mimeType: string;
  }>('/api/videos/upload/init', {
    method: 'POST',
    body: {
      originalName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    },
  });

  const { uploadId, chunkSize } = initRes;
  const totalBytes = file.size;
  let offset = 0;
  let chunkIndex = 0;
  let uploadFinalized = false;

  onProgress?.({
    phase: 'uploading',
    percent: 0,
    uploadedBytes: 0,
    totalBytes,
    stage: 'Uploading video in secure 4 MB chunks...',
  });

  try {
    while (offset < totalBytes) {
      const end = Math.min(offset + chunkSize, totalBytes);
      const blobSlice = file.slice(offset, end);

      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const authHeaders = await getAuthHeaders();
          const chunkRes = await fetch(`/api/videos/upload/${encodeURIComponent(uploadId)}/chunk`, {
            method: 'POST',
            headers: {
              ...authHeaders,
              'Content-Type': 'application/octet-stream',
              'X-Chunk-Index': String(chunkIndex),
            },
            body: blobSlice,
          });
          const chunkText = await chunkRes.text();
          if (!chunkRes.ok) {
            throw new Error(extractFriendlyApiError(chunkText, chunkRes.status, 'Chunk upload failed'));
          }
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error('Chunk upload failed.');
          // Only retry network/5xx errors on the same chunk index if server did not advance
          if (attempt === 0 && /Failed to fetch|network|502|503|504/i.test(lastErr.message)) {
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          throw lastErr;
        }
      }
      if (lastErr) throw lastErr;

      offset = end;
      chunkIndex += 1;
      onProgress?.({
        phase: 'uploading',
        percent: Math.min(100, Math.round((offset / totalBytes) * 100)),
        uploadedBytes: offset,
        totalBytes,
        stage: 'Uploading video in secure 4 MB chunks...',
      });
    }

    onProgress?.({
      phase: 'analyzing',
      percent: 10,
      uploadedBytes: totalBytes,
      totalBytes,
      stage: 'Preparing video stream for AI visual & audio inspection...',
    });

    const completeRes = await apiJson<{
      jobId?: string;
      videoId: string;
      originalName: string;
      mimeType: string;
      sizeBytes: number;
      analysis?: TAnalysis;
      stage?: string;
      progress?: number;
    }>(`/api/videos/upload/${encodeURIComponent(uploadId)}/complete`, {
      method: 'POST',
      body: metadata,
    });

    uploadFinalized = true;

    if (completeRes.analysis) {
      return {
        videoId: completeRes.videoId,
        originalName: completeRes.originalName,
        mimeType: completeRes.mimeType,
        sizeBytes: completeRes.sizeBytes,
        analysis: completeRes.analysis,
      };
    }

    if (!completeRes.jobId) {
      throw new Error('Server did not return a video analysis job ID.');
    }

    const completedJob = await pollVideoJob<TAnalysis>(completeRes.jobId, (job) => {
      onProgress?.({
        phase: 'analyzing',
        percent: Math.max(10, job.progress || 20),
        uploadedBytes: totalBytes,
        totalBytes,
        stage: job.stage,
      });
    });

    if (!completedJob.analysis) {
      throw new Error('Video analysis finished without returning metadata.');
    }

    return {
      videoId: completedJob.videoId,
      originalName: completedJob.originalName,
      mimeType: completedJob.mimeType,
      sizeBytes: completedJob.sizeBytes,
      analysis: completedJob.analysis,
    };
  } catch (err) {
    if (!uploadFinalized) {
      // Best-effort cleanup of incomplete upload session
      apiJson(`/api/videos/upload/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }).catch(() => {
        // Ignore abort errors
      });
    }
    throw err;
  }
}
