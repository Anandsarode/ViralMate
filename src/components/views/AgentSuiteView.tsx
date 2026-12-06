import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Play,
  RefreshCw,
  Save,
  Sliders,
  Workflow,
  Wrench,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson } from '../../lib/api';

interface SkillMetadata {
  id: string;
  command: string;
  name: string;
  category: 'Creation' | 'Research & Strategy' | 'Engagement' | 'Quality Gate';
  description: string;
  deterministicTools: string[];
  connectsTo: string[];
}

interface CatalogResponse {
  skills: SkillMetadata[];
  stats: {
    skillCount: number;
    hookFormulaCount: number;
    slopTermsCount: number;
    invisibleClassesCount: number;
    structuralTellsCount: number;
    rubricChecksCount: number;
  };
  defaultVoice: VoiceProfile;
}

interface VoiceProfile {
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

interface AgentConfigState {
  autopilotEnabled: boolean;
  cadence: 'daily' | 'weekly';
  focusTopic: string;
  voice: VoiceProfile;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

interface HookScoreResult {
  hook: string;
  overall: number;
  verdict: 'STRONG' | 'OK' | 'WEAK';
  formulaId: number | null;
  formulaName: string;
  checks: Record<string, number>;
  weakestCheck: string;
  dealbreakers: string[];
}

interface BeatSheetResult {
  wordCount: number;
  estimatedSec: number;
  targetSec: number;
  wpm: number;
  loopsBack: boolean;
  beats: Array<{
    index: number;
    startSec: number;
    durationSec: number;
    role: string;
    text: string;
    warning?: string;
  }>;
  warnings: string[];
}

interface CaptionLintResult {
  feedPreview125: string;
  truncatedAt125: boolean;
  charCount: number;
  hashtagCount: number;
  overallPass: boolean;
  checks: Array<{ name: string; status: 'PASS' | 'WARN' | 'FAIL'; detail: string }>;
}

interface HumanScoreReport {
  overall: number;
  verdict: 'PASS' | 'REVIEW' | 'FLAGGED';
  checks: Record<string, number>;
  details: {
    slopHits: number;
    invisibleChars: number;
    emDashes: number;
    structuralTells: string[];
  };
}

interface SkillExecutionResult {
  skillId: string;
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
    rubricScore?: number;
  };
}

interface PipelineReport {
  runId: string;
  triggerSource: 'manual' | 'autopilot';
  startedAt: string;
  completedAt: string;
  skillsExecuted: string[];
  steps: SkillExecutionResult[];
  overallHumanScore: number;
  summary: string;
}

interface AgentRunRecord {
  id: string;
  runType: 'pipeline' | 'single_skill';
  skillId: string | null;
  triggerSource: 'manual' | 'autopilot';
  status: 'running' | 'completed' | 'failed';
  summary: string;
  overallHumanScore: number | null;
  result: PipelineReport | SkillExecutionResult | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

type AgentTab = 'autopilot' | 'skills' | 'tools' | 'voice';
type ToolMode = 'hook' | 'beats' | 'caption' | 'human';

const DEFAULT_VOICE: VoiceProfile = {
  brandName: 'Creator Studio',
  niche: 'Tech & Creator Education',
  language: 'English',
  country: 'India',
  targetAudience: 'Creators & Young Professionals',
  toneRules: 'Direct, conversational, concrete proof, short spoken sentences, zero hype.',
  bannedWords: 'game-changer, unlock your potential, delve into, tapestry, revolutionize',
  ctaKeyword: 'GUIDE',
  sampleLines: '',
};

export function AgentSuiteView() {
  const { user, signInWithGoogle, preferences, igAccount, pushToast } = useWorkspace();

  const [activeTab, setActiveTab] = useState<AgentTab>('autopilot');
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [config, setConfig] = useState<AgentConfigState>({
    autopilotEnabled: false,
    cadence: 'daily',
    focusTopic: '',
    voice: {
      ...DEFAULT_VOICE,
      niche: preferences.defaultNiche || DEFAULT_VOICE.niche,
      language: preferences.defaultLanguage || DEFAULT_VOICE.language,
      country: preferences.defaultCountry || DEFAULT_VOICE.country,
      targetAudience: preferences.defaultAudience || DEFAULT_VOICE.targetAudience,
    },
    lastRunAt: null,
    nextRunAt: null,
  });
  const [runs, setRuns] = useState<AgentRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const [savingConfig, setSavingConfig] = useState(false);
  const [runningPipeline, setRunningPipeline] = useState(false);

  // Single skill runner state
  const [selectedSkillId, setSelectedSkillId] = useState<string>('ig-reel');
  const [skillTopic, setSkillTopic] = useState('');
  const [skillKeywords, setSkillKeywords] = useState('');
  const [skillTargetSec, setSkillTargetSec] = useState(35);
  const [runningSkill, setRunningSkill] = useState(false);
  const [latestSkillResult, setLatestSkillResult] = useState<SkillExecutionResult | null>(null);

  // Instant deterministic quality tools state
  const [toolMode, setToolMode] = useState<ToolMode>('hook');
  const [toolText, setToolText] = useState('');
  const [toolKeywords, setToolKeywords] = useState('');
  const [toolTargetSec, setToolTargetSec] = useState(30);
  const [toolLoading, setToolLoading] = useState(false);
  const [toolResult, setToolResult] = useState<Record<string, unknown> | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    apiJson<CatalogResponse>('/api/agents/catalog', { requireAuth: false })
      .then((res) => setCatalog(res))
      .catch(() => {
        // Ignore initial load error
      });
  }, []);

