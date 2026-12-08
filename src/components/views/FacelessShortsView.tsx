import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Clapperboard,
  Download,
  Film,
  Grid2x2,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  renderFacelessFrame,
  type FacelessRenderPayload,
  type FacelessScriptLine,
  type FacelessShotMotif,
  type FacelessStyleId,
} from '../../../shared/facelessCanvasEngine';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson, apiUpload } from '../../lib/api';
import type {
  FacelessProjectRecord,
  FacelessStyleOption,
  FacelessVoiceOptionClient,
} from '../../types/viralmate';

const MOTIF_OPTIONS: Array<{ value: FacelessShotMotif; label: string }> = [
  { value: 'xray_body', label: 'X-Ray Body Cutaway' },
  { value: 'brain_signal', label: 'Brain & Neural Signal' },
  { value: 'heart_pulse', label: 'Heart & Arterial Pulse' },
  { value: 'micro_cells', label: 'Microscopic Cells' },
  { value: 'spotlight_figure', label: 'Spotlight Silhouette' },
  { value: 'mystery_dossier', label: 'Case File Dossier' },
  { value: 'survival_step', label: 'Survival Step Card' },
  { value: 'warning_alert', label: 'Warning / Hazard Alert' },
  { value: 'map_route', label: 'Parchment Map Route' },
  { value: 'timeline_date', label: 'Historical Date Banner' },
  { value: 'cartoon_story', label: 'Cartoon Story Scene' },
  { value: 'money_twist', label: 'Twist / Deal Reveal' },
];

function recommendStyleLocal(topic: string): FacelessStyleId {
  const t = topic.toLowerCase();
  if (/mystery|unsolved|crime|disappear|vanish|heist|hijack|creepy|case/.test(t)) return 'night-file';
  if (/survive|survival|blackout|power out|emergency|life hack|what would you do|trapped/.test(t)) return 'stick-story';
  if (/history|empire|century|war|burned|ancient|1[0-9]{3}|roman|london|battle|route/.test(t)) return 'paper-atlas';
  if (/funny|loophole|con artist|scammed|crazy true story|hilarious|prank/.test(t)) return 'tall-tale';
  if (/2d|quick breakdown|simple explainer/.test(t)) return 'inside-out';
  return 'deep-dive';
}

