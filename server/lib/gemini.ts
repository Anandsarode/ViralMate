import {
  createPartFromUri,
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentResponse,
  type Schema,
} from '@google/genai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectHumanScore,
  humanizeText,
  lintCaption,
  scoreHook,
} from '../skills/instagram-agent/tools';
import {
  prepareAiWatchVideo,
  type VideoEnhancementPreset,
} from './videoProcessor';

export const PRIMARY_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

function extractRawErrorInfo(err: unknown): { code?: number; status?: string; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Unknown Gemini error');
  const statusNum = typeof (err as { status?: unknown })?.status === 'number'
    ? ((err as { status: number }).status)
    : undefined;

  // @google/genai often embeds JSON inside err.message
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed.error) {
        return {
          code: parsed.error.code ?? statusNum,
          status: parsed.error.status,
          message: parsed.error.message || rawMessage,
        };
      }
    } catch {
      // Fall through to raw message
    }
  }

  return {
    code: statusNum,
    message: rawMessage,
  };
}

export function formatGeminiError(err: unknown): string {
  const info = extractRawErrorInfo(err);
  const msg = info.message || 'AI request failed.';

  if (info.code === 429 || info.status === 'RESOURCE_EXHAUSTED' || /quota|rate.?limit|resource_exhausted/i.test(msg)) {
    return 'Gemini API quota limit reached for your current API key. Please wait a moment and retry, or select a billing-enabled API key in Settings > Secrets for higher limits.';
  }
  if (info.code === 503 || info.status === 'UNAVAILABLE' || /high demand|unavailable|overloaded/i.test(msg)) {
    return 'Gemini servers are temporarily experiencing high demand. Please retry in a few seconds.';
  }
  if (info.code === 403 || info.status === 'PERMISSION_DENIED' || /api_key_invalid|api key not valid/i.test(msg)) {
    return 'Gemini API key was rejected or lacks permission. Check your API key in Settings > Secrets.';
  }
  if (info.code === 404 || info.status === 'NOT_FOUND') {
    return 'The requested Gemini model was not found on this API endpoint. Please try again.';
  }
  return msg.length > 260 ? `${msg.slice(0, 260)}...` : msg;
}

function isQuotaError(err: unknown): boolean {
  const info = extractRawErrorInfo(err);
  return info.code === 429 || info.status === 'RESOURCE_EXHAUSTED' || /quota|resource_exhausted/i.test(info.message);
}

function isTransientDemandError(err: unknown): boolean {
  const info = extractRawErrorInfo(err);
  return (
    info.code === 503 ||
    info.code === 500 ||
    info.code === 504 ||
    info.status === 'UNAVAILABLE' ||
    info.status === 'INTERNAL' ||
    /high demand|unavailable|overloaded|ECONNRESET|ETIMEDOUT|fetch failed/i.test(info.message)
  );
}

export interface ResilientGenerateOptions {
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'];
  systemInstruction?: string;
  responseMimeType?: string;
  responseSchema?: Schema;
  useGoogleSearch?: boolean;
  thinkingLevel?: ThinkingLevel;
  fallbackOnAnyError?: boolean;
}

export interface ResilientGenerateResult {
  response: GenerateContentResponse;
  modelUsed: string;
  searchGroundingUsed: boolean;
}

let searchQuotaCooldownUntil = 0;

