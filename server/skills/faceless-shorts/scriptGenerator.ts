import { ThinkingLevel, Type } from '@google/genai';
import {
  type FacelessScriptLine,
  type FacelessShotMotif,
  type FacelessStyleId,
  type FacelessTimedLine,
  type FacelessWordTiming,
} from '../../../shared/facelessCanvasEngine';
import { generateContentResilient } from '../../lib/gemini';
import { humanizeText } from '../instagram-agent/tools';
import {
  estimateFacelessTiming,
  FACELESS_STYLES,
  recommendFacelessStyle,
  type FacelessVoiceId,
} from './timing';

export interface FacelessScriptGenerationInput {
  topic: string;
  style?: FacelessStyleId;
  targetDurationSec?: number;
  language?: string;
  endHandle?: string;
  customNotes?: string;
  speed?: number;
}

export interface FacelessScriptMetadata {
  reelTitle: string;
  openingHook: string;
  description: string;
  hashtags: string[];
  youtubeTags: string[];
  sources: string[];
}

export interface FacelessGeneratedScript {
  title: string;
  topic: string;
  style: FacelessStyleId;
  recommendedVoice: FacelessVoiceId;
  language: string;
  endHandle: string;
  lines: FacelessScriptLine[];
  metadata: FacelessScriptMetadata;
  previewTiming: {
    duration: number;
    estimated: boolean;
    lines: FacelessTimedLine[];
    words: FacelessWordTiming[];
  };
}

const VALID_MOTIFS = new Set<FacelessShotMotif>([
  'xray_body',
  'brain_signal',
  'heart_pulse',
  'micro_cells',
  'mystery_dossier',
  'spotlight_figure',
  'survival_step',
  'warning_alert',
  'map_route',
  'timeline_date',
  'cartoon_story',
  'money_twist',
]);

const STYLE_MOTIF_DEFAULTS: Record<FacelessStyleId, FacelessShotMotif[]> = {
  'deep-dive': ['xray_body', 'brain_signal', 'heart_pulse', 'micro_cells'],
  'night-file': ['spotlight_figure', 'mystery_dossier', 'warning_alert', 'timeline_date'],
  'inside-out': ['xray_body', 'micro_cells', 'brain_signal', 'heart_pulse'],
  'stick-story': ['survival_step', 'warning_alert', 'spotlight_figure', 'brain_signal'],
  'paper-atlas': ['map_route', 'timeline_date', 'mystery_dossier', 'warning_alert'],
  'tall-tale': ['cartoon_story', 'money_twist', 'spotlight_figure', 'timeline_date'],
};

const STYLE_WRITING_GUIDES: Record<FacelessStyleId, string> = {
  'deep-dive':
    'Write like a sharp science/body explainer ("What happens to your body if..."). Open mid-action in the first cut, step visually through what happens inside the body or system, and end with a crisp memorable punchline.',
  'night-file':
    'Write like a gripping noir case-file documentary about an unsolved mystery or unexplained event. Open with the eerie date, place, or anomaly. Build tension cut by cut, cite real concrete details, and close on the lingering mystery.',
  'inside-out':
    'Write a fast, crisp 2D cutaway explainer ("What happens when..."). Short punchy sentences, clear cause-and-effect visuals, energetic pacing, and vivid concrete mechanisms.',
  'stick-story':
    'Write a practical "What would you do if..." survival or life-hack sequence. Open with the sudden scenario, then walk through 3 to 5 clear numbered survival steps (put "STEP 01", "STEP 02", etc. in badgeText) with why each step matters.',
  'paper-atlas':
    'Write a tight historical narrative with dates, routes, and turning points. Put key dates or places in badgeText (like "1666" or "ROME · 44 BC") so the cut-paper map and gold ribbon anchor each cut.',
  'tall-tale':
    'Write a funny, clever true story or loophole tale in snappy conversational English. Keep caption chunks super punchy (1 to 2 words per chunk separated by |) and build to the twist.',
};

function parseJsonObject<T>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('Gemini returned a non-JSON script response.');
  }
  return JSON.parse(candidate.slice(start, end + 1)) as T;
}

