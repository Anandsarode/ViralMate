export type NavSection =
  | 'overview'
  | 'connect'
  | 'studio'
  | 'faceless'
  | 'agents'
  | 'trends'
  | 'algorithm'
  | 'best-time'
  | 'calendar'
  | 'competitors'
  | 'assistant'
  | 'settings';

export interface MetaPermissionItem {
  scope: string;
  label: string;
  requiredFor: string;
  requiresAppReview: boolean;
}

export interface MetaConfigStatus {
  configured: boolean;
  apiVersion: string;
  hasAppId: boolean;
  hasAppSecret: boolean;
  callbackUrl: string;
  requiredEnvVars: string[];
  optionalEnvVars: string[];
  requiredScopes: MetaPermissionItem[];
}

export interface ConnectedInstagramAccount {
  igUserId: string;
  username: string;
  name: string;
  biography: string;
  profilePictureUrl: string;
  accountType: 'BUSINESS' | 'CREATOR' | 'MEDIA_CREATOR';
  followersCount: number;
  followsCount: number;
  mediaCount: number;
  grantedPermissions: string[];
  missingPermissions: string[];
  tokenExpiresAt: string | null;
  lastSyncedAt: string | null;
}

export interface SyncedMediaItem {
  id: string;
  caption: string;
  mediaType: string;
  mediaProductType: string;
  permalink: string;
  thumbnailUrl: string;
  timestamp: string;
  likeCount: number;
  commentsCount: number;
  reach: number | null;
  plays: number | null;
  saved: number | null;
  shares: number | null;
  avgWatchTimeMs: number | null;
}

export interface AccountAnalyticsState {
  igUserId: string;
  reach28d: number;
  impressions28d: number;
  profileViews28d: number;
  followersCount: number;
  engagementRate: number;
  insightsAvailable: boolean;
  limitationNote?: string;
  activeHours: Record<string, number>;
  activeHoursAvailable: boolean;
  mediaSnapshots: SyncedMediaItem[];
  syncedAt: string;
}

export type VideoEnhancementPresetId =
  | 'auto_balanced'
  | 'cinematic_punch'
  | 'bright_clean'
  | 'crisp_voice';

export interface VideoEnhancementPlan {
  overallQualityScore: number;
  hookStrengthScore: number;
  visualEnhancements: string[];
  audioEnhancements: string[];
  pacingAndRetentionFixes: string[];
  recommendedPreset: VideoEnhancementPresetId;
  presetReason: string;
}

export interface VideoAnalysisOutput {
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
  description?: string;
  caption: string;
  hashtags: string[];
  keywords: string[];
  cta: string;
  coverRecommendation: string;
  alternativeCaptions: string[];
  videoEnhancementPlan?: VideoEnhancementPlan;
}

export interface CopySelfEnhanceOutput {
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

export interface TrendReportRecord {
  id: string;
  country: string;
  targetAudience: string;
  language: string;
  niche: string;
  industry: string;
  ageGroup: string;
  reportDate: string;
  summary?: string;
  audioAndFormatNotes?: string[];
  trends: TrendItem[];
  sources: GroundedSource[];
}

export interface AlgorithmReportOutput {
  measuredSummary: string;
  aiPredictionsDisclaimer: string;
  bestPerformingContent: string[];
  formatsNeedingImprovement: string[];
  winningHooks: string[];
  highPotentialTopics: string[];
  recommendedPostingFrequency: string;
  nextContentStrategy: Array<{
    step: string;
    rationale: string;
    metricToWatch: string;
  }>;
}

export interface BestTimeSlotRecommendation {
  dayIndex: number;
  dayName: string;
  primaryTimeLabel: string;
  primaryHour24: number;
  primaryMinute: number;
  secondaryTimeLabel: string;
  secondaryHour24: number;
  secondaryMinute: number;
  confidenceScore: number;
  dataBasis: 'measured_insights' | 'historical_posts' | 'insufficient_data';
  reason: string;
}

export interface ScheduledPostItem {
  id: string;
  videoId?: string;
  contentId?: string;
  igUserId?: string;
  title: string;
  caption: string;
  hashtags: string[];
  scheduledForIso: string;
  timezone: string;
  status: 'draft' | 'scheduled' | 'processing' | 'published' | 'failed';
  errorMessage?: string;
  igMediaId?: string;
  permalink?: string;
}

export interface CompetitorRecord {
  id: string;
  username: string;
  niche: string;
  notes?: string;
  lastAnalyzedAt?: string;
  analysis?: {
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
  };
  sources?: GroundedSource[];
}

export interface UserPreferences {
  timezone: string;
  defaultCountry: string;
  defaultLanguage: string;
  defaultNiche: string;
  defaultIndustry: string;
  defaultAudience: string;
  defaultAgeGroup: string;
  theme: 'light' | 'dark';
}

export interface PublishingLogRecord {
  id: string;
  postId?: string;
  action: string;
  status: 'success' | 'error' | 'info';
  message: string;
  createdAt: string;
}

export interface DiagnosticCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface FacelessStyleOption {
  id: 'deep-dive' | 'night-file' | 'inside-out' | 'stick-story' | 'paper-atlas' | 'tall-tale';
  name: string;
  tagline: string;
  bestFor: string;
  durationRange: string;
  aspectRatio: '9:16';
  defaultVoice: 'Charon' | 'Puck' | 'Fenrir' | 'Kore' | 'Zephyr';
  accentHex: string;
}

export interface FacelessVoiceOptionClient {
  id: 'Charon' | 'Puck' | 'Fenrir' | 'Kore' | 'Zephyr';
  label: string;
  description: string;
  stylePrompt: string;
}

export interface FacelessProjectRecord {
  id: string;
  title: string;
  topic: string;
  style: FacelessStyleOption['id'];
  voiceId: FacelessVoiceOptionClient['id'];
  voiceMode: 'ai' | 'recording' | 'captions-only';
  hasVoiceRecording: boolean;
  musicMode: 'built-in' | 'none';
  speed: number;
  language: string;
  endHandle: string;
  lines: Array<{
    text: string;
    caps: string;
    gap?: number;
    break?: boolean;
    motif?:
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
    badgeText?: string;
    visualNote?: string;
    accentColor?: string;
  }>;
  timing: {
    duration: number;
    estimated: boolean;
    lines: Array<{ i: number; text: string; start: number; end: number }>;
    words: Array<{ w: string; line: number; s: number; e: number }>;
  };
  metadata: {
    reelTitle: string;
    openingHook: string;
    description: string;
    hashtags: string[];
    youtubeTags: string[];
    sources: string[];
  };
  videoId: string | null;
  previewUrl: string | null;
  downloadUrl: string | null;
  contactSheetUrl: string | null;
  status: 'draft' | 'rendering' | 'ready' | 'failed';
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}
