import type {
  FacelessScriptLine,
  FacelessStyleId,
  FacelessTimedLine,
  FacelessWordTiming,
} from '../../../shared/facelessCanvasEngine';

export interface FacelessStyleMeta {
  id: FacelessStyleId;
  name: string;
  tagline: string;
  bestFor: string;
  durationRange: string;
  aspectRatio: '9:16';
  defaultVoice: FacelessVoiceId;
  accentHex: string;
}

export type FacelessVoiceId = 'Charon' | 'Puck' | 'Fenrir' | 'Kore' | 'Zephyr';

export interface FacelessVoiceOption {
  id: FacelessVoiceId;
  label: string;
  description: string;
  stylePrompt: string;
}

export const FACELESS_VOICES: FacelessVoiceOption[] = [
  {
    id: 'Charon',
    label: 'Michael / Deep Explainer (Male)',
    description: 'Steady, authoritative explainer voice ideal for Deep Dive & science.',
    stylePrompt: 'Steady, engaging, conversational explainer pacing like talking to a sharp friend',
  },
  {
    id: 'Puck',
    label: 'Puck / Playful Storyteller (Male)',
    description: 'Lively, expressive delivery ideal for Tall Tale 3D and funny true stories.',
    stylePrompt: 'Lively, witty, energetic storyteller with crisp comedic timing',
  },
  {
    id: 'Fenrir',
    label: 'Fenrir / Noir Documentary (Male)',
    description: 'Deeper suspenseful tone ideal for Night File 3D and Paper Atlas history.',
    stylePrompt: 'Low, measured, gripping documentary narrator with dramatic pauses',
  },
  {
    id: 'Kore',
    label: 'Heart / Warm Clear Guide (Female)',
    description: 'Warm, articulate, crystal-clear delivery for Inside Out & Stick Story.',
    stylePrompt: 'Warm, confident, clear, friendly short-form narrator',
  },
  {
    id: 'Zephyr',
    label: 'Bella / Bright Fast-Paced (Female)',
    description: 'Crisp, upbeat pacing built for 25-35s high-retention Reels and Shorts.',
    stylePrompt: 'Bright, crisp, dynamic short-form narrator with clean emphasis on key words',
  },
];

export const FACELESS_STYLES: FacelessStyleMeta[] = [
  {
    id: 'deep-dive',
    name: 'Deep Dive 3D',
    tagline: 'Sculpted 3D-lit scenes, glowing cyan x-ray bodies, arterial camera journeys',
    bestFor: '"What happens if…?" body, health, and science explainers',
    durationRange: '30-45 s',
    aspectRatio: '9:16',
    defaultVoice: 'Charon',
    accentHex: '#0284C7',
  },
  {
    id: 'night-file',
    name: 'Night File 3D',
    tagline: 'Dark single-spotlight rooms, crimson-lit subject, typewriter case-file inserts',
    bestFor: 'Unsolved mysteries, true crime, and unexplained events',
    durationRange: '30-45 s',
    aspectRatio: '9:16',
    defaultVoice: 'Fenrir',
    accentHex: '#DC2626',
  },
  {
    id: 'inside-out',
    name: 'Inside Out',
    tagline: 'Crisp flat 2D explainer hero, sliding cyan x-ray cutaways, bold 1-3 word captions',
    bestFor: 'Fast, punchy "What happens if…?" explainers',
    durationRange: '25-40 s',
    aspectRatio: '9:16',
    defaultVoice: 'Kore',
    accentHex: '#06B6D4',
  },
  {
    id: 'stick-story',
    name: 'Stick Story',
    tagline: 'Stick-figure hero with acting eyes, day/night rooms, gold survival step cards',
    bestFor: '"What would you do if…?" survival steps and practical life hacks',
    durationRange: '30-45 s',
    aspectRatio: '9:16',
    defaultVoice: 'Kore',
    accentHex: '#D97706',
  },
  {
    id: 'paper-atlas',
    name: 'Paper Atlas',
    tagline: 'Layered cut-paper parchment maps, animated crimson routes, gold date ribbons',
    bestFor: 'Historical events, empires, and "how X happened" stories',
    durationRange: '30-45 s',
    aspectRatio: '9:16',
    defaultVoice: 'Fenrir',
    accentHex: '#B91C1C',
  },
  {
    id: 'tall-tale',
    name: 'Tall Tale 3D',
    tagline: 'Bold-ink 2D cartoon people in a sunny 3D small-town world, one-word captions',
    bestFor: 'Funny true stories, clever loopholes, and storytime shorts',
    durationRange: '40-60 s',
    aspectRatio: '9:16',
    defaultVoice: 'Puck',
    accentHex: '#EA580C',
  },
];

