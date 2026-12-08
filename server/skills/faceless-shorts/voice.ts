import { GoogleGenAI } from '@google/genai';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  FacelessScriptLine,
  FacelessStyleId,
  FacelessTimedLine,
  FacelessWordTiming,
} from '../../../shared/facelessCanvasEngine';
import { formatGeminiError } from '../../lib/gemini';
import {
  detectPcmSilences,
  FACELESS_VOICES,
  groupLinesIntoSentences,
  spreadWordsInsideTimedLines,
  type FacelessVoiceId,
} from './timing';

const execFileAsync = promisify(execFile);

export const FACELESS_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const DEFAULT_TTS_SAMPLE_RATE = 24000;

let cachedTtsClient: GoogleGenAI | null = null;
let cachedTtsKey = '';

function getTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets.');
  }
  if (!cachedTtsClient || cachedTtsKey !== apiKey) {
    cachedTtsKey = apiKey;
    // CRITICAL: gemini-3.8-flash-lite-tts requires apiVersion: 'v1beta' on @google/genai v3+
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

export interface ParsedWav {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  samples: Int16Array;
}

/**
 * Parses a RIFF/WAVE 16-bit PCM buffer into an Int16Array of mono samples (averaging stereo if needed).
 * Falls back gracefully to raw 24 kHz mono 16-bit PCM if no RIFF header is present.
 */
export function parseWavPcm(buf: Buffer, fallbackSampleRate = DEFAULT_TTS_SAMPLE_RATE): ParsedWav {
  if (buf.length >= 44 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') {
    let offset = 12;
    let sampleRate = fallbackSampleRate;
    let channels = 1;
    let bitsPerSample = 16;
    let dataStart = -1;
    let dataSize = 0;

    while (offset + 8 <= buf.length) {
      const chunkId = buf.toString('ascii', offset, offset + 4);
      const chunkSize = buf.readUInt32LE(offset + 4);
      const chunkBodyStart = offset + 8;

      if (chunkId === 'fmt ' && chunkBodyStart + 16 <= buf.length) {
        channels = buf.readUInt16LE(chunkBodyStart + 2) || 1;
        sampleRate = buf.readUInt32LE(chunkBodyStart + 4) || fallbackSampleRate;
        bitsPerSample = buf.readUInt16LE(chunkBodyStart + 14) || 16;
      } else if (chunkId === 'data') {
        dataStart = chunkBodyStart;
        dataSize = Math.min(chunkSize, Math.max(0, buf.length - chunkBodyStart));
        break;
      }

      offset = chunkBodyStart + chunkSize + (chunkSize % 2);
    }

    if (dataStart >= 0 && dataSize >= 2) {
      const totalInt16 = Math.floor(dataSize / 2);
      if (channels === 1) {
        const samples = new Int16Array(totalInt16);
        for (let i = 0; i < totalInt16; i++) {
          samples[i] = buf.readInt16LE(dataStart + i * 2);
        }
        return { sampleRate, channels: 1, bitsPerSample, samples };
      }

      const frameCount = Math.floor(totalInt16 / channels);
      const samples = new Int16Array(frameCount);
      for (let f = 0; f < frameCount; f++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          sum += buf.readInt16LE(dataStart + (f * channels + c) * 2);
        }
        samples[f] = Math.round(sum / channels);
      }
      return { sampleRate, channels: 1, bitsPerSample, samples };
    }
  }

  // Raw PCM fallback
  const count = Math.floor(buf.length / 2);
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = buf.readInt16LE(i * 2);
  }
  return {
    sampleRate: fallbackSampleRate,
    channels: 1,
    bitsPerSample: 16,
    samples,
  };
}

/**
 * Encodes a mono 16-bit Int16Array into a standards-compliant 44-byte RIFF/WAVE Buffer.
 */
export function encodeWavPcm(samples: Int16Array, sampleRate = DEFAULT_TTS_SAMPLE_RATE): Buffer {
  const dataByteLength = samples.length * 2;
  const buf = Buffer.alloc(44 + dataByteLength);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataByteLength, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  buf.writeUInt16LE(2, 32); // Block align
  buf.writeUInt16LE(16, 34); // Bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataByteLength, 40);

  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buf;
}

/**
 * Trims leading and trailing near-silence (matching voice.py's trim()) while preserving a small 40ms breath pad.
 */
export function trimSilencePcm(
  samples: Int16Array,
  sampleRate = DEFAULT_TTS_SAMPLE_RATE,
  thrRatio = 0.008,
  padSec = 0.04
): Int16Array {
  if (samples.length === 0) return samples;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  if (peak < 16) return samples;

  const thr = peak * thrRatio;
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) <= thr) start++;
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) <= thr) end--;

  const pad = Math.floor(padSec * sampleRate);
  const lo = Math.max(0, start - pad);
  const hi = Math.min(samples.length, end + 1 + pad);
  return samples.slice(lo, hi);
}

