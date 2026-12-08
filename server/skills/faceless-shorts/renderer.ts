import { spawn, type ChildProcess } from 'node:child_process';
import esbuild from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { FacelessRenderPayload } from '../../../shared/facelessCanvasEngine';

let cachedEngineBundle: string | null = null;

function getBundledCanvasEngine(): string {
  if (cachedEngineBundle) return cachedEngineBundle;
  const entryPoint = path.resolve(process.cwd(), 'shared/facelessCanvasEngine.ts');
  const result = esbuild.buildSync({
    entryPoints: [entryPoint],
    bundle: true,
    format: 'iife',
    globalName: '__FacelessEngine',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    write: false,
  });
  const out = result.outputFiles?.[0]?.text;
  if (!out) {
    throw new Error('Failed to bundle Faceless Shorts canvas engine for headless Chrome rendering.');
  }
  cachedEngineBundle = out;
  return out;
}

export function findHeadlessChromeBinary(): string {
  const candidates = [
    process.env.CHROME_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  // Also scan /ms-playwright for chromium/chrome-headless-shell builds
  if (fs.existsSync('/ms-playwright')) {
    const entries = fs.readdirSync('/ms-playwright');
    for (const entry of entries) {
      const subCandidates = [
        path.join('/ms-playwright', entry, 'chrome-headless-shell'),
        path.join('/ms-playwright', entry, 'chrome-linux', 'headless_shell'),
        path.join('/ms-playwright', entry, 'chrome-linux', 'chrome'),
      ];
      for (const p of subCandidates) {
        if (fs.existsSync(p)) return p;
      }
    }
  }

  throw new Error('Headless Chromium binary not found on server for Faceless Shorts MP4 rendering.');
}

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (val: unknown) => void; reject: (err: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
        };
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(new Error(msg.error.message || 'CDP command error'));
            } else {
              entry.resolve(msg.result);
            }
          }
        }
      } catch {
        // Ignore non-JSON CDP events
      }
    });
    ws.addEventListener('close', () => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error('CDP WebSocket closed unexpectedly'));
      }
      this.pending.clear();
    });
  }

  static connect(wsUrl: string, timeoutMs = 15_000): Promise<CdpSession> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error('Timed out connecting to Headless Chrome DevTools WebSocket.'));
      }, timeoutMs);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new CdpSession(ws));
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('Failed to connect to Headless Chrome DevTools WebSocket.'));
      });
    });
  }

  send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command ${method} timed out`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as T);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }

  async evaluateString(expression: string): Promise<string> {
    const res = await this.send<{
      result?: { value?: unknown };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: false,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Stage JS evaluation error'
      );
    }
    return String(res.result?.value ?? '');
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function buildStageHtml(payload: FacelessRenderPayload, engineBundleJs: string): string {
  const safeJson = JSON.stringify(payload).replace(/<\//g, '<\\/');
  const safeBundle = engineBundleJs.replace(/<\//g, '<\\/');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 540px; height: 960px; overflow: hidden; background: #000; }
    canvas { display: block; }
  </style>
</head>
<body>
  <canvas id="stage" width="540" height="960"></canvas>
  <canvas id="sheet" width="1080" height="1440" style="display:none;"></canvas>
  <script>${safeBundle}</script>
  <script>
    const PAYLOAD = ${safeJson};
    const stageCanvas = document.getElementById('stage');
    const stageCtx = stageCanvas.getContext('2d');
    const sheetCanvas = document.getElementById('sheet');
    const sheetCtx = sheetCanvas.getContext('2d');
    const renderFrame = window.__FacelessEngine.renderFacelessFrame;

    window.__renderFrameJpegB64 = function(t) {
      renderFrame(stageCtx, 540, 960, PAYLOAD, t, { showTimestamp: false });
      const dataUrl = stageCanvas.toDataURL('image/jpeg', 0.88);
      return dataUrl.slice(dataUrl.indexOf(',') + 1);
    };

    window.__renderContactSheetJpegB64 = function() {
      const cols = 4;
      const rows = 3;
      const cellW = 270;
      const cellH = 480;
      sheetCtx.fillStyle = '#090D16';
      sheetCtx.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height);

      const dur = Math.max(1, PAYLOAD.duration || 10);
      const totalCells = cols * rows;
      for (let i = 0; i < totalCells; i++) {
        const frac = totalCells > 1 ? i / (totalCells - 1) : 0;
        const ts = Math.max(0.08, Math.min(dur - 0.08, 0.12 + frac * Math.max(0.2, dur - 0.24)));
        renderFrame(stageCtx, 540, 960, PAYLOAD, ts, { showTimestamp: true });
        const col = i % cols;
        const row = Math.floor(i / cols);
        sheetCtx.drawImage(stageCanvas, col * cellW, row * cellH, cellW, cellH);
        sheetCtx.strokeStyle = 'rgba(255,255,255,0.22)';
        sheetCtx.lineWidth = 2;
        sheetCtx.strokeRect(col * cellW + 1, row * cellH + 1, cellW - 2, cellH - 2);
      }
      const dataUrl = sheetCanvas.toDataURL('image/jpeg', 0.86);
      return dataUrl.slice(dataUrl.indexOf(',') + 1);
    };

    window.__facelessReady = true;
  </script>
</body>
</html>`;
}

