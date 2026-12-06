import { GoogleGenAI, Type, type GenerateContentResponse, type Schema } from '@google/genai';
import { humanizeText } from '../skills/instagram-agent/tools';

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

  const buildConfig = (withSearch: boolean) => {
    const cfg: Record<string, unknown> = {};
    if (options.systemInstruction) cfg.systemInstruction = options.systemInstruction;
    if (options.responseMimeType) cfg.responseMimeType = options.responseMimeType;
    if (options.responseSchema) cfg.responseSchema = options.responseSchema;
    if (withSearch) cfg.tools = [{ googleSearch: {} }];
    return Object.keys(cfg).length > 0 ? cfg : undefined;
  };

  const allowSearchNow = Boolean(options.useGoogleSearch) && Date.now() >= searchQuotaCooldownUntil;
  const attempts: Array<{ model: string; withSearch: boolean }> = allowSearchNow
    ? [
        { model: PRIMARY_MODEL, withSearch: true },
        { model: PRIMARY_MODEL, withSearch: false },
        { model: FALLBACK_MODEL, withSearch: false },
      ]
    : [
        { model: PRIMARY_MODEL, withSearch: false },
        { model: FALLBACK_MODEL, withSearch: false },
      ];

  let lastError: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const { model, withSearch } = attempts[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: options.contents,
        config: buildConfig(withSearch),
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
        if (withSearch) {
          continue;
        }
        throw new Error(formatGeminiError(err));
      }

      if (transient && i < attempts.length - 1) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  throw new Error(formatGeminiError(lastError));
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
  caption: string;
  hashtags: string[];
  keywords: string[];
  cta: string;
  coverRecommendation: string;
  alternativeCaptions: string[];
}

export async function analyzeVideoWithGemini(
  filePath: string,
  mimeType: string,
  options: {
    title?: string;
    category?: string;
    language: string;
    customInstructions?: string;
  }
): Promise<VideoAnalysisResult> {
  const ai = getGeminiClient();

  const uploadedFile = await ai.files.upload({
    file: filePath,
    config: { mimeType },
  });

  try {
    // Poll until Gemini Files API finishes processing the video
    let fileState = uploadedFile.state;
    let activeFile = uploadedFile;
    const deadline = Date.now() + 180_000;
    while (fileState === 'PROCESSING' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2500));
      if (!uploadedFile.name) break;
      activeFile = await ai.files.get({ name: uploadedFile.name });
      fileState = activeFile.state;
    }

    if (fileState === 'FAILED') {
      throw new Error('Gemini media processing failed for this video format. Try exporting as H.264 MP4.');
    }

    const prompt = [
      'Analyze this uploaded Instagram Reel video carefully across its visual frames, audio, speech/dialogue, pacing, and emotional arc.',
      `Output all creator-facing copy (reelTitle, openingHook, caption, cta, alternativeCaptions) naturally in: ${options.language}.`,
      options.title ? `Creator working title: ${options.title}` : '',
      options.category ? `Selected category: ${options.category}` : '',
      options.customInstructions ? `Creator instructions: ${options.customInstructions}` : '',
      'Write human, grounded, non-robotic copy. Avoid generic cliches, overuse of emojis, or fake promises.',
      'Provide 10 to 18 focused hashtags (each starting with #) and 8 to 15 SEO keywords.',
      'Provide 3 genuinely distinct alternative captions (short punchy, storytelling, value-breakdown).',
    ]
      .filter(Boolean)
      .join('\n');

    const { response } = await generateContentResilient({
      contents: [
        activeFile,
        { text: prompt },
      ],
      systemInstruction:
        'You are an expert Instagram Reels strategist and multimodal video analyst. Ground every observation strictly in what is actually visible and audible in the video.',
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
          caption: { type: Type.STRING },
          hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
          keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
          cta: { type: Type.STRING },
          coverRecommendation: { type: Type.STRING },
          alternativeCaptions: { type: Type.ARRAY, items: { type: Type.STRING } },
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
          'caption',
          'hashtags',
          'keywords',
          'cta',
          'coverRecommendation',
          'alternativeCaptions',
        ],
      },
    });

    const text = (response.text || '').trim();
    if (!text) {
      throw new Error('Gemini returned an empty video analysis response.');
    }
    const parsed = JSON.parse(text) as VideoAnalysisResult;
    // Automatically run installed /ig-human quality gate on generated video Reel copy
    return {
      ...parsed,
      reelTitle: humanizeText(parsed.reelTitle || '').cleaned || parsed.reelTitle,
      openingHook: humanizeText(parsed.openingHook || '').cleaned || parsed.openingHook,
      caption: humanizeText(parsed.caption || '').cleaned || parsed.caption,
      cta: humanizeText(parsed.cta || '').cleaned || parsed.cta,
      alternativeCaptions: (parsed.alternativeCaptions || []).map((c) => humanizeText(c).cleaned || c),
    };
  } finally {
    if (uploadedFile.name) {
      try {
        await ai.files.delete({ name: uploadedFile.name });
      } catch {
        // Ignore cleanup failure
      }
    }
  }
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