/**
 * Peak-normalizes 16-bit PCM to -1.2 dBFS (~0.87 full scale) so voice volume is crisp without clipping.
 */
export function normalizePcm(samples: Int16Array, targetRatio = 0.87): Int16Array {
  if (samples.length === 0) return samples;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  if (peak < 32) return samples;
  const gain = (32767 * targetRatio) / peak;
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.round(samples[i] * gain);
    out[i] = Math.max(-32768, Math.min(32767, v));
  }
  return out;
}

async function synthesizeSentenceWithGeminiTts(params: {
  sentence: string;
  voice: FacelessVoiceId;
  stylePrompt: string;
}): Promise<ParsedWav> {
  const ttsAi = getTtsClient();
  const promptText = `Read the following short-form video narration line aloud in a ${params.stylePrompt} tone. Speak clearly with natural conversational rhythm, without adding any extra words or commentary:\n\n${params.sentence}`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await ttsAi.models.generateContent({
        model: FACELESS_TTS_MODEL,
        contents: promptText,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: params.voice,
              },
            },
          },
        },
      });

      const part = response.candidates?.[0]?.content?.parts?.find(
        (p) => typeof p.inlineData?.data === 'string' && p.inlineData.data.length > 0
      );
      const b64 = part?.inlineData?.data;
      if (!b64) {
        throw new Error('Gemini TTS did not return an audio payload.');
      }
      const rawBuf = Buffer.from(b64, 'base64');
      return parseWavPcm(rawBuf, DEFAULT_TTS_SAMPLE_RATE);
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }
  }

  throw new Error(formatGeminiError(lastError));
}

export interface SynthesizedNarrationResult {
  wavPath: string;
  duration: number;
  sampleRate: number;
  timedLines: FacelessTimedLine[];
  words: FacelessWordTiming[];
}

/**
 * Generates real sentence-grouped narration audio with Gemini 3.8 TTS,
 * trims silence, snaps multi-cut sentence boundaries to internal speech pauses (matching voice.py),
 * stitches lead + speech + gaps + outro, writes 24 kHz mono WAV, and computes word timings.
 */
