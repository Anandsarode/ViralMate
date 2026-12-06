import { generateContentResilient } from '../../lib/gemini';
import {
  buildBeatSheet,
  detectHumanScore,
  getHooksData,
  getProfileRubric,
  humanizeText,
  lintCaption,
  rankHooks,
  rankSwipeOutliers,
  type BeatSheetResult,
  type CaptionLintResult,
  type HookScoreResult,
  type HumanizeReport,
  type HumanScoreReport,
  type RankedSwipeEntry,
} from './tools';

export type AgentSkillId =
  | 'ig-reel'
  | 'ig-viral'
  | 'ig-caption'
  | 'ig-carousel'
  | 'ig-story'
  | 'ig-profile'
  | 'ig-plan'
  | 'ig-human'
  | 'ig-comment'
  | 'ig-reply'
  | 'ig-dm'
  | 'ig-repurpose'
  | 'ig-audit';

export interface SkillMetadata {
  id: AgentSkillId;
  command: string;
  name: string;
  category: 'Creation' | 'Research & Strategy' | 'Engagement' | 'Quality Gate';
  description: string;
  deterministicTools: string[];
  connectsTo: AgentSkillId[];
}

export const INSTALLED_SKILLS: SkillMetadata[] = [
  {
    id: 'ig-reel',
    command: '/ig-reel',
    name: 'Reel Script & Hook Architect',
    category: 'Creation',
    description: 'Turns an idea into 3 scored hooks from 26 proven formulas, spoken script, on-screen text, timed beat sheet, and linted caption.',
    deterministicTools: ['26 Hook Formulas', '5-Check Hook Scorer', 'Timed Beat Sheet', 'Caption Linter', 'Humanizer Gate'],
    connectsTo: ['ig-caption', 'ig-human', 'ig-story'],
  },
  {
    id: 'ig-viral',
    command: '/ig-viral',
    name: 'Viral Outlier & Swipe Researcher',
    category: 'Research & Strategy',
    description: 'Researches real high-performing Reels patterns in your niche via live search, ranks by outlier multiple over median, and classifies hook formulas.',
    deterministicTools: ['Outlier Multiple Ranker', '26-Formula Classifier'],
    connectsTo: ['ig-plan', 'ig-reel', 'ig-carousel'],
  },
  {
    id: 'ig-caption',
    command: '/ig-caption',
    name: 'Caption Writer & 125-Char Linter',
    category: 'Creation',
    description: 'Writes natural captions with exact 125-character feed truncation preview, enforces the 5-hashtag cap, concrete opening, and single CTA.',
    deterministicTools: ['125-Char Feed Preview', '5-Hashtag Cap Linter', 'Humanizer Gate'],
    connectsTo: ['ig-human', 'ig-dm'],
  },
  {
    id: 'ig-carousel',
    command: '/ig-carousel',
    name: 'Carousel Slide Architect',
    category: 'Creation',
    description: 'Designs 1080x1350 swipe posts with swipe-earning covers, slide-by-slide pacing, visual layout notes, and save-focused endings.',
    deterministicTools: ['Hook Scorer', 'Humanizer Gate'],
    connectsTo: ['ig-caption', 'ig-human'],
  },
  {
    id: 'ig-story',
    command: '/ig-story',
    name: 'Daily Story Sequence & DM Funnel',
    category: 'Creation',
    description: 'Builds daily 4-6 frame Story arcs with strategic poll, slider, question, and keyword-reply stickers that start inbound DMs naturally.',
    deterministicTools: ['Humanizer Gate'],
    connectsTo: ['ig-dm', 'ig-human'],
  },
  {
    id: 'ig-profile',
    command: '/ig-profile',
    name: '100-Point Profile Auditor',
    category: 'Research & Strategy',
    description: 'Scores your Instagram Name, Bio, CTA, Highlights, and pinned posts against a 12-part 100-point rubric and rewrites in fix-first order.',
    deterministicTools: ['12-Part 100-Point Rubric', 'Humanizer Gate'],
    connectsTo: ['ig-plan', 'ig-human'],
  },
  {
    id: 'ig-plan',
    command: '/ig-plan',
    name: 'Weekly Growth & Content Planner',
    category: 'Research & Strategy',
    description: 'Synthesizes account audit and viral swipe data into a 7-day publishing mix, format rotation, and 10 niche accounts to engage.',
    deterministicTools: ['Humanizer Gate'],
    connectsTo: ['ig-reel', 'ig-carousel', 'ig-story', 'ig-comment'],
  },
  {
    id: 'ig-human',
    command: '/ig-human',
    name: 'Humanizer & 5-Check Slop Detector',
    category: 'Quality Gate',
    description: 'Strips invisible characters, em dashes, and 154 AI-slop terms, scores 5 human-writing checks, and rewrites flagged structures automatically.',
    deterministicTools: ['18 Invisible Char Stripper', '154-Term Slop Lexicon', '5-Check Human Detector'],
    connectsTo: [],
  },
  {
    id: 'ig-comment',
    command: '/ig-comment',
    name: 'Strategic Outbound Commenter',
    category: 'Engagement',
    description: 'Writes value-adding comments across 9 proven archetypes matched to target posts—never generic emoji spam.',
    deterministicTools: ['Humanizer Gate'],
    connectsTo: ['ig-human', 'ig-dm'],
  },
  {
    id: 'ig-reply',
    command: '/ig-reply',
    name: 'Comment Thread Triager & Responder',
    category: 'Engagement',
    description: 'Sorts incoming post comments into keyword, lead, substance, question, support, and noise, then drafts replies in priority order.',
    deterministicTools: ['Humanizer Gate'],
    connectsTo: ['ig-dm', 'ig-human'],
  },
  {
    id: 'ig-dm',
    command: '/ig-dm',
    name: 'DM Funnel & Follow-Up Sequencer',
    category: 'Engagement',
    description: 'Prepares compliant keyword deliveries, first inbound replies, collab pitches, and max two respectful follow-ups.',
    deterministicTools: ['Humanizer Gate'],
    connectsTo: ['ig-human'],
  },
  {
    id: 'ig-repurpose',
    command: '/ig-repurpose',
    name: 'Content Multiplier & Repurposer',
    category: 'Creation',
    description: 'Transforms one long video, podcast, newsletter, or topic into a full week of standalone Reels, Carousels, and Stories.',
    deterministicTools: ['Hook Scorer', 'Humanizer Gate'],
    connectsTo: ['ig-reel', 'ig-carousel', 'ig-caption', 'ig-human'],
  },
  {
    id: 'ig-audit',
    command: '/ig-audit',
    name: 'Post-Mortem Outlier Auditor',
    category: 'Research & Strategy',
    description: 'Audits your published Reels by outlier multiple over median and sends/saves per reach rather than vanity views.',
    deterministicTools: ['Outlier Multiple Ranker', '26-Formula Classifier'],
    connectsTo: ['ig-plan', 'ig-reel', 'ig-profile'],
  },
];

