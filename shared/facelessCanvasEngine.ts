export type FacelessStyleId =
  | 'deep-dive'
  | 'night-file'
  | 'inside-out'
  | 'stick-story'
  | 'paper-atlas'
  | 'tall-tale';

export type FacelessShotMotif =
  | 'xray_body'
  | 'brain_signal'
  | 'heart_pulse'
  | 'micro_cells'
  | 'mystery_dossier'
  | 'spotlight_figure'
  | 'survival_step'
  | 'warning_alert'
  | 'map_route'
  | 'timeline_date'
  | 'cartoon_story'
  | 'money_twist';

export interface FacelessScriptLine {
  text: string;
  caps: string;
  gap?: number;
  break?: boolean;
  motif?: FacelessShotMotif;
  badgeText?: string;
  visualNote?: string;
  accentColor?: string;
}

export interface FacelessTimedLine {
  i: number;
  text: string;
  start: number;
  end: number;
}

export interface FacelessWordTiming {
  w: string;
  line: number;
  s: number;
  e: number;
}

export interface FacelessRenderPayload {
  title: string;
  style: FacelessStyleId;
  duration: number;
  endHandle?: string;
  lines: FacelessScriptLine[];
  timedLines: FacelessTimedLine[];
  words: FacelessWordTiming[];
}

export interface CaptionChunk {
  tokens: Array<{ text: string; highlight: boolean }>;
  rawText: string;
}

