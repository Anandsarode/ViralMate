import React, { useMemo, useRef, useState } from 'react';
import { CalendarClock, Check, Copy, Send, Upload } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiChunkedVideoAnalyze, apiJson, type VideoUploadProgress } from '../../lib/api';
import {
  computeBestTimeRecommendations,
  parseHashtagString,
  validateReelSubmission,
} from '../../lib/analyticsEngine';
import { auth, db } from '../../lib/firebase';
import type { VideoAnalysisOutput } from '../../types/viralmate';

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
  const [uploadedVideoId, setUploadedVideoId] = useState<string | null>(null);
  const [contentDocId, setContentDocId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<VideoAnalysisOutput | null>(null);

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

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(nextUrl);
    setUploadedVideoId(null);
    setAnalysis(null);
    setApproved(false);
    setValidationErrors([]);

    if (!workingTitle.trim()) {
      setWorkingTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '));
    }
  };

  const handleAnalyzeVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('info', 'Sign in with Google first to upload and analyze videos.');
      const ok = await signInWithGoogle();
      if (!ok) return;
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
    setAnalyzing(true);
    setUploadProgress({ phase: 'uploading', percent: 0, uploadedBytes: 0, totalBytes: selectedFile.size });
    try {
      const res = await apiChunkedVideoAnalyze<{
        videoId: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
        analysis: VideoAnalysisOutput;
      }>(
        selectedFile,
        {
          title: workingTitle.trim() || selectedFile.name,
          category,
          language,
          customInstructions: customInstructions.trim(),
        },
        (progress) => setUploadProgress(progress)
      );

      setUploadedVideoId(res.videoId);
      setAnalysis(res.analysis);
      setEditTitle(res.analysis.reelTitle);
      setEditHook(res.analysis.openingHook);
      setEditCaption(res.analysis.caption);
      setEditHashtagsText(res.analysis.hashtags.join(' '));
      setEditCta(res.analysis.cta);
      setApproved(false);

      // Persist UploadedVideo and AIContent to Firestore when database is ready
      if (auth.currentUser && firestoreStatus?.ready) {
        const uid = auth.currentUser.uid;
        const cId = `ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        setContentDocId(cId);
        try {
          await setDoc(doc(db, 'uploadedVideos', res.videoId), {
            userId: uid,
            originalName: res.originalName.slice(0, 255),
            storedId: res.videoId,
            mimeType: res.mimeType.slice(0, 64),
            sizeBytes: res.sizeBytes,
            durationSec: videoDurationSec,
            title: (workingTitle.trim() || res.originalName).slice(0, 160),
            category: category.slice(0, 80),
            language: language.slice(0, 64),
            customInstructions: customInstructions.trim().slice(0, 1500),
            status: 'analyzed',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          await setDoc(doc(db, 'aiContent', cId), {
            userId: uid,
            videoId: res.videoId,
            subject: res.analysis.subject.slice(0, 500),
            mainTopic: res.analysis.mainTopic.slice(0, 300),
            visualScenes: res.analysis.visualScenes.slice(0, 25),
            speechSummary: res.analysis.speechSummary.slice(0, 2000),
            detectedLanguage: res.analysis.detectedLanguage.slice(0, 64),
            intendedAudience: res.analysis.intendedAudience.slice(0, 300),
            emotionalTone: res.analysis.emotionalTone.slice(0, 120),
            contentCategory: res.analysis.contentCategory.slice(0, 120),
            reelTitle: res.analysis.reelTitle.slice(0, 180),
            openingHook: res.analysis.openingHook.slice(0, 400),
            caption: res.analysis.caption.slice(0, 2200),
            hashtags: res.analysis.hashtags.slice(0, 30),
            keywords: res.analysis.keywords.slice(0, 30),
            cta: res.analysis.cta.slice(0, 300),
            coverRecommendation: res.analysis.coverRecommendation.slice(0, 500),
            alternativeCaptions: res.analysis.alternativeCaptions.slice(0, 5),
            approved: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (fsErr) {
          console.error('Failed saving studio docs to Firestore:', fsErr);
        }
      }

      pushToast('success', 'Gemini multimodal video analysis complete. Review and approve before publishing.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Video analysis failed.');
    } finally {
      setAnalyzing(false);
      setUploadProgress(null);
    }
  };

  const handlePublishNow = async () => {
    const parsedTags = parseHashtagString(editHashtagsText);
    const check = validateReelSubmission({
      title: editTitle,
      caption: editCaption,
      hashtags: parsedTags,
      fileSizeBytes: selectedFile?.size,
      mimeType: selectedFile?.type,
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
    if (!uploadedVideoId) {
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
          videoId: uploadedVideoId,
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
      fileSizeBytes: selectedFile?.size,
      mimeType: selectedFile?.type,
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
        videoId: uploadedVideoId || undefined,
        contentId: contentDocId || undefined,
        igUserId: igAccount?.igUserId,
        title: editTitle.trim(),
        caption: editCaption.trim(),
        hashtags: parsedTags,
        scheduledForIso: isoTime,
        timezone: preferences.timezone,
        status: igAccount && uploadedVideoId ? 'scheduled' : 'draft',
      });

      if (igAccount && uploadedVideoId) {
        await apiJson('/api/publishing/schedule', {
          method: 'POST',
          body: {
            videoId: uploadedVideoId,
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
    const full = `${editCaption.trim()}\n\n${editHashtagsText.trim()}`.trim();
    try {
      await navigator.clipboard.writeText(full);
      pushToast('success', 'Caption and hashtags copied.');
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
          Upload a real video from your device for Gemini multimodal scene, audio, and dialogue understanding, then edit, approve, and publish or schedule directly to Instagram.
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
                  ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · ${selectedFile.type}${videoDurationSec > 0 ? ` · ${videoDurationSec.toFixed(1)}s` : ''}`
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
              Working Video Title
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
                  {uploadProgress.phase === 'uploading'
                    ? 'Uploading video in secure 4 MB chunks...'
                    : 'Analyzing visual scenes, audio & pacing with Gemini...'}
                </span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  {uploadProgress.phase === 'uploading'
                    ? `${uploadProgress.percent}% (${(uploadProgress.uploadedBytes / (1024 * 1024)).toFixed(1)} / ${(uploadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MB)`
                    : 'Processing'}
                </span>
              </div>
              <progress
                max={100}
                value={uploadProgress.phase === 'uploading' ? Math.max(4, uploadProgress.percent) : 100}
                aria-label="Video upload and analysis progress"
                className="w-full h-1.5 rounded-full overflow-hidden appearance-none [&::-webkit-progress-bar]:bg-slate-200 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:bg-rose-600 [&::-webkit-progress-value]:transition-all [&::-moz-progress-bar]:bg-rose-600"
              />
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
                : 'Analyzing Video with Gemini...'
              : 'Analyze Video & Generate Reel Kit'}
          </button>
        </form>

        {/* Right: Multimodal Understanding + Editable Approval & Publishing */}
        <div className="xl:col-span-7 space-y-6">
          {!analysis ? (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                What Gemini Multimodal Analysis Produces
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Upload any Reel on the left. Gemini inspects visual scenes, spoken dialogue, language, and emotional pacing to produce an editable publishing kit:
              </p>
              <ol className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-700 dark:text-slate-300">
                <li>01. SEO-friendly Reel title</li>
                <li>02. Attention-grabbing opening hook</li>
                <li>03. Natural, human-sounding caption</li>
                <li>04. Focused niche hashtags (max 30)</li>
                <li>05. Searchable Instagram keywords</li>
                <li>06. Detected content category &amp; tone</li>
                <li>07. Clear call-to-action (CTA)</li>
                <li>08. Cover frame recommendation</li>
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

                <div className="text-sm">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Visual Scenes Detected</div>
                  <ul className="mt-1.5 list-disc pl-5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    {analysis.visualScenes.map((scene, i) => (
                      <li key={i}>{scene}</li>
                    ))}
                  </ul>
                </div>

                <div className="text-sm pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Cover Image Recommendation</div>
                  <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">{analysis.coverRecommendation}</p>
                </div>
              </section>

              {/* Editable & Approvable Reel Publishing Kit */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Review, Edit &amp; Approve Content
                  </h3>
                  <button
                    type="button"
                    onClick={() => void handleCopyFullCaption()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Caption</span>
                  </button>
                </div>

                <div>
                  <label htmlFor="edit-reel-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Reel Title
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
                      Instagram Caption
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
                      Alternative Caption Options (Click to use)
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
                      Keywords: {analysis.keywords.join(' · ')}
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
                    I have reviewed and approve this caption, hook, and hashtags for Instagram publishing.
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