export interface VoiceProfile {
  brandName: string;
  niche: string;
  language: string;
  country: string;
  targetAudience: string;
  toneRules: string;
  bannedWords: string;
  ctaKeyword: string;
  sampleLines: string;
}

export interface AccountSnapshotForAgents {
  connected: boolean;
  username?: string;
  name?: string;
  biography?: string;
  followersCount?: number;
  followsCount?: number;
  mediaCount?: number;
  recentMedia?: Array<{
    id?: string;
    caption: string;
    mediaProductType?: string;
    timestamp?: string;
    likeCount?: number;
    commentsCount?: number;
    plays?: number | null;
    reach?: number | null;
    saved?: number | null;
    shares?: number | null;
  }>;
}

export interface SkillExecutionResult {
  skillId: AgentSkillId;
  command: string;
  title: string;
  executedAt: string;
  summary: string;
  output: Record<string, unknown>;
  qualityGate: {
    humanBefore: HumanScoreReport | null;
    humanAfter: HumanScoreReport | null;
    autoRefined: boolean;
    slopFixesCount: number;
    invisibleCharsRemoved: number;
  };
  metrics?: {
    hookScores?: HookScoreResult[];
    beatSheet?: BeatSheetResult;
    captionLint?: CaptionLintResult;
    swipeRanked?: RankedSwipeEntry[];
    rubricScore?: number;
  };
  sources?: Array<{ title: string; uri: string }>;
}

// Shared Gemini execution is provided by generateContentResilient in ../../lib/gemini

function parseJsonObject<T>(raw: string): T {
  const trimmed = (raw || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('Model response did not contain a valid JSON object.');
  }
  return JSON.parse(candidate.slice(start, end + 1)) as T;
}

function extractGroundingSources(response: {
  candidates?: Array<{
    groundingMetadata?: {
      groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
    };
  }>;
}): Array<{ title: string; uri: string }> {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seen = new Set<string>();
  const out: Array<{ title: string; uri: string }> = [];
  for (const c of chunks) {
    const uri = c.web?.uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      out.push({ title: c.web?.title || uri, uri });
    }
  }
  return out.slice(0, 15);
}

