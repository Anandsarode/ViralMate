import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'server/skills/instagram-agent/assets');

export interface HookFormula {
  id: number;
  name: string;
  template: string;
  example: string;
  on_screen: string;
  best_for: string;
  trap: string;
  match: string;
}

export interface HooksData {
  version: string;
  note: string;
  rules: Record<string, unknown>;
  hooks: HookFormula[];
  classify_order: number[];
}

export interface SlopLexicon {
  version: string;
  note: string;
  invisible: Array<{ cp: string; name: string; action: 'delete' | 'space' }>;
  typographic: Array<{ from: string; name: string; to: string }>;
  words: Array<{ find: string; replace: string; family: string }>;
  phrases: Array<{ find: string; replace: string; family: string }>;
  structures: Array<{ id: string; regex: string; name: string; fix: string }>;
}

export interface RubricItem {
  id: string;
  points: number;
  full_marks: string;
  common_fail: string;
}

export interface ProfileRubric {
  version: string;
  total: number;
  note: string;
  items: RubricItem[];
}

let cachedHooks: HooksData | null = null;
let cachedSlop: SlopLexicon | null = null;
let cachedRubric: ProfileRubric | null = null;
let cachedVoiceTemplate: string | null = null;

export function getHooksData(): HooksData {
  if (!cachedHooks) {
    cachedHooks = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'hooks.json'), 'utf8')) as HooksData;
  }
  return cachedHooks;
}

export function getSlopLexicon(): SlopLexicon {
  if (!cachedSlop) {
    cachedSlop = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'slop.json'), 'utf8')) as SlopLexicon;
  }
  return cachedSlop;
}

export function getProfileRubric(): ProfileRubric {
  if (!cachedRubric) {
    cachedRubric = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'rubric.json'), 'utf8')) as ProfileRubric;
  }
  return cachedRubric;
}

export function getVoiceTemplate(): string {
  if (!cachedVoiceTemplate) {
    cachedVoiceTemplate = fs.readFileSync(path.join(DATA_DIR, 'voice-template.md'), 'utf8');
  }
  return cachedVoiceTemplate;
}

function clamp(n: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(n * 10) / 10));
}