export async function generateContentResilient(
  options: ResilientGenerateOptions
): Promise<ResilientGenerateResult> {
  const ai = getGeminiClient();

  const buildConfig = (model: string, withSearch: boolean) => {
    const cfg: Record<string, unknown> = {};
    if (options.systemInstruction) cfg.systemInstruction = options.systemInstruction;
    if (options.responseMimeType) cfg.responseMimeType = options.responseMimeType;
    if (options.responseSchema) cfg.responseSchema = options.responseSchema;
    if (withSearch) cfg.tools = [{ googleSearch: {} }];
    if (options.thinkingLevel && model === PRIMARY_MODEL) {
      cfg.thinkingConfig = { thinkingLevel: options.thinkingLevel };
    }
    return Object.keys(cfg).length > 0 ? cfg : undefined;
  };

  const allowSearchNow = Boolean(options.useGoogleSearch) && Date.now() >= searchQuotaCooldownUntil;
  const attempts: Array<{ model: string; withSearch: boolean; delayMs: number }> = allowSearchNow
    ? [
        { model: PRIMARY_MODEL, withSearch: true, delayMs: 350 },
        { model: PRIMARY_MODEL, withSearch: false, delayMs: 650 },
        { model: FALLBACK_MODEL, withSearch: false, delayMs: 900 },
        { model: FALLBACK_MODEL, withSearch: false, delayMs: 0 },
      ]
    : [
        { model: PRIMARY_MODEL, withSearch: false, delayMs: 500 },
        { model: FALLBACK_MODEL, withSearch: false, delayMs: 900 },
        { model: FALLBACK_MODEL, withSearch: false, delayMs: 0 },
      ];

  let lastError: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const { model, withSearch, delayMs } = attempts[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: options.contents,
        config: buildConfig(model, withSearch),
      });
      return {
        response,
        modelUsed: model,
        searchGroundingUsed: withSearch,
      };
    } catch (err) {
      lastError = err;
      const quota = isQuotaError(err);
      const transient = isTransientDemandError(err);

      if (withSearch && quota) {
        // Remember for 60s that Google Search grounding quota is currently exhausted so follow-up calls respond fast
        searchQuotaCooldownUntil = Date.now() + 60_000;
      }

      if (!quota && !transient) {
        if (withSearch || (options.fallbackOnAnyError && i < attempts.length - 1)) {
          continue;
        }
        throw new Error(formatGeminiError(err));
      }

      if (transient && delayMs > 0 && i < attempts.length - 1) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  throw new Error(formatGeminiError(lastError));
}

export interface VideoEnhancementPlan {
  overallQualityScore: number;
  hookStrengthScore: number;
  visualEnhancements: string[];
  audioEnhancements: string[];
  pacingAndRetentionFixes: string[];
  recommendedPreset: VideoEnhancementPreset;
  presetReason: string;
}

export interface VideoAnalysisResult {
  subject: string;
  mainTopic: string;
  visualScenes: string[];
  speechSummary: string;
  detectedLanguage: string;
  intendedAudience: string;
  emotionalTone: string;
  contentCategory: string;
  reelTitle: string;
  openingHook: string;
  description: string;
  caption: string;
  hashtags: string[];
  keywords: string[];
  cta: string;
  coverRecommendation: string;
  alternativeCaptions: string[];
  videoEnhancementPlan: VideoEnhancementPlan;
}

const VALID_PRESETS = new Set<VideoEnhancementPreset>([
  'auto_balanced',
  'cinematic_punch',
  'bright_clean',
  'crisp_voice',
]);

function clampScore(value: unknown, fallback = 75): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function cleanStringList(input: unknown, maxItems = 18): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function normalizeVideoAnalysisResult(
  raw: Partial<VideoAnalysisResult>,
  fallbackCategory = 'General',
  fallbackLanguage = 'English'
): VideoAnalysisResult {
  const cleanField = (value: unknown, fallback = ''): string => {
    const str = typeof value === 'string' ? value.trim() : '';
    if (!str) return fallback;
    return humanizeText(str).cleaned || str;
  };

  const captionText = cleanField(raw.caption || raw.description, '');
  const descriptionText = cleanField(raw.description || raw.caption, captionText);
  const hashtags = Array.from(
    new Set(
      cleanStringList(raw.hashtags, 30)
        .map((tag) => (tag.startsWith('#') ? tag : `#${tag.replace(/\s+/g, '')}`))
        .filter((tag) => tag.length > 1)
    )
  );
  const rawPlan = raw.videoEnhancementPlan;
  const presetCandidate = rawPlan?.recommendedPreset as VideoEnhancementPreset | undefined;
  const recommendedPreset: VideoEnhancementPreset =
    presetCandidate && VALID_PRESETS.has(presetCandidate) ? presetCandidate : 'auto_balanced';

  const openingHook = cleanField(raw.openingHook, '');
  const hookMetric = openingHook ? scoreHook(openingHook).overall : 70;

  return {
    subject: typeof raw.subject === 'string' && raw.subject.trim() ? raw.subject.trim() : 'Reel Video',
    mainTopic: typeof raw.mainTopic === 'string' && raw.mainTopic.trim() ? raw.mainTopic.trim() : 'Short-form creator clip',
    visualScenes: cleanStringList(raw.visualScenes, 15),
    speechSummary:
      typeof raw.speechSummary === 'string' && raw.speechSummary.trim()
        ? raw.speechSummary.trim()
        : 'Visual-led video clip analyzed across frames and audio track.',
    detectedLanguage:
      typeof raw.detectedLanguage === 'string' && raw.detectedLanguage.trim()
        ? raw.detectedLanguage.trim()
        : fallbackLanguage,
    intendedAudience:
      typeof raw.intendedAudience === 'string' && raw.intendedAudience.trim()
        ? raw.intendedAudience.trim()
        : 'Instagram Reels viewers',
    emotionalTone:
      typeof raw.emotionalTone === 'string' && raw.emotionalTone.trim()
        ? raw.emotionalTone.trim()
        : 'Engaging',
    contentCategory:
      typeof raw.contentCategory === 'string' && raw.contentCategory.trim()
        ? raw.contentCategory.trim()
        : fallbackCategory,
    reelTitle: cleanField(raw.reelTitle, 'Instagram Reel'),
    openingHook,
    description: descriptionText,
    caption: captionText,
    hashtags,
    keywords: cleanStringList(raw.keywords, 20),
    cta: cleanField(raw.cta, 'Save this Reel and share it with someone who needs it.'),
    coverRecommendation:
      typeof raw.coverRecommendation === 'string' && raw.coverRecommendation.trim()
        ? raw.coverRecommendation.trim()
        : 'Choose a sharp, well-lit opening frame with high visual contrast and clear subject focus.',
    alternativeCaptions: cleanStringList(raw.alternativeCaptions, 5).map((c) => humanizeText(c).cleaned || c),
    videoEnhancementPlan: {
      overallQualityScore: clampScore(rawPlan?.overallQualityScore, 76),
      hookStrengthScore: clampScore(rawPlan?.hookStrengthScore, Math.round(hookMetric)),
      visualEnhancements: cleanStringList(rawPlan?.visualEnhancements, 6),
      audioEnhancements: cleanStringList(rawPlan?.audioEnhancements, 6),
      pacingAndRetentionFixes: cleanStringList(rawPlan?.pacingAndRetentionFixes, 6),
      recommendedPreset,
      presetReason:
        typeof rawPlan?.presetReason === 'string' && rawPlan.presetReason.trim()
          ? rawPlan.presetReason.trim()
          : 'Balanced exposure, subtle clarity, and -14 LUFS loudness normalization improve Instagram Reels retention.',
    },
  };
}