export function parseCaptionChunks(caps: string, fallbackText = ''): CaptionChunk[] {
  const source = (caps || '').trim() || fallbackText.trim();
  if (!source) return [];
  const rawChunks = source
    .split('|')
    .map((c) => c.trim())
    .filter(Boolean);

  return rawChunks.map((chunk) => {
    const tokens = chunk
      .split(/\s+/)
      .filter(Boolean)
      .map((tok) => {
        if (tok.startsWith('*') && tok.length > 1) {
          return { text: tok.slice(1).replace(/\*+$/g, ''), highlight: true };
        }
        return { text: tok.replace(/\*/g, ''), highlight: false };
      });
    return {
      tokens,
      rawText: tokens.map((t) => t.text).join(' '),
    };
  });
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(x: number): number {
  const t = clamp01(x);
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuad(x: number): number {
  const t = clamp01(x);
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/**
 * Pure Canvas 2D renderer for all 6 Faceless Shorts styles at any 9:16 resolution.
 * Designed on a canonical 1080x1920 vertical coordinate space and scaled cleanly via ctx.scale().
 */
export function renderFacelessFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  payload: FacelessRenderPayload,
  timeSec: number,
  options: { showTimestamp?: boolean } = {}
): void {
  const W = 1080;
  const H = 1920;
  const t = Math.max(0, Math.min(payload.duration || 1, timeSec));

  ctx.save();
  ctx.scale(width / W, height / H);

  // Locate active line index (cut slightly 0.08s early for crisp visual pacing)
  let lineIdx = 0;
  const timed = payload.timedLines;
  for (let i = 0; i < timed.length; i++) {
    if (t >= Math.max(0, timed[i].start - 0.08)) {
      lineIdx = i;
    }
  }
  const activeTimed = timed[lineIdx] || { i: 0, text: '', start: 0, end: payload.duration || 5 };
  const activeLine = payload.lines[lineIdx] || {
    text: activeTimed.text,
    caps: activeTimed.text.toUpperCase(),
    motif: 'xray_body' as FacelessShotMotif,
  };
  const lineDur = Math.max(0.35, activeTimed.end - activeTimed.start);
  const localT = clamp01((t - activeTimed.start) / lineDur);
  const enter = easeOutCubic(clamp01((t - (activeTimed.start - 0.08)) / 0.32));

  // Style-specific scene drawing
  switch (payload.style) {
    case 'deep-dive':
      drawDeepDive3DScene(ctx, W, H, t, localT, enter, lineIdx, activeLine);
      break;
    case 'night-file':
      drawNightFile3DScene(ctx, W, H, t, localT, enter, lineIdx, activeLine);
      break;
    case 'inside-out':
      drawInsideOut2DScene(ctx, W, H, t, localT, enter, lineIdx, activeLine);
      break;
    case 'stick-story':
      drawStickStoryScene(ctx, W, H, t, localT, enter, lineIdx, activeLine);
      break;
    case 'paper-atlas':
      drawPaperAtlasScene(ctx, W, H, t, localT, enter, lineIdx, activeLine);
      break;
    case 'tall-tale':
      drawTallTale3DScene(ctx, W, H, t, localT, enter, lineIdx, activeLine);
      break;
  }

  // Top progress hairline (subtle, readable, non-intrusive)
  const prog = clamp01(t / Math.max(0.1, payload.duration));
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(54, 48, W - 108, 6);
  ctx.fillStyle = payload.style === 'night-file' ? '#EF4444' : payload.style === 'paper-atlas' ? '#B91C1C' : '#FACC15';
  ctx.fillRect(54, 48, (W - 108) * prog, 6);

  // Word-synced captions in safe lower-middle zone (y: 1260 - 1560 per SKILL.md QA rules)
  drawSyncedCaptions(ctx, W, payload, lineIdx, activeLine, activeTimed, t);

  // Subtle end handle near the outro
  if (payload.endHandle && t > payload.duration - 2.2) {
    const fade = easeOutCubic((t - (payload.duration - 2.2)) / 0.5);
    ctx.save();
    ctx.globalAlpha = fade * 0.9;
    ctx.font = '700 34px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = payload.style === 'paper-atlas' || payload.style === 'inside-out' ? '#1E293B' : '#F8FAFC';
    ctx.fillText(payload.endHandle, W / 2, 1740);
    ctx.restore();
  }

  // Optional QA timestamp badge (used for contact sheet review)
  if (options.showTimestamp) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    drawRoundedRect(ctx, 28, 76, 170, 52, 10);
    ctx.fill();
    ctx.font = '700 28px "JetBrains Mono", monospace';
    ctx.fillStyle = '#FACC15';
    ctx.textAlign = 'left';
    ctx.fillText(`${t.toFixed(1)}s  L${lineIdx + 1}`, 44, 111);
    ctx.restore();
  }

  ctx.restore();
}

function drawSyncedCaptions(
  ctx: CanvasRenderingContext2D,
  W: number,
  payload: FacelessRenderPayload,
  lineIdx: number,
  activeLine: FacelessScriptLine,
  activeTimed: FacelessTimedLine,
  t: number
) {
  const chunks = parseCaptionChunks(activeLine.caps, activeLine.text);
  if (chunks.length === 0) return;

  // Map active chunk cleanly using exact words[] timing inside this line
  const lineWords = payload.words.filter((w) => w.line === lineIdx);
  let chunkIdx = 0;
  let activeWordLocalIdx = -1;

  if (lineWords.length > 0) {
    let spokenIdx = 0;
    for (let i = 0; i < lineWords.length; i++) {
      if (t >= lineWords[i].s - 0.03) spokenIdx = i;
    }
    const ratio = spokenIdx / Math.max(1, lineWords.length);
    chunkIdx = Math.min(chunks.length - 1, Math.floor(ratio * chunks.length));
    const chunkStartWord = Math.floor((chunkIdx / chunks.length) * lineWords.length);
    activeWordLocalIdx = Math.max(0, spokenIdx - chunkStartWord);
  } else {
    const frac = clamp01((t - activeTimed.start) / Math.max(0.2, activeTimed.end - activeTimed.start));
    chunkIdx = Math.min(chunks.length - 1, Math.floor(frac * chunks.length));
  }

  const chunk = chunks[chunkIdx] || chunks[0];
  const isOneWordStyle = payload.style === 'tall-tale';
  const displayTokens =
    isOneWordStyle && chunk.tokens.length > 1
      ? [chunk.tokens[Math.min(chunk.tokens.length - 1, Math.max(0, activeWordLocalIdx))]]
      : chunk.tokens;

  const fontSize = isOneWordStyle ? 112 : displayTokens.length >= 4 ? 72 : 84;
  ctx.save();
  ctx.font = `900 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textBaseline = 'middle';

  const gap = 24;
  const widths = displayTokens.map((tok) => ctx.measureText(tok.text.toUpperCase()).width);
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, displayTokens.length - 1);

  // Subtle dark legibility scrim behind caption zone (y 1360)
  const capY = 1410;
  const padX = 44;
  const boxW = Math.min(W - 80, totalW + padX * 2);
  const scaleFit = totalW > W - 140 ? (W - 140) / totalW : 1;

  ctx.translate(W / 2, capY);
  const pop = 0.94 + 0.06 * easeOutCubic(clamp01(((t - activeTimed.start) * 4) % 1));
  ctx.scale(scaleFit * pop, scaleFit * pop);

  ctx.fillStyle =
    payload.style === 'paper-atlas' ? 'rgba(28, 25, 23, 0.88)' : 'rgba(9, 13, 22, 0.78)';
  drawRoundedRect(ctx, -boxW / (2 * scaleFit), -fontSize * 0.82, boxW / scaleFit, fontSize * 1.64, 24);
  ctx.fill();

  let cursorX = -totalW / 2;
  const hasExplicitHighlight = displayTokens.some((tok) => tok.highlight);

  for (let i = 0; i < displayTokens.length; i++) {
    const tok = displayTokens[i];
    const wordText = tok.text.toUpperCase();
    const isYellow = hasExplicitHighlight
      ? tok.highlight
      : i === Math.min(displayTokens.length - 1, Math.max(0, activeWordLocalIdx));

    ctx.lineWidth = 14;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
    ctx.textAlign = 'left';
    ctx.strokeText(wordText, cursorX, 0);

    ctx.fillStyle = isYellow ? '#FACC15' : '#FFFFFF';
    ctx.fillText(wordText, cursorX, 0);
    cursorX += widths[i] + gap;
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// STYLE 1: DEEP DIVE 3D (Zack D. Films-like sunlit 3D + glowing cyan x-ray)
// ---------------------------------------------------------------------------
function drawDeepDive3DScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  localT: number,
  enter: number,
  lineIdx: number,
  line: FacelessScriptLine
) {
  const isDanger = line.motif === 'warning_alert' || /acid|burn|stop|danger|fail|damage|toxic|rupture/i.test(line.text);
  const bg = ctx.createRadialGradient(W * 0.5, H * 0.36, 80, W * 0.5, H * 0.45, H * 0.75);
  bg.addColorStop(0, isDanger ? '#2C1018' : '#0E2439');
  bg.addColorStop(0.55, '#071321');
  bg.addColorStop(1, '#030712');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle volumetric rim grid / depth floor
  ctx.save();
  ctx.strokeStyle = isDanger ? 'rgba(248,113,113,0.12)' : 'rgba(56,189,248,0.12)';
  ctx.lineWidth = 2;
  for (let r = 1; r <= 6; r++) {
    ctx.beginPath();
    ctx.ellipse(W / 2, H * 0.48, r * 115, r * 115 * 0.92, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Flowing microscopic arterial particles (camera push-in)
  const zoom = 1 + localT * 0.12;
  ctx.save();
  ctx.translate(W / 2, H * 0.44);
  ctx.scale(zoom, zoom);

  for (let p = 0; p < 24; p++) {
    const seed = p * 73.17 + lineIdx * 19;
    const angle = (seed % 6.28) + t * (0.25 + (p % 4) * 0.08);
    const radius = 180 + ((seed * 17 + t * 90) % 340);
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius * 1.15;
    const pr = 6 + (p % 5) * 3.5;
    const grad = ctx.createRadialGradient(px - pr * 0.3, py - pr * 0.3, 1, px, py, pr);
    grad.addColorStop(0, isDanger ? '#FCA5A5' : '#BAE6FD');
    grad.addColorStop(0.6, isDanger ? '#DC2626' : '#0284C7');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sculpted 3D translucent x-ray torso / organ core
  const bodyScale = 0.88 + 0.12 * enter;
  ctx.scale(bodyScale, bodyScale);

  // Outer 3D translucent shell
  const shellGrad = ctx.createLinearGradient(-220, -320, 220, 320);
  shellGrad.addColorStop(0, isDanger ? 'rgba(248, 113, 113, 0.32)' : 'rgba(56, 189, 248, 0.35)');
  shellGrad.addColorStop(0.5, 'rgba(15, 23, 42, 0.25)');
  shellGrad.addColorStop(1, isDanger ? 'rgba(239, 68, 68, 0.42)' : 'rgba(14, 165, 233, 0.45)');
  ctx.fillStyle = shellGrad;
  ctx.strokeStyle = isDanger ? '#F87171' : '#38BDF8';
  ctx.lineWidth = 4;

  // Head
  ctx.beginPath();
  ctx.arc(0, -295, 86, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Torso sculpted silhouette
  drawRoundedRect(ctx, -170, -185, 340, 440, 115);
  ctx.fill();
  ctx.stroke();

  // Internal x-ray ribs / neural core / pulsing organ
  const pulse = 1 + Math.sin(t * 7.5) * 0.08;
  ctx.save();
  ctx.strokeStyle = isDanger ? 'rgba(252,165,165,0.75)' : 'rgba(125,211,252,0.75)';
  ctx.lineWidth = 5;
  for (let rib = 0; rib < 5; rib++) {
    const ry = -105 + rib * 44;
    const rw = 105 - rib * 6;
    ctx.beginPath();
    ctx.arc(0, ry, rw, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();
  }

  // Glowing internal focal core (organ / brain / target)
  const coreY = line.motif === 'brain_signal' ? -295 : line.motif === 'heart_pulse' ? -40 : 40;
  const coreGrad = ctx.createRadialGradient(0, coreY, 8, 0, coreY, 92 * pulse);
  coreGrad.addColorStop(0, '#FFFFFF');
  coreGrad.addColorStop(0.35, isDanger ? '#EF4444' : '#38BDF8');
  coreGrad.addColorStop(1, 'rgba(56,189,248,0)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(0, coreY, 92 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Moving cyan x-ray scan beam
  const scanY = -360 + ((t * 210) % 660);
  const scanGrad = ctx.createLinearGradient(0, scanY - 40, 0, scanY + 40);
  scanGrad.addColorStop(0, 'rgba(56,189,248,0)');
  scanGrad.addColorStop(0.5, isDanger ? 'rgba(248,113,113,0.45)' : 'rgba(56,189,248,0.45)');
  scanGrad.addColorStop(1, 'rgba(56,189,248,0)');
  ctx.fillStyle = scanGrad;
  ctx.fillRect(-240, scanY - 40, 480, 80);

  ctx.restore();

  // Clean top scientific header kicker (no pill box)
  drawTopSceneLabel(ctx, W, line.badgeText || `PHASE 0${lineIdx + 1}`, '#7DD3FC', '#E2E8F0');
}

// ---------------------------------------------------------------------------
// STYLE 2: NIGHT FILE 3D (True crime / mystery spotlight + red subject + dossier)
// ---------------------------------------------------------------------------
function drawNightFile3DScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  localT: number,
  enter: number,
  lineIdx: number,
  line: FacelessScriptLine
) {
  ctx.fillStyle = '#07090F';
  ctx.fillRect(0, 0, W, H);

  // Overhead single cone spotlight beam
  const sway = Math.sin(t * 0.9) * 38;
  const cone = ctx.createLinearGradient(W / 2 + sway, 0, W / 2, H * 0.72);
  cone.addColorStop(0, 'rgba(226, 232, 240, 0.24)');
  cone.addColorStop(0.55, 'rgba(148, 163, 184, 0.08)');
  cone.addColorStop(1, 'rgba(7, 9, 15, 0)');
  ctx.fillStyle = cone;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 40 + sway, 0);
  ctx.lineTo(W / 2 + 40 + sway, 0);
  ctx.lineTo(W * 0.88, H * 0.78);
  ctx.lineTo(W * 0.12, H * 0.78);
  ctx.closePath();
  ctx.fill();

  // Perspective room floor grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, H * 0.62);
  ctx.lineTo(W, H * 0.62);
  ctx.stroke();

  // Subject silhouette glowing red
  ctx.save();
  ctx.translate(W / 2, H * 0.47);
  const scale = 0.96 + localT * 0.08;
  ctx.scale(scale, scale);

  const aura = ctx.createRadialGradient(0, -50, 20, 0, -20, 290);
  aura.addColorStop(0, 'rgba(239, 68, 68, 0.52)');
  aura.addColorStop(0.6, 'rgba(185, 28, 28, 0.14)');
  aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, -20, 290, 0, Math.PI * 2);
  ctx.fill();

  // Faceless 3D coat figure
  ctx.fillStyle = '#0F172A';
  ctx.strokeStyle = '#EF4444';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, -210, 68, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-145, 210);
  ctx.quadraticCurveTo(-150, -110, 0, -120);
  ctx.quadraticCurveTo(150, -110, 145, 210);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Floating Evidence / Case File Insert Card
  ctx.save();
  const cardSlide = (1 - enter) * 70;
  ctx.translate(W / 2, 240 + cardSlide);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, -380, -85, 760, 170, 14);
  ctx.fill();
  ctx.stroke();

  const headerText = (line.badgeText || `CASE FILE #0${lineIdx + 1}`).toUpperCase();
  const typedLen = Math.max(1, Math.floor(headerText.length * clamp01(localT * 2.5)));
  ctx.font = '700 32px "JetBrains Mono", monospace';
  ctx.fillStyle = '#EF4444';
  ctx.textAlign = 'left';
  ctx.fillText(headerText.slice(0, typedLen) + (Math.floor(t * 6) % 2 === 0 ? '_' : ''), -340, -24);

  ctx.font = '500 28px "JetBrains Mono", monospace';
  ctx.fillStyle = '#CBD5E1';
  const note = (line.visualNote || line.text).slice(0, 44);
  ctx.fillText(note, -340, 34);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// STYLE 3: INSIDE OUT (Flat 2D vector explainer + cyan x-ray cutaway)
// ---------------------------------------------------------------------------
function drawInsideOut2DScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  localT: number,
  enter: number,
  lineIdx: number,
  line: FacelessScriptLine
) {
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  // Crisp subtle blueprint grid
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 90) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y <= H; y += 90) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // Soft studio backdrop circle
  ctx.fillStyle = '#E0F2FE';
  ctx.beginPath();
  ctx.arc(W / 2, H * 0.44, 340 * (0.9 + 0.1 * enter), 0, Math.PI * 2);
  ctx.fill();

  // Flat 2D hero character (full cyan x-ray mode cleanly separated — zero shirt-sleeve collision!)
  const isXray = lineIdx % 2 === 1 || line.motif === 'xray_body' || line.motif === 'heart_pulse';
  ctx.save();
  ctx.translate(W / 2, H * 0.45);
  const bob = Math.sin(t * 3.5) * 10;
  ctx.translate(0, bob);

  if (isXray) {
    // Full X-Ray Frame
    ctx.fillStyle = '#0F172A';
    drawRoundedRect(ctx, -290, -340, 580, 680, 40);
    ctx.fill();
    ctx.strokeStyle = '#06B6D4';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Pure cyan skeleton & internal glowing path
    ctx.fillStyle = 'rgba(6, 182, 212, 0.2)';
    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, -190, 74, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    drawRoundedRect(ctx, -110, -90, 220, 320, 70);
    ctx.fill();
    ctx.stroke();

    // Animated traveling signal dot through internal tract
    const travelY = -120 + easeInOutQuad(localT) * 280;
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(0, -120);
    ctx.lineTo(0, travelY);
    ctx.stroke();

    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(0, travelY, 24 + Math.sin(t * 10) * 4, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Clean Flat 2D Vector Hero
    ctx.fillStyle = '#0F172A';
    drawRoundedRect(ctx, -135, -60, 270, 310, 80);
    ctx.fill();

    // Head
    ctx.fillStyle = '#FDE68A';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(0, -175, 96, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Expressive eyes
    ctx.fillStyle = '#0F172A';
    const blink = Math.sin(t * 2.4) > 0.96 ? 2 : 12;
    ctx.beginPath();
    ctx.ellipse(-32, -185, 10, blink, 0, 0, Math.PI * 2);
    ctx.ellipse(32, -185, 10, blink, 0, 0, Math.PI * 2);
    ctx.fill();

    // Mouth reacts to speech
    const mouthOpen = 10 + Math.abs(Math.sin(t * 11)) * 18;
    ctx.beginPath();
    ctx.ellipse(0, -135, 22, mouthOpen * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  drawTopSceneLabel(ctx, W, line.badgeText || (isXray ? 'X-RAY VIEW' : 'INSIDE LOOK'), '#0284C7', '#0F172A');
}

// ---------------------------------------------------------------------------
// STYLE 4: STICK STORY (Survival steps, acting eyes, gold step cards)
// ---------------------------------------------------------------------------
function drawStickStoryScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  localT: number,
  enter: number,
  lineIdx: number,
  line: FacelessScriptLine
) {
  const isNight = lineIdx % 2 === 1;
  ctx.fillStyle = isNight ? '#1E293B' : '#FFFBEB';
  ctx.fillRect(0, 0, W, H);

  // Room horizon wall + floor
  ctx.fillStyle = isNight ? '#0F172A' : '#FEF3C7';
  ctx.fillRect(0, H * 0.62, W, H * 0.38);
  ctx.strokeStyle = isNight ? '#475569' : '#D97706';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, H * 0.62);
  ctx.lineTo(W, H * 0.62);
  ctx.stroke();

  // Room window
  ctx.save();
  ctx.fillStyle = isNight ? '#020617' : '#BAE6FD';
  ctx.strokeStyle = isNight ? '#64748B' : '#92400E';
  ctx.lineWidth = 8;
  drawRoundedRect(ctx, 110, 390, 240, 260, 12);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Gold Step Card (safe top zone, never collides with figure or captions)
  ctx.save();
  ctx.translate(W / 2, 210 + (1 - enter) * -30);
  ctx.fillStyle = '#F59E0B';
  drawRoundedRect(ctx, -340, -68, 680, 136, 18);
  ctx.fill();
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.font = '800 44px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((line.badgeText || `STEP ${lineIdx + 1}`).toUpperCase().slice(0, 24), 0, 0);
  ctx.restore();

  // Expressive Stick Figure
  ctx.save();
  const walkX = W / 2 + Math.sin(t * 2.2) * 28;
  ctx.translate(walkX, H * 0.56);
  const ink = isNight ? '#F8FAFC' : '#0F172A';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Head
  ctx.fillStyle = isNight ? '#1E293B' : '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, -240, 74, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Acting eyes
  ctx.fillStyle = ink;
  const lookX = Math.sin(t * 3) * 10;
  ctx.beginPath();
  ctx.arc(-22 + lookX, -248, 9, 0, Math.PI * 2);
  ctx.arc(24 + lookX, -248, 9, 0, Math.PI * 2);
  ctx.fill();

  // Spine
  ctx.beginPath();
  ctx.moveTo(0, -165);
  ctx.lineTo(0, 15);
  ctx.stroke();

  // Animated gesturing arms
  const armLift = Math.sin(t * 5 + lineIdx) * 45;
  ctx.beginPath();
  ctx.moveTo(0, -125);
  ctx.lineTo(-105, -60 - armLift);
  ctx.moveTo(0, -125);
  ctx.lineTo(115, -90 + armLift * 0.6);
  ctx.stroke();

  // Legs
  ctx.beginPath();
  ctx.moveTo(0, 15);
  ctx.lineTo(-75, 165);
  ctx.moveTo(0, 15);
  ctx.lineTo(75, 165);
  ctx.stroke();

  // Action alert spark next to raised hand
  if (localT > 0.25) {
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(135, -110 + armLift * 0.6, 22, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// STYLE 5: PAPER ATLAS (Cut-paper parchment map, crimson route, gold date ribbon)
// ---------------------------------------------------------------------------
function drawPaperAtlasScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  localT: number,
  enter: number,
  lineIdx: number,
  line: FacelessScriptLine
) {
  // Parchment base
  const paper = ctx.createLinearGradient(0, 0, W, H);
  paper.addColorStop(0, '#F5EFE0');
  paper.addColorStop(1, '#E7DCC4');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  // Subtle cartography lat/long graticule
  ctx.strokeStyle = 'rgba(120, 96, 66, 0.18)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(0, (H / 6) * i);
    ctx.lineTo(W, (H / 6) * i);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo((W / 6) * i, 0);
    ctx.lineTo((W / 6) * i, H);
    ctx.stroke();
  }

  // Cut-paper layered landmass shapes with crisp offset paper shadows
  ctx.save();
  ctx.translate(W / 2, H * 0.48);
  const drift = Math.sin(t * 0.7) * 12;
  ctx.translate(drift, 0);

  ctx.fillStyle = 'rgba(68, 52, 34, 0.14)';
  ctx.beginPath();
  ctx.moveTo(-360, -230);
  ctx.lineTo(140, -290);
  ctx.lineTo(390, -40);
  ctx.lineTo(290, 270);
  ctx.lineTo(-220, 290);
  ctx.lineTo(-400, 60);
  ctx.closePath();
  ctx.fill();

  ctx.translate(-14, -14);
  ctx.fillStyle = '#EFE4C8';
  ctx.strokeStyle = '#927B58';
  ctx.lineWidth = 4;
  ctx.fill();
  ctx.stroke();

  // Animated crimson historical route trail
  const pts: Array<[number, number]> = [
    [-260, 140],
    [-90, -30],
    [110, 50],
    [250, -140],
  ];
  const progress = easeInOutQuad(clamp01(localT * 1.15));
  ctx.strokeStyle = '#B91C1C';
  ctx.lineWidth = 10;
  ctx.setLineDash([22, 14]);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  const segCount = pts.length - 1;
  const exactSeg = progress * segCount;
  let pinX = pts[0][0];
  let pinY = pts[0][1];
  for (let s = 0; s < segCount; s++) {
    const segP = clamp01(exactSeg - s);
    if (segP <= 0) break;
    const x = pts[s][0] + (pts[s + 1][0] - pts[s][0]) * segP;
    const y = pts[s][1] + (pts[s + 1][1] - pts[s][1]) * segP;
    ctx.lineTo(x, y);
    pinX = x;
    pinY = y;
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Crimson marker pin
  ctx.fillStyle = '#B91C1C';
  ctx.beginPath();
  ctx.arc(pinX, pinY, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FEF3C7';
  ctx.beginPath();
  ctx.arc(pinX, pinY, 9, 0, Math.PI * 2);
  ctx.fill();

  // Compass rose (bottom-right of map)
  ctx.save();
  ctx.translate(290, 240);
  ctx.rotate(t * 0.25);
  ctx.strokeStyle = '#786042';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#B91C1C';
  ctx.beginPath();
  ctx.moveTo(0, -52);
  ctx.lineTo(14, 0);
  ctx.lineTo(-14, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.restore();

  // Gold Date Ribbon Banner
  ctx.save();
  ctx.translate(W / 2, 200 + (1 - enter) * -25);
  ctx.fillStyle = '#B45309';
  drawRoundedRect(ctx, -310, -52, 620, 104, 10);
  ctx.fill();
  ctx.strokeStyle = '#FEF3C7';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.font = '700 40px "Plus Jakarta Sans", Georgia, serif';
  ctx.fillStyle = '#FEF3C7';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((line.badgeText || `CHAPTER ${lineIdx + 1}`).toUpperCase().slice(0, 24), 0, 0);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// STYLE 6: TALL TALE 3D (Sunny 3D small-town world + flat 2D ink cartoon hero)
// ---------------------------------------------------------------------------
function drawTallTale3DScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  localT: number,
  enter: number,
  lineIdx: number,
  line: FacelessScriptLine
) {
  // Sunny sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  sky.addColorStop(0, '#38BDF8');
  sky.addColorStop(1, '#BAE6FD');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Rolling sunny clouds (continuous camera drift)
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (let c = 0; c < 4; c++) {
    const cx = ((c * 340 + t * 55) % (W + 300)) - 150;
    const cy = 200 + (c % 2) * 95;
    ctx.beginPath();
    ctx.arc(cx, cy, 55, 0, Math.PI * 2);
    ctx.arc(cx + 50, cy - 15, 65, 0, Math.PI * 2);
    ctx.arc(cx + 108, cy, 50, 0, Math.PI * 2);
    ctx.fill();
  }

  // Rolling green hills + 3D perspective road
  ctx.fillStyle = '#4ADE80';
  ctx.fillRect(0, H * 0.54, W, H * 0.46);

  // Small-town houses silhouette on horizon
  const panX = -((t * 40 + lineIdx * 90) % 240);
  for (let b = -1; b < 6; b++) {
    const bx = b * 240 + panX;
    const bh = 130 + ((b + 5) % 3) * 45;
    ctx.fillStyle = b % 2 === 0 ? '#FDE68A' : '#FECACA';
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 5;
    ctx.fillRect(bx, H * 0.54 - bh, 170, bh);
    ctx.strokeRect(bx, H * 0.54 - bh, 170, bh);
    // Roof
    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.moveTo(bx - 16, H * 0.54 - bh);
    ctx.lineTo(bx + 85, H * 0.54 - bh - 75);
    ctx.lineTo(bx + 186, H * 0.54 - bh);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Perspective street
  ctx.fillStyle = '#475569';
  ctx.beginPath();
  ctx.moveTo(W * 0.42, H * 0.54);
  ctx.lineTo(W * 0.58, H * 0.54);
  ctx.lineTo(W * 0.96, H);
  ctx.lineTo(W * 0.04, H);
  ctx.closePath();
  ctx.fill();

  // Flat 2D Bold-Ink Cartoon Character (big round head, bouncing walk)
  ctx.save();
  const bounce = Math.abs(Math.sin(t * 7)) * 22;
  const zoom = 0.94 + 0.1 * easeOutCubic(localT);
  ctx.translate(W / 2, H * 0.58 - bounce);
  ctx.scale(zoom * (0.9 + 0.1 * enter), zoom * (0.9 + 0.1 * enter));

  // Cartoon body
  ctx.fillStyle = '#EF4444';
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 10;
  drawRoundedRect(ctx, -88, -40, 176, 210, 58);
  ctx.fill();
  ctx.stroke();

  // Big round cartoon head
  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(0, -165, 118, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Big expressive eyes
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(-40, -180, 26, 0, Math.PI * 2);
  ctx.arc(40, -180, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.arc(-34, -180, 11, 0, Math.PI * 2);
  ctx.arc(46, -180, 11, 0, Math.PI * 2);
  ctx.fill();

  // Expressive grin
  ctx.beginPath();
  ctx.arc(0, -128, 38, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();
  ctx.restore();

  if (line.badgeText) {
    drawTopSceneLabel(ctx, W, line.badgeText, '#0369A1', '#0F172A');
  }
}

function drawTopSceneLabel(
  ctx: CanvasRenderingContext2D,
  W: number,
  label: string,
  accent: string,
  textColor: string
) {
  const clean = label.trim().toUpperCase().slice(0, 32);
  if (!clean) return;
  ctx.save();
  ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = accent;
  ctx.fillText(clean, W / 2, 126);
  ctx.fillStyle = textColor;
  ctx.globalAlpha = 0.28;
  ctx.fillRect(W / 2 - 90, 146, 180, 4);
  ctx.restore();
}