function compilePythonRegex(pattern: string, global = false): RegExp | null {
  try {
    let flags = global ? 'gu' : 'u';
    let clean = pattern;
    if (clean.startsWith('(?i)')) {
      flags += 'i';
      clean = clean.slice(4);
    } else if (clean.startsWith('(?m)')) {
      flags += 'm';
      clean = clean.slice(4);
    } else if (clean.startsWith('(?im)') || clean.startsWith('(?mi)')) {
      flags += 'im';
      clean = clean.slice(5);
    }
    return new RegExp(clean, flags);
  } catch {
    return null;
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitWords(text: string): string[] {
  return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || []).map((w) => w.toLowerCase());
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// ---------------------------------------------------------------------------
// 1. HOOK SCORER & 26-FORMULA CLASSIFIER (ig-reel/hookscore.py + hooks.json)
// ---------------------------------------------------------------------------

const SPOKEN_NUMBERS = new Set([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'fifteen', 'twenty', 'thirty', 'forty', 'fifty', 'hundred', 'thousand', 'million', 'billion',
  'ek', 'do', 'teen', 'chaar', 'paanch', 'das', 'sau', 'hazaar', 'lakh', 'crore',
]);

const MONEY_WORDS = new Set([
  'dollar', 'dollars', 'rupee', 'rupees', 'inr', 'usd', 'cost', 'lost', 'spent', 'paid', 'made', 'earned', 'revenue', 'profit', 'salary',
]);

const STAKES_WORDS = new Set([
  'lost', 'mistake', 'wrong', 'stop', 'never', 'fail', 'failed', 'cost', 'broke', 'killed', 'ruined',
  'secret', 'truth', 'lie', 'lies', 'steal', 'free', 'quit', 'fired', 'banned', 'shadowban',
  'dead', 'dying', 'nobody', 'everyone', 'warning', 'trap', 'scam', 'actually', 'instead',
  'before', 'after', 'first', 'last', 'only', 'worst', 'best', 'biggest', 'fastest', 'hardest',
  'galat', 'galti', 'sach', 'nuksan', 'mat', 'kabhi', 'raaz', 'barbad',
]);

const WEAK_OPENERS = [
  /^(?:hey|hi|hello|what'?s up|namaste|dosto)\s+(?:guys|everyone|friends|fam|all|there)/i,
  /^in this (?:video|reel|clip)/i,
  /^today (?:i want|i'm going|we're going|let's talk)/i,
  /^(?:welcome back|so basically|alright so)/i,
  /^let me (?:tell|show) you/i,
];

const HOOK_DEALBREAKERS: Array<{ pattern: RegExp; message: string }> = [
  {
    pattern: /^(?:hey|hi|hello)\s+(?:guys|everyone|friends|fam|all)\b/i,
    message: 'Opens with a greeting. Viewers on the Reels feed skip greetings in the first 1.5 seconds.',
  },
  {
    pattern: /\bstop scrolling\b/i,
    message: 'Opens with "stop scrolling". Asking for attention signals you have not earned it.',
  },
  {
    pattern: /^in this (?:video|reel)\b/i,
    message: 'Starts with a video preamble ("In this video..."). Cut straight into the payoff or conflict.',
  },
  {
    pattern: /\b(?:watch till the end|wait for the end|stay until the end)\b/i,
    message: 'Uses reflex retention-bait instead of creating real narrative tension.',
  },
];

export interface HookScoreResult {
  hook: string;
  overall: number;
  verdict: 'STRONG' | 'OK' | 'WEAK';
  formulaId: number | null;
  formulaName: string;
  checks: {
    LENGTH: number;
    SPECIFICITY: number;
    STAKES: number;
    FRONTLOAD: number;
    ADDRESS: number;
  };
  weakestCheck: string;
  dealbreakers: string[];
}

export function classifyHookFormula(hookText: string): { id: number | null; name: string } {
  const data = getHooksData();
  const byId = new Map(data.hooks.map((h) => [h.id, h]));
  const order = Array.isArray(data.classify_order) && data.classify_order.length > 0
    ? data.classify_order
    : data.hooks.map((h) => h.id);

  for (const id of order) {
    const formula = byId.get(id);
    if (!formula?.match) continue;
    const rx = compilePythonRegex(`(?i)${formula.match}`, false);
    if (rx && rx.test(hookText)) {
      return { id: formula.id, name: formula.name };
    }
  }
  return { id: null, name: 'Unclassified' };
}

export function scoreHook(hookText: string): HookScoreResult {
  const clean = hookText.trim();
  const w = splitWords(clean);
  const wordCount = w.length;

  // 1. LENGTH (sweet spot: 6 to 15 spoken words -> <= ~3 seconds at 165 wpm)
  let lengthScore = 100;
  if (wordCount === 0) lengthScore = 0;
  else if (wordCount < 5) lengthScore = clamp(wordCount * 16);
  else if (wordCount > 15) lengthScore = clamp(100 - (wordCount - 15) * 7.5);

  // 2. SPECIFICITY (digits, currency, spoken numbers, concrete units)
  const digitMatches = clean.match(/\b\d[\d,.%kKmMbB]*\b/g) || [];
  const spokenMatches = w.filter((tok) => SPOKEN_NUMBERS.has(tok) || MONEY_WORDS.has(tok));
  const concreteCount = digitMatches.length + spokenMatches.length + (/[₹$€£%]/.test(clean) ? 1 : 0);
  const specificityScore = concreteCount >= 2 ? 100 : concreteCount === 1 ? 78 : 35;

  // 3. STAKES (tension, loss, contrast, contrarian signal)
  const stakeHits = w.filter((tok) => STAKES_WORDS.has(tok)).length;
  const hasQuestionOrContrast = /\?|\bbut\b|\bnot\b|\binstead\b|\bwithout\b/i.test(clean);
  const stakesScore = clamp(45 + stakeHits * 25 + (hasQuestionOrContrast ? 15 : 0));

  // 4. FRONTLOAD (value/conflict in first 5 words; no greeting/preamble)
  let frontloadScore = 75;
  if (WEAK_OPENERS.some((rx) => rx.test(clean))) {
    frontloadScore = 10;
  } else {
    const firstFive = w.slice(0, 5);
    const hasEarlyHook =
      firstFive.some((t) => STAKES_WORDS.has(t) || SPOKEN_NUMBERS.has(t) || MONEY_WORDS.has(t)) ||
      /\d/.test(firstFive.join(' '));
    frontloadScore = hasEarlyHook ? 95 : 65;
  }

  // 5. ADDRESS (direct second-person or first-person confession)
  const hasYou = /\b(?:you|your|you're|you've|tum|aap|tumhara|aapka)\b/i.test(clean);
  const hasI = /\b(?:i|me|my|i've|i'm|we|our|us|main|maine|mera|meri|mujhe)\b/i.test(clean);
  const addressScore = hasYou && hasI ? 100 : hasYou ? 92 : hasI ? 78 : 50;

  const dealbreakers = HOOK_DEALBREAKERS
    .filter((d) => d.pattern.test(clean))
    .map((d) => d.message);

  const checks = {
    LENGTH: clamp(lengthScore),
    SPECIFICITY: clamp(specificityScore),
    STAKES: clamp(stakesScore),
    FRONTLOAD: clamp(frontloadScore),
    ADDRESS: clamp(addressScore),
  };

  const values = Object.values(checks);
  const rawAvg = values.reduce((a, b) => a + b, 0) / values.length;
  const penalty = dealbreakers.length * 22;
  const overall = clamp(rawAvg - penalty);
  const minScore = Math.min(...values);

  const verdict: HookScoreResult['verdict'] =
    overall >= 70 && minScore >= 55 && dealbreakers.length === 0
      ? 'STRONG'
      : overall >= 50
        ? 'OK'
        : 'WEAK';

  const weakestEntry = Object.entries(checks).sort((a, b) => a[1] - b[1])[0];
  const formula = classifyHookFormula(clean);

  return {
    hook: clean,
    overall,
    verdict,
    formulaId: formula.id,
    formulaName: formula.name,
    checks,
    weakestCheck: `${weakestEntry[0]} (${weakestEntry[1]})`,
    dealbreakers,
  };
}

export function rankHooks(hooks: string[]): HookScoreResult[] {
  return hooks
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => scoreHook(h))
    .sort((a, b) => b.overall - a.overall);
}

// ---------------------------------------------------------------------------
// 2. TIMED BEAT SHEET ENGINE (ig-reel/beats.py)
// ---------------------------------------------------------------------------

export interface BeatEntry {
  index: number;
  startSec: number;
  durationSec: number;
  role: 'HOOK' | 'MID' | 'BEAT' | 'CTA';
  text: string;
  wordCount: number;
  warning?: string;
}

export interface BeatSheetResult {
  wordCount: number;
  estimatedSec: number;
  targetSec: number;
  wpm: number;
  loopsBack: boolean;
  beats: BeatEntry[];
  warnings: string[];
}

export function buildBeatSheet(scriptText: string, targetSec = 30, wpm = 165): BeatSheetResult {
  const lines = scriptText
    .split(/\n+/)
    .flatMap((line) => {
      const trimmed = line.trim();
      if (!trimmed) return [];
      return trimmed.length > 140 ? splitSentences(trimmed) : [trimmed];
    })
    .filter(Boolean);

  const beats: BeatEntry[] = [];
  const warnings: string[] = [];
  let cursor = 0;
  let totalWords = 0;
  let abstractRun = 0;

  lines.forEach((line, idx) => {
    const wc = splitWords(line).length;
    totalWords += wc;
    const durationSec = Math.max(0.8, Math.round(((wc / wpm) * 60) * 10) / 10);
    const role: BeatEntry['role'] =
      idx === 0 ? 'HOOK' : idx === lines.length - 1 ? 'CTA' : idx === 1 ? 'MID' : 'BEAT';

    let warning: string | undefined;
    if (idx === 0 && durationSec > 3.2) {
      warning = `Hook runs ${durationSec.toFixed(1)}s (target <= 3.0s). Tighten the opening line.`;
      warnings.push(warning);
    } else if (durationSec > 4.5) {
      warning = `Beat ${idx + 1} runs ${durationSec.toFixed(1)}s on one line. Split it or cut B-roll mid-line.`;
      warnings.push(warning);
    }

    const hasConcrete = /\d|[₹$€£%]/.test(line) || splitWords(line).some((t) => SPOKEN_NUMBERS.has(t));
    if (hasConcrete) {
      abstractRun = 0;
    } else {
      abstractRun += 1;
      if (abstractRun === 4) {
        warnings.push(`Beats ${idx - 2}–${idx + 1} have no concrete numbers, names, or proof.`);
      }
    }

    beats.push({
      index: idx + 1,
      startSec: Math.round(cursor * 10) / 10,
      durationSec,
      role,
      text: line,
      wordCount: wc,
      warning,
    });
    cursor += durationSec;
  });

  const firstTokens = new Set(splitWords(lines[0] || '').filter((t) => t.length >= 4));
  const lastTokens = splitWords(lines[lines.length - 1] || '');
  const loopsBack = lines.length >= 2 && lastTokens.some((t) => firstTokens.has(t));
  if (!loopsBack && lines.length >= 2) {
    warnings.push('Final beat does not loop back to a keyword from the hook. Adding a callback increases rewatches.');
  }

  const estimatedSec = Math.round(cursor * 10) / 10;
  const delta = Math.round((estimatedSec - targetSec) * 10) / 10;
  if (delta > 5) {
    warnings.push(`${delta.toFixed(1)}s over your ${targetSec}s target. Trim ~${Math.round((delta / 60) * wpm)} words.`);
  }

  return {
    wordCount: totalWords,
    estimatedSec,
    targetSec,
    wpm,
    loopsBack,
    beats,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. CAPTION LINTER & 125-CHAR FEED PREVIEW (ig-caption/caption.py)
// ---------------------------------------------------------------------------

export interface CaptionCheckItem {
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

export interface CaptionLintResult {
  feedPreview125: string;
  truncatedAt125: boolean;
  charCount: number;
  hashtagCount: number;
  hashtags: string[];
  overallPass: boolean;
  checks: CaptionCheckItem[];
}

export function lintCaption(captionText: string, targetKeywords: string[] = []): CaptionLintResult {
  const clean = captionText.trim();
  const charCount = clean.length;
  const feedPreview125 = clean.slice(0, 125);
  const truncatedAt125 = charCount > 125;
  const firstLine = clean.split('\n')[0] || '';
  const hashtags = (clean.match(/#[\p{L}\p{N}_]+/gu) || []).map((t) => t.toLowerCase());
  const hashtagCount = hashtags.length;

  const checks: CaptionCheckItem[] = [];

  // 1. Length check (Instagram limit: 2200 chars)
  checks.push({
    name: 'LENGTH',
    status: charCount === 0 || charCount > 2200 ? 'FAIL' : 'PASS',
    detail: `${charCount} / 2200 characters`,
  });

  // 2. First line visible before "... more" (125 chars)
  checks.push({
    name: 'FIRST LINE',
    status: firstLine.length <= 125 && firstLine.length >= 15 ? 'PASS' : 'WARN',
    detail:
      firstLine.length > 125
        ? `${firstLine.length} characters — gets cut at 125 mid-thought in the feed`
        : `${firstLine.length} characters — fits cleanly above "... more"`,
  });

  // 3. Hook is concrete inside visible 125 chars
  const visibleConcrete =
    (feedPreview125.match(/\d[\d,.%kKmMbB]*|[₹$€£%]/g) || []).length +
    splitWords(feedPreview125).filter((t) => SPOKEN_NUMBERS.has(t) || STAKES_WORDS.has(t)).length;
  checks.push({
    name: 'HOOK IS CONCRETE',
    status: visibleConcrete >= 1 ? 'PASS' : 'WARN',
    detail:
      visibleConcrete >= 1
        ? `${visibleConcrete} concrete/tension marker(s) inside the visible 125-char window`
        : 'No number, proof point, or high-stakes word in the first 125 characters',
  });

  // 4. Hashtag cap (Instagram shifted to 3-5 focused tags; max 5 enforced by ig-caption)
  checks.push({
    name: 'HASHTAGS',
    status: hashtagCount > 5 ? 'WARN' : hashtagCount === 0 ? 'WARN' : 'PASS',
    detail:
      hashtagCount > 5
        ? `${hashtagCount} tags found (recommended cap is 5 focused tags; excess tags dilute topical signal)`
        : hashtagCount === 0
          ? 'No hashtags included — add 3 to 5 niche tags'
          : `${hashtagCount} focused tags: ${hashtags.join(' ')}`,
  });

  // 5. One clear CTA
  const ctaMatches = clean.match(/\b(?:comment|save|share|follow|dm|send|bookmark|click|link in bio|reply|tag)\b/gi) || [];
  const distinctCtas = new Set(ctaMatches.map((m) => m.toLowerCase()));
  checks.push({
    name: 'ONE ASK',
    status: distinctCtas.size === 1 ? 'PASS' : distinctCtas.size === 0 ? 'WARN' : 'WARN',
    detail:
      distinctCtas.size === 1
        ? `Single focused call to action (${Array.from(distinctCtas)[0]})`
        : distinctCtas.size === 0
          ? 'No clear call to action detected'
          : `${distinctCtas.size} competing CTAs (${Array.from(distinctCtas).join(', ')}) — pick one ask`,
  });

  // 6. Search keywords
  if (targetKeywords.length > 0) {
    const lower = clean.toLowerCase();
    const present = targetKeywords.filter((k) => k.trim() && lower.includes(k.trim().toLowerCase()));
    const missing = targetKeywords.filter((k) => k.trim() && !lower.includes(k.trim().toLowerCase()));
    checks.push({
      name: 'SEARCH TERMS',
      status: missing.length === 0 ? 'PASS' : 'WARN',
      detail:
        missing.length === 0
          ? `${present.length}/${targetKeywords.length} search keywords naturally included`
          : `${present.length}/${targetKeywords.length} present. Missing: ${missing.join(', ')}`,
    });
  }

  const overallPass = !checks.some((c) => c.status === 'FAIL');

  return {
    feedPreview125,
    truncatedAt125,
    charCount,
    hashtagCount,
    hashtags,
    overallPass,
    checks,
  };
}

// ---------------------------------------------------------------------------
// 4. HUMANIZER & 5-CHECK DETECTOR (ig-human/humanize.py + detect.py + slop.json)
// ---------------------------------------------------------------------------

export interface HumanizeReport {
  original: string;
  cleaned: string;
  invisibleCharsRemoved: number;
  typographicFixes: number;
  slopReplacements: Array<{ from: string; to: string }>;
  flaggedStructures: Array<{ id: string; name: string; fix: string; match: string }>;
}

export interface HumanScoreReport {
  overall: number;
  verdict: 'PASS' | 'REVIEW' | 'FLAGGED';
  checks: {
    BURSTINESS: number;
    SPECIFICITY: number;
    SLOP_DENSITY: number;
    FINGERPRINT: number;
    VOICE: number;
  };
  details: {
    slopHits: number;
    invisibleChars: number;
    emDashes: number;
    structuralTells: string[];
  };
}

function preserveCase(source: string, replacement: string): string {
  if (!replacement) return replacement;
  if (source === source.toUpperCase() && source.length > 1) return replacement.toUpperCase();
  if (source[0] === source[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

export function humanizeText(text: string): HumanizeReport {
  const lex = getSlopLexicon();
  let current = text;
  let invisibleCharsRemoved = 0;
  let typographicFixes = 0;
  const slopReplacements: Array<{ from: string; to: string }> = [];

  // Pass 1: Strip invisible Unicode watermark/format characters
  for (const inv of lex.invisible) {
    const codePoint = Number.parseInt(inv.cp.replace(/^U\+/i, ''), 16);
    if (!Number.isFinite(codePoint)) continue;
    const ch = String.fromCodePoint(codePoint);
    if (current.includes(ch)) {
      const count = current.split(ch).length - 1;
      invisibleCharsRemoved += count;
      current = current.split(ch).join(inv.action === 'space' ? ' ' : '');
    }
  }

  // Pass 2: Normalize typographic tells (em dashes, smart quotes, etc.)
  for (const typ of lex.typographic) {
    if (current.includes(typ.from)) {
      const count = current.split(typ.from).length - 1;
      typographicFixes += count;
      current = current.split(typ.from).join(typ.to);
    }
  }

  // Pass 3: Replace AI slop phrases first (longer matches), then slop words
  const allTerms = [
    ...lex.phrases.map((p) => ({ find: p.find, replace: p.replace })),
    ...lex.words.map((w) => ({ find: w.find, replace: w.replace })),
  ].sort((a, b) => b.find.length - a.find.length);

  for (const term of allTerms) {
    if (!term.find) continue;
    const rx = new RegExp(`\\b${escapeRegExp(term.find)}\\b`, 'gi');
    if (rx.test(current)) {
      current = current.replace(rx, (matched) => {
        slopReplacements.push({ from: matched, to: term.replace || '(removed)' });
        return term.replace ? preserveCase(matched, term.replace) : '';
      });
    }
  }

  // Clean up spacing artifacts created by removals
  current = current
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Pass 4: Flag structural tells that require semantic rewriting rather than blind regex replacement
  const flaggedStructures: HumanizeReport['flaggedStructures'] = [];
  for (const st of lex.structures) {
    const rx = compilePythonRegex(st.regex, false);
    if (rx) {
      const m = current.match(rx);
      if (m) {
        flaggedStructures.push({
          id: st.id,
          name: st.name,
          fix: st.fix,
          match: m[0].slice(0, 120),
        });
      }
    }
  }

  return {
    original: text,
    cleaned: current,
    invisibleCharsRemoved,
    typographicFixes,
    slopReplacements,
    flaggedStructures,
  };
}

export function detectHumanScore(text: string): HumanScoreReport {
  const lex = getSlopLexicon();
  const sents = splitSentences(text);
  const w = splitWords(text);
  const totalWords = Math.max(1, w.length);

  // 1. BURSTINESS (sentence length variation — uniform sentences read robotic)
  let burstiness = 75;
  if (sents.length >= 3) {
    const lens = sents.map((s) => splitWords(s).length);
    const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
    const variance = lens.reduce((acc, l) => acc + (l - mean) ** 2, 0) / lens.length;
    const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
    burstiness = clamp(Math.min(100, (cv / 0.55) * 100));
  }

  // 2. SPECIFICITY (concrete numbers, currencies, quoted phrases per 100 words)
  const digits = (text.match(/\b\d[\d,.%kKmMbB]*\b/g) || []).length;
  const spoken = w.filter((tok) => SPOKEN_NUMBERS.has(tok) || MONEY_WORDS.has(tok)).length;
  const quotes = (text.match(/["“][^"”]{3,}["”]/g) || []).length;
  const markersPer100 = ((digits + spoken + quotes) / totalWords) * 100;
  const specificity = clamp(Math.min(100, 35 + markersPer100 * 14));

  // 3. SLOP DENSITY
  let slopHits = 0;
  for (const item of [...lex.phrases, ...lex.words]) {
    if (!item.find) continue;
    const rx = new RegExp(`\\b${escapeRegExp(item.find)}\\b`, 'gi');
    const matches = text.match(rx);
    if (matches) slopHits += matches.length;
  }
  const slopPer100 = (slopHits / totalWords) * 100;
  const slopScore = clamp(100 - slopPer100 * 18);

  // 4. FINGERPRINT (invisible characters + em dashes)
  let invisibleChars = 0;
  for (const inv of lex.invisible) {
    const cp = Number.parseInt(inv.cp.replace(/^U\+/i, ''), 16);
    if (!Number.isFinite(cp)) continue;
    const ch = String.fromCodePoint(cp);
    if (text.includes(ch)) invisibleChars += text.split(ch).length - 1;
  }
  const emDashes = (text.match(/—/g) || []).length;
  const fingerprintScore = clamp(100 - invisibleChars * 25 - emDashes * 12);

  // 5. VOICE (structural AI tells)
  const structuralTells: string[] = [];
  for (const st of lex.structures) {
    const rx = compilePythonRegex(st.regex, false);
    if (rx && rx.test(text)) {
      structuralTells.push(st.name);
    }
  }
  const voiceScore = clamp(100 - structuralTells.length * 14);

  const checks = {
    BURSTINESS: burstiness,
    SPECIFICITY: specificity,
    SLOP_DENSITY: slopScore,
    FINGERPRINT: fingerprintScore,
    VOICE: voiceScore,
  };
  const values = Object.values(checks);
  const overall = clamp(values.reduce((a, b) => a + b, 0) / values.length);
  const minScore = Math.min(...values);

  const verdict: HumanScoreReport['verdict'] =
    overall >= 70 && minScore >= 55 ? 'PASS' : overall >= 50 ? 'REVIEW' : 'FLAGGED';

  return {
    overall,
    verdict,
    checks,
    details: {
      slopHits,
      invisibleChars,
      emDashes,
      structuralTells,
    },
  };
}

// ---------------------------------------------------------------------------
// 5. SWIPE FILE & OUTLIER MULTIPLE RANKER (ig-viral/swipe.py + ig-audit)
// ---------------------------------------------------------------------------

export interface SwipeEntryInput {
  account: string;
  views: number;
  accountMedianViews?: number;
  hookText: string;
  url?: string;
  saves?: number;
  shares?: number;
  reach?: number;
}

export interface RankedSwipeEntry extends SwipeEntryInput {
  outlierMultiple: number;
  sendsPerReachPct: number | null;
  hookScore: number;
  formulaName: string;
  tier: 'TOP_OUTLIER' | 'ABOVE_MEDIAN' | 'BELOW_MEDIAN';
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function rankSwipeOutliers(entries: SwipeEntryInput[]): RankedSwipeEntry[] {
  const byAccount = new Map<string, number[]>();
  for (const e of entries) {
    const list = byAccount.get(e.account) || [];
    if (e.views > 0) list.push(e.views);
    byAccount.set(e.account, list);
  }

  return entries
    .map((e) => {
      const baseMedian =
        e.accountMedianViews && e.accountMedianViews > 0
          ? e.accountMedianViews
          : median(byAccount.get(e.account) || [e.views || 1]);
      const outlierMultiple = Math.round((e.views / Math.max(1, baseMedian)) * 10) / 10;
      const scored = scoreHook(e.hookText || '');
      const sendsPerReachPct =
        e.reach && e.reach > 0 && typeof e.shares === 'number'
          ? Math.round((e.shares / e.reach) * 10000) / 100
          : null;

      const tier: RankedSwipeEntry['tier'] =
        outlierMultiple >= 3 ? 'TOP_OUTLIER' : outlierMultiple >= 1 ? 'ABOVE_MEDIAN' : 'BELOW_MEDIAN';

      return {
        ...e,
        outlierMultiple,
        sendsPerReachPct,
        hookScore: scored.overall,
        formulaName: scored.formulaName,
        tier,
      };
    })
    .sort((a, b) => b.outlierMultiple - a.outlierMultiple);
}