const INLINE_VIDEO_MAX_BYTES = 14 * 1024 * 1024; // 14 MB inline base64 cap for instant multimodal watch

export async function analyzeVideoWithGemini(
  filePath: string,
  mimeType: string,
  options: {
    title?: string;
    category?: string;
    language: string;
    customInstructions?: string;
    onStage?: (stage: string, progress: number) => void;
  }
): Promise<VideoAnalysisResult> {
  const ai = getGeminiClient();
  const tempDir = path.join(os.tmpdir(), 'viralmate-aiwatch');

  options.onStage?.('Preparing video stream for AI visual & audio inspection...', 15);
  const prepared = await prepareAiWatchVideo(filePath, mimeType, tempDir);

  let uploadedFileName: string | undefined;

  try {
    const durationNote =
      prepared.probe.durationSec > 0
        ? `Actual video duration: ${prepared.probe.durationSec.toFixed(1)} seconds (${prepared.probe.width}x${prepared.probe.height}, audio track: ${prepared.probe.hasAudio ? 'present' : 'silent'}).`
        : '';

    const prompt = [
      'Watch and listen to this uploaded Instagram Reel video carefully from start to finish across its visual frames, spoken dialogue, audio mood, pacing, lighting, and emotional arc.',
      durationNote,
      `Output all creator-facing copy (reelTitle, openingHook, description, caption, cta, alternativeCaptions) naturally in: ${options.language}.`,
      options.title ? `Creator working title: ${options.title}` : '',
      options.category ? `Selected category: ${options.category}` : '',
      options.customInstructions ? `Creator instructions: ${options.customInstructions}` : '',
      'CRITICAL REQUIREMENTS:',
      '- Ground every observation strictly in what is actually visible and audible in this video. Never invent scenes or dialogue.',
      '- reelTitle: crisp, scroll-stopping SEO title (under 90 chars).',
      '- openingHook: punchy first-3-seconds spoken or on-screen hook grounded in the actual video.',
      '- description & caption: complete, natural, human-sounding Instagram Reel description/caption with clean spacing and zero robotic AI clichés.',
      '- hashtags: 10 to 18 focused hashtags (each starting with #) and keywords: 8 to 15 searchable Instagram SEO keywords.',
      '- alternativeCaptions: 3 genuinely distinct options (1. short punchy, 2. storytelling, 3. value breakdown).',
      '- videoEnhancementPlan: concrete visual, audio, and pacing/retention upgrades based strictly on watching this clip, plus choose the best preset from: auto_balanced, cinematic_punch, bright_clean, crisp_voice.',
    ]
      .filter(Boolean)
      .join('\n');

    let mediaPart:
      | { inlineData: { mimeType: string; data: string } }
      | ReturnType<typeof createPartFromUri>;

    if (prepared.sizeBytes <= INLINE_VIDEO_MAX_BYTES) {
      options.onStage?.('Watching video scenes & audio with Gemini AI...', 45);
      const videoBytes = await fs.promises.readFile(prepared.filePath);
      mediaPart = {
        inlineData: {
          mimeType: prepared.mimeType,
          data: videoBytes.toString('base64'),
        },
      };
    } else {
      options.onStage?.('Uploading long video to Gemini media processor...', 35);
      const uploadedFile = await ai.files.upload({
        file: prepared.filePath,
        config: { mimeType: prepared.mimeType },
      });
      uploadedFileName = uploadedFile.name;

      let activeFile = uploadedFile;
      let fileState = activeFile.state;
      const deadline = Date.now() + 180_000;
      while (fileState === 'PROCESSING' && Date.now() < deadline) {
        options.onStage?.('Waiting for Gemini media processor to index video frames...', 55);
        await new Promise((r) => setTimeout(r, 2500));
        if (!uploadedFile.name) break;
        activeFile = await ai.files.get({ name: uploadedFile.name });
        fileState = activeFile.state;
      }

      if (fileState === 'FAILED') {
        throw new Error('Gemini media processing failed for this video format. Try exporting as H.264 MP4.');
      }
      if (!activeFile.uri) {
        throw new Error('Gemini media upload did not return a valid file URI.');
      }
      options.onStage?.('Watching video scenes & audio with Gemini AI...', 70);
      mediaPart = createPartFromUri(activeFile.uri, activeFile.mimeType || prepared.mimeType);
    }

    const { response } = await generateContentResilient({
      contents: [
        {
          role: 'user',
          parts: [mediaPart, { text: prompt }],
        },
      ],
      thinkingLevel: ThinkingLevel.LOW,
      fallbackOnAnyError: true,
      systemInstruction:
        'You are an expert Instagram Reels strategist, video editor, and multimodal analyst. Ground every title, description, hook, and enhancement recommendation strictly in what is actually visible and audible in the video.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING },
          mainTopic: { type: Type.STRING },
          visualScenes: { type: Type.ARRAY, items: { type: Type.STRING } },
          speechSummary: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
          intendedAudience: { type: Type.STRING },
          emotionalTone: { type: Type.STRING },
          contentCategory: { type: Type.STRING },
          reelTitle: { type: Type.STRING },
          openingHook: { type: Type.STRING },
          description: { type: Type.STRING },
          caption: { type: Type.STRING },
          hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
          keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
          cta: { type: Type.STRING },
          coverRecommendation: { type: Type.STRING },
          alternativeCaptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          videoEnhancementPlan: {
            type: Type.OBJECT,
            properties: {
              overallQualityScore: { type: Type.NUMBER },
              hookStrengthScore: { type: Type.NUMBER },
              visualEnhancements: { type: Type.ARRAY, items: { type: Type.STRING } },
              audioEnhancements: { type: Type.ARRAY, items: { type: Type.STRING } },
              pacingAndRetentionFixes: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendedPreset: { type: Type.STRING },
              presetReason: { type: Type.STRING },
            },
            required: [
              'overallQualityScore',
              'hookStrengthScore',
              'visualEnhancements',
              'audioEnhancements',
              'pacingAndRetentionFixes',
              'recommendedPreset',
              'presetReason',
            ],
          },
        },
        required: [
          'subject',
          'mainTopic',
          'visualScenes',
          'speechSummary',
          'detectedLanguage',
          'intendedAudience',
          'emotionalTone',
          'contentCategory',
          'reelTitle',
          'openingHook',
          'description',
          'caption',
          'hashtags',
          'keywords',
          'cta',
          'coverRecommendation',
          'alternativeCaptions',
          'videoEnhancementPlan',
        ],
      },
    });

    options.onStage?.('Polishing title, description, hooks & hashtags...', 92);
    const text = (response.text || '').trim();
    if (!text) {
      throw new Error('Gemini returned an empty video analysis response.');
    }
    const parsed = parseJsonFromMarkdownOrText<Partial<VideoAnalysisResult>>(text);
    return normalizeVideoAnalysisResult(parsed, options.category || 'General', options.language);
  } finally {
    if (prepared.isTemporary) {
      await fs.promises.unlink(prepared.filePath).catch(() => {});
    }
    if (uploadedFileName) {
      try {
        await ai.files.delete({ name: uploadedFileName });
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

export type CopyEnhancementGoal =
  | 'auto_optimize'
  | 'viral_hook'
  | 'saves_shares'
  | 'human_tone'
  | 'seo_discovery';

export interface CopySelfEnhanceResult {
  reelTitle: string;
  openingHook: string;
  caption: string;
  hashtags: string[];
  cta: string;
  improvementsApplied: string[];
  beforeMetrics: {
    hookScore: number;
    humanScore: number;
    captionIssues: number;
  };
  afterMetrics: {
    hookScore: number;
    humanScore: number;
    captionIssues: number;
  };
}

export async function enhanceVideoCopyWithGemini(payload: {
  subject: string;
  mainTopic: string;
  speechSummary: string;
  visualScenes: string[];
  language: string;
  goal: CopyEnhancementGoal;
  currentTitle: string;
  currentHook: string;
  currentCaption: string;
  currentHashtags: string[];
  currentCta: string;
}): Promise<CopySelfEnhanceResult> {
  const beforeHook = scoreHook(payload.currentHook || payload.currentTitle || '');
  const beforeHuman = detectHumanScore(`${payload.currentTitle}\n${payload.currentHook}\n${payload.currentCaption}`);
  const beforeLint = lintCaption(payload.currentCaption || '');

  const goalGuidance: Record<CopyEnhancementGoal, string> = {
    auto_optimize:
      'Upgrade EVERY field simultaneously: sharper scroll-stopping title, higher-retention first-3-second hook with specificity, natural human description/caption with clean line breaks, stronger save/share CTA, and targeted SEO hashtags.',
    viral_hook:
      'Focus intensely on making the title and first-3-second opening hook create immediate curiosity, tension, or contrast grounded in the video content.',
    saves_shares:
      'Restructure the description/caption into high-utility takeaway lines that viewers bookmark and send to friends, paired with a natural save/share CTA.',
    human_tone:
      'Strip out every trace of corporate, promotional, or robotic AI phrasing. Rewrite so it sounds like an authentic, sharp human creator speaking naturally.',
    seo_discovery:
      'Weave high-intent Instagram Search keywords naturally into the title, first two lines of the description, and 12-18 niche hashtags without keyword stuffing.',
  };

  const { response } = await generateContentResilient({
    thinkingLevel: ThinkingLevel.LOW,
    fallbackOnAnyError: true,
    systemInstruction:
      'You are an autonomous Instagram Reels copy editor. You self-critique draft video metadata using real quality signals and rewrite it to be markedly sharper, more human, and strictly truthful to the watched video.',
    contents: `Self-enhance this Instagram Reel metadata kit in ${payload.language}.

GOAL: ${goalGuidance[payload.goal] || goalGuidance.auto_optimize}

WATCHED VIDEO FACTS (do not invent anything outside these):
- Subject: ${payload.subject}
- Main Topic: ${payload.mainTopic}
- Speech / Audio Summary: ${payload.speechSummary}
- Visual Scenes: ${payload.visualScenes.slice(0, 8).join(' | ')}

CURRENT DRAFT:
- Title: ${payload.currentTitle}
- Opening Hook: ${payload.currentHook}
- Description / Caption: ${payload.currentCaption}
- Hashtags: ${payload.currentHashtags.join(' ')}
- CTA: ${payload.currentCta}

AUTOMATED QUALITY AUDIT OF CURRENT DRAFT:
- Hook Score: ${beforeHook.overall}/100 (${beforeHook.verdict})
- Human Naturalness Score: ${beforeHuman.overall}/100 (AI patterns flagged: ${beforeHuman.details.slopHits})
- Caption Lint Warnings: ${beforeLint.checks.filter((c) => c.status !== 'PASS').map((c) => `${c.name}: ${c.detail}`).join('; ') || 'None'}

Rewrite and upgrade the title, openingHook, caption (description), hashtags (10-18 tags starting with #), and cta, and list 3-5 concrete improvementsApplied.`,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        reelTitle: { type: Type.STRING },
        openingHook: { type: Type.STRING },
        caption: { type: Type.STRING },
        hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
        cta: { type: Type.STRING },
        improvementsApplied: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['reelTitle', 'openingHook', 'caption', 'hashtags', 'cta', 'improvementsApplied'],
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty enhancement response.');
  }

  const parsed = parseJsonFromMarkdownOrText<{
    reelTitle: string;
    openingHook: string;
    caption: string;
    hashtags: string[];
    cta: string;
    improvementsApplied: string[];
  }>(rawText);

  const reelTitle = humanizeText(parsed.reelTitle || payload.currentTitle).cleaned || payload.currentTitle;
  const openingHook = humanizeText(parsed.openingHook || payload.currentHook).cleaned || payload.currentHook;
  const caption = humanizeText(parsed.caption || payload.currentCaption).cleaned || payload.currentCaption;
  const cta = humanizeText(parsed.cta || payload.currentCta).cleaned || payload.currentCta;
  const hashtags = Array.from(
    new Set(
      cleanStringList(parsed.hashtags, 30)
        .map((t) => (t.startsWith('#') ? t : `#${t.replace(/\s+/g, '')}`))
        .filter((t) => t.length > 1)
    )
  );

  const afterHook = scoreHook(openingHook || reelTitle);
  const afterHuman = detectHumanScore(`${reelTitle}\n${openingHook}\n${caption}`);
  const afterLint = lintCaption(caption);

  return {
    reelTitle,
    openingHook,
    caption,
    hashtags: hashtags.length > 0 ? hashtags : payload.currentHashtags,
    cta,
    improvementsApplied: cleanStringList(parsed.improvementsApplied, 6),
    beforeMetrics: {
      hookScore: Math.round(beforeHook.overall),
      humanScore: Math.round(beforeHuman.overall),
      captionIssues: beforeLint.checks.filter((c) => c.status !== 'PASS').length,
    },
    afterMetrics: {
      hookScore: Math.round(afterHook.overall),
      humanScore: Math.round(afterHuman.overall),
      captionIssues: afterLint.checks.filter((c) => c.status !== 'PASS').length,
    },
  };
}

export interface GroundedSource {
  title: string;
  uri: string;
}

export interface TrendItem {
  trendName: string;
  whyTrending: string;
  relevanceToNiche: string;
  freshness: string;
  growthOpportunity: string;
  evidenceSummary: string;
  suggestedReelIdea: string;
  suggestedHook: string;
  suggestedCaption: string;
  recommendedHashtags: string[];
  formatType: string;
}

export interface TrendResearchReport {
  reportDate: string;
  summary: string;
  trends: TrendItem[];
  audioAndFormatNotes: string[];
  sources: GroundedSource[];
}

function extractGroundingSources(response: {
  candidates?: Array<{
    groundingMetadata?: {
      groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
    };
  }>;
}): GroundedSource[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seen = new Set<string>();
  const sources: GroundedSource[] = [];
  for (const c of chunks) {
    const uri = c.web?.uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({
        title: c.web?.title || uri,
        uri,
      });
    }
  }
  return sources.slice(0, 20);
}

function parseJsonFromMarkdownOrText<T>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('Model output did not contain a valid JSON object.');
  }
  return JSON.parse(candidate.slice(start, end + 1)) as T;
}

export async function researchTrendsWithGemini(params: {
  country: string;
  targetAudience: string;
  language: string;
  niche: string;
  industry: string;
  ageGroup: string;
}): Promise<TrendResearchReport> {
  const today = new Date().toISOString().slice(0, 10);

  const prompt = `Conduct real-time web research for Instagram Reels & short-form video trends as of ${today}.
Target profile:
- Country/Region: ${params.country}
- Niche: ${params.niche}
- Industry: ${params.industry}
- Target Audience: ${params.targetAudience}
- Target Age Group: ${params.ageGroup}
- Content Language: ${params.language}

CRITICAL RULES:
- Use Google Search when available to verify real current topics, seasonal/event moments, emerging formats, and creator patterns.
- NEVER fabricate exact view counts, fake viral percentages, or unsupported statistics. Only cite verifiable observations.
- Write suggestedReelIdea, suggestedHook, and suggestedCaption in ${params.language}.
- Return ONLY a valid JSON object with this exact shape:
{
  "reportDate": "${today}",
  "summary": "2-3 sentence evidence-backed executive summary",
  "audioAndFormatNotes": ["3-5 concrete notes on current editing styles, pacing, or audio trends observed publicly"],
  "trends": [
    {
      "trendName": "...",
      "whyTrending": "Evidence-backed explanation",
      "relevanceToNiche": "...",
      "freshness": "Emerging | Rising | Peak | Seasonal",
      "growthOpportunity": "High | Medium | Niche-Specific",
      "evidenceSummary": "What real public signals/news/events support this trend",
      "suggestedReelIdea": "...",
      "suggestedHook": "...",
      "suggestedCaption": "...",
      "recommendedHashtags": ["#tag1", "#tag2"],
      "formatType": "Tutorial | Storytime | Breakdown | Comparison | Behind-the-Scenes | POV"
    }
  ]
}
Include 6 distinct, high-signal trends.`;

  const { response } = await generateContentResilient({
    contents: prompt,
    useGoogleSearch: true,
    systemInstruction:
      'You are a rigorous social media trend researcher. Ground every trend in verifiable public signals and explicitly avoid fabricated statistics.',
  });

  const sources = extractGroundingSources(response);
  const parsed = parseJsonFromMarkdownOrText<Omit<TrendResearchReport, 'sources'>>(response.text || '');

  return {
    reportDate: parsed.reportDate || today,
    summary: parsed.summary || '',
    trends: Array.isArray(parsed.trends) ? parsed.trends.slice(0, 10) : [],
    audioAndFormatNotes: Array.isArray(parsed.audioAndFormatNotes) ? parsed.audioAndFormatNotes : [],
    sources,
  };
}

export interface AlgorithmGrowthReport {
  measuredSummary: string;
  aiPredictionsDisclaimer: string;
  bestPerformingContent: string[];
  formatsNeedingImprovement: string[];
  winningHooks: string[];
  highPotentialTopics: string[];
  recommendedPostingFrequency: string;
  nextContentStrategy: Array<{ step: string; rationale: string; metricToWatch: string }>;
}

export async function generateAlgorithmReportWithGemini(payload: {
  accountUsername: string;
  followersCount: number;
  reach28d: number;
  impressions28d: number;
  engagementRate: number;
  niche: string;
  mediaSnapshots: Array<{
    caption: string;
    mediaProductType: string;
    timestamp: string;
    likeCount: number;
    commentsCount: number;
    reach: number | null;
    plays: number | null;
    saved: number | null;
    shares: number | null;
    avgWatchTimeMs: number | null;
  }>;
}): Promise<AlgorithmGrowthReport> {
  const { response } = await generateContentResilient({
    contents: `Analyze this real measured Instagram Professional account dataset and produce an evidence-based growth report.
Account: @${payload.accountUsername} (Niche: ${payload.niche})
Measured metrics:
- Followers: ${payload.followersCount}
- 28-day Reach: ${payload.reach28d}
- 28-day Views/Impressions: ${payload.impressions28d}
- Calculated Engagement Rate: ${payload.engagementRate.toFixed(2)}%
Recent synced posts/Reels (${payload.mediaSnapshots.length} items):
${JSON.stringify(payload.mediaSnapshots.slice(0, 15), null, 2)}

CRITICAL RULES:
- Clearly distinguish measured Instagram Graph API data from AI strategic predictions.
- Do NOT claim access to Instagram's private ranking source code or confidential algorithm weights.
- Reference specific posts/captions from the dataset when identifying patterns.`,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        measuredSummary: { type: Type.STRING },
        aiPredictionsDisclaimer: { type: Type.STRING },
        bestPerformingContent: { type: Type.ARRAY, items: { type: Type.STRING } },
        formatsNeedingImprovement: { type: Type.ARRAY, items: { type: Type.STRING } },
        winningHooks: { type: Type.ARRAY, items: { type: Type.STRING } },
        highPotentialTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendedPostingFrequency: { type: Type.STRING },
        nextContentStrategy: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              step: { type: Type.STRING },
              rationale: { type: Type.STRING },
              metricToWatch: { type: Type.STRING },
            },
            required: ['step', 'rationale', 'metricToWatch'],
          },
        },
      },
      required: [
        'measuredSummary',
        'aiPredictionsDisclaimer',
        'bestPerformingContent',
        'formatsNeedingImprovement',
        'winningHooks',
        'highPotentialTopics',
        'recommendedPostingFrequency',
        'nextContentStrategy',
      ],
    },
  });

  const text = (response.text || '').trim();
  if (!text) {
    throw new Error('Gemini returned an empty algorithm analysis report.');
  }
  return JSON.parse(text) as AlgorithmGrowthReport;
}