export function recommendFacelessStyle(topic: string): FacelessStyleId {
  const t = (topic || '').toLowerCase();
  if (/mystery|unsolved|crime|disappear|vanish|heist|1971|hijack|ghost|creepy|case file/.test(t)) {
    return 'night-file';
  }
  if (/survive|survival|blackout|power out|emergency|life hack|what would you do|steps if|trapped/.test(t)) {
    return 'stick-story';
  }
  if (/history|empire|century|war|burned|ancient|1[0-9]{3}|roman|london|expedition|route|battle/.test(t)) {
    return 'paper-atlas';
  }
  if (/funny|loophole|con artist|mailed|scammed|crazy true story|this guy|hilarious|prank/.test(t)) {
    return 'tall-tale';
  }
  if (/2d|simple explainer|quick breakdown/.test(t)) {
    return 'inside-out';
  }
  return 'deep-dive';
}

export function normalizeWordToken(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Faithful TypeScript port of scripts/estimate.py:
 * Estimates exact line & word timings from letter length, commas (+0.16s), mid-line full stops (+0.32s),
 * lead, gap, and outro for captions-only mode or instant live previews.
 */
export function estimateFacelessTiming(params: {
  lines: FacelessScriptLine[];
  speed?: number;
  wps?: number;
  lead?: number;
  gap?: number;
  outro?: number;
}): {
  duration: number;
  estimated: boolean;
  lines: FacelessTimedLine[];
  words: FacelessWordTiming[];
} {
  const speed = params.speed && params.speed > 0 ? params.speed : 1.0;
  const wps = params.wps && params.wps > 0 ? params.wps : 2.8;
  const defaultGap = params.gap ?? 0.32;
  const outro = params.outro ?? 0.9;
  let t = params.lead ?? 0.4;

  const timedLines: FacelessTimedLine[] = [];
  const words: FacelessWordTiming[] = [];

  for (let i = 0; i < params.lines.length; i++) {
    const ln = params.lines[i];
    const toks = (ln.text || '').trim().split(/\s+/).filter(Boolean);
    if (toks.length === 0) {
      timedLines.push({ i, text: '', start: round3(t), end: round3(t + 0.5) });
      t += 0.5 + (ln.gap ?? defaultGap);
      continue;
    }

    const letters = toks.map((w) => normalizeWordToken(w).length || 1);
    const base = toks.length / (wps * speed);
    const weightSum = letters.reduce((sum, l) => sum + l + 2.5, 0);
    const unit = base / Math.max(1, weightSum);
    const start = t;

    for (let k = 0; k < toks.length; k++) {
      const w = toks[k];
      const l = letters[k];
      const d = (l + 2.5) * unit;
      words.push({
        w,
        line: i,
        s: round3(t),
        e: round3(t + d * 0.92),
      });
      t += d;
      if (w.endsWith(',')) {
        t += 0.16;
      } else if (/[.?!]$/.test(w) && k < toks.length - 1) {
        t += 0.32;
      }
    }

    timedLines.push({
      i,
      text: ln.text,
      start: round3(start),
      end: round3(t),
    });
    t += ln.gap ?? defaultGap;
  }

  const lastEnd = timedLines.length > 0 ? timedLines[timedLines.length - 1].end : t;
  const duration = round3(lastEnd + outro);
  return { duration, estimated: true, lines: timedLines, words };
}

/**
 * Faithful TypeScript port of words.py's inline_fallback:
 * Spreads every word inside its line's exact spoken TTS window weighted by letter count + punctuation pauses.
 */
export function spreadWordsInsideTimedLines(
  scriptLines: FacelessScriptLine[],
  timedLines: FacelessTimedLine[]
): FacelessWordTiming[] {
  const words: FacelessWordTiming[] = [];
  for (let i = 0; i < scriptLines.length; i++) {
    const ln = scriptLines[i];
    const tl = timedLines[i];
    if (!tl) continue;

    const toks = (ln.text || '')
      .trim()
      .split(/\s+/)
      .filter((w) => normalizeWordToken(w).length > 0);
    if (toks.length === 0) continue;

    const wts = toks.map((w, k) => {
      const base = normalizeWordToken(w).length + 2.5;
      const commaPause = w.endsWith(',') ? 2.5 : 0;
      const periodPause = /[.?!]$/.test(w) && k < toks.length - 1 ? 4.5 : 0;
      return base + commaPause + periodPause;
    });

    const lo = tl.start;
    const hi = Math.max(lo + 0.1, tl.end);
    const tot = wts.reduce((a, b) => a + b, 0);
    let cursor = lo;

    for (let k = 0; k < toks.length; k++) {
      const w = toks[k];
      const wt = wts[k];
      const d = ((hi - lo) * wt) / tot;
      const pauseShare = ((hi - lo) * (wt - normalizeWordToken(w).length - 2.5)) / tot;
      const speak = Math.max(0.04, d - pauseShare);
      words.push({
        w,
        line: i,
        s: round3(cursor),
        e: round3(Math.min(hi, cursor + speak * 0.92)),
      });
      cursor += d;
    }
  }
  return words;
}

/**
 * Faithful TypeScript port of words.py's align():
 * Aligns script words against heard word timestamps (matching blocks + proportional gap fill inside [t0, t1]).
 */
export function alignScriptWords(
  scriptWords: string[],
  heard: Array<{ word: string; s: number; e: number }>,
  t0: number,
  t1: number
): Array<{ s: number; e: number }> {
  const a = scriptWords.map(normalizeWordToken);
  const b = heard.map((h) => normalizeWordToken(h.word));
  const times: Array<{ s: number; e: number } | null> = new Array(a.length).fill(null);

  // LCS dynamic programming table for deterministic matching alignment
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] && a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] && a[i] === b[j]) {
      times[i] = { s: heard[j].s, e: heard[j].e };
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }

  // Fill unmatched gaps proportionally by character length
  let idx = 0;
  while (idx < m) {
    if (times[idx] !== null) {
      idx++;
      continue;
    }
    let endIdx = idx;
    while (endIdx < m && times[endIdx] === null) endIdx++;
    const lo = idx > 0 && times[idx - 1] ? times[idx - 1]!.e : t0;
    let hi = endIdx < m && times[endIdx] ? times[endIdx]!.s : t1;
    if (hi <= lo) hi = lo + 0.05 * (endIdx - idx);

    const lengths = a.slice(idx, endIdx).map((tok) => Math.max(1, tok.length));
    const totalLen = lengths.reduce((sum, l) => sum + l, 0);
    let cursor = lo;
    for (let k = idx; k < endIdx; k++) {
      const d = ((hi - lo) * lengths[k - idx]) / totalLen;
      times[k] = { s: round3(cursor), e: round3(cursor + d * 0.9) };
      cursor += d;
    }
    idx = endIdx;
  }

  return times.map((item) => item || { s: round3(t0), e: round3(t0 + 0.1) });
}