  const loadAgentState = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiJson<{ config: AgentConfigState; runs: AgentRunRecord[] }>('/api/agents/state');
      setConfig(res.config);
      setRuns(res.runs);
      if (res.runs.length > 0 && !selectedRunId) {
        setSelectedRunId(res.runs[0].id);
      }
    } catch {
      // Non-blocking
    }
  }, [user, selectedRunId]);

  useEffect(() => {
    void loadAgentState();
  }, [loadAgentState]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
      pushToast('success', 'Copied to clipboard.');
    } catch {
      pushToast('error', 'Clipboard unavailable.');
    }
  };

  const handleSaveConfig = async (override?: Partial<AgentConfigState>) => {
    if (!user) {
      pushToast('info', 'Sign in with Google to save your backend Autopilot and Brand Voice settings.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    const next = { ...config, ...override };
    setConfig(next);
    setSavingConfig(true);
    try {
      const res = await apiJson<{ saved: boolean; config: AgentConfigState }>('/api/agents/config', {
        method: 'PUT',
        body: {
          autopilotEnabled: next.autopilotEnabled,
          cadence: next.cadence,
          focusTopic: next.focusTopic,
          voice: next.voice,
        },
      });
      setConfig(res.config);
      pushToast(
        'success',
        res.config.autopilotEnabled
          ? `Backend Autopilot active (${res.config.cadence}). All 13 skills connected.`
          : 'Agent configuration and Brand Voice saved.'
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRunPipeline = async () => {
    if (!user) {
      pushToast('info', 'Sign in with Google to run the autonomous backend pipeline.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    setRunningPipeline(true);
    try {
      const res = await apiJson<{ runId: string; report: PipelineReport }>('/api/agents/run-pipeline', {
        method: 'POST',
        body: { focusTopic: config.focusTopic || config.voice.niche },
      });
      await loadAgentState();
      setSelectedRunId(res.runId);
      pushToast(
        'success',
        `Autonomous pipeline finished (${res.report.skillsExecuted.length} chained skills · Avg Human Score ${res.report.overallHumanScore}/100).`
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Autonomous pipeline failed.');
    } finally {
      setRunningPipeline(false);
    }
  };

  const handleRunSingleSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('info', 'Sign in with Google to execute backend skills.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    setRunningSkill(true);
    try {
      const res = await apiJson<{ runId: string; result: SkillExecutionResult }>('/api/agents/run-skill', {
        method: 'POST',
        body: {
          skillId: selectedSkillId,
          input: {
            topic: skillTopic,
            text: skillTopic,
            keywords: skillKeywords,
            targetSec: skillTargetSec,
          },
        },
      });
      setLatestSkillResult(res.result);
      await loadAgentState();
      pushToast('success', `${res.result.command} completed and passed through /ig-human quality gate.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Skill execution failed.');
    } finally {
      setRunningSkill(false);
    }
  };

  const handleQuickScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toolText.trim()) {
      pushToast('error', 'Paste a hook, script, or caption to score.');
      return;
    }
    setToolLoading(true);
    try {
      const res = await apiJson<Record<string, unknown>>('/api/agents/quick-score', {
        method: 'POST',
        requireAuth: false,
        body: {
          mode: toolMode,
          text: toolText,
          targetSec: toolTargetSec,
          keywords: toolKeywords
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        },
      });
      setToolResult(res);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Quality check failed.');
    } finally {
      setToolLoading(false);
    }
  };

  const activeSkillMeta = catalog?.skills.find((s) => s.id === selectedSkillId) || catalog?.skills[0] || null;
  const selectedRun = runs.find((r) => r.id === selectedRunId) || runs[0] || null;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Autonomous Instagram Agent Suite
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            All {catalog?.stats.skillCount ?? 13} specialized Instagram skills installed in the backend, interconnected into a self-running pipeline with automatic humanization, hook scoring, and caption linting.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRunPipeline()}
          disabled={runningPipeline}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          {runningPipeline ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          <span>{runningPipeline ? 'Running Connected Pipeline...' : 'Run Full Connected Pipeline'}</span>
        </button>
      </div>

      {/* Installed Engine Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Installed Backend Skills</div>
          <div className="mt-1 font-display text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {catalog?.stats.skillCount ?? 13}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Chained end-to-end with /ig-human gate</div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Scored Hook Formulas</div>
          <div className="mt-1 font-display text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {catalog?.stats.hookFormulaCount ?? 26}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">5-property hook panel &amp; beat timer</div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Humanizer Lexicon</div>
          <div className="mt-1 font-display text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {catalog?.stats.slopTermsCount ?? 154}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Slop terms + {catalog?.stats.invisibleClassesCount ?? 18} invisible char classes
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Backend Autopilot</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white">
            {config.autopilotEnabled ? `Active (${config.cadence})` : 'Manual'}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            {igAccount ? `Connected to @${igAccount.username}` : 'Runs with Brand Voice + live search'}
          </div>
        </div>
      </section>

      {/* Section Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
        {(
          [
            { id: 'autopilot', label: 'Autopilot & Pipeline', icon: Workflow },
            { id: 'skills', label: 'All 13 Installed Skills', icon: Play },
            { id: 'tools', label: 'Instant Quality Tools', icon: Wrench },
            { id: 'voice', label: 'Brand Voice Profile', icon: Sliders },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-rose-600 text-rose-600 dark:text-rose-400 dark:border-rose-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: AUTOPILOT & INTERCONNECTED PIPELINE */}
      {activeTab === 'autopilot' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Silent Backend Autopilot Settings */}
          <section className="xl:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Silent Background Autopilot
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                When enabled, the backend scheduler silently chains your connected skills on schedule—auditing synced Reels, researching viral outliers, drafting scripts, carousels, stories, captions, and DM replies, and scrubbing every word through the Humanizer quality gate. Nothing posts to Instagram until you approve.
              </p>
            </div>

            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2 text-xs text-slate-700 dark:text-slate-300">
              <div className="font-semibold text-slate-900 dark:text-white">Connected Backend Skill Chain</div>
              <div className="font-mono text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                /ig-audit → /ig-profile → /ig-viral → /ig-plan → /ig-reel (+hookscore +beats +caption) → /ig-carousel → /ig-story → /ig-dm → /ig-comment → /ig-human (auto-gate)
              </div>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autopilotEnabled}
                onChange={(e) => setConfig((prev) => ({ ...prev, autopilotEnabled: e.target.checked }))}
                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
              />
              <span className="text-sm text-slate-800 dark:text-slate-200">
                Run connected skills automatically in the backend on schedule
              </span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="autopilot-cadence" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Execution Cadence
                </label>
                <select
                  id="autopilot-cadence"
                  value={config.cadence}
                  onChange={(e) => setConfig((prev) => ({ ...prev, cadence: e.target.value === 'weekly' ? 'weekly' : 'daily' }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="daily">Daily (Every 24 hours)</option>
                  <option value="weekly">Weekly (Every 7 days)</option>
                </select>
              </div>
              <div>
                <label htmlFor="autopilot-focus" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Campaign / Content Focus
                </label>
                <input
                  id="autopilot-focus"
                  type="text"
                  value={config.focusTopic}
                  onChange={(e) => setConfig((prev) => ({ ...prev, focusTopic: e.target.value }))}
                  placeholder={config.voice.niche}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {config.nextRunAt && config.autopilotEnabled && (
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                Next scheduled backend run: {new Date(config.nextRunAt).toLocaleString()}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => void handleSaveConfig()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingConfig ? 'Saving...' : 'Save Autopilot Schedule'}</span>
              </button>
              <button
                type="button"
                onClick={() => void loadAgentState()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Runs</span>
              </button>
            </div>
          </section>

          {/* Right: Completed Autonomous & Skill Run History */}
          <section className="xl:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Backend Execution Output &amp; Audit History
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Every autonomous pipeline and individual skill deliverable persisted on the server.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {runs.length} recorded run{runs.length === 1 ? '' : 's'}
              </span>
            </div>

            {runs.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  No backend agent runs recorded yet
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Click &ldquo;Run Full Connected Pipeline&rdquo; above or enable Daily/Weekly Autopilot to execute all interconnected Instagram skills automatically.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {runs.slice(0, 8).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRunId(r.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap transition-colors ${
                        selectedRun?.id === r.id
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {r.runType === 'pipeline' ? 'Full Pipeline' : `/${r.skillId}`} · {new Date(r.createdAt).toLocaleDateString()}
                    </button>
                  ))}
                </div>

                {selectedRun && (
                  <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {selectedRun.runType === 'pipeline' ? 'Connected Pipeline Run' : `Skill: /${selectedRun.skillId}`} ({selectedRun.triggerSource})
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        Status: {selectedRun.status}
                        {typeof selectedRun.overallHumanScore === 'number' ? ` · Human Score ${selectedRun.overallHumanScore}/100` : ''}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {selectedRun.summary || selectedRun.errorMessage}
                    </p>

                    {selectedRun.result && 'steps' in selectedRun.result && Array.isArray(selectedRun.result.steps) ? (
                      <div className="space-y-3">
                        {selectedRun.result.steps.map((step) => (
                          <details
                            key={`${selectedRun.id}-${step.skillId}`}
                            className="rounded-lg border border-slate-200 dark:border-slate-800 p-4"
                          >
                            <summary className="cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                              <span>
                                {step.command} — {step.title}
                              </span>
                              <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                Human {step.qualityGate.humanAfter?.overall ?? '—'}/100
                              </span>
                            </summary>
                            <div className="mt-3 space-y-2 text-xs">
                              <p className="text-slate-600 dark:text-slate-300">{step.summary}</p>
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(step.skillId, JSON.stringify(step.output, null, 2))}
                                  className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline"
                                >
                                  {copiedKey === step.skillId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                  <span>Copy Output</span>
                                </button>
                              </div>
                              <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap text-slate-800 dark:text-slate-200 max-h-72">
                                {JSON.stringify(step.output, null, 2)}
                              </pre>
                            </div>
                          </details>
                        ))}
                      </div>
                    ) : selectedRun.result ? (
                      <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap text-slate-800 dark:text-slate-200 max-h-96">
                        {JSON.stringify((selectedRun.result as SkillExecutionResult).output || selectedRun.result, null, 2)}
                      </pre>
                    ) : null}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: ALL 13 INSTALLED SKILLS */}
      {activeTab === 'skills' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: 13 Skill Selector List */}
          <div className="xl:col-span-5 space-y-2">
            {(catalog?.skills || []).map((skill) => {
              const selected = skill.id === selectedSkillId;
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => {
                    setSelectedSkillId(skill.id);
                    setLatestSkillResult(null);
                  }}
                  className={`w-full text-left p-4 rounded-xl border transition-colors ${
                    selected
                      ? 'bg-rose-50/70 dark:bg-rose-500/10 border-rose-300 dark:border-rose-500/50'
                      : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-rose-600 dark:text-rose-400">
                      {skill.command}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">{skill.category}</span>
                  </div>
                  <div className="mt-1 font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {skill.name}
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-snug">
                    {skill.description}
                  </p>
                  {skill.connectsTo.length > 0 && (
                    <div className="mt-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Feeds into: {skill.connectsTo.map((c) => `/${c}`).join(', ')}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right: Skill Execution Form + Scored Results */}
          <div className="xl:col-span-7 space-y-6">
            {activeSkillMeta && (
              <form
                onSubmit={(e) => void handleRunSingleSkill(e)}
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-rose-600 dark:text-rose-400">
                      {activeSkillMeta.command}
                    </span>
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {activeSkillMeta.name}
                    </h3>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Tools: {activeSkillMeta.deterministicTools.join(' · ')}
                  </span>
                </div>

                <div>
                  <label htmlFor="skill-topic-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {selectedSkillId === 'ig-human'
                      ? 'Draft Text to Humanize & Score'
                      : selectedSkillId === 'ig-reply'
                        ? 'Paste Incoming Comments to Triage'
                        : selectedSkillId === 'ig-repurpose'
                          ? 'Source Video Script, Article, or Core Idea'
                          : 'Topic, Angle, or Context'}
                  </label>
                  <textarea
                    id="skill-topic-input"
                    rows={4}
                    value={skillTopic}
                    onChange={(e) => setSkillTopic(e.target.value)}
                    placeholder={`Enter your real ${activeSkillMeta.name.toLowerCase()} input...`}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>

                {(selectedSkillId === 'ig-reel' || selectedSkillId === 'ig-caption') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="skill-keywords" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        SEO Search Keywords (comma-separated)
                      </label>
                      <input
                        id="skill-keywords"
                        type="text"
                        value={skillKeywords}
                        onChange={(e) => setSkillKeywords(e.target.value)}
                        placeholder="e.g., instagram hooks, reel retention"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    {selectedSkillId === 'ig-reel' && (
                      <div>
                        <label htmlFor="skill-target-sec" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Target Reel Duration (seconds)
                        </label>
                        <input
                          id="skill-target-sec"
                          type="number"
                          min={15}
                          max={90}
                          value={skillTargetSec}
                          onChange={(e) => setSkillTargetSec(Number(e.target.value) || 35)}
                          className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={runningSkill}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors"
                >
                  {runningSkill ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  <span>{runningSkill ? `Running ${activeSkillMeta.command}...` : `Execute ${activeSkillMeta.command}`}</span>
                </button>
              </form>
            )}

            {latestSkillResult && (
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {latestSkillResult.title}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{latestSkillResult.summary}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('latest-skill', JSON.stringify(latestSkillResult.output, null, 2))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy JSON</span>
                  </button>
                </div>

                {/* Humanizer Quality Gate Strip */}
                {latestSkillResult.qualityGate.humanAfter && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Human Score</div>
                      <div className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                        {latestSkillResult.qualityGate.humanAfter.overall}/100 ({latestSkillResult.qualityGate.humanAfter.verdict})
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Slop Terms Cleaned</div>
                      <div className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                        {latestSkillResult.qualityGate.slopFixesCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Invisible Chars Stripped</div>
                      <div className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                        {latestSkillResult.qualityGate.invisibleCharsRemoved}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Auto-Refined</div>
                      <div className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                        {latestSkillResult.qualityGate.autoRefined ? 'Yes' : 'Clean on Pass 1'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Scored Hooks */}
                {latestSkillResult.metrics?.hookScores && latestSkillResult.metrics.hookScores.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">Ranked Hook Scores</div>
                    {latestSkillResult.metrics.hookScores.map((h, i) => (
                      <div
                        key={i}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-medium text-slate-900 dark:text-white">&ldquo;{h.hook}&rdquo;</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Formula: {h.formulaName} · Weakest: {h.weakestCheck}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                          {h.overall}/100 · {h.verdict}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* 125-char Feed Preview */}
                {latestSkillResult.metrics?.captionLint && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      Instagram Feed Fold Preview (First 125 Characters)
                    </div>
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200">
                      {latestSkillResult.metrics.captionLint.feedPreview125}
                      {latestSkillResult.metrics.captionLint.truncatedAt125 && (
                        <span className="text-slate-400"> ... more</span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {latestSkillResult.metrics.captionLint.checks.map((c) => (
                        <div key={c.name} className="text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white mr-1.5">
                            [{c.status}]
                          </span>
                          <span className="font-medium">{c.name}:</span> {c.detail}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Structured Deliverable */}
                <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono overflow-x-auto whitespace-pre-wrap text-slate-800 dark:text-slate-200 max-h-96">
                  {JSON.stringify(latestSkillResult.output, null, 2)}
                </pre>
              </section>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: INSTANT DETERMINISTIC QUALITY TOOLS */}
      {activeTab === 'tools' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => void handleQuickScore(e)}
            className="lg:col-span-6 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Instant Deterministic Scoring Panel
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Runs directly on the server with zero AI token latency using the installed hook scorer, beat timer, 125-char caption linter, and 154-term humanizer.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'hook', label: 'Hook Scorer' },
                  { id: 'beats', label: 'Beat Sheet' },
                  { id: 'caption', label: 'Caption Lint' },
                  { id: 'human', label: 'Humanizer' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setToolMode(m.id);
                    setToolResult(null);
                  }}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                    toolMode === m.id
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div>
              <label htmlFor="tool-text-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {toolMode === 'hook'
                  ? 'Enter one hook per line to rank & classify'
                  : toolMode === 'beats'
                    ? 'Paste spoken Reel script (one beat per line)'
                    : toolMode === 'caption'
                      ? 'Paste full Instagram caption'
                      : 'Paste draft text to strip slop & score Human Score'}
              </label>
              <textarea
                id="tool-text-input"
                rows={7}
                value={toolText}
                onChange={(e) => setToolText(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            {toolMode === 'caption' && (
              <div>
                <label htmlFor="tool-kws" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Search Keywords (comma-separated)
                </label>
                <input
                  id="tool-kws"
                  type="text"
                  value={toolKeywords}
                  onChange={(e) => setToolKeywords(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {toolMode === 'beats' && (
              <div>
                <label htmlFor="tool-sec" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Length (seconds)
                </label>
                <input
                  id="tool-sec"
                  type="number"
                  min={10}
                  max={120}
                  value={toolTargetSec}
                  onChange={(e) => setToolTargetSec(Number(e.target.value) || 30)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={toolLoading}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50"
            >
              {toolLoading ? 'Running Local Engine...' : 'Run Deterministic Check'}
            </button>
          </form>

          <section className="lg:col-span-6 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Diagnostic Output
            </h3>
            {!toolResult ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select a tool on the left and submit your text to inspect exact hook scores, timed beats, 125-char feed truncation, or Humanizer delta.
              </p>
            ) : (
              <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono overflow-x-auto whitespace-pre-wrap text-slate-800 dark:text-slate-200 max-h-[520px]">
                {JSON.stringify(toolResult, null, 2)}
              </pre>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: BRAND VOICE PROFILE (voice.md shared across all 13 skills) */}
      {activeTab === 'voice' && (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 max-w-4xl">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Shared Brand Voice Profile (Read Automatically by All 13 Skills)
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Every backend agent and autonomous pipeline run reads this profile so your hooks, scripts, captions, carousels, and DM replies stay consistent in your real spoken voice.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="voice-brand" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Brand / Creator Name
              </label>
              <input
                id="voice-brand"
                type="text"
                value={config.voice.brandName}
                onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, brandName: e.target.value } }))}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="voice-niche" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Primary Niche
              </label>
              <input
                id="voice-niche"
                type="text"
                value={config.voice.niche}
                onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, niche: e.target.value } }))}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="voice-lang" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Primary Content Language
              </label>
              <input
                id="voice-lang"
                type="text"
                value={config.voice.language}
                onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, language: e.target.value } }))}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="voice-country" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Country / Target Market
              </label>
              <input
                id="voice-country"
                type="text"
                value={config.voice.country}
                onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, country: e.target.value } }))}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="voice-audience" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Audience
              </label>
              <input
                id="voice-audience"
                type="text"
                value={config.voice.targetAudience}
                onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, targetAudience: e.target.value } }))}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="voice-keyword" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Default DM Keyword CTA
              </label>
              <input
                id="voice-keyword"
                type="text"
                value={config.voice.ctaKeyword}
                onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, ctaKeyword: e.target.value } }))}
                className="w-full px-3.5 py-2 text-sm font-mono uppercase rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label htmlFor="voice-tone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Spoken Tone &amp; Style Rules
            </label>
            <textarea
              id="voice-tone"
              rows={2}
              value={config.voice.toneRules}
              onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, toneRules: e.target.value } }))}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="voice-banned" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Extra Banned Words / Phrases
            </label>
            <input
              id="voice-banned"
              type="text"
              value={config.voice.bannedWords}
              onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, bannedWords: e.target.value } }))}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="voice-samples" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              2–3 Sample Lines From Your Own Reels (Optional)
            </label>
            <textarea
              id="voice-samples"
              rows={4}
              value={config.voice.sampleLines}
              onChange={(e) => setConfig((p) => ({ ...p, voice: { ...p.voice, sampleLines: e.target.value } }))}
              placeholder="Paste a few lines from your real past Reels so every agent mirrors your exact cadence..."
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <button
            type="button"
            disabled={savingConfig}
            onClick={() => void handleSaveConfig()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{savingConfig ? 'Saving...' : 'Save Shared Brand Voice'}</span>
          </button>
        </section>
      )}
    </div>
  );
}