export interface CompetitorPublicAnalysis {
  username: string;
  publicOverview: string;
  contentCategories: string[];
  estimatedPostingCadence: string;
  reelsPatterns: string[];
  notablePublicThemes: string[];
  engagementSignals: string;
  contentGapsAndOpportunities: string[];
  differentiationIdeas: string[];
  dataBoundaryNote: string;
  sources: GroundedSource[];
}

export async function researchCompetitorPublicWithGemini(
  username: string,
  niche: string
): Promise<CompetitorPublicAnalysis> {
  const prompt = `Research publicly available web information about the public Instagram creator or brand "@${username}" in the "${niche}" niche.
CRITICAL COMPLIANCE RULES:
- Use ONLY publicly accessible information (public profiles, interviews, media coverage, public cross-posted Reels/videos, brand pages).
- NEVER claim to have scraped private Instagram metrics, private analytics, or hidden engagement rates.
- If limited public information exists for @${username}, state that transparently instead of inventing statistics.
- Return ONLY a valid JSON object matching:
{
  "username": "${username}",
  "publicOverview": "...",
  "contentCategories": ["..."],
  "estimatedPostingCadence": "Publicly observed cadence or 'Not publicly verifiable'",
  "reelsPatterns": ["..."],
  "notablePublicThemes": ["..."],
  "engagementSignals": "Publicly visible audience reactions/community themes without fabricating private metrics",
  "contentGapsAndOpportunities": ["..."],
  "differentiationIdeas": ["..."],
  "dataBoundaryNote": "Explicit note on what comes from public information vs what requires Meta Business Discovery API"
}`;

  const { response } = await generateContentResilient({
    contents: prompt,
    useGoogleSearch: true,
    systemInstruction:
      'You are an ethical competitive intelligence analyst. Strictly rely on publicly accessible information and explicitly distinguish verified public facts from strategic inference.',
  });

  const sources = extractGroundingSources(response);
  const parsed = parseJsonFromMarkdownOrText<Omit<CompetitorPublicAnalysis, 'sources'>>(response.text || '');

  return {
    ...parsed,
    username,
    sources,
  };
}