export async function synthesizeFacelessNarration(params: {
  lines: FacelessScriptLine[];
  voice: FacelessVoiceId;
  lead?: number;
  gap?: number;
  outro?: number;
  outputWavPath: string;
  onStage?: (stage: string, progress: number) => void;
}): Promise<SynthesizedNarrationResult> {
  const voiceMeta = FACELESS_VOICES.find((v) => v.id === params.voice) || FACELESS_VOICES[0];
  const lead = params.lead ?? 0.4;
  const defaultGap = params.gap ?? 0.28;
  const outro = params.outro ?? 0.9;

  const groups = groupLinesIntoSentences(params.lines);
  let sampleRate = DEFAULT_TTS_SAMPLE_RATE;

  const chunks: Int16Array[] = [];
  const pushSilence = (sec: number) => {
    const count = Math.max(0, Math.round(sec * sampleRate));
    if (count > 0) chunks.push(new Int16Array(count));
  };

  pushSilence(lead);
  let cursor = lead;

  const timedLines: FacelessTimedLine[] = new Array(params.lines.length);

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const group = groups[gIdx];
    const sentenceText = group
      .map((idx) => (params.lines[idx].text || '').trim())
      .filter(Boolean)
      .join(' ');

    const pct = 10 + Math.round(((gIdx + 1) / Math.max(1, groups.length)) * 38);
    params.onStage?.(`Recording AI voiceover (${gIdx + 1}/${groups.length} sentences)...`, pct);

    if (!sentenceText) {
      for (const idx of group) {
        timedLines[idx] = { i: idx, text: '', start: round3(cursor), end: round3(cursor + 0.5) };
        pushSilence(0.5);
        cursor += 0.5;
      }
      continue;
    }

    const parsed = await synthesizeSentenceWithGeminiTts({
      sentence: sentenceText,
      voice: voiceMeta.id,
      stylePrompt: voiceMeta.stylePrompt,
    });
    if (gIdx === 0 && parsed.sampleRate > 0) {
      sampleRate = parsed.sampleRate;
    }

    const trimmed = trimSilencePcm(parsed.samples, sampleRate);
    const dur = trimmed.length / sampleRate;
    chunks.push(trimmed);

    // Split multi-cut sentences across natural internal pauses (voice.py algorithm)
    const weights = group.map((idx) => {
      const txt = params.lines[idx].text || '';
      return Math.max(1, txt.replace(/[^a-zA-Z0-9]/g, '').length);
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const silences = group.length > 1 ? detectPcmSilences(trimmed, sampleRate, 0.014, 0.05) : [];

    let accWeight = 0;
    let prevOffset = 0;
    for (let k = 0; k < group.length; k++) {
      const lineIdx = group[k];
      accWeight += weights[k];
      let endOffset: number;
      if (k === group.length - 1) {
        endOffset = dur;
      } else {
        const expected = (dur * accWeight) / totalWeight;
        // Look for an internal pause within ±0.35s of expected cut point
        let bestMid: number | null = null;
        let bestDist = 0.35;
        for (const s of silences) {
          const mid = (s.start + s.end) / 2;
          if (mid <= prevOffset + 0.25 || mid >= dur - 0.2) continue;
          const dist = Math.abs(mid - expected);
          if (dist < bestDist) {
            bestDist = dist;
            bestMid = mid;
          }
        }
        endOffset = bestMid !== null ? bestMid : expected;
      }

      timedLines[lineIdx] = {
        i: lineIdx,
        text: params.lines[lineIdx].text,
        start: round3(cursor + prevOffset),
        end: round3(cursor + endOffset),
      };
      prevOffset = endOffset;
    }

    cursor += dur;
    const lastInGroup = params.lines[group[group.length - 1]];
    const gapSec = lastInGroup.gap !== undefined ? lastInGroup.gap : defaultGap;
    if (gIdx < groups.length - 1 && gapSec > 0) {
      pushSilence(gapSec);
      cursor += gapSec;
    }
  }

  pushSilence(outro);
  const totalSamples = chunks.reduce((sum, c) => sum + c.length, 0);
  const combined = new Int16Array(totalSamples);
  let writePos = 0;
  for (const c of chunks) {
    combined.set(c, writePos);
    writePos += c.length;
  }

  const normalized = normalizePcm(combined, 0.87);
  await fs.promises.mkdir(path.dirname(params.outputWavPath), { recursive: true });
  await fs.promises.writeFile(params.outputWavPath, encodeWavPcm(normalized, sampleRate));

  const duration = round3(normalized.length / sampleRate);
  const words = spreadWordsInsideTimedLines(params.lines, timedLines);

  return {
    wavPath: params.outputWavPath,
    duration,
    sampleRate,
    timedLines,
    words,
  };
}

/**
 * Converts a user-uploaded voice recording (MP3/WAV/M4A/WEBM/OGG) into a clean 24 kHz mono WAV,
 * probes its exact duration, and aligns the script cuts + words proportionally across the recording.
 */
export async function processUserRecordingAudio(params: {
  inputPath: string;
  lines: FacelessScriptLine[];
  outputWavPath: string;
  outro?: number;
}): Promise<SynthesizedNarrationResult> {
  await fs.promises.mkdir(path.dirname(params.outputWavPath), { recursive: true });
  const outro = params.outro ?? 0.8;

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      params.inputPath,
      '-ac',
      '1',
      '-ar',
      String(DEFAULT_TTS_SAMPLE_RATE),
      '-af',
      `apad=pad_dur=${outro},loudnorm=I=-16:TP=-1.5:LRA=11`,
      '-c:a',
      'pcm_s16le',
      params.outputWavPath,
    ],
    { timeout: 60_000 }
  );

  const wavBuf = await fs.promises.readFile(params.outputWavPath);
  const parsed = parseWavPcm(wavBuf, DEFAULT_TTS_SAMPLE_RATE);
  const totalDur = Math.max(2, parsed.samples.length / parsed.sampleRate);
  const speechDur = Math.max(1.2, totalDur - outro);

  const weights = params.lines.map((ln) => Math.max(2, (ln.text || '').replace(/[^a-zA-Z0-9]/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = 0.2;
  const usable = Math.max(1, speechDur - 0.2);
  const timedLines: FacelessTimedLine[] = params.lines.map((ln, i) => {
    const dur = (usable * weights[i]) / totalWeight;
    const start = cursor;
    const end = cursor + dur;
    cursor = end;
    return {
      i,
      text: ln.text,
      start: round3(start),
      end: round3(end),
    };
  });

  const words = spreadWordsInsideTimedLines(params.lines, timedLines);
  return {
    wavPath: params.outputWavPath,
    duration: round3(totalDur),
    sampleRate: parsed.sampleRate,
    timedLines,
    words,
  };
}

const STYLE_MUSIC_EXPRESSIONS: Record<FacelessStyleId, string> = {
  // Subtle warm scientific pad (A minor / C major shimmer)
  'deep-dive':
    '0.22*sin(2*PI*110*t)+0.16*sin(2*PI*164.81*t)+0.12*sin(2*PI*220*t)*(0.7+0.3*sin(2*PI*0.35*t))+0.08*sin(2*PI*329.63*t)*(0.5+0.5*sin(2*PI*0.18*t))',
  // Low suspenseful noir drone (D minor pulse)
  'night-file':
    '0.28*sin(2*PI*73.42*t)+0.16*sin(2*PI*110*t)*(0.6+0.4*sin(2*PI*0.25*t))+0.10*sin(2*PI*174.61*t)*(0.5+0.5*sin(2*PI*0.5*t))',
  // Clean bright explainer pulse (C major)
  'inside-out':
    '0.20*sin(2*PI*130.81*t)+0.16*sin(2*PI*196*t)*(0.65+0.35*sin(2*PI*0.6*t))+0.12*sin(2*PI*261.63*t)',
  // Focused rhythmic tension bed (E minor)
  'stick-story':
    '0.22*sin(2*PI*82.41*t)+0.18*sin(2*PI*123.47*t)*(0.55+0.45*sin(2*PI*0.8*t))+0.10*sin(2*PI*246.94*t)',
  // Warm historical documentary strings drone (G major / D fifth)
  'paper-atlas':
    '0.22*sin(2*PI*98*t)+0.18*sin(2*PI*146.83*t)+0.12*sin(2*PI*246.94*t)*(0.7+0.3*sin(2*PI*0.22*t))',
  // Upbeat bouncy story bed (F major)
  'tall-tale':
    '0.20*sin(2*PI*174.61*t)*(0.7+0.3*sin(2*PI*1.2*t))+0.16*sin(2*PI*220*t)+0.12*sin(2*PI*261.63*t)',
};

/**
 * Mixes narration WAV (or captions-only timeline) with an FFmpeg-synthesized style-matched ambient bed
 * and broadcast -14 LUFS loudness normalization for Instagram Reels & YouTube Shorts.
 */
export async function mixNarrationWithMusic(params: {
  narrationWavPath?: string;
  durationSec: number;
  style: FacelessStyleId;
  musicMode: 'built-in' | 'none';
  outputWavPath: string;
}): Promise<string> {
  await fs.promises.mkdir(path.dirname(params.outputWavPath), { recursive: true });
  const dur = Math.max(2, Number(params.durationSec.toFixed(3)));
  const fadeOutStart = Math.max(0.5, Number((dur - 0.85).toFixed(3)));
  const expr = STYLE_MUSIC_EXPRESSIONS[params.style] || STYLE_MUSIC_EXPRESSIONS['deep-dive'];

  if (params.narrationWavPath && params.musicMode === 'built-in') {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        params.narrationWavPath,
        '-f',
        'lavfi',
        '-i',
        `aevalsrc=${expr}:s=24000:d=${dur}`,
        '-filter_complex',
        `[1:a]lowpass=f=680,afade=t=in:st=0:d=0.6,afade=t=out:st=${fadeOutStart}:d=0.85,volume=0.14[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=0.4:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[out]`,
        '-map',
        '[out]',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-c:a',
        'pcm_s16le',
        params.outputWavPath,
      ],
      { timeout: 60_000 }
    );
    return params.outputWavPath;
  }

  if (params.narrationWavPath && params.musicMode === 'none') {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        params.narrationWavPath,
        '-af',
        'loudnorm=I=-14:TP=-1.5:LRA=11',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-c:a',
        'pcm_s16le',
        params.outputWavPath,
      ],
      { timeout: 60_000 }
    );
    return params.outputWavPath;
  }

  if (params.musicMode === 'built-in') {
    // Captions-only mode with built-in ambient bed
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `aevalsrc=${expr}:s=24000:d=${dur}`,
        '-af',
        `lowpass=f=760,afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutStart}:d=0.85,volume=0.35,loudnorm=I=-16:TP=-1.5:LRA=11`,
        '-ac',
        '2',
        '-ar',
        '44100',
        '-c:a',
        'pcm_s16le',
        params.outputWavPath,
      ],
      { timeout: 60_000 }
    );
    return params.outputWavPath;
  }

  // Captions-only + no music: clean silent stereo track so Instagram/YouTube MP4 always has valid audio
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `anullsrc=r=44100:cl=stereo:d=${dur}`,
      '-c:a',
      'pcm_s16le',
      params.outputWavPath,
    ],
    { timeout: 30_000 }
  );
  return params.outputWavPath;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