function buildFallbackCaps(text: string, style: FacelessStyleId): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const chunkSize = style === 'tall-tale' ? 2 : 3;
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    const slice = words.slice(i, i + chunkSize);
    // Highlight the longest meaningful word in each chunk
    let bestIdx = 0;
    let bestLen = 0;
    slice.forEach((w, idx) => {
      const cleanLen = w.replace(/[^a-zA-Z0-9]/g, '').length;
      if (cleanLen > bestLen) {
        bestLen = cleanLen;
        bestIdx = idx;
      }
    });
    if (bestLen >= 4) {
      slice[bestIdx] = `*${slice[bestIdx]}`;
    }
    chunks.push(slice.join(' '));
  }
  return chunks.join(' | ');
}

export async function generateFacelessScriptWithGemini(
  input: FacelessScriptGenerationInput
): Promise<FacelessGeneratedScript> {
  const topic = input.topic.trim();
  if (!topic) {
    throw new Error('Enter a topic for your Faceless Short.');
  }

  const style: FacelessStyleId =
    input.style && FACELESS_STYLES.some((s) => s.id === input.style)
      ? input.style
      : recommendFacelessStyle(topic);

  const styleMeta = FACELESS_STYLES.find((s) => s.id === style) || FACELESS_STYLES[0];
  const targetDurationSec = Math.max(20, Math.min(60, Math.round(input.targetDurationSec || 35)));
  const language = (input.language || 'English').trim() || 'English';
  const endHandle = (input.endHandle || '').trim();
  const speed = input.speed && input.speed > 0 ? input.speed : 1.0;

  const targetWords = Math.round(targetDurationSec * 2.55 * speed);
  const targetCuts = Math.max(8, Math.min(18, Math.round(targetDurationSec / 2.6)));
  const preferredMotifs = STYLE_MOTIF_DEFAULTS[style];

  const prompt = [
    `Create a complete, high-retention 9:16 Faceless Short script & shot plan in ${language}.`,
    `TOPIC: ${topic}`,
    `VISUAL STYLE: ${styleMeta.name} (${style}) — ${styleMeta.tagline}`,
    `STYLE DIRECTION: ${STYLE_WRITING_GUIDES[style]}`,
    `TARGET LENGTH: ~${targetDurationSec} seconds (~${targetWords} spoken words split into ${targetCuts} visual cuts).`,
    input.customNotes ? `CREATOR NOTES: ${input.customNotes.trim()}` : '',
    '',
    'CRITICAL SCRIPTING RULES (follow strictly):',
    '1. Write like talking to a sharp friend — NO "Ever wondered...", NO "Did you know...", NO "Let us dive in", NO "In conclusion", NO clickbait hype.',
    '2. Every sentence must flow naturally across 1 to 2 visual cuts (each cut 1.5 to 3.5 seconds). If a sentence splits across two cuts, end cut 1 without a period and set gap: 0 so TTS speaks the whole sentence smoothly in one breath.',
    '3. Write numbers as spoken words in "text" (e.g. "twenty-four hours", "nineteen seventy-one", "sixty percent") so AI TTS pronounces them cleanly.',
    '4. For each cut, write "caps" using short on-screen caption chunks separated by " | " (2-4 words per chunk; 1-2 words for tall-tale) and prefix 1 key word per chunk with "*" so it highlights yellow (e.g. "Your brain *switches off | in *thirty seconds").',
    `5. Pick a matching "motif" for each cut from: ${Array.from(VALID_MOTIFS).join(', ')} (favor ${preferredMotifs.join(', ')} for this style).`,
    '6. Include a short crisp "badgeText" (2-14 chars like "HOUR 01", "STEP 02", "1971", "98.6°F") on key cuts where a label adds clarity, or empty string when not needed.',
    '7. Include 2-4 grounded real-world fact "sources" (organizations, scientific bodies, historical archives, or verified facts) supporting the script.',
    '8. Also generate ready-to-publish social metadata: reelTitle (under 70 chars), openingHook, description (2-3 punchy human lines), hashtags (6-10 focused tags starting with #), and youtubeTags (6-10 plain keywords).',
  ]
    .filter(Boolean)
    .join('\n');

  const { response } = await generateContentResilient({
    contents: prompt,
    thinkingLevel: ThinkingLevel.LOW,
    fallbackOnAnyError: true,
    useGoogleSearch: false,
    systemInstruction:
      'You are an award-winning short-form faceless video director and factual scriptwriter for Instagram Reels and YouTube Shorts. Return strictly structured JSON with natural spoken narration, exact word-synced caption chunks, visual cut motifs, and verifiable facts.',
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        reelTitle: { type: Type.STRING },
        openingHook: { type: Type.STRING },
        description: { type: Type.STRING },
        hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
        youtubeTags: { type: Type.ARRAY, items: { type: Type.STRING } },
        sources: { type: Type.ARRAY, items: { type: Type.STRING } },
        lines: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING },
              caps: { type: Type.STRING },
              gap: { type: Type.NUMBER },
              motif: { type: Type.STRING },
              badgeText: { type: Type.STRING },
              visualNote: { type: Type.STRING },
            },
            required: ['text', 'caps', 'motif', 'visualNote'],
          },
        },
      },
      required: [
        'title',
        'reelTitle',
        'openingHook',
        'description',
        'hashtags',
        'youtubeTags',
        'sources',
        'lines',
      ],
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty Faceless Short script.');
  }

  const parsed = parseJsonObject<{
    title?: string;
    reelTitle?: string;
    openingHook?: string;
    description?: string;
    hashtags?: string[];
    youtubeTags?: string[];
    sources?: string[];
    lines?: Array<{
      text?: string;
      caps?: string;
      gap?: number;
      motif?: string;
      badgeText?: string;
      visualNote?: string;
    }>;
  }>(rawText);

  const rawLines = Array.isArray(parsed.lines) ? parsed.lines : [];
  if (rawLines.length === 0) {
    throw new Error('Gemini did not generate any narration cuts. Please try again.');
  }

  const cleanedLines: FacelessScriptLine[] = rawLines
    .map((ln, idx): FacelessScriptLine | null => {
      const spokenRaw = typeof ln.text === 'string' ? ln.text.trim() : '';
      if (!spokenRaw) return null;
      const spoken = humanizeText(spokenRaw).cleaned || spokenRaw;
      const capsRaw = typeof ln.caps === 'string' ? ln.caps.trim() : '';
      const caps = capsRaw || buildFallbackCaps(spoken, style);
      const motifCandidate = (ln.motif || '').trim() as FacelessShotMotif;
      const motif: FacelessShotMotif = VALID_MOTIFS.has(motifCandidate)
        ? motifCandidate
        : preferredMotifs[idx % preferredMotifs.length];
      const badgeText =
        typeof ln.badgeText === 'string' && ln.badgeText.trim()
          ? ln.badgeText.trim().slice(0, 24)
          : undefined;
      const visualNote =
        typeof ln.visualNote === 'string' && ln.visualNote.trim()
          ? ln.visualNote.trim().slice(0, 180)
          : undefined;
      const endsSentence = /[.?!]["')]*$/.test(spoken);
      const gap =
        typeof ln.gap === 'number' && Number.isFinite(ln.gap)
          ? Math.max(0, Math.min(0.8, ln.gap))
          : endsSentence
            ? 0.28
            : 0;

      return {
        text: spoken,
        caps,
        gap,
        motif,
        badgeText,
        visualNote,
      };
    })
    .filter((item): item is FacelessScriptLine => item !== null)
    .slice(0, 22);

  if (cleanedLines.length === 0) {
    throw new Error('Generated script contained no valid spoken cuts.');
  }

  const title =
    humanizeText(parsed.title || parsed.reelTitle || topic).cleaned ||
    parsed.reelTitle ||
    topic;
  const reelTitle =
    humanizeText(parsed.reelTitle || title).cleaned || title;
  const openingHook =
    humanizeText(parsed.openingHook || cleanedLines[0].text).cleaned || cleanedLines[0].text;
  const description =
    humanizeText(parsed.description || `${openingHook}\n\nSave this breakdown for later.`).cleaned ||
    openingHook;

  const hashtags = Array.from(
    new Set(
      (Array.isArray(parsed.hashtags) ? parsed.hashtags : [])
        .map((t) => (typeof t === 'string' ? t.trim() : ''))
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t.replace(/\s+/g, '')}`))
    )
  ).slice(0, 12);

  const youtubeTags = (Array.isArray(parsed.youtubeTags) ? parsed.youtubeTags : [])
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean)
    .slice(0, 12);

  const sources = (Array.isArray(parsed.sources) ? parsed.sources : [])
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean)
    .slice(0, 6);

  const previewTiming = estimateFacelessTiming({
    lines: cleanedLines,
    speed,
    lead: 0.4,
    gap: 0.28,
    outro: 0.9,
  });

  return {
    title,
    topic,
    style,
    recommendedVoice: styleMeta.defaultVoice,
    language,
    endHandle,
    lines: cleanedLines,
    metadata: {
      reelTitle,
      openingHook,
      description,
      hashtags,
      youtubeTags,
      sources,
    },
    previewTiming,
  };
}