function formatVoiceBlock(voice: VoiceProfile): string {
  return [
    `Brand / Creator: ${voice.brandName || 'Creator Workspace'}`,
    `Niche: ${voice.niche || 'Digital Media & Creator Growth'}`,
    `Language: ${voice.language || 'English'}`,
    `Country / Market: ${voice.country || 'India'}`,
    `Target Audience: ${voice.targetAudience || 'Instagram Reels viewers'}`,
    `Tone & Voice Rules: ${voice.toneRules || 'Direct, human, spoken cadence, concrete examples, zero corporate buzzwords'}`,
    voice.bannedWords ? `Banned Words/Phrases: ${voice.bannedWords}` : '',
    voice.ctaKeyword ? `Primary DM Keyword CTA: ${voice.ctaKeyword}` : '',
    voice.sampleLines ? `Creator Voice Samples:\n${voice.sampleLines}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// Automatic ig-human Quality Gate: strips slop/invisible chars + rewrites flagged structures if Human Score < 72
export async function runHumanQualityGate(
  text: string,
  voice: VoiceProfile,
  allowLlmRefine = true
): Promise<{
  finalText: string;
  humanBefore: HumanScoreReport;
  humanAfter: HumanScoreReport;
  humanizeReport: HumanizeReport;
  autoRefined: boolean;
}> {
  const original = (text || '').trim();
  const humanBefore = detectHumanScore(original);
  const humanizeReport = humanizeText(original);
  let candidate = humanizeReport.cleaned;
  let humanAfter = detectHumanScore(candidate);
  let autoRefined = false;

  if (
    allowLlmRefine &&
    candidate.length >= 25 &&
    (humanAfter.overall < 72 || humanizeReport.flaggedStructures.length > 0)
  ) {
    try {
      const issues = [
        ...humanizeReport.flaggedStructures.map((s) => `${s.name}: ${s.fix}`),
        humanAfter.checks.BURSTINESS < 60 ? 'Vary sentence lengths naturally (mix short punchy lines with medium lines).' : '',
        humanAfter.checks.SPECIFICITY < 55 ? 'Keep every existing concrete fact/number; never invent fake numbers (use {{your number}} if missing).' : '',
      ].filter(Boolean);

      const { response } = await generateContentResilient({
        contents: `Rewrite the following Instagram copy so it sounds 100% spoken by a real human creator in ${voice.language || 'English'}.
Preserve ALL real facts, numbers, keywords, and meaning. Never fabricate numbers or claims. Remove em dashes and robotic framing.

VOICE PROFILE:
${formatVoiceBlock(voice)}

STRUCTURAL ISSUES TO FIX:
${issues.map((i) => `- ${i}`).join('\n') || '- Improve natural human cadence and specificity'}

DRAFT TO CLEAN:
${candidate}

Return ONLY the rewritten plain text with no preamble or markdown fences.`,
      });

      const rewritten = (response.text || '').trim();
      if (rewritten) {
        const reCleaned = humanizeText(rewritten);
        const reScored = detectHumanScore(reCleaned.cleaned);
        if (reScored.overall >= humanAfter.overall) {
          candidate = reCleaned.cleaned;
          humanAfter = reScored;
          autoRefined = true;
        }
      }
    } catch {
      // Keep deterministic cleaned output if refinement fails
    }
  }

  return {
    finalText: candidate,
    humanBefore,
    humanAfter,
    humanizeReport,
    autoRefined,
  };
}

export async function executeAgentSkill(params: {
  skillId: AgentSkillId;
  input: Record<string, unknown>;
  voice: VoiceProfile;
  account: AccountSnapshotForAgents;
  sharedContext?: string;
}): Promise<SkillExecutionResult> {
  const { skillId, input, voice, account, sharedContext } = params;
  const executedAt = new Date().toISOString();
  const meta = INSTALLED_SKILLS.find((s) => s.id === skillId)!;
  const voiceBlock = formatVoiceBlock(voice);
  const lang = voice.language || 'English';

  const accountSummary = account.connected
    ? `Connected Instagram @${account.username} (${account.followersCount ?? 0} followers, ${account.mediaCount ?? 0} posts). Bio: "${account.biography || ''}". Name: "${account.name || ''}".`
    : 'Instagram account not connected yet (never fabricate account metrics; use {{your number}} when a creator stat is needed).';

  const contextSection = sharedContext ? `\nUPSTREAM INTERCONNECTED SKILL CONTEXT:\n${sharedContext}\n` : '';

  // -------------------------------------------------------------------------
  // SKILL 8: /ig-human (Direct Humanizer + 5-Check Detector + Rewrite)
  // -------------------------------------------------------------------------
  if (skillId === 'ig-human') {
    const draft = String(input.text || input.topic || '').trim();
    if (!draft) {
      throw new Error('Provide draft text to humanize and score.');
    }
    const gate = await runHumanQualityGate(draft, voice, true);
    return {
      skillId,
      command: meta.command,
      title: 'Humanized Draft & 5-Check Score',
      executedAt,
      summary: `Human Score lifted from ${gate.humanBefore.overall} (${gate.humanBefore.verdict}) to ${gate.humanAfter.overall} (${gate.humanAfter.verdict}). Removed ${gate.humanizeReport.invisibleCharsRemoved} invisible chars, ${gate.humanizeReport.typographicFixes} typographic tells, and ${gate.humanizeReport.slopReplacements.length} AI slop terms.`,
      output: {
        original: draft,
        humanizedText: gate.finalText,
        replacements: gate.humanizeReport.slopReplacements,
        flaggedStructures: gate.humanizeReport.flaggedStructures,
      },
      qualityGate: {
        humanBefore: gate.humanBefore,
        humanAfter: gate.humanAfter,
        autoRefined: gate.autoRefined,
        slopFixesCount: gate.humanizeReport.slopReplacements.length + gate.humanizeReport.typographicFixes,
        invisibleCharsRemoved: gate.humanizeReport.invisibleCharsRemoved,
      },
    };
  }

  // -------------------------------------------------------------------------
  // SKILL 1: /ig-reel (26 Hook Formulas + Scorer + Timed Beat Sheet + Caption + Humanizer)
  // -------------------------------------------------------------------------
  if (skillId === 'ig-reel') {
    const topic = String(input.topic || input.text || '').trim() || `High-retention ${voice.niche} Reel`;
    const targetSec = Number(input.targetSec) > 10 ? Math.min(90, Number(input.targetSec)) : 35;
    const hooksCatalog = getHooksData().hooks.map((h) => `#${h.id} ${h.name}: ${h.template} (ex: ${h.example})`).join('\n');

    const { response } = await generateContentResilient({
      contents: `You are running the /ig-reel skill. Produce a complete Instagram Reel kit in ${lang} for this topic: "${topic}".
Target spoken length: ~${targetSec} seconds.

VOICE PROFILE:
${voiceBlock}

ACCOUNT CONTEXT:
${accountSummary}
${contextSection}

26 SCORED HOOK FORMULAS TO DRAW FROM:
${hooksCatalog}

RULES:
- Write 3 distinct opening hooks using 3 different formulas above. Every hook must be concrete, under 15 words, zero greetings ("Hey guys"), zero "stop scrolling", zero "in this video".
- Write a tight spoken script (one beat per newline, 6-14 words per beat, last beat loops back to a key word in the hook).
- Write on-screen text overlays per beat.
- Write a feed-ready caption whose first line is under 115 characters, includes max 5 focused hashtags, and has exactly ONE clear CTA.
- Never invent fake stats. If a real creator metric is needed, use {{your number}}.

Return ONLY valid JSON:
{
  "selectedFormulaNames": ["...", "...", "..."],
  "hookOptions": ["hook 1", "hook 2", "hook 3"],
  "onScreenHook": "short 3-5 word screen headline",
  "scriptLines": ["beat 1 (hook)", "beat 2", "..."],
  "onScreenBeats": ["overlay 1", "overlay 2", "..."],
  "bRollNotes": ["visual direction 1", "..."],
  "caption": "full caption with 3-5 hashtags at bottom",
  "searchKeywords": ["keyword 1", "keyword 2", "keyword 3"],
  "cta": "single clear CTA"
}`,
    });

    const parsed = parseJsonObject<{
      selectedFormulaNames: string[];
      hookOptions: string[];
      onScreenHook: string;
      scriptLines: string[];
      onScreenBeats: string[];
      bRollNotes: string[];
      caption: string;
      searchKeywords: string[];
      cta: string;
    }>(response.text || '');

    const scoredHooks = rankHooks(parsed.hookOptions || []);
    const winningHook = scoredHooks[0]?.hook || parsed.hookOptions?.[0] || '';
    const rawScript = [winningHook, ...(parsed.scriptLines || []).slice(1)].filter(Boolean).join('\n');

    // Auto-pipe script + caption through ig-human
    const scriptGate = await runHumanQualityGate(rawScript, voice, true);
    const captionGate = await runHumanQualityGate(parsed.caption || '', voice, true);
    const beatSheet = buildBeatSheet(scriptGate.finalText, targetSec);
    const captionLint = lintCaption(captionGate.finalText, parsed.searchKeywords || []);

    return {
      skillId,
      command: meta.command,
      title: `Reel Kit: ${topic.slice(0, 64)}`,
      executedAt,
      summary: `Top hook scored ${scoredHooks[0]?.overall ?? 0}/100 (${scoredHooks[0]?.verdict ?? 'OK'}, ${scoredHooks[0]?.formulaName ?? 'Formula'}). Script timed at ${beatSheet.estimatedSec}s (${beatSheet.beats.length} beats, loop: ${beatSheet.loopsBack ? 'Yes' : 'No'}). Human Score: ${captionGate.humanAfter.overall}/100.`,
      output: {
        topic,
        winningHook,
        onScreenHook: parsed.onScreenHook,
        script: scriptGate.finalText,
        onScreenBeats: parsed.onScreenBeats || [],
        bRollNotes: parsed.bRollNotes || [],
        caption: captionGate.finalText,
        searchKeywords: parsed.searchKeywords || [],
        cta: parsed.cta || '',
      },
      qualityGate: {
        humanBefore: captionGate.humanBefore,
        humanAfter: captionGate.humanAfter,
        autoRefined: scriptGate.autoRefined || captionGate.autoRefined,
        slopFixesCount:
          scriptGate.humanizeReport.slopReplacements.length +
          captionGate.humanizeReport.slopReplacements.length +
          scriptGate.humanizeReport.typographicFixes +
          captionGate.humanizeReport.typographicFixes,
        invisibleCharsRemoved:
          scriptGate.humanizeReport.invisibleCharsRemoved + captionGate.humanizeReport.invisibleCharsRemoved,
      },
      metrics: {
        hookScores: scoredHooks,
        beatSheet,
        captionLint,
      },
    };
  }

  // -------------------------------------------------------------------------
  // SKILL 2: /ig-viral (Search-Grounded Outlier Swipe File + Formula Classifier)
  // -------------------------------------------------------------------------
  if (skillId === 'ig-viral') {
    const niche = String(input.niche || voice.niche || 'Creator Growth').trim();
    const country = String(input.country || voice.country || 'India').trim();
    const { response } = await generateContentResilient({
      useGoogleSearch: true,
      contents: `Run the /ig-viral skill for niche "${niche}" in market "${country}" (language: ${lang}).
Identify real current short-form video / Instagram Reels outlier formats, topics, and hooks publicly discussed or observable right now.
CRITICAL: NEVER fabricate exact view numbers if not publicly reported—if a public case study/video cites real views and baseline, include them; otherwise estimate relative tier qualitatively and set views: 0 so we stay 100% honest.

VOICE PROFILE:
${voiceBlock}

Return ONLY valid JSON:
{
  "swipeSummary": "2-3 sentence breakdown of what separates top outlier hooks from average posts right now",
  "winningPatterns": ["concrete pattern 1", "pattern 2", "pattern 3"],
  "swipeEntries": [
    {
      "account": "@public_creator_or_format_source",
      "views": 0,
      "accountMedianViews": 0,
      "hookText": "observed or adapted real opening hook under 15 words",
      "whyItWorked": "concrete reason",
      "howToAdapt": "specific adaptation for this creator's niche",
      "url": "public source url if found or empty string"
    }
  ]
}
Provide 5-6 high-signal entries.`,
    });

    const sources = extractGroundingSources(response);
    const parsed = parseJsonObject<{
      swipeSummary: string;
      winningPatterns: string[];
      swipeEntries: Array<{
        account: string;
        views: number;
        accountMedianViews?: number;
        hookText: string;
        whyItWorked: string;
        howToAdapt: string;
        url?: string;
      }>;
    }>(response.text || '');

    const swipeRanked = rankSwipeOutliers(
      (parsed.swipeEntries || []).map((e) => ({
        account: e.account || '@niche',
        views: Number(e.views) || 0,
        accountMedianViews: Number(e.accountMedianViews) || 0,
        hookText: e.hookText || '',
        url: e.url || '',
      }))
    );

    const gate = await runHumanQualityGate(parsed.swipeSummary || '', voice, false);

    return {
      skillId,
      command: meta.command,
      title: `Viral Swipe File: ${niche}`,
      executedAt,
      summary: gate.finalText,
      output: {
        niche,
        country,
        winningPatterns: parsed.winningPatterns || [],
        swipeEntries: (parsed.swipeEntries || []).map((entry, idx) => ({
          ...entry,
          hookScore: swipeRanked[idx]?.hookScore ?? 0,
          formulaName: swipeRanked[idx]?.formulaName ?? 'Unclassified',
          outlierMultiple: entry.views > 0 ? swipeRanked[idx]?.outlierMultiple ?? 1 : null,
        })),
      },
      qualityGate: {
        humanBefore: gate.humanBefore,
        humanAfter: gate.humanAfter,
        autoRefined: gate.autoRefined,
        slopFixesCount: gate.humanizeReport.slopReplacements.length,
        invisibleCharsRemoved: gate.humanizeReport.invisibleCharsRemoved,
      },
      metrics: { swipeRanked },
      sources,
    };
  }

  // -------------------------------------------------------------------------
  // SKILL 3: /ig-caption (Caption Writer + 125-Char Preview + 5-Tag Linter + Humanizer)
  // -------------------------------------------------------------------------
  if (skillId === 'ig-caption') {
    const topic = String(input.topic || input.text || '').trim() || `Instagram post for ${voice.niche}`;
    const keywords = String(input.keywords || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    const { response } = await generateContentResilient({
      contents: `Run the /ig-caption skill in ${lang} for: "${topic}".
Target search keywords: ${keywords.join(', ') || voice.niche}.

VOICE PROFILE:
${voiceBlock}
${contextSection}

STRICT RULES:
- First line MUST be under 115 characters so nothing gets cut mid-thought at Instagram's 125-char "... more" fold.
- Include at least 1 concrete detail or high-stakes phrase inside the first 125 characters.
- Maximum 5 focused hashtags (Instagram's 5-tag limit).
- Exactly ONE clear CTA (e.g. comment a keyword OR save OR share — never stack 3 asks).
- Natural spoken rhythm. Zero AI slop, zero em dashes.

Return ONLY valid JSON:
{
  "caption": "complete Instagram caption including 3-5 hashtags",
  "alternativeFirstLines": ["short hook line 1", "short hook line 2"],
  "keywordsUsed": ["kw1", "kw2"],
  "cta": "single CTA"
}`,
    });

    const parsed = parseJsonObject<{
      caption: string;
      alternativeFirstLines: string[];
      keywordsUsed: string[];
      cta: string;
    }>(response.text || '');

    const gate = await runHumanQualityGate(parsed.caption || '', voice, true);
    const captionLint = lintCaption(gate.finalText, keywords.length ? keywords : parsed.keywordsUsed || []);

    return {
      skillId,
      command: meta.command,
      title: `Linted Caption: ${topic.slice(0, 60)}`,
      executedAt,
      summary: `${captionLint.charCount} chars · ${captionLint.hashtagCount}/5 hashtags · Human Score ${gate.humanAfter.overall}/100 (${gate.humanAfter.verdict}).`,
      output: {
        caption: gate.finalText,
        alternativeFirstLines: parsed.alternativeFirstLines || [],
        keywordsUsed: parsed.keywordsUsed || keywords,
        cta: parsed.cta || '',
      },
      qualityGate: {
        humanBefore: gate.humanBefore,
        humanAfter: gate.humanAfter,
        autoRefined: gate.autoRefined,
        slopFixesCount: gate.humanizeReport.slopReplacements.length + gate.humanizeReport.typographicFixes,
        invisibleCharsRemoved: gate.humanizeReport.invisibleCharsRemoved,
      },
      metrics: { captionLint },
    };
  }

  // -------------------------------------------------------------------------
  // SKILL 6: /ig-profile (12-Part 100-Point Rubric Auditor + Fix-First Rewrites)
  // -------------------------------------------------------------------------
  if (skillId === 'ig-profile') {
    const rubric = getProfileRubric();
    const profileInput = {
      username: String(input.username || account.username || ''),
      nameField: String(input.nameField || account.name || ''),
      bio: String(input.bio || account.biography || ''),
      ctaLink: String(input.ctaLink || ''),
      highlights: String(input.highlights || ''),
      pinnedPosts: String(input.pinnedPosts || ''),
    };

    const { response } = await generateContentResilient({
      contents: `Run the /ig-profile skill in ${lang}. Score the Instagram profile honestly against all 12 items of the 100-point rubric below.
If a profile field was not provided, score what is visible and explicitly mark missing items as "Not provided — fill in to score" instead of guessing.

PROFILE DATA:
${JSON.stringify(profileInput, null, 2)}
Connected account status: ${accountSummary}

VOICE PROFILE:
${voiceBlock}

12-PART 100-POINT RUBRIC:
${JSON.stringify(rubric.items, null, 2)}

Return ONLY valid JSON:
{
  "totalScore": 0,
  "maxScore": 100,
  "items": [
    {
      "id": "name_field",
      "maxPoints": 12,
      "awardedPoints": 0,
      "verdict": "concrete diagnosis",
      "fix": "exact rewritten copy or action"
    }
  ],
  "rewrittenNameField": "30 char max searchable name field",
  "rewrittenBio": "150 char max crisp bio with clear positioning and single CTA",
  "fixFirstOrder": ["Highest-leverage fix #1", "Fix #2", "Fix #3"]
}`,
    });

    const parsed = parseJsonObject<{
      totalScore: number;
      maxScore: number;
      items: Array<{ id: string; maxPoints: number; awardedPoints: number; verdict: string; fix: string }>;
      rewrittenNameField: string;
      rewrittenBio: string;
      fixFirstOrder: string[];
    }>(response.text || '');

    const computedTotal = Array.isArray(parsed.items)
      ? parsed.items.reduce((sum, item) => sum + Math.max(0, Math.min(item.maxPoints || 0, Number(item.awardedPoints) || 0)), 0)
      : Number(parsed.totalScore) || 0;

    const bioGate = await runHumanQualityGate(parsed.rewrittenBio || '', voice, true);

    return {
      skillId,
      command: meta.command,
      title: `Profile Audit: ${computedTotal}/100`,
      executedAt,
      summary: `Scored ${computedTotal}/100 across 12 rubric checks. Top fix: ${parsed.fixFirstOrder?.[0] || 'Optimize Name field & Bio positioning'}.`,
      output: {
        ...parsed,
        totalScore: computedTotal,
        maxScore: 100,
        rewrittenBio: bioGate.finalText,
      },
      qualityGate: {
        humanBefore: bioGate.humanBefore,
        humanAfter: bioGate.humanAfter,
        autoRefined: bioGate.autoRefined,
        slopFixesCount: bioGate.humanizeReport.slopReplacements.length,
        invisibleCharsRemoved: bioGate.humanizeReport.invisibleCharsRemoved,
      },
      metrics: { rubricScore: computedTotal },
    };
  }

  // -------------------------------------------------------------------------
  // SKILL 13: /ig-audit (Real Account Post-Mortem by Outlier Multiple + Sends/Reach)
  // -------------------------------------------------------------------------
  if (skillId === 'ig-audit') {
    const media = account.recentMedia || [];
    const ranked = rankSwipeOutliers(
      media.map((m) => ({
        account: `@${account.username || 'account'}`,
        views: Number(m.plays ?? m.reach ?? ((m.likeCount || 0) + (m.commentsCount || 0) * 3)) || 0,
        hookText: (m.caption || '').split('\n')[0].slice(0, 140),
        saves: m.saved ?? undefined,
        shares: m.shares ?? undefined,
        reach: m.reach ?? undefined,
      }))
    );

    const { response } = await generateContentResilient({
      contents: `Run the /ig-audit post-mortem skill in ${lang}.
Analyze the creator's REAL synced Instagram media below, ranked by outlier multiple over median and sends/shares per reach (never vanity views alone).
If no posts are synced yet, state clearly what metrics are missing and provide a ready-to-run audit checklist without inventing any post numbers.

ACCOUNT: ${accountSummary}
RANKED REAL MEDIA (${ranked.length} items):
${JSON.stringify(ranked.slice(0, 15), null, 2)}

VOICE PROFILE:
${voiceBlock}

Return ONLY valid JSON:
{
  "hasMeasuredData": ${ranked.length > 0},
  "executiveSummary": "2-3 sentence honest post-mortem",
  "topOutliers": ["what worked in top multiple posts and why"],
  "underperformers": ["what dragged down bottom posts"],
  "doubleDownActions": ["3 concrete actions for next week"],
  "stopDoing": ["2 things to stop repeating"]
}`,
    });

    const parsed = parseJsonObject<{
      hasMeasuredData: boolean;
      executiveSummary: string;
      topOutliers: string[];
      underperformers: string[];
      doubleDownActions: string[];
      stopDoing: string[];
    }>(response.text || '');

    const gate = await runHumanQualityGate(parsed.executiveSummary || '', voice, false);

    return {
      skillId,
      command: meta.command,
      title: account.connected ? `Account Audit: @${account.username}` : 'Account Post-Mortem Audit',
      executedAt,
      summary: gate.finalText,
      output: {
        ...parsed,
        executiveSummary: gate.finalText,
        rankedMedia: ranked.slice(0, 12),
      },
      qualityGate: {
        humanBefore: gate.humanBefore,
        humanAfter: gate.humanAfter,
        autoRefined: gate.autoRefined,
        slopFixesCount: gate.humanizeReport.slopReplacements.length,
        invisibleCharsRemoved: gate.humanizeReport.invisibleCharsRemoved,
      },
      metrics: { swipeRanked: ranked.slice(0, 12) },
    };
  }

  // -------------------------------------------------------------------------
  // REMAINING 8 SPECIALIZED SKILLS (ig-carousel, ig-story, ig-plan, ig-comment, ig-reply, ig-dm, ig-repurpose)
  // -------------------------------------------------------------------------
  const topic = String(input.topic || input.text || '').trim() || voice.niche;
  const skillPrompts: Record<string, string> = {
    'ig-carousel': `Run /ig-carousel in ${lang} for topic: "${topic}".
Design a 1080x1350 Instagram Carousel (7-9 slides). Slide 1 must earn the swipe with concrete stakes/specificity. Every slide max 25 words. Last slide has ONE save/share CTA.
Return ONLY valid JSON:
{
  "coverHeadline": "...",
  "slides": [{ "slideNumber": 1, "headline": "...", "body": "...", "visualNote": "..." }],
  "caption": "feed caption under 125-char hook + max 5 hashtags",
  "cta": "..."
}`,
    'ig-story': `Run /ig-story in ${lang} for topic: "${topic}".
Design a 5-frame daily Instagram Story sequence using strategic stickers (Poll, Question Box, Slider, DM Keyword Prompt) so viewers move first into DMs naturally.
Return ONLY valid JSON:
{
  "objective": "...",
  "frames": [{ "frameNumber": 1, "purpose": "Hook | Proof | Interaction | Soft Pitch | DM Trigger", "onScreenCopy": "...", "spokenNote": "...", "stickerType": "Poll | Slider | Question | Link | DM Keyword | None", "stickerCopy": "..." }],
  "dmTriggerKeyword": "${voice.ctaKeyword || 'GUIDE'}"
}`,
    'ig-plan': `Run /ig-plan in ${lang} for topic/focus: "${topic}".
Build a realistic 7-day Instagram publishing & engagement plan (mix of Reels, Carousels, Stories) plus 10 niche account archetypes to engage daily.
Return ONLY valid JSON:
{
  "weekTheme": "...",
  "days": [{ "day": "Monday", "format": "Reel | Carousel | Story Sequence | Rest + Engagement", "angle": "...", "hookIdea": "...", "cta": "...", "recommendedWindow": "..." }],
  "engagementTargets": ["10 specific creator/community account types to leave thoughtful comments on"]
}`,
    'ig-comment': `Run /ig-comment in ${lang} for this target post context: "${topic}".
Generate 9 distinct, human, value-adding outbound comments using the 9 strategic archetypes (Specific Praise, Contrarian Nuance, Add-One-Step, Lived Experience, Smart Follow-Up Question, Quote-Back, Pattern Spot, Practical Example, Resource Offer). NEVER write generic emoji fluff.
Return ONLY valid JSON:
{
  "postContext": "...",
  "comments": [{ "archetype": "...", "comment": "...", "whenToUse": "..." }]
}`,
    'ig-reply': `Run /ig-reply in ${lang} for these incoming comments/context: "${topic}".
Sort comments into priority tiers: keyword -> lead -> substance -> question -> support -> noise, and draft natural replies in that exact priority order.
Return ONLY valid JSON:
{
  "triageSummary": "...",
  "replies": [{ "priority": 1, "category": "keyword | lead | substance | question | support | noise", "incomingExample": "...", "reply": "...", "followUpAction": "..." }]
}`,
    'ig-dm': `Run /ig-dm in ${lang} for offer/context: "${topic}".
Prepare compliant Instagram DM templates (only firing after a user comments or messages first—no unsolicited spam): 1) Keyword Delivery DM, 2) First Inbound Conversation Reply, 3) Creator Collab Pitch, 4) Follow-Up #1, 5) Final Follow-Up #2 (max 2 follow-ups).
Return ONLY valid JSON:
{
  "complianceNote": "Keyword DMs fire only after someone comments or messages first.",
  "keywordDelivery": "...",
  "firstInboundReply": "...",
  "collabPitch": "...",
  "followUp1": "...",
  "followUp2": "..."
}`,
    'ig-repurpose': `Run /ig-repurpose in ${lang} on this source content/idea: "${topic}".
Repurpose this single source into a full week of standalone assets: 3 Reels (with distinct hooks), 2 Carousels, and 2 Story sequences—each standing completely on its own without requiring viewers to see the original.
Return ONLY valid JSON:
{
  "coreThesis": "...",
  "reels": [{ "title": "...", "hook": "...", "keyPoints": ["...", "..."], "cta": "..." }],
  "carousels": [{ "coverHook": "...", "slideOutline": ["...", "..."] }],
  "stories": [{ "angle": "...", "stickerPrompt": "..." }]
}`,
  };

  const prompt = `${skillPrompts[skillId]}

VOICE PROFILE:
${voiceBlock}

ACCOUNT CONTEXT:
${accountSummary}
${contextSection}

Zero fabricated metrics. Use {{your number}} if a creator-specific stat is missing. Keep tone human, concrete, and free of AI buzzwords.`;

  const { response } = await generateContentResilient({
    contents: prompt,
  });

  const parsed = parseJsonObject<Record<string, unknown>>(response.text || '');

  // Run automatic ig-human quality gate on primary text representation
  const textToClean =
    typeof parsed.caption === 'string'
      ? parsed.caption
      : typeof parsed.keywordDelivery === 'string'
        ? [parsed.keywordDelivery, parsed.firstInboundReply, parsed.collabPitch].filter(Boolean).join('\n\n')
        : typeof parsed.weekTheme === 'string'
          ? parsed.weekTheme
          : JSON.stringify(parsed).slice(0, 1400);

  const gate = await runHumanQualityGate(textToClean, voice, true);
  if (typeof parsed.caption === 'string') {
    parsed.caption = gate.finalText;
  }

  let captionLint: CaptionLintResult | undefined;
  if (typeof parsed.caption === 'string') {
    captionLint = lintCaption(parsed.caption);
  }

  let hookScores: HookScoreResult[] | undefined;
  if (skillId === 'ig-carousel' && typeof parsed.coverHeadline === 'string') {
    hookScores = rankHooks([parsed.coverHeadline]);
  } else if (skillId === 'ig-repurpose' && Array.isArray(parsed.reels)) {
    const hooks = (parsed.reels as Array<{ hook?: string }>).map((r) => r.hook || '').filter(Boolean);
    if (hooks.length > 0) hookScores = rankHooks(hooks);
  }

  return {
    skillId,
    command: meta.command,
    title: `${meta.name}: ${topic.slice(0, 56)}`,
    executedAt,
    summary: `Executed ${meta.command} with automatic /ig-human quality gate (Human Score: ${gate.humanAfter.overall}/100 ${gate.humanAfter.verdict}).`,
    output: parsed,
    qualityGate: {
      humanBefore: gate.humanBefore,
      humanAfter: gate.humanAfter,
      autoRefined: gate.autoRefined,
      slopFixesCount: gate.humanizeReport.slopReplacements.length + gate.humanizeReport.typographicFixes,
      invisibleCharsRemoved: gate.humanizeReport.invisibleCharsRemoved,
    },
    metrics: {
      ...(hookScores ? { hookScores } : {}),
      ...(captionLint ? { captionLint } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// AUTONOMOUS INTERCONNECTED PIPELINE (Chains Skills Silently in Backend)
// ---------------------------------------------------------------------------

export interface AutonomousPipelineReport {
  runId: string;
  triggerSource: 'manual' | 'autopilot';
  startedAt: string;
  completedAt: string;
  skillsExecuted: AgentSkillId[];
  steps: SkillExecutionResult[];
  overallHumanScore: number;
  summary: string;
}

export async function runAutonomousPipeline(params: {
  runId: string;
  triggerSource: 'manual' | 'autopilot';
  focusTopic?: string;
  voice: VoiceProfile;
  account: AccountSnapshotForAgents;
}): Promise<AutonomousPipelineReport> {
  const startedAt = new Date().toISOString();
  const steps: SkillExecutionResult[] = [];
  const contextParts: string[] = [];

  // 1. /ig-audit (real connected account post-mortem) + /ig-profile (100-pt rubric)
  const auditRes = await executeAgentSkill({
    skillId: 'ig-audit',
    input: {},
    voice: params.voice,
    account: params.account,
  });
  steps.push(auditRes);
  contextParts.push(`[ig-audit] ${auditRes.summary}`);

  const profileRes = await executeAgentSkill({
    skillId: 'ig-profile',
    input: {},
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(profileRes);
  contextParts.push(`[ig-profile] Score ${profileRes.metrics?.rubricScore ?? 0}/100. ${profileRes.summary}`);

  // 2. /ig-viral (live web-grounded niche outlier research)
  const viralRes = await executeAgentSkill({
    skillId: 'ig-viral',
    input: { niche: params.voice.niche, country: params.voice.country },
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(viralRes);
  contextParts.push(`[ig-viral] ${viralRes.summary}`);

  // 3. /ig-plan (7-day interconnected strategy driven by audit + profile + viral)
  const focus = (params.focusTopic || '').trim() || params.voice.niche;
  const planRes = await executeAgentSkill({
    skillId: 'ig-plan',
    input: { topic: focus },
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(planRes);
  const planDays = (planRes.output.days as Array<{ format?: string; angle?: string; hookIdea?: string }>) || [];
  const firstReelIdea =
    planDays.find((d) => /reel/i.test(d.format || ''))?.angle ||
    planDays[0]?.angle ||
    focus;
  const firstCarouselIdea =
    planDays.find((d) => /carousel/i.test(d.format || ''))?.angle ||
    `${focus} step-by-step framework`;
  contextParts.push(`[ig-plan] Week theme: ${String(planRes.output.weekTheme || focus)}. Lead Reel: ${firstReelIdea}`);

  // 4. Production Pack: /ig-reel + /ig-carousel + /ig-story (each automatically gated by /ig-human & /ig-caption)
  const reelRes = await executeAgentSkill({
    skillId: 'ig-reel',
    input: { topic: firstReelIdea, targetSec: 35 },
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(reelRes);
  contextParts.push(`[ig-reel] Winning hook: "${String(reelRes.output.winningHook || '')}"`);

  const carouselRes = await executeAgentSkill({
    skillId: 'ig-carousel',
    input: { topic: firstCarouselIdea },
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(carouselRes);

  const storyRes = await executeAgentSkill({
    skillId: 'ig-story',
    input: { topic: firstReelIdea },
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(storyRes);

  // 5. Engagement & DM Funnel Pack: /ig-comment + /ig-dm aligned with the week's lead Reel CTA
  const dmRes = await executeAgentSkill({
    skillId: 'ig-dm',
    input: { topic: `${firstReelIdea} (CTA keyword: ${params.voice.ctaKeyword || 'GUIDE'})` },
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(dmRes);

  const commentRes = await executeAgentSkill({
    skillId: 'ig-comment',
    input: { topic: `Niche peer posts in ${params.voice.niche} discussing ${firstReelIdea}` },
    voice: params.voice,
    account: params.account,
    sharedContext: contextParts.join('\n'),
  });
  steps.push(commentRes);

  const scores = steps
    .map((s) => s.qualityGate.humanAfter?.overall)
    .filter((v): v is number => typeof v === 'number');
  const overallHumanScore =
    scores.length > 0 ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : 80;

  return {
    runId: params.runId,
    triggerSource: params.triggerSource,
    startedAt,
    completedAt: new Date().toISOString(),
    skillsExecuted: steps.map((s) => s.skillId),
    steps,
    overallHumanScore,
    summary: `Autonomously chained ${steps.length} interconnected Instagram skills (${steps.map((s) => s.command).join(' -> ')}) with average Human Score ${overallHumanScore}/100.`,
  };
}