async function launchChromeWithCdp(): Promise<{ proc: ChildProcess; cdpPort: number }> {
  const chromeBin = findHeadlessChromeBinary();
  const proc = spawn(
    chromeBin,
    [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--remote-debugging-port=0',
      '--window-size=540,960',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const cdpPort = await new Promise<number>((resolve, reject) => {
    let stderrAcc = '';
    const timer = setTimeout(() => {
      reject(new Error(`Headless Chrome did not expose DevTools port in time. ${stderrAcc.slice(-300)}`));
    }, 15_000);

    proc.stderr?.on('data', (chunk) => {
      stderrAcc += chunk.toString();
      const match = stderrAcc.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });

    proc.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Headless Chrome exited prematurely (code ${code}). ${stderrAcc.slice(-300)}`));
    });
  });

  return { proc, cdpPort };
}

async function getPageTargetWsUrl(cdpPort: number): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  if (!res.ok) {
    throw new Error(`Failed to query Chrome CDP targets (HTTP ${res.status}).`);
  }
  const targets = (await res.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page?.webSocketDebuggerUrl) {
    throw new Error('No inspectable page target found in Headless Chrome.');
  }
  return page.webSocketDebuggerUrl;
}

export interface RenderFacelessMp4Options {
  payload: FacelessRenderPayload;
  mixedAudioWavPath: string;
  outputMp4Path: string;
  contactSheetPath: string;
  fps?: number;
  onStage?: (stage: string, progress: number) => void;
}

export interface RenderFacelessMp4Result {
  outputMp4Path: string;
  contactSheetPath: string;
  width: number;
  height: number;
  durationSec: number;
  sizeBytes: number;
  framesRendered: number;
}

/**
 * Renders a real, animated 9:16 H.264/AAC MP4 video + 4x3 timestamped QA Contact Sheet JPEG
 * by driving the exact shared Canvas 2D renderer inside Headless Chrome and piping frames to FFmpeg.
 */
export async function renderFacelessShortMp4(
  options: RenderFacelessMp4Options
): Promise<RenderFacelessMp4Result> {
  const fps = Math.max(10, Math.min(24, Math.round(options.fps || 15)));
  const durationSec = Math.max(2, Number(options.payload.duration || 10));
  const totalFrames = Math.max(fps * 2, Math.ceil(durationSec * fps));

  await fs.promises.mkdir(path.dirname(options.outputMp4Path), { recursive: true });
  await fs.promises.mkdir(path.dirname(options.contactSheetPath), { recursive: true });

  const engineBundle = getBundledCanvasEngine();
  const stageHtml = buildStageHtml(options.payload, engineBundle);

  // Start ephemeral loopback server for the render stage
  const stageServer = http.createServer((req, res) => {
    if (req.url === '/stage.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(stageHtml);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve, reject) => {
    stageServer.once('error', reject);
    stageServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = stageServer.address();
  if (!addr || typeof addr === 'string') {
    stageServer.close();
    throw new Error('Failed to bind ephemeral Faceless render stage server.');
  }
  const stageUrl = `http://127.0.0.1:${addr.port}/stage.html`;

  let chromeProc: ChildProcess | null = null;
  let cdp: CdpSession | null = null;
  let ffmpegProc: ChildProcess | null = null;

  try {
    options.onStage?.('Launching headless 9:16 rendering engine...', 52);
    const launched = await launchChromeWithCdp();
    chromeProc = launched.proc;

    const wsUrl = await getPageTargetWsUrl(launched.cdpPort);
    cdp = await CdpSession.connect(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: stageUrl });

    // Wait until window.__facelessReady is true
    const readyDeadline = Date.now() + 15_000;
    while (Date.now() < readyDeadline) {
      const ready = await cdp.evaluateString('String(Boolean(window.__facelessReady))');
      if (ready === 'true') break;
      await new Promise((r) => setTimeout(r, 80));
    }

    // 1. Capture real 4x3 time-stamped QA Contact Sheet JPEG
    options.onStage?.('Generating 4×3 visual QA contact sheet...', 56);
    const sheetB64 = await cdp.evaluateString('window.__renderContactSheetJpegB64()');
    if (!sheetB64) {
      throw new Error('Failed to capture QA contact sheet image.');
    }
    await fs.promises.writeFile(options.contactSheetPath, Buffer.from(sheetB64, 'base64'));

    // 2. Spawn FFmpeg H.264/AAC 9:16 encoder accepting piped MJPEG frames + mixed audio WAV
    options.onStage?.('Rendering animated 9:16 video frames...', 60);
    ffmpegProc = spawn(
      'ffmpeg',
      [
        '-y',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        '-r',
        String(fps),
        '-i',
        'pipe:0',
        '-i',
        options.mixedAudioWavPath,
        '-vf',
        'scale=720:1280:flags=lanczos',
        '-c:v',
        'libx264',
        '-r',
        '24',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-shortest',
        '-movflags',
        '+faststart',
        options.outputMp4Path,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] }
    );

    let ffmpegStderr = '';
    ffmpegProc.stderr?.on('data', (d) => {
      ffmpegStderr = (ffmpegStderr + d.toString()).slice(-1500);
    });

    const ffmpegExitPromise = new Promise<void>((resolve, reject) => {
      ffmpegProc!.once('error', reject);
      ffmpegProc!.once('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg MP4 render failed (exit ${code}): ${ffmpegStderr.slice(-400)}`));
      });
    });

    const stdin = ffmpegProc.stdin!;
    let lastReportedPct = 60;

    for (let frame = 0; frame < totalFrames; frame++) {
      const t = Number((frame / fps).toFixed(4));
      const frameB64 = await cdp.evaluateString(`window.__renderFrameJpegB64(${t})`);
      const frameBuf = Buffer.from(frameB64, 'base64');

      if (!stdin.write(frameBuf)) {
        await new Promise<void>((resolve) => stdin.once('drain', resolve));
      }

      const pct = 60 + Math.round(((frame + 1) / totalFrames) * 32);
      if (pct >= lastReportedPct + 4 || frame === totalFrames - 1) {
        lastReportedPct = pct;
        options.onStage?.(`Rendering animated 9:16 frames (${frame + 1}/${totalFrames})...`, pct);
      }
    }

    options.onStage?.('Finalizing H.264 MP4 & AAC audio stream...', 95);
    stdin.end();
    await ffmpegExitPromise;

    const stat = await fs.promises.stat(options.outputMp4Path);
    return {
      outputMp4Path: options.outputMp4Path,
      contactSheetPath: options.contactSheetPath,
      width: 720,
      height: 1280,
      durationSec,
      sizeBytes: stat.size,
      framesRendered: totalFrames,
    };
  } finally {
    cdp?.close();
    if (ffmpegProc && !ffmpegProc.killed) {
      try {
        ffmpegProc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    if (chromeProc && !chromeProc.killed) {
      try {
        chromeProc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    await new Promise<void>((resolve) => stageServer.close(() => resolve()));
  }
}