function formatSec(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function defaultScheduleDateTimeLocal(): string {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function FacelessShortsView() {
  const {
    user,
    signInWithGoogle,
    preferences,
    igAccount,
    trendReports,
    createScheduledPost,
    refreshInstagramState,
    setActiveSection,
    pushToast,
    facelessTopicDraft,
    setFacelessTopicDraft,
  } = useWorkspace();

  const [styles, setStyles] = useState<FacelessStyleOption[]>([]);
  const [voices, setVoices] = useState<FacelessVoiceOptionClient[]>([]);
  const [projects, setProjects] = useState<FacelessProjectRecord[]>([]);

  // Intake form state
  const [topic, setTopic] = useState('');
  const [selectedStyle, setSelectedStyle] = useState<FacelessStyleId>('deep-dive');
  const [styleLockedManually, setStyleLockedManually] = useState(false);
  const [targetDurationSec, setTargetDurationSec] = useState<number>(35);
  const [language, setLanguage] = useState<string>(preferences.defaultLanguage || 'English');
  const [voiceMode, setVoiceMode] = useState<'ai' | 'recording' | 'captions-only'>('ai');
  const [voiceId, setVoiceId] = useState<FacelessVoiceOptionClient['id']>('Charon');
  const [musicMode, setMusicMode] = useState<'built-in' | 'none'>('built-in');
  const [endHandle, setEndHandle] = useState<string>(igAccount?.username ? `@${igAccount.username}` : '');
  const [customNotes, setCustomNotes] = useState('');

  // Active project & editor state
  const [activeProject, setActiveProject] = useState<FacelessProjectRecord | null>(null);
  const [editableLines, setEditableLines] = useState<FacelessScriptLine[]>([]);
  const [editableTitle, setEditableTitle] = useState('');
  const [editableDescription, setEditableDescription] = useState('');
  const [editableHashtags, setEditableHashtags] = useState('');

  // Workflow states
  const [generatingScript, setGeneratingScript] = useState(false);
  const [creatingBlank, setCreatingBlank] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renderStage, setRenderStage] = useState('');
  const [renderProgress, setRenderProgress] = useState(0);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [creationElapsedSec, setCreationElapsedSec] = useState<number>(0);
  const [lastAudioDb, setLastAudioDb] = useState<number | null>(null);
  const [previewTab, setPreviewTab] = useState<'canvas' | 'mp4' | 'sheet'>('canvas');

  // Publishing state
  const [scheduleDateTime, setScheduleDateTime] = useState(defaultScheduleDateTimeLocal);
  const [publishingNow, setPublishingNow] = useState(false);
  const [schedulingPost, setSchedulingPost] = useState(false);

  // Live 9:16 Canvas playback state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playTimeSec, setPlayTimeSec] = useState(0);
  const playTimeRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  // Load public catalog (6 styles + 5 voices) on mount
  useEffect(() => {
    apiJson<{ styles: FacelessStyleOption[]; voices: FacelessVoiceOptionClient[] }>('/api/faceless/catalog', {
      requireAuth: false,
    })
      .then((data) => {
        setStyles(data.styles || []);
        setVoices(data.voices || []);
      })
      .catch(() => {
        // Ignore transient startup error
      });
  }, []);

  // Real-time elapsed timer while script generation or MP4 rendering is running
  const isPipelineActive = generatingScript || creatingBlank || rendering;
  useEffect(() => {
    if (!isPipelineActive) return;
    const startedAt = Date.now();
    setCreationElapsedSec(0);
    const id = window.setInterval(() => {
      setCreationElapsedSec((Date.now() - startedAt) / 1000);
    }, 200);
    return () => window.clearInterval(id);
  }, [isPipelineActive]);

  // Pick up topic routed from Trend Research
  useEffect(() => {
    if (facelessTopicDraft) {
      setTopic(facelessTopicDraft);
      if (!styleLockedManually) {
        const rec = recommendStyleLocal(facelessTopicDraft);
        setSelectedStyle(rec);
      }
      setFacelessTopicDraft('');
    }
  }, [facelessTopicDraft, setFacelessTopicDraft, styleLockedManually]);

  // Default handle from connected Instagram account if empty
  useEffect(() => {
    if (igAccount?.username && !endHandle) {
      setEndHandle(`@${igAccount.username}`);
    }
  }, [igAccount?.username, endHandle]);

  const loadProjects = useCallback(async () => {
    if (!user) {
      setProjects([]);
      return;
    }
    try {
      const res = await apiJson<{ projects: FacelessProjectRecord[] }>('/api/faceless/projects');
      setProjects(res.projects || []);
    } catch {
      // Ignore silent load error
    }
  }, [user]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const hydrateProjectEditor = useCallback((project: FacelessProjectRecord) => {
    setActiveProject(project);
    setTopic(project.topic);
    setSelectedStyle(project.style);
    setStyleLockedManually(true);
    setVoiceId(project.voiceId);
    setVoiceMode(project.voiceMode);
    setMusicMode(project.musicMode);
    setLanguage(project.language || 'English');
    setEndHandle(project.endHandle || '');
    setEditableLines(project.lines || []);
    setEditableTitle(project.metadata?.reelTitle || project.title);
    setEditableDescription(project.metadata?.description || '');
    setEditableHashtags((project.metadata?.hashtags || []).join(' '));
    setPlayTimeSec(0);
    playTimeRef.current = 0;
    setIsPlaying(false);
    setCreationError(project.status === 'failed' ? project.errorMessage || 'Last render failed.' : null);
    setLastAudioDb(null);
    setRenderStage('');
    setRenderProgress(project.status === 'ready' && project.previewUrl ? 100 : 0);
    setCreationElapsedSec(0);
    setPreviewTab(project.previewUrl ? 'mp4' : 'canvas');
  }, []);

  // Build live render payload for the 9:16 HTML5 Canvas preview
  const liveCanvasPayload = useMemo<FacelessRenderPayload | null>(() => {
    if (!activeProject || editableLines.length === 0) return null;
    const timing = activeProject.timing;
    const hasMatchingTiming =
      timing && Array.isArray(timing.lines) && timing.lines.length === editableLines.length && timing.duration > 0;

    if (hasMatchingTiming) {
      return {
        title: editableTitle || activeProject.title,
        style: selectedStyle,
        duration: timing.duration,
        endHandle: endHandle.trim() || undefined,
        lines: editableLines,
        timedLines: timing.lines,
        words: timing.words || [],
      };
    }

    // Immediate local fallback timing while user adds/removes cuts before saving
    let t = 0.4;
    const timedLines = editableLines.map((ln, i) => {
      const wCount = Math.max(2, ln.text.trim().split(/\s+/).filter(Boolean).length);
      const dur = Math.max(1.4, wCount / 2.7);
      const start = t;
      const end = t + dur;
      t = end + (ln.gap ?? 0.28);
      return { i, text: ln.text, start, end };
    });
    return {
      title: editableTitle || activeProject.title,
      style: selectedStyle,
      duration: Math.max(2, t + 0.9),
      endHandle: endHandle.trim() || undefined,
      lines: editableLines,
      timedLines,
      words: [],
    };
  }, [activeProject, editableLines, editableTitle, selectedStyle, endHandle]);

  // Draw current frame onto live 9:16 preview canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !liveCanvasPayload || previewTab !== 'canvas') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderFacelessFrame(ctx, canvas.width, canvas.height, liveCanvasPayload, playTimeSec, {
      showTimestamp: false,
    });
  }, [liveCanvasPayload, playTimeSec, previewTab]);

  // 60fps requestAnimationFrame playback loop for live 9:16 canvas preview
  useEffect(() => {
    if (!isPlaying || !liveCanvasPayload || previewTab !== 'canvas') {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }

    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const next = playTimeRef.current + dt;
      if (next >= liveCanvasPayload.duration) {
        playTimeRef.current = 0;
        setPlayTimeSec(0);
        setIsPlaying(false);
        return;
      }
      playTimeRef.current = next;
      setPlayTimeSec(next);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, liveCanvasPayload, previewTab]);

  const handleTopicChange = (val: string) => {
    setTopic(val);
    if (!styleLockedManually && val.trim().length > 6) {
      const rec = recommendStyleLocal(val);
      setSelectedStyle(rec);
      const match = styles.find((s) => s.id === rec);
      if (match) setVoiceId(match.defaultVoice);
    }
  };

  const handlePullLatestTrend = () => {
    const latestReport = trendReports[0];
    const firstTrend = latestReport?.trends?.[0];
    if (!firstTrend) {
      pushToast('info', 'No trend reports saved yet. Opening Trend Research so you can generate one.');
      setActiveSection('trends');
      return;
    }
    const nextTopic = firstTrend.suggestedReelIdea || firstTrend.trendName;
    setTopic(nextTopic);
    const rec = recommendStyleLocal(nextTopic);
    setSelectedStyle(rec);
    setStyleLockedManually(false);
    pushToast('success', `Loaded trending topic: "${firstTrend.trendName}"`);
  };

  const handleGenerateScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('info', 'Sign in with Google to generate and render Faceless Shorts.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    if (!topic.trim()) {
      pushToast('error', 'Enter a topic for your Faceless Short first.');
      return;
    }

    setGeneratingScript(true);
    setCreationError(null);
    setRenderProgress(0);
    setRenderStage('');
    setLastAudioDb(null);
    try {
      const res = await apiJson<{ project: FacelessProjectRecord }>('/api/faceless/generate-script', {
        method: 'POST',
        body: {
          topic: topic.trim(),
          style: selectedStyle,
          targetDurationSec,
          language,
          endHandle: endHandle.trim(),
          customNotes: customNotes.trim(),
          voiceId,
          voiceMode,
          musicMode,
        },
      });
      hydrateProjectEditor(res.project);
      setPreviewTab('canvas');
      void loadProjects();
      pushToast(
        'success',
        `Generated ${res.project.lines.length}-cut script (${res.project.timing.duration.toFixed(1)}s). Preview live or render MP4.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Script generation failed.';
      setCreationError(msg);
      pushToast('error', msg);
    } finally {
      setGeneratingScript(false);
    }
  };

  const handleCreateBlankShort = async () => {
    if (!user) {
      pushToast('info', 'Sign in with Google to create a new Faceless Short project.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    setCreatingBlank(true);
    try {
      const res = await apiJson<{ project: FacelessProjectRecord }>('/api/faceless/projects', {
        method: 'POST',
        body: {
          topic: topic.trim(),
          style: selectedStyle,
          language,
          endHandle: endHandle.trim(),
        },
      });
      hydrateProjectEditor(res.project);
      setPreviewTab('canvas');
      void loadProjects();
      pushToast('success', `Created new ${selectedStyle} project. Edit your cuts or render right away.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      setCreatingBlank(false);
    }
  };

  const saveCurrentEdits = async (silent = false): Promise<FacelessProjectRecord | null> => {
    if (!activeProject) return null;
    setSavingEdits(true);
    try {
      const parsedHashtags = editableHashtags
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`));

      const res = await apiJson<{ project: FacelessProjectRecord }>(
        `/api/faceless/projects/${encodeURIComponent(activeProject.id)}`,
        {
          method: 'PUT',
          body: {
            title: editableTitle.trim() || activeProject.title,
            style: selectedStyle,
            voiceId,
            voiceMode,
            musicMode,
            endHandle: endHandle.trim(),
            lines: editableLines,
            metadata: {
              ...activeProject.metadata,
              reelTitle: editableTitle.trim() || activeProject.title,
              description: editableDescription.trim(),
              hashtags: parsedHashtags,
            },
          },
        }
      );
      setActiveProject(res.project);
      void loadProjects();
      if (!silent) pushToast('success', 'Saved script cuts, style, and voice settings.');
      return res.project;
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to save changes.');
      return null;
    } finally {
      setSavingEdits(false);
    }
  };

  const handleVoiceUpload = async (file: File | null) => {
    if (!file || !activeProject) return;
    setUploadingAudio(true);
    try {
      const formData = new FormData();
      formData.append('audio', file);
      const res = await apiUpload<{ project: FacelessProjectRecord }>(
        `/api/faceless/projects/${encodeURIComponent(activeProject.id)}/voice-upload`,
        formData
      );
      setActiveProject(res.project);
      setVoiceMode('recording');
      void loadProjects();
      pushToast('success', `Uploaded voiceover "${file.name}". Ready to sync and render MP4.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Voice recording upload failed.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const handleRenderMp4 = async () => {
    if (!activeProject) return;
    if (voiceMode === 'recording' && !activeProject.hasVoiceRecording) {
      pushToast('error', 'Upload your voiceover recording first, or switch to AI Voice / Captions Only.');
      return;
    }

    // Persist any unsaved script/style/voice changes before kicking off backend render
    const saved = await saveCurrentEdits(true);
    if (!saved) return;

    setRendering(true);
    setCreationError(null);
    setLastAudioDb(null);
    setRenderProgress(5);
    setRenderStage('Starting 9:16 Faceless Short production pipeline...');
    setIsPlaying(false);

    try {
      const { jobId } = await apiJson<{ jobId: string; status: string }>(
        `/api/faceless/projects/${encodeURIComponent(saved.id)}/render`,
        { method: 'POST' }
      );

      const deadline = Date.now() + 300_000;
      while (Date.now() < deadline) {
        const job = await apiJson<{
          status: 'processing' | 'completed' | 'failed';
          stage: string;
          progress: number;
          videoId?: string;
          previewUrl?: string;
          downloadUrl?: string;
          contactSheetUrl?: string;
          durationSec?: number;
          meanVolumeDb?: number | null;
          timing?: FacelessProjectRecord['timing'];
          error?: string;
        }>(`/api/faceless/jobs/${encodeURIComponent(jobId)}`);

        setRenderStage(job.stage || 'Rendering...');
        setRenderProgress(job.progress || 15);

        if (job.status === 'completed') {
          setRenderProgress(100);
          setRenderStage(job.stage || '9:16 MP4, Audio QA & Contact Sheet ready.');
          setLastAudioDb(typeof job.meanVolumeDb === 'number' ? job.meanVolumeDb : null);
          setActiveProject((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'ready',
                  videoId: job.videoId || prev.videoId,
                  previewUrl: job.previewUrl || prev.previewUrl,
                  downloadUrl: job.downloadUrl || prev.downloadUrl,
                  contactSheetUrl: job.contactSheetUrl || prev.contactSheetUrl,
                  timing: job.timing || prev.timing,
                }
              : prev
          );
          setPreviewTab('mp4');
          void loadProjects();
          pushToast(
            'success',
            `Rendered real 9:16 MP4 (${(job.durationSec || 0).toFixed(1)}s) & QA Contact Sheet. Ready to download or publish.`
          );
          return;
        }
        if (job.status === 'failed') {
          throw new Error(job.error || 'Faceless Short rendering failed.');
        }
        await new Promise((r) => setTimeout(r, 750));
      }
      throw new Error('Rendering timed out. Please try a shorter script.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MP4 render failed.';
      setCreationError(msg);
      pushToast('error', msg);
    } finally {
      setRendering(false);
    }
  };

  const handlePublishNow = async () => {
    if (!activeProject?.videoId) {
      pushToast('error', 'Render the 9:16 MP4 first before publishing to Instagram Reels.');
      return;
    }
    if (!igAccount) {
      pushToast('info', 'Connect an Instagram Professional account first to publish Reels.');
      setActiveSection('connect');
      return;
    }

    const hashtags = editableHashtags
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`));

    setPublishingNow(true);
    try {
      const res = await apiJson<{ permalink?: string }>('/api/publishing/publish-now', {
        method: 'POST',
        body: {
          videoId: activeProject.videoId,
          title: editableTitle || activeProject.title,
          caption: editableDescription || activeProject.metadata.description,
          hashtags,
        },
      });
      await refreshInstagramState();
      pushToast(
        'success',
        res.permalink
          ? `Published Faceless Short to Instagram Reels! (${res.permalink})`
          : 'Published Faceless Short to Instagram Reels!'
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Instagram publish failed.');
    } finally {
      setPublishingNow(false);
    }
  };

  const handleScheduleOrDraft = async () => {
    if (!activeProject?.videoId) {
      pushToast('error', 'Render the 9:16 MP4 first before scheduling to Content Calendar.');
      return;
    }
    const parsedDate = new Date(scheduleDateTime);
    if (Number.isNaN(parsedDate.getTime())) {
      pushToast('error', 'Select a valid publish date and time.');
      return;
    }

    const hashtags = editableHashtags
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`));

    setSchedulingPost(true);
    try {
      const created = await createScheduledPost({
        videoId: activeProject.videoId,
        igUserId: igAccount?.igUserId,
        title: editableTitle || activeProject.title,
        caption: editableDescription || activeProject.metadata.description,
        hashtags,
        scheduledForIso: parsedDate.toISOString(),
        timezone: preferences.timezone,
        status: igAccount ? 'scheduled' : 'draft',
      });

      if (igAccount) {
        await apiJson('/api/publishing/schedule', {
          method: 'POST',
          body: {
            firestorePostId: created.id,
            videoId: activeProject.videoId,
            title: created.title,
            caption: created.caption,
            hashtags,
            scheduledForIso: created.scheduledForIso,
            timezone: preferences.timezone,
          },
        });
        await refreshInstagramState();
        pushToast('success', 'Scheduled Faceless Short in Content Calendar & automated Instagram publisher.');
      } else {
        pushToast('success', 'Saved rendered Faceless Short as a draft in Content Calendar.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to schedule Faceless Short.');
    } finally {
      setSchedulingPost(false);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      await apiJson(`/api/faceless/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
      if (activeProject?.id === projectId) {
        setActiveProject(null);
        setEditableLines([]);
      }
      void loadProjects();
      pushToast('info', 'Deleted Faceless Short project.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const updateLineField = <K extends keyof FacelessScriptLine>(
    idx: number,
    key: K,
    value: FacelessScriptLine[K]
  ) => {
    setEditableLines((prev) => prev.map((ln, i) => (i === idx ? { ...ln, [key]: value } : ln)));
  };

  const addCutLine = () => {
    setEditableLines((prev) => [
      ...prev,
      {
        text: 'And that single detail changes everything.',
        caps: 'That *single detail | changes *everything',
        gap: 0.28,
        motif: 'xray_body',
        badgeText: '',
        visualNote: 'Closing punchline cut',
      },
    ]);
  };

  const removeCutLine = (idx: number) => {
    setEditableLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const activeStyleMeta = styles.find((s) => s.id === selectedStyle);

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Faceless Shorts Studio
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Turn any topic or live trend into a 9:16 animated short with AI scriptwriting, natural voiceover or your own recording, word-synced captions, a 4×3 QA sheet, and direct Instagram Reels publishing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={creatingBlank}
            onClick={() => void handleCreateBlankShort()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{creatingBlank ? 'Creating...' : 'New Blank Short'}</span>
          </button>
          <button
            type="button"
            onClick={handlePullLatestTrend}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <TrendingUp className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span>Pull Latest Trend Topic</span>
          </button>
        </div>
      </div>

      {/* Step 1: 6-Style Visual Selector */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            1. Choose Visual Style
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            All 6 styles render natively in 9:16 vertical HD with word-synced captions
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {styles.map((style) => {
            const isSelected = selectedStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                onClick={() => {
                  setSelectedStyle(style.id);
                  setStyleLockedManually(true);
                  setVoiceId(style.defaultVoice);
                }}
                aria-pressed={isSelected}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  isSelected
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-slate-900 dark:text-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: style.accentHex }}
                      aria-hidden="true"
                    />
                    <span className="font-display text-sm font-bold truncate">{style.name}</span>
                  </div>
                  <span
                    className={`text-[11px] font-mono tabular-nums shrink-0 ${
                      isSelected ? 'text-slate-300 dark:text-slate-600' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {style.durationRange} · 9:16
                  </span>
                </div>
                <p
                  className={`mt-1.5 text-xs leading-snug ${
                    isSelected ? 'text-slate-200 dark:text-slate-700' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {style.bestFor}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Step 2: Topic, Voice & Production Controls */}
      <form
        onSubmit={(e) => void handleGenerateScript(e)}
        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8">
            <label htmlFor="faceless-topic" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Topic or Story Angle
            </label>
            <input
              id="faceless-topic"
              type="text"
              value={topic}
              onChange={(e) => handleTopicChange(e.target.value)}
              placeholder='e.g. "What happens to your body if you stop drinking coffee for 30 days"'
              required
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="faceless-length" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Target Length
            </label>
            <select
              id="faceless-length"
              value={targetDurationSec}
              onChange={(e) => setTargetDurationSec(Number(e.target.value))}
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums"
            >
              <option value={25}>25 seconds</option>
              <option value={35}>35 seconds</option>
              <option value={45}>45 seconds</option>
              <option value={55}>55 seconds</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="faceless-language" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Language
            </label>
            <select
              id="faceless-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="Hinglish">Hinglish</option>
              <option value="Marathi">Marathi</option>
              <option value="Spanish">Spanish</option>
              <option value="French">French</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="faceless-voice-mode" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Voiceover Mode
            </label>
            <select
              id="faceless-voice-mode"
              value={voiceMode}
              onChange={(e) => setVoiceMode(e.target.value as 'ai' | 'recording' | 'captions-only')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="ai">AI Voiceover</option>
              <option value="recording">Upload Own Recording</option>
              <option value="captions-only">Captions Only (No Voice)</option>
            </select>
          </div>

          <div>
            <label htmlFor="faceless-voice-id" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              AI Narrator Voice
            </label>
            <select
              id="faceless-voice-id"
              value={voiceId}
              disabled={voiceMode !== 'ai'}
              onChange={(e) => setVoiceId(e.target.value as FacelessVoiceOptionClient['id'])}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="faceless-music" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Background Music
            </label>
            <select
              id="faceless-music"
              value={musicMode}
              onChange={(e) => setMusicMode(e.target.value as 'built-in' | 'none')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="built-in">Built-in Ambient Bed</option>
              <option value="none">No Music (Voice / Silent)</option>
            </select>
          </div>

          <div>
            <label htmlFor="faceless-handle" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              End-Frame Handle (Optional)
            </label>
            <input
              id="faceless-handle"
              type="text"
              value={endHandle}
              onChange={(e) => setEndHandle(e.target.value)}
              placeholder="@yourhandle"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1 border-t border-slate-100 dark:border-slate-800">
          <input
            type="text"
            value={customNotes}
            onChange={(e) => setCustomNotes(e.target.value)}
            placeholder="Optional director notes (e.g. emphasize 3 surprising facts, keep ending punchy)"
            className="flex-1 min-w-[240px] px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-slate-800 dark:text-slate-200"
          />
          <button
            type="submit"
            disabled={generatingScript || rendering}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            <span>{generatingScript ? 'Writing Script & Shot Plan...' : 'Generate Script & Shot Plan'}</span>
          </button>
        </div>

        {/* Real-Time Video Creation Progress Bar */}
        {(() => {
          const hasScript = Boolean(activeProject && editableLines.length > 0);
          const isVideoReady = Boolean(activeProject?.status === 'ready' && activeProject.previewUrl && !rendering);
          const hasError = Boolean(creationError && !isPipelineActive);

          const overallPercent = rendering
            ? Math.max(5, Math.min(100, Math.round(renderProgress)))
            : isVideoReady
              ? 100
              : generatingScript || creatingBlank
                ? 12
                : hasScript
                  ? 25
                  : 0;

          const statusHeadline = rendering
            ? renderStage || 'Rendering 9:16 MP4...'
            : generatingScript
              ? 'Writing multi-cut script, visual motifs & pacing timeline...'
              : creatingBlank
                ? 'Creating blank Faceless Short workspace...'
                : hasError
                  ? creationError!
                  : isVideoReady
                    ? `9:16 MP4 & QA Sheet ready${lastAudioDb !== null ? ` · Audio verified (${lastAudioDb.toFixed(1)} dB)` : ''}`
                    : hasScript
                      ? `Script ready (${editableLines.length} cuts · ${formatSec(liveCanvasPayload?.duration || 0)}) — ready to render 9:16 MP4`
                      : 'Enter a topic and generate a script to start real-time video creation';

          type StepState = 'done' | 'active' | 'error' | 'pending';
          const pipelineSteps: Array<{ label: string; state: StepState }> = [
            {
              label: '1. Script & Cuts',
              state: generatingScript || creatingBlank
                ? 'active'
                : hasError && !hasScript
                  ? 'error'
                  : hasScript
                    ? 'done'
                    : 'pending',
            },
            {
              label: '2. Voice & Audio Mix',
              state: isVideoReady || (rendering && renderProgress >= 52)
                ? 'done'
                : rendering && renderProgress < 52
                  ? 'active'
                  : hasError && hasScript && renderProgress < 52
                    ? 'error'
                    : 'pending',
            },
            {
              label: '3. 9:16 Frames',
              state: isVideoReady || (rendering && renderProgress >= 94)
                ? 'done'
                : rendering && renderProgress >= 52 && renderProgress < 94
                  ? 'active'
                  : hasError && hasScript && renderProgress >= 52 && renderProgress < 94
                    ? 'error'
                    : 'pending',
            },
            {
              label: '4. MP4 & Audio QA',
              state: isVideoReady
                ? 'done'
                : rendering && renderProgress >= 94
                  ? 'active'
                  : hasError && hasScript && renderProgress >= 94
                    ? 'error'
                    : 'pending',
            },
          ];

          const barColorClass = hasError
            ? 'bg-red-600'
            : isVideoReady
              ? 'bg-emerald-600'
              : 'bg-rose-600';

          return (
            <div
              className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3"
              aria-live="polite"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {isPipelineActive ? (
                    <Loader2 className="w-4 h-4 text-rose-600 dark:text-rose-400 animate-spin shrink-0" />
                  ) : hasError ? (
                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                  ) : isVideoReady ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Film className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                  )}
                  <span className="text-xs font-semibold text-slate-900 dark:text-white shrink-0">
                    Video Creation Progress
                  </span>
                  <span
                    className={`text-xs truncate ${
                      hasError
                        ? 'text-red-600 dark:text-red-400 font-medium'
                        : isVideoReady
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    · {statusHeadline}
                  </span>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {hasScript && !rendering && !isVideoReady && (
                    <button
                      type="button"
                      onClick={() => void handleRenderMp4()}
                      className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>Render 9:16 MP4</span>
                    </button>
                  )}
                  {(isPipelineActive || creationElapsedSec > 0) && (
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {creationElapsedSec.toFixed(1)}s
                    </span>
                  )}
                  <span
                    className={`text-xs font-mono font-bold tabular-nums ${
                      hasError
                        ? 'text-red-600 dark:text-red-400'
                        : isVideoReady
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isPipelineActive
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {overallPercent}%
                  </span>
                </div>
              </div>

              <div
                role="progressbar"
                aria-label="Real-time video creation progress"
                aria-valuenow={overallPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ease-out ${barColorClass} ${
                    isPipelineActive ? 'animate-pulse' : ''
                  }`}
                  style={{ width: `${overallPercent}%` }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5">
                {pipelineSteps.map((step) => (
                  <div
                    key={step.label}
                    className={`flex items-center gap-1.5 text-xs ${
                      step.state === 'done'
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : step.state === 'active'
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : step.state === 'error'
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {step.state === 'done' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : step.state === 'active' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : step.state === 'error' ? (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <span className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60" />
                      </span>
                    )}
                    <span className="truncate">{step.label}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </form>

      {/* Step 3: Split Production Workspace (Left: 9:16 Stage + MP4 + QA Sheet | Right: Editable Script + Publish) */}
      {activeProject ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Column: 9:16 Preview / MP4 / Contact Sheet */}
          <section className="xl:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                  {activeStyleMeta?.name || selectedStyle} · 9:16 Stage
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {editableLines.length} cuts · {formatSec(liveCanvasPayload?.duration || 0)} total ·{' '}
                  {activeProject.timing.estimated ? 'Estimated timing' : 'Voice-synced timing'}
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setPreviewTab('canvas')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    previewTab === 'canvas'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Live Preview
                </button>
                <button
                  type="button"
                  disabled={!activeProject.previewUrl}
                  onClick={() => setPreviewTab('mp4')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors disabled:opacity-40 ${
                    previewTab === 'mp4'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  MP4
                </button>
                <button
                  type="button"
                  disabled={!activeProject.contactSheetUrl}
                  onClick={() => setPreviewTab('sheet')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors disabled:opacity-40 ${
                    previewTab === 'sheet'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  QA Sheet
                </button>
              </div>
            </div>

            {/* Preview Viewport */}
            <div className="flex justify-center">
              {previewTab === 'canvas' && (
                <div className="w-full max-w-[300px] space-y-3">
                  <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-black aspect-[9/16]">
                    <canvas
                      ref={canvasRef}
                      width={540}
                      height={960}
                      className="w-full h-full block"
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (!liveCanvasPayload) return;
                          if (playTimeRef.current >= liveCanvasPayload.duration - 0.05) {
                            playTimeRef.current = 0;
                            setPlayTimeSec(0);
                          }
                          setIsPlaying((p) => !p);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90"
                      >
                        {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>{isPlaying ? 'Pause' : 'Play'}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="Restart preview"
                        onClick={() => {
                          playTimeRef.current = 0;
                          setPlayTimeSec(0);
                          setIsPlaying(false);
                        }}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="range"
                        aria-label="Preview timeline"
                        min={0}
                        max={liveCanvasPayload?.duration || 10}
                        step={0.05}
                        value={playTimeSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          playTimeRef.current = v;
                          setPlayTimeSec(v);
                        }}
                        className="flex-1 accent-rose-600"
                      />
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatSec(playTimeSec)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {previewTab === 'mp4' && activeProject.previewUrl && (
                <div className="w-full max-w-[300px] space-y-3">
                  <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-black aspect-[9/16]">
                    <video
                      key={activeProject.previewUrl}
                      src={activeProject.previewUrl}
                      controls
                      playsInline
                      className="w-full h-full object-contain"
                    />
                  </div>
                  {activeProject.downloadUrl && (
                    <a
                      href={activeProject.downloadUrl}
                      download
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download 9:16 H.264 MP4</span>
                    </a>
                  )}
                </div>
              )}

              {previewTab === 'sheet' && activeProject.contactSheetUrl && (
                <div className="w-full space-y-2">
                  <img
                    src={activeProject.contactSheetUrl}
                    alt="4x3 visual QA contact sheet with timestamps"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700"
                  />
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Grid2x2 className="w-3.5 h-3.5" />
                      12 evenly spaced timestamps verified before delivery
                    </span>
                    <a
                      href={activeProject.contactSheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-rose-600 dark:text-rose-400 font-medium hover:underline"
                    >
                      Open full size
                    </a>
                  </div>
                </div>
              )}
            </div>

            {/* Own Recording Uploader when voiceMode === 'recording' */}
            {voiceMode === 'recording' && (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <Mic className="w-4 h-4 text-rose-600" />
                    <span>Own Voiceover Recording</span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeProject.hasVoiceRecording ? 'Audio uploaded' : 'WAV / MP3 / M4A up to 25 MB'}
                  </span>
                </div>
                <input
                  ref={audioFileInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => void handleVoiceUpload(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={uploadingAudio}
                  onClick={() => audioFileInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingAudio
                      ? 'Uploading recording...'
                      : activeProject.hasVoiceRecording
                        ? 'Replace Voice Recording'
                        : 'Upload Your Voice Recording'}
                  </span>
                </button>
              </div>
            )}

            {/* Primary Render Action + Live Progress */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
              {rendering && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-700 dark:text-slate-200 font-medium truncate">{renderStage}</span>
                    <span className="font-mono tabular-nums text-rose-600 dark:text-rose-400 font-semibold">
                      {renderProgress}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-rose-600 transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, renderProgress))}%` }}
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={rendering || savingEdits}
                onClick={() => void handleRenderMp4()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors"
              >
                <Film className="w-4 h-4" />
                <span>
                  {rendering
                    ? 'Rendering 9:16 MP4...'
                    : activeProject.previewUrl
                      ? 'Re-render 9:16 MP4 & QA Sheet'
                      : 'Render 9:16 MP4 & QA Sheet'}
                </span>
              </button>

              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  {musicMode === 'built-in' ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  {voiceMode === 'ai'
                    ? `AI Voice (${voiceId})`
                    : voiceMode === 'recording'
                      ? 'Own voice recording'
                      : 'Captions only'}
                  {' · '}
                  {musicMode === 'built-in' ? 'Ambient bed (-14 LUFS)' : 'No music'}
                </span>
                <span>720×1280 H.264 + AAC</span>
              </div>
            </div>
          </section>

          {/* Right Column: Editable Script, Metadata, Fact Sources, Direct Portal Publishing */}
          <div className="xl:col-span-7 space-y-6">
            {/* Script & Shot Plan Editor */}
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Editable Script &amp; Visual Cut Plan
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Use <span className="font-mono">*word</span> for yellow caption highlights and <span className="font-mono">|</span> to split caption chunks.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={addCutLine}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Cut</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingEdits}
                    onClick={() => void saveCurrentEdits(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingEdits ? 'Saving...' : 'Save Changes'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                {editableLines.map((ln, idx) => {
                  const timed = liveCanvasPayload?.timedLines[idx];
                  return (
                    <div
                      key={idx}
                      className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (timed) {
                              playTimeRef.current = timed.start + 0.05;
                              setPlayTimeSec(timed.start + 0.05);
                              setPreviewTab('canvas');
                            }
                          }}
                          className="text-xs font-mono font-semibold text-rose-600 dark:text-rose-400 hover:underline tabular-nums"
                        >
                          CUT {String(idx + 1).padStart(2, '0')}
                          {timed ? ` · ${timed.start.toFixed(1)}s–${timed.end.toFixed(1)}s` : ''}
                        </button>
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Visual motif for cut ${idx + 1}`}
                            value={ln.motif || 'xray_body'}
                            onChange={(e) => updateLineField(idx, 'motif', e.target.value as FacelessShotMotif)}
                            className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                          >
                            {MOTIF_OPTIONS.map((m) => (
                              <option key={m.value} value={m.value}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            aria-label={`Scene callout label for cut ${idx + 1}`}
                            value={ln.badgeText || ''}
                            onChange={(e) => updateLineField(idx, 'badgeText', e.target.value)}
                            placeholder="Label (e.g. STEP 01)"
                            className="w-28 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                          />
                          <button
                            type="button"
                            aria-label={`Remove cut ${idx + 1}`}
                            onClick={() => removeCutLine(idx)}
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Spoken Narration
                          </label>
                          <textarea
                            rows={2}
                            value={ln.text}
                            onChange={(e) => updateLineField(idx, 'text', e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            On-Screen Caption Chunks (*highlight | split)
                          </label>
                          <textarea
                            rows={2}
                            value={ln.caps}
                            onChange={(e) => updateLineField(idx, 'caps', e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeProject.metadata.sources?.length > 0 && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Script Fact References
                  </div>
                  <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-400 space-y-0.5">
                    {activeProject.metadata.sources.map((src, i) => (
                      <li key={i}>{src}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Social Copy & Direct Instagram / Calendar Delivery */}
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Instagram Reels &amp; Shorts Publishing Kit
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Publish your rendered 9:16 MP4 straight to Instagram Reels or schedule it on the Content Calendar.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label htmlFor="fl-reel-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Reel / Short Title
                  </label>
                  <input
                    id="fl-reel-title"
                    type="text"
                    value={editableTitle}
                    onChange={(e) => setEditableTitle(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="fl-reel-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Caption / Description
                  </label>
                  <textarea
                    id="fl-reel-desc"
                    rows={3}
                    value={editableDescription}
                    onChange={(e) => setEditableDescription(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="fl-reel-tags" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hashtags
                  </label>
                  <input
                    id="fl-reel-tags"
                    type="text"
                    value={editableHashtags}
                    onChange={(e) => setEditableHashtags(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label htmlFor="fl-schedule-dt" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Schedule Date &amp; Time ({preferences.timezone})
                    </label>
                    <input
                      id="fl-schedule-dt"
                      type="datetime-local"
                      value={scheduleDateTime}
                      onChange={(e) => setScheduleDateTime(e.target.value)}
                      className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!activeProject.videoId || schedulingPost}
                    onClick={() => void handleScheduleOrDraft()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" />
                    <span>{schedulingPost ? 'Saving...' : igAccount ? 'Schedule to Calendar' : 'Save Draft'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!activeProject.videoId || publishingNow}
                  onClick={() => void handlePublishNow()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-45"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{publishingNow ? 'Publishing Reel...' : 'Publish Now to Instagram'}</span>
                </button>
              </div>
            </section>
          </div>
        </div>
      ) : (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <Clapperboard className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Ready to produce your next Faceless Short
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            Pick any of the 6 visual styles above, enter your topic (or pull one from Trend Research), and generate a flowing multi-cut script to preview live and render to 9:16 H.264 MP4.
          </p>
        </section>
      )}

      {/* Saved Faceless Shorts History */}
      {projects.length > 0 && (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Saved Faceless Shorts ({projects.length})
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Click any project to reopen its script, preview, or rendered MP4
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {projects.map((p) => {
              const styleLabel = styles.find((s) => s.id === p.style)?.name || p.style;
              const isCurrent = activeProject?.id === p.id;
              return (
                <div
                  key={p.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => hydrateProjectEditor(p)}
                    className="text-left min-w-0 flex-1 group"
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-white group-hover:text-rose-600 dark:group-hover:text-rose-400 truncate">
                      {p.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {styleLabel} · {p.lines.length} cuts · {formatSec(p.timing?.duration || 0)} ·{' '}
                      {p.status === 'ready' ? 'MP4 Ready' : p.status === 'rendering' ? 'Rendering' : 'Script Draft'}
                      {isCurrent ? ' · Open' : ''}
                    </div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    {p.downloadUrl && (
                      <a
                        href={p.downloadUrl}
                        download
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        MP4
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => hydrateProjectEditor(p)}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${p.title}`}
                      onClick={() => void handleDeleteProject(p.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