/**
 * Faithful TypeScript port of voice.py's silences() detector on 16-bit mono PCM samples:
 * Finds pauses inside spoken sentences so multi-cut sentence boundaries snap cleanly to natural pauses.
 */
export function detectPcmSilences(
  samples: Int16Array,
  sampleRate = 24000,
  thrRatio = 0.014,
  minLenSec = 0.06
): Array<{ start: number; end: number }> {
  const hop = Math.max(1, Math.floor(0.01 * sampleRate));
  const frameCount = Math.floor(samples.length / hop);
  if (frameCount <= 0) return [];

  let peak = 1;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  const threshold = thrRatio * peak;

  const out: Array<{ start: number; end: number }> = [];
  let startFrame: number | null = null;
  for (let f = 0; f < frameCount; f++) {
    let sumSq = 0;
    const base = f * hop;
    for (let k = 0; k < hop; k++) {
      const v = samples[base + k];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / hop);
    const isQuiet = rms < threshold;
    if (isQuiet && startFrame === null) {
      startFrame = f;
    }
    if ((!isQuiet || f === frameCount - 1) && startFrame !== null) {
      const dur = (f - startFrame) * 0.01;
      if (dur >= minLenSec) {
        out.push({ start: round3(startFrame * 0.01), end: round3(f * 0.01) });
      }
      startFrame = null;
    }
  }
  return out;
}

/**
 * Groups script lines into whole sentences (just like voice.py) so TTS speaks each sentence in one smooth pass.
 */
export function groupLinesIntoSentences(lines: FacelessScriptLine[]): number[][] {
  const groups: number[][] = [];
  let current: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    current.push(i);
    const text = (lines[i].text || '').trim();
    if (/[.?!]["')]*$/.test(text) || lines[i].break || i === lines.length - 1) {
      groups.push(current);
      current = [];
    }
  }
  return groups;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
