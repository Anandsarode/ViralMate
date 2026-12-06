import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  Download,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useWorkspace } from '../../context/WorkspaceContext';
import {
  apiChunkedVideoAnalyze,
  apiJson,
  pollVideoJob,
  type VideoUploadProgress,
} from '../../lib/api';
import {
  computeBestTimeRecommendations,
  parseHashtagString,
  validateReelSubmission,
} from '../../lib/analyticsEngine';
import { auth, db } from '../../lib/firebase';
import type {
  CopySelfEnhanceOutput,
  VideoAnalysisOutput,
  VideoEnhancementPresetId,
} from '../../types/viralmate';

const LANGUAGES = [
  'English',
  'Hindi',
  'Marathi',
  'Hinglish',
  'Tamil',
  'Telugu',
  'Gujarati',
  'Spanish',
  'French',
];

const CATEGORIES = [
  'Education & Tutorials',
  'Business & Entrepreneurship',
  'Tech & AI Tools',
  'Lifestyle & Productivity',
  'Fitness & Wellness',
  'Finance & Investing',
  'Food & Travel',
  'Entertainment & Storytelling',
  'Fashion & Beauty',
];

const ENHANCEMENT_PRESET_OPTIONS: Array<{
  id: VideoEnhancementPresetId;
  label: string;
}> = [
  { id: 'auto_balanced', label: 'Auto Balanced (Reels Ready)' },
  { id: 'cinematic_punch', label: 'Cinematic Punch' },
  { id: 'bright_clean', label: 'Bright & Clean' },
  { id: 'crisp_voice', label: 'Crisp Talking-Head & Voice' },
];

const COPY_ENHANCE_GOALS = [
  { id: 'auto_optimize', label: 'Auto Optimize Everything' },
  { id: 'viral_hook', label: 'Stronger Viral Hook' },
  { id: 'saves_shares', label: 'Higher Saves & Shares' },
  { id: 'human_tone', label: 'Cleaner Human Tone' },
  { id: 'seo_discovery', label: 'SEO Discovery Boost' },
] as const;

type CopyGoalId = (typeof COPY_ENHANCE_GOALS)[number]['id'];

interface EnhancedVideoState {
  enhancedVideoId: string;
  previewUrl: string;
  downloadUrl: string;
  sizeBytes: number;
  presetId: string;
  presetLabel: string;
  presetSummary: string;
}