export async function askGrowthAssistantWithGemini(payload: {
  question: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  accountContext: {
    connected: boolean;
    username?: string;
    followersCount?: number;
    reach28d?: number;
    engagementRate?: number;
    recentMedia?: Array<{
      caption: string;
      likeCount: number;
      commentsCount: number;
      reach: number | null;
      plays: number | null;
      saved: number | null;
      shares: number | null;
      timestamp: string;
    }>;
  };
  preferences: {
    country: string;
    language: string;
    niche: string;
    timezone: string;
  };
  recentTrends?: Array<{ trendName: string; freshness: string }>;
}): Promise<{ answer: string; sources: GroundedSource[]; modelUsed?: string; searchGroundingUsed?: boolean }> {
  const contextBlock = [
    `User Preferences: Country=${payload.preferences.country}, Niche=${payload.preferences.niche}, Language=${payload.preferences.language}, Timezone=${payload.preferences.timezone}.`,
    payload.accountContext.connected
      ? `Connected Instagram Account (@${payload.accountContext.username}): Followers=${payload.accountContext.followersCount ?? 0}, 28d Reach=${payload.accountContext.reach28d ?? 0}, Engagement Rate=${(payload.accountContext.engagementRate ?? 0).toFixed(2)}%. Recent synced posts: ${JSON.stringify(payload.accountContext.recentMedia?.slice(0, 10) || [])}`
      : 'Connected Instagram Account: Not connected yet. Explicitly note when answering account-specific questions that connecting an Instagram Professional account will unlock measured post-level analytics.',
    payload.recentTrends?.length
      ? `User's latest saved trend report topics: ${payload.recentTrends.map((t) => `${t.trendName} (${t.freshness})`).join(', ')}.`
      : 'No saved trend report yet.',
  ].join('\n');

  const contents = [
    ...payload.history.slice(-10).map((m) => ({
      role: m.role,
      parts: [{ text: m.text }],
    })),
    {
      role: 'user' as const,
      parts: [{ text: payload.question }],
    },
  ];

  const { response, modelUsed, searchGroundingUsed } = await generateContentResilient({
    contents,
    useGoogleSearch: true,
    systemInstruction: `You are VIRALMATE AI's Instagram Growth Strategist.
Use the creator's real connected account context (and live web search when available) to give concrete, evidence-based, actionable guidance—never generic motivational filler or fabricated metrics.
Clearly distinguish measured account data from AI strategic predictions.

LIVE CONTEXT:
${contextBlock}`,
  });

  const answer = (response.text || '').trim();
  if (!answer) {
    throw new Error('Gemini returned an empty response. Please rephrase and try again.');
  }

  return {
    answer,
    sources: extractGroundingSources(response),
    modelUsed,
    searchGroundingUsed,
  };
}