export function VideoStudioView() {
  const {
    user,
    firestoreStatus,
    signInWithGoogle,
    igAccount,
    analytics,
    preferences,
    createScheduledPost,
    refreshInstagramState,
    setActiveSection,
    pushToast,
  } = useWorkspace();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);

  const [workingTitle, setWorkingTitle] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [language, setLanguage] = useState(preferences.defaultLanguage || 'English');
  const [customInstructions, setCustomInstructions] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<VideoUploadProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [uploadedVideoId, setUploadedVideoId] = useState<string | null>(null);
  const [contentDocId, setContentDocId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<VideoAnalysisOutput | null>(null);

  // AI Self-Enhance Copy state
  const [copyGoal, setCopyGoal] = useState<CopyGoalId>('auto_optimize');
  const [enhancingCopy, setEnhancingCopy] = useState(false);
  const [copyEnhanceSummary, setCopyEnhanceSummary] = useState<CopySelfEnhanceOutput | null>(null);

  // AI Self-Enhance Video (FFmpeg) state
  const [selectedPreset, setSelectedPreset] = useState<VideoEnhancementPresetId>('auto_balanced');
  const [enhancingVideo, setEnhancingVideo] = useState(false);
  const [enhanceVideoStage, setEnhanceVideoStage] = useState('');
  const [enhancedVideo, setEnhancedVideo] = useState<EnhancedVideoState | null>(null);
  const [useEnhancedForPublish, setUseEnhancedForPublish] = useState(true);

  // Editable & approvable AI outputs
  const [editTitle, setEditTitle] = useState('');
  const [editHook, setEditHook] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editHashtagsText, setEditHashtagsText] = useState('');
  const [editCta, setEditCta] = useState('');
  const [approved, setApproved] = useState(false);

  // Scheduling state
  const [scheduleDateTime, setScheduleDateTime] = useState(() => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return d.toISOString().slice(0, 16);
  });
  const [publishingNow, setPublishingNow] = useState(false);
  const [schedulingLater, setSchedulingLater] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const bestTimeSummary = useMemo(
    () =>
      computeBestTimeRecommendations(
        analytics?.mediaSnapshots || [],
        analytics?.activeHours || {},
        preferences.timezone
      ),
    [analytics, preferences.timezone]
  );

  const activeVideoIdForPublish =
    enhancedVideo && useEnhancedForPublish ? enhancedVideo.enhancedVideoId : uploadedVideoId;

  const applyAnalysisToState = async (
    videoId: string,
    originalName: string,
    mimeType: string,
    sizeBytes: number,
    nextAnalysis: VideoAnalysisOutput
  ) => {
    setUploadedVideoId(videoId);
    setAnalysis(nextAnalysis);
    setEditTitle(nextAnalysis.reelTitle || '');
    setEditHook(nextAnalysis.openingHook || '');
    setEditCaption(nextAnalysis.caption || nextAnalysis.description || '');
    setEditHashtagsText((nextAnalysis.hashtags || []).join(' '));
    setEditCta(nextAnalysis.cta || '');
    setCopyEnhanceSummary(null);
    setApproved(false);
    if (nextAnalysis.videoEnhancementPlan?.recommendedPreset) {
      setSelectedPreset(nextAnalysis.videoEnhancementPlan.recommendedPreset);
    }

    // Persist UploadedVideo and AIContent to Firestore when database is ready
    if (auth.currentUser && firestoreStatus?.ready) {
      const uid = auth.currentUser.uid;
      const cId = `ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setContentDocId(cId);
      try {
        await setDoc(doc(db, 'uploadedVideos', videoId), {
          userId: uid,
          originalName: originalName.slice(0, 255),
          storedId: videoId,
          mimeType: mimeType.slice(0, 64),
          sizeBytes,
          durationSec: videoDurationSec,
          title: (workingTitle.trim() || originalName).slice(0, 160),
          category: category.slice(0, 80),
          language: language.slice(0, 64),
          customInstructions: customInstructions.trim().slice(0, 1500),
          status: 'analyzed',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, 'aiContent', cId), {
          userId: uid,
          videoId,
          subject: (nextAnalysis.subject || '').slice(0, 500),
          mainTopic: (nextAnalysis.mainTopic || '').slice(0, 300),
          visualScenes: (nextAnalysis.visualScenes || []).slice(0, 25),
          speechSummary: (nextAnalysis.speechSummary || '').slice(0, 2000),
          detectedLanguage: (nextAnalysis.detectedLanguage || language).slice(0, 64),
          intendedAudience: (nextAnalysis.intendedAudience || '').slice(0, 300),
          emotionalTone: (nextAnalysis.emotionalTone || '').slice(0, 120),
          contentCategory: (nextAnalysis.contentCategory || category).slice(0, 120),
          reelTitle: (nextAnalysis.reelTitle || '').slice(0, 180),
          openingHook: (nextAnalysis.openingHook || '').slice(0, 400),
          caption: (nextAnalysis.caption || '').slice(0, 2200),
          hashtags: (nextAnalysis.hashtags || []).slice(0, 30),
          keywords: (nextAnalysis.keywords || []).slice(0, 30),
          cta: (nextAnalysis.cta || '').slice(0, 300),
          coverRecommendation: (nextAnalysis.coverRecommendation || '').slice(0, 500),
          alternativeCaptions: (nextAnalysis.alternativeCaptions || []).slice(0, 5),
          approved: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (fsErr) {
        console.error('Failed saving studio docs to Firestore:', fsErr);
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(nextUrl);
    setUploadedVideoId(null);
    setAnalysis(null);
    setAnalysisError(null);
    setEnhancedVideo(null);
    setCopyEnhanceSummary(null);
    setApproved(false);
    setValidationErrors([]);

    if (!workingTitle.trim()) {
      setWorkingTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '));
    }
  };

  const runReanalyzeExistingVideo = async (videoId: string) => {
    setAnalysisError(null);
    setValidationErrors([]);
    setAnalyzing(true);
    setUploadProgress({
      phase: 'analyzing',
      percent: 12,
      uploadedBytes: selectedFile?.size || 0,
      totalBytes: selectedFile?.size || 0,
      stage: 'Preparing uploaded video for fresh AI visual & audio watch...',
    });
    try {
      const started = await apiJson<{
        jobId: string;
        videoId: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
      }>(`/api/videos/${encodeURIComponent(videoId)}/reanalyze`, {
        method: 'POST',
        body: {
          title: workingTitle.trim() || selectedFile?.name || 'Reel Video',
          category,
          language,
          customInstructions: customInstructions.trim(),
        },
      });

      const finished = await pollVideoJob<VideoAnalysisOutput>(started.jobId, (job) => {
        setUploadProgress({
          phase: 'analyzing',
          percent: Math.max(12, job.progress || 20),
          uploadedBytes: started.sizeBytes,
          totalBytes: started.sizeBytes,
          stage: job.stage,
        });
      });

      if (!finished.analysis) {
        throw new Error('Video analysis completed without returning metadata.');
      }

      await applyAnalysisToState(
        finished.videoId,
        finished.originalName,
        finished.mimeType,
        finished.sizeBytes,
        finished.analysis
      );
      pushToast('success', 'AI watched your video and generated fresh title, description, hooks, and enhancement plan.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video analysis failed.';
      setAnalysisError(msg);
      pushToast('error', msg);
    } finally {
      setAnalyzing(false);
      setUploadProgress(null);
    }
  };

  const handleAnalyzeVideo = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user) {
      pushToast('info', 'Sign in with Google first to upload and analyze videos.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }

    if (uploadedVideoId && selectedFile) {
      await runReanalyzeExistingVideo(uploadedVideoId);
      return;
    }

    if (!selectedFile) {
      setValidationErrors(['Select an MP4, MOV, or WebM video from your device before analyzing.']);
      return;
    }
    if (selectedFile.size > 250 * 1024 * 1024) {
      setValidationErrors(['Video file exceeds the 250 MB upload limit. Trim or compress the clip and try again.']);
      return;
    }

    setValidationErrors([]);
    setAnalysisError(null);
    setAnalyzing(true);
    setUploadProgress({
      phase: 'uploading',
      percent: 0,
      uploadedBytes: 0,
      totalBytes: selectedFile.size,
      stage: 'Uploading video in secure 4 MB chunks...',
    });
    try {
      const res = await apiChunkedVideoAnalyze<VideoAnalysisOutput>(
        selectedFile,
        {
          title: workingTitle.trim() || selectedFile.name,
          category,
          language,
          customInstructions: customInstructions.trim(),
        },
        (progress) => setUploadProgress(progress)
      );

      await applyAnalysisToState(res.videoId, res.originalName, res.mimeType, res.sizeBytes, res.analysis);
      pushToast('success', 'AI video analysis complete. Review, self-enhance, and approve before publishing.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video analysis failed.';
      setAnalysisError(msg);
      pushToast('error', msg);
    } finally {
      setAnalyzing(false);
      setUploadProgress(null);
    }
  };

  const handleSelfEnhanceCopy = async () => {
    if (!user) {
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    if (!editTitle.trim() && !editCaption.trim()) {
      pushToast('info', 'Analyze a video first so AI can enhance its title and description.');
      return;
    }

    setEnhancingCopy(true);
    try {
      const result = await apiJson<CopySelfEnhanceOutput>('/api/ai/enhance-video-kit', {
        method: 'POST',
        body: {
          subject: analysis?.subject || workingTitle || 'Instagram Reel',
          mainTopic: analysis?.mainTopic || editTitle || workingTitle,
          speechSummary: analysis?.speechSummary || '',
          visualScenes: analysis?.visualScenes || [],
          language,
          goal: copyGoal,
          currentTitle: editTitle,
          currentHook: editHook,
          currentCaption: editCaption,
          currentHashtags: parseHashtagString(editHashtagsText),
          currentCta: editCta,
        },
      });

      setEditTitle(result.reelTitle);
      setEditHook(result.openingHook);
      setEditCaption(result.caption);
      setEditHashtagsText(result.hashtags.join(' '));
      setEditCta(result.cta);
      setCopyEnhanceSummary(result);
      setApproved(false);
      pushToast('success', 'AI self-enhanced your title, hook, description, hashtags, and CTA.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'AI copy enhancement failed.');
    } finally {
      setEnhancingCopy(false);
    }
  };

  const handleSelfEnhanceVideo = async () => {
    if (!user) {
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    if (!uploadedVideoId) {
      pushToast('info', 'Upload and analyze your video first before running AI video enhancement.');
      return;
    }

    setEnhancingVideo(true);
    setEnhanceVideoStage('Starting AI-guided visual & audio mastering...');
    try {
      const started = await apiJson<{ jobId: string; stage: string }>(
        `/api/videos/${encodeURIComponent(uploadedVideoId)}/enhance`,
        {
          method: 'POST',
          body: { preset: selectedPreset },
        }
      );

      setEnhanceVideoStage(started.stage || 'Enhancing video lighting, clarity & -14 LUFS audio...');
      const finished = await pollVideoJob(started.jobId, (job) => {
        if (job.stage) setEnhanceVideoStage(job.stage);
      });

      if (!finished.enhancedVideo) {
        throw new Error('Enhancement finished without producing an output file.');
      }

      setEnhancedVideo(finished.enhancedVideo);
      setUseEnhancedForPublish(true);
      pushToast('success', `Enhanced Reel ready (${finished.enhancedVideo.presetLabel}).`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'AI video enhancement failed.');
    } finally {
      setEnhancingVideo(false);
      setEnhanceVideoStage('');
    }
  };

  const handlePublishNow = async () => {
    const parsedTags = parseHashtagString(editHashtagsText);
    const check = validateReelSubmission({
      title: editTitle,
      caption: editCaption,
      hashtags: parsedTags,
      fileSizeBytes: enhancedVideo && useEnhancedForPublish ? enhancedVideo.sizeBytes : selectedFile?.size,
      mimeType: enhancedVideo && useEnhancedForPublish ? 'video/mp4' : selectedFile?.type,
      durationSec: videoDurationSec,
    });
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    if (!approved) {
      setValidationErrors(['Approve the final caption and metadata before publishing to Instagram.']);
      return;
    }
    if (!activeVideoIdForPublish) {
      setValidationErrors(['Upload and analyze your video first.']);
      return;
    }
    if (!igAccount) {
      setValidationErrors([
        'No Instagram Professional account is connected. Connect Instagram via Meta OAuth or save as a Draft to the Content Calendar.',
      ]);
      return;
    }

    setValidationErrors([]);
    setPublishingNow(true);
    try {
      const result = await apiJson<{
        jobId: string;
        status: string;
        igMediaId?: string;
        permalink?: string;
      }>('/api/publishing/publish-now', {
        method: 'POST',
        body: {
          videoId: activeVideoIdForPublish,
          title: editTitle,
          caption: editCaption,
          hashtags: parsedTags,
          timezone: preferences.timezone,
        },
      });
      await refreshInstagramState();
      pushToast(
        'success',
        `Published to @${igAccount.username} via Meta API (Media ID: ${result.igMediaId || 'confirmed'}).`
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Instagram publishing failed.');
    } finally {
      setPublishingNow(false);
    }
  };

  const handleScheduleForLater = async () => {
    const parsedTags = parseHashtagString(editHashtagsText);
    const isoTime = new Date(scheduleDateTime).toISOString();
    const check = validateReelSubmission({
      title: editTitle,
      caption: editCaption,
      hashtags: parsedTags,
      fileSizeBytes: enhancedVideo && useEnhancedForPublish ? enhancedVideo.sizeBytes : selectedFile?.size,
      mimeType: enhancedVideo && useEnhancedForPublish ? 'video/mp4' : selectedFile?.type,
      durationSec: videoDurationSec,
      scheduledForIso: isoTime,
      requireFutureSchedule: true,
    });
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    if (!approved) {
      setValidationErrors(['Approve the final caption and metadata before scheduling.']);
      return;
    }

    setValidationErrors([]);
    setSchedulingLater(true);
    try {
      const savedPost = await createScheduledPost({
        videoId: activeVideoIdForPublish || undefined,
        contentId: contentDocId || undefined,
        igUserId: igAccount?.igUserId,
        title: editTitle.trim(),
        caption: editCaption.trim(),
        hashtags: parsedTags,
        scheduledForIso: isoTime,
        timezone: preferences.timezone,
        status: igAccount && activeVideoIdForPublish ? 'scheduled' : 'draft',
      });

      if (igAccount && activeVideoIdForPublish) {
        await apiJson('/api/publishing/schedule', {
          method: 'POST',
          body: {
            videoId: activeVideoIdForPublish,
            firestorePostId: savedPost.id,
            title: editTitle.trim(),
            caption: editCaption.trim(),
            hashtags: parsedTags,
            scheduledForIso: isoTime,
            timezone: preferences.timezone,
          },
        });
        await refreshInstagramState();
        pushToast('success', 'Reel added to the server-side automatic publishing queue and Content Calendar.');
      } else {
        pushToast(
          'info',
          'Saved to Content Calendar as Draft. Connect Instagram via Meta OAuth to activate automatic server publishing.'
        );
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to schedule Reel.');
    } finally {
      setSchedulingLater(false);
    }
  };

  const handleCopyFullCaption = async () => {
    const full = `${editTitle.trim() ? `${editTitle.trim()}\n\n` : ''}${editCaption.trim()}\n\n${editHashtagsText.trim()}`.trim();
    try {
      await navigator.clipboard.writeText(full);
      pushToast('success', 'Title, description, and hashtags copied.');
    } catch {
      pushToast('error', 'Clipboard copy unavailable.');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          AI Video Upload &amp; Optimization Studio
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Upload any Reel up to 250 MB. AI watches the video and listens to its audio to create your title, hook, description, and hashtags—then self-enhances both your copy and your video file.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Upload & Configuration Form */}
        <form
          onSubmit={(e) => void handleAnalyzeVideo(e)}
          className="xl:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div>
            <label htmlFor="video-upload-input" className="block text-sm font-semibold text-slate-900 dark:text-white mb-2">
              1. Upload Reel Video (MP4 / MOV / WebM)
            </label>
            <input
              id="video-upload-input"
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/x-m4v,video/3gpp,video/mpeg,.mp4,.mov,.webm,.m4v,.3gp"
              onChange={handleFileChange}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-6 px-4 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-rose-500 dark:hover:border-rose-500 transition-colors flex flex-col items-center justify-center text-center gap-2"
            >
              <Upload className="w-5 h-5 text-slate-500 dark:text-slate-400" />
              <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {selectedFile ? selectedFile.name : 'Choose a video from your device'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {selectedFile
                  ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · ${selectedFile.type || 'video'}${videoDurationSec > 0 ? ` · ${videoDurationSec.toFixed(1)}s` : ''}`
                  : 'Vertical 9:16 MP4/MOV recommended · Up to 250 MB'}
              </span>
            </button>
          </div>

          {previewUrl && (
            <div className="rounded-lg overflow-hidden bg-black border border-slate-200 dark:border-slate-800">
              <video
                src={previewUrl}
                controls
                onLoadedMetadata={(e) => setVideoDurationSec(e.currentTarget.duration || 0)}
                className="w-full max-h-72 object-contain"
              />
            </div>
          )}

          <div>
            <label htmlFor="studio-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Working Video Title (Optional)
            </label>
            <input
              id="studio-title"
              type="text"
              value={workingTitle}
              onChange={(e) => setWorkingTitle(e.target.value)}
              placeholder="e.g., 3 Hooks That Improved My Reel Retention"
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="studio-category" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Content Category
              </label>
              <select
                id="studio-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="studio-language" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Output Language
              </label>
              <select
                id="studio-language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="studio-instructions" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Custom Instructions (Optional)
            </label>
            <textarea
              id="studio-instructions"
              rows={3}
              value={customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder="Tone, specific product mention, CTA preference, or audience angle..."
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {analyzing && uploadProgress && (
            <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {uploadProgress.stage ||
                    (uploadProgress.phase === 'uploading'
                      ? 'Uploading video in secure 4 MB chunks...'
                      : 'Watching video scenes & audio with Gemini...')}
                </span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                  {uploadProgress.phase === 'uploading'
                    ? `${uploadProgress.percent}% (${(uploadProgress.uploadedBytes / (1024 * 1024)).toFixed(1)} / ${(uploadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MB)`
                    : `${uploadProgress.percent}%`}
                </span>
              </div>
              <progress
                max={100}
                value={Math.max(5, uploadProgress.percent)}
                aria-label="Video upload and analysis progress"
                className="w-full h-1.5 rounded-full overflow-hidden appearance-none [&::-webkit-progress-bar]:bg-slate-200 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:bg-rose-600 [&::-webkit-progress-value]:transition-all [&::-moz-progress-bar]:bg-rose-600"
              />
            </div>
          )}

          {analysisError && !analyzing && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 space-y-2"
            >
              <p className="font-medium">{analysisError}</p>
              <button
                type="button"
                onClick={() => void handleAnalyzeVideo()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-600 text-white font-semibold hover:bg-red-700 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Video Analysis</span>
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={analyzing || !selectedFile}
            className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {analyzing
              ? uploadProgress?.phase === 'uploading'
                ? `Uploading Video (${uploadProgress.percent}%)...`
                : `AI Watching Video (${uploadProgress?.percent ?? 20}%)...`
              : uploadedVideoId
                ? 'Re-Watch Video & Regenerate Kit'
                : 'Analyze Video & Generate Reel Kit'}
          </button>
        </form>

        {/* Right: Multimodal Understanding + AI Video Self-Enhancement + Editable Approval & Publishing */}
        <div className="xl:col-span-7 space-y-6">
          {!analysis ? (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                What Video Watch &amp; AI Self-Enhancement Produces
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Upload any Reel on the left. Large HD clips are compressed into a fast inspection stream so AI watches every scene and listens to spoken audio without timing out, while keeping your original HD file intact:
              </p>
              <ol className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-700 dark:text-slate-300">
                <li>01. SEO-friendly Reel title</li>
                <li>02. First-3-seconds opening hook</li>
                <li>03. Full natural description &amp; caption</li>
                <li>04. Focused niche hashtags &amp; SEO keywords</li>
                <li>05. One-click AI Self-Enhance for copy</li>
                <li>06. Scene-by-scene visual &amp; audio audit</li>
                <li>07. One-click AI Self-Enhance for video MP4</li>
                <li>08. Cover frame recommendation &amp; CTA</li>
                <li>09. 3 distinct alternative captions</li>
              </ol>
            </section>
          ) : (
            <>
              {/* Multimodal Video Breakdown */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Multimodal Video Understanding
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {analysis.detectedLanguage} · {analysis.emotionalTone} · {analysis.contentCategory}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Subject &amp; Main Topic</div>
                    <p className="mt-1 text-slate-900 dark:text-slate-100">{analysis.subject} — {analysis.mainTopic}</p>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Intended Audience</div>
                    <p className="mt-1 text-slate-900 dark:text-slate-100">{analysis.intendedAudience}</p>
                  </div>
                </div>

                <div className="text-sm">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Speech &amp; Dialogue Summary</div>
                  <p className="mt-1 text-slate-700 dark:text-slate-300">{analysis.speechSummary}</p>
                </div>

                {analysis.visualScenes.length > 0 && (
                  <div className="text-sm">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Visual Scenes Detected</div>
                    <ul className="mt-1.5 list-disc pl-5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      {analysis.visualScenes.map((scene, i) => (
                        <li key={i}>{scene}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="text-sm pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Cover Image Recommendation</div>
                  <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">{analysis.coverRecommendation}</p>
                </div>
              </section>

              {/* AI Self-Enhance Video Panel */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <SlidersHorizontal className="w-4 h-4 text-rose-600" />
                      <span>AI Video Self-Enhancement</span>
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {analysis.videoEnhancementPlan?.presetReason ||
                        'Automatically balance visual clarity, color contrast, and -14 LUFS Instagram audio loudness.'}
                    </p>
                  </div>
                  {analysis.videoEnhancementPlan && (
                    <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Video Quality </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {analysis.videoEnhancementPlan.overallQualityScore}/100
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Hook </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {analysis.videoEnhancementPlan.hookStrengthScore}/100
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {analysis.videoEnhancementPlan && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    {analysis.videoEnhancementPlan.visualEnhancements.length > 0 && (
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">Visual Fixes</div>
                        <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400 space-y-1">
                          {analysis.videoEnhancementPlan.visualEnhancements.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {analysis.videoEnhancementPlan.audioEnhancements.length > 0 && (
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">Audio Mastering</div>
                        <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400 space-y-1">
                          {analysis.videoEnhancementPlan.audioEnhancements.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {analysis.videoEnhancementPlan.pacingAndRetentionFixes.length > 0 && (
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">Pacing &amp; Retention</div>
                        <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400 space-y-1">
                          {analysis.videoEnhancementPlan.pacingAndRetentionFixes.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-end gap-3 pt-1">
                  <div className="flex-1">
                    <label
                      htmlFor="video-enhance-preset"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Enhancement Preset (AI Recommended Selected)
                    </label>
                    <select
                      id="video-enhance-preset"
                      value={selectedPreset}
                      onChange={(e) => setSelectedPreset(e.target.value as VideoEnhancementPresetId)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      {ENHANCEMENT_PRESET_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                          {analysis.videoEnhancementPlan?.recommendedPreset === opt.id ? ' (Recommended)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSelfEnhanceVideo()}
                    disabled={enhancingVideo || !uploadedVideoId}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{enhancingVideo ? 'Enhancing Video...' : 'AI Self-Enhance Video'}</span>
                  </button>
                </div>

                {enhancingVideo && enhanceVideoStage && (
                  <p className="text-xs text-slate-600 dark:text-slate-400">{enhanceVideoStage}</p>
                )}

                {enhancedVideo && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          Enhanced MP4 Ready · {enhancedVideo.presetLabel} ({(enhancedVideo.sizeBytes / (1024 * 1024)).toFixed(2)} MB)
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{enhancedVideo.presetSummary}</p>
                      </div>
                      <a
                        href={enhancedVideo.downloadUrl}
                        download={`${(workingTitle.trim() || 'reel').replace(/[^a-zA-Z0-9_-]+/g, '_')}_enhanced.mp4`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Enhanced MP4</span>
                      </a>
                    </div>
                    <div className="rounded-lg overflow-hidden bg-black border border-slate-200 dark:border-slate-800">
                      <video src={enhancedVideo.previewUrl} controls className="w-full max-h-64 object-contain" />
                    </div>
                    <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={useEnhancedForPublish}
                        onChange={(e) => setUseEnhancedForPublish(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                      />
                      <span>Use this AI-enhanced MP4 when publishing or scheduling to Instagram</span>
                    </label>
                  </div>
                )}
              </section>

              {/* Editable & Approvable Reel Publishing Kit + AI Self-Enhance Copy */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Review, Self-Enhance &amp; Approve Content
                  </h3>
                  <button
                    type="button"
                    onClick={() => void handleCopyFullCaption()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Title &amp; Description</span>
                  </button>
                </div>

                {/* One-click AI Self-Enhance Bar for Title, Hook, Description & Hashtags */}
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/60 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                    <div className="flex-1">
                      <label
                        htmlFor="copy-enhance-goal"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        AI Self-Enhance Goal (Title, Hook, Description &amp; Hashtags)
                      </label>
                      <select
                        id="copy-enhance-goal"
                        value={copyGoal}
                        onChange={(e) => setCopyGoal(e.target.value as CopyGoalId)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {COPY_ENHANCE_GOALS.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSelfEnhanceCopy()}
                      disabled={enhancingCopy}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{enhancingCopy ? 'Self-Enhancing...' : 'AI Self-Enhance Copy'}</span>
                    </button>
                  </div>

                  {copyEnhanceSummary && (
                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <span>
                          Hook: {copyEnhanceSummary.beforeMetrics.hookScore} →{' '}
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {copyEnhanceSummary.afterMetrics.hookScore}/100
                          </strong>
                        </span>
                        <span>
                          Human Tone: {copyEnhanceSummary.beforeMetrics.humanScore} →{' '}
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {copyEnhanceSummary.afterMetrics.humanScore}/100
                          </strong>
                        </span>
                      </div>
                      {copyEnhanceSummary.improvementsApplied.length > 0 && (
                        <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400 space-y-0.5">
                          {copyEnhanceSummary.improvementsApplied.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="edit-reel-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    AI Reel Title
                  </label>
                  <input
                    id="edit-reel-title"
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="edit-hook" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Opening Hook (First 3 Seconds)
                  </label>
                  <input
                    id="edit-hook"
                    type="text"
                    value={editHook}
                    onChange={(e) => setEditHook(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="edit-caption" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      AI Description &amp; Instagram Caption
                    </label>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {editCaption.length} / 2200
                    </span>
                  </div>
                  <textarea
                    id="edit-caption"
                    rows={5}
                    value={editCaption}
                    onChange={(e) => setEditCaption(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>

                {analysis.alternativeCaptions.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Alternative Description / Caption Options (Click to use)
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      {analysis.alternativeCaptions.map((alt, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setEditCaption(alt)}
                          className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-rose-400 dark:hover:border-rose-500 text-xs text-slate-700 dark:text-slate-300 transition-colors"
                        >
                          <span className="font-semibold text-slate-900 dark:text-white mr-2">Option {i + 1}:</span>
                          {alt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="edit-hashtags" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Hashtags (max 30)
                    </label>
                    <textarea
                      id="edit-hashtags"
                      rows={3}
                      value={editHashtagsText}
                      onChange={(e) => setEditHashtagsText(e.target.value)}
                      className="w-full px-3.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-cta" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Suggested CTA &amp; Keywords
                    </label>
                    <input
                      id="edit-cta"
                      type="text"
                      value={editCta}
                      onChange={(e) => setEditCta(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      Keywords: {(analysis.keywords || []).join(' · ')}
                    </p>
                  </div>
                </div>

                {/* Approval Checkbox */}
                <label className="flex items-center gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={approved}
                    onChange={(e) => setApproved(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                  />
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    I have reviewed and approve this title, description, hook, and hashtags for Instagram publishing.
                  </span>
                </label>

                {validationErrors.length > 0 && (
                  <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 space-y-1">
                    {validationErrors.map((err, i) => (
                      <div key={i}>{err}</div>
                    ))}
                  </div>
                )}

                {/* Publish Now OR Schedule for Later */}
                <div className="pt-2 space-y-4">
                  {!igAccount && (
                    <div className="text-xs text-amber-700 dark:text-amber-400 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Instagram account not connected—direct publishing requires Meta OAuth (`instagram_content_publish`). You can still save to Calendar as a Draft.
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveSection('connect')}
                        className="underline font-medium whitespace-nowrap"
                      >
                        Connect Instagram
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                    <div>
                      <label htmlFor="schedule-datetime" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Schedule Date &amp; Time ({preferences.timezone})
                      </label>
                      <input
                        id="schedule-datetime"
                        type="datetime-local"
                        value={scheduleDateTime}
                        onChange={(e) => setScheduleDateTime(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      />
                      {bestTimeSummary.bestSlotOverall && (
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          Recommended slot: {bestTimeSummary.bestSlotOverall.dayName} at {bestTimeSummary.bestSlotOverall.primaryTimeLabel}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handlePublishNow()}
                        disabled={publishingNow || !approved || !igAccount}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{publishingNow ? 'Publishing...' : 'Publish Now'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleScheduleForLater()}
                        disabled={schedulingLater || !approved}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                      >
                        {igAccount ? <CalendarClock className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                        <span>
                          {schedulingLater
                            ? 'Saving...'
                            : igAccount
                              ? 'Schedule Reel'
                              : 'Save Draft to Calendar'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
