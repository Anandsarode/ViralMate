import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import {
  computeBestTimeRecommendations,
  formatDateTimeInTimezone,
  parseHashtagString,
} from '../../lib/analyticsEngine';
import type { ScheduledPostItem } from '../../types/viralmate';

type CalendarMode = 'day' | 'week' | 'month';
type StatusFilter = 'all' | 'scheduled' | 'draft' | 'published' | 'failed';

function startOfDayLocal(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function ContentCalendarView() {
  const {
    user,
    signInWithGoogle,
    analytics,
    preferences,
    scheduledPosts,
    createScheduledPost,
    updateScheduledPost,
    deleteScheduledPost,
    pushToast,
  } = useWorkspace();

  const [viewMode, setViewMode] = useState<CalendarMode>('week');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [anchorDate, setAnchorDate] = useState<Date>(() => startOfDayLocal(new Date()));
  const [draggedPostId, setDraggedPostId] = useState<string | null>(null);

  const [showNewDraft, setShowNewDraft] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftCaption, setDraftCaption] = useState('');
  const [draftHashtags, setDraftHashtags] = useState('');
  const [draftDateTime, setDraftDateTime] = useState(() => {
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return d.toISOString().slice(0, 16);
  });

  const bestTimeSummary = useMemo(
    () =>
      computeBestTimeRecommendations(
        analytics?.mediaSnapshots || [],
        analytics?.activeHours || {},
        preferences.timezone
      ),
    [analytics, preferences.timezone]
  );

  const filteredPosts = useMemo(() => {
    if (statusFilter === 'all') return scheduledPosts;
    return scheduledPosts.filter((p) => p.status === statusFilter);
  }, [scheduledPosts, statusFilter]);

  const visibleDays = useMemo(() => {
    if (viewMode === 'day') {
      return [anchorDate];
    }
    if (viewMode === 'week') {
      const dayOfWeek = anchorDate.getDay(); // 0=Sun
      const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      const monday = new Date(anchorDate);
      monday.setDate(anchorDate.getDate() + diffToMonday);
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        return d;
      });
    }
    // Month view: 35-day grid starting Monday of first week
    const firstOfMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const startDow = firstOfMonth.getDay();
    const offset = startDow === 0 ? -6 : 1 - startDow;
    const gridStart = new Date(firstOfMonth);
    gridStart.setDate(firstOfMonth.getDate() + offset);
    return Array.from({ length: 35 }, (_, i) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      return d;
    });
  }, [anchorDate, viewMode]);

  const shiftRange = (direction: -1 | 1) => {
    const next = new Date(anchorDate);
    if (viewMode === 'day') next.setDate(next.getDate() + direction);
    else if (viewMode === 'week') next.setDate(next.getDate() + direction * 7);
    else next.setMonth(next.getMonth() + direction);
    setAnchorDate(next);
  };

  const handleDropOnDay = async (targetDay: Date) => {
    if (!draggedPostId) return;
    const post = scheduledPosts.find((p) => p.id === draggedPostId);
    setDraggedPostId(null);
    if (!post) return;
    if (post.status === 'published') {
      pushToast('error', 'Published posts cannot be rescheduled.');
      return;
    }

    const oldDate = new Date(post.scheduledForIso);
    const nextDate = new Date(targetDay);
    nextDate.setHours(oldDate.getHours(), oldDate.getMinutes(), 0, 0);

    await updateScheduledPost(post.id, {
      scheduledForIso: nextDate.toISOString(),
      timezone: preferences.timezone,
    });
    pushToast('success', `Rescheduled "${post.title}" to ${nextDate.toLocaleDateString()}.`);
  };

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('info', 'Sign in with Google to save posts to your calendar.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    if (!draftTitle.trim() || !draftCaption.trim()) {
      pushToast('error', 'Title and caption are required.');
      return;
    }

    await createScheduledPost({
      title: draftTitle.trim(),
      caption: draftCaption.trim(),
      hashtags: parseHashtagString(draftHashtags),
      scheduledForIso: new Date(draftDateTime).toISOString(),
      timezone: preferences.timezone,
      status: 'draft',
    });
    setDraftTitle('');
    setDraftCaption('');
    setDraftHashtags('');
    setShowNewDraft(false);
    pushToast('success', 'Draft added to Content Calendar.');
  };

  const statusTextColor = (status: ScheduledPostItem['status']) => {
    if (status === 'published') return 'text-emerald-700 dark:text-emerald-400';
    if (status === 'failed') return 'text-red-700 dark:text-red-400';
    if (status === 'processing') return 'text-amber-700 dark:text-amber-400';
    if (status === 'scheduled') return 'text-rose-600 dark:text-rose-400';
    return 'text-slate-500 dark:text-slate-400';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Content Calendar
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Drag and drop upcoming or draft Reels across dates to reschedule. All slots shown in {preferences.timezone}.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowNewDraft((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{showNewDraft ? 'Close Draft Form' : 'New Draft Slot'}</span>
        </button>
      </div>

      {/* Inline New Draft Form */}
      {showNewDraft && (
        <form
          onSubmit={(e) => void handleCreateDraft(e)}
          className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Plan Content Calendar Draft
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="draft-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Reel Title
              </label>
              <input
                id="draft-title"
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                required
                placeholder="e.g., Behind-the-Scenes Studio Setup"
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="draft-datetime" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Date &amp; Time ({preferences.timezone})
              </label>
              <input
                id="draft-datetime"
                type="datetime-local"
                value={draftDateTime}
                onChange={(e) => setDraftDateTime(e.target.value)}
                required
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
          <div>
            <label htmlFor="draft-caption" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Caption
            </label>
            <textarea
              id="draft-caption"
              rows={3}
              value={draftCaption}
              onChange={(e) => setDraftCaption(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex flex-col sm:flex-row sm:items-end gap-4">
            <div className="flex-1">
              <label htmlFor="draft-hashtags" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Hashtags (space or comma separated)
              </label>
              <input
                id="draft-hashtags"
                type="text"
                value={draftHashtags}
                onChange={(e) => setDraftHashtags(e.target.value)}
                placeholder="#reels #creatorstrategy"
                className="w-full px-3.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap"
            >
              Save to Calendar
            </button>
          </div>
        </form>
      )}

      {/* Calendar Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Previous period"
            onClick={() => shiftRange(-1)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setAnchorDate(startOfDayLocal(new Date()))}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next period"
            onClick={() => shiftRange(1)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="ml-2 font-display text-sm font-semibold text-slate-900 dark:text-white">
            {anchorDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Status Filter */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            {(['all', 'scheduled', 'draft', 'published', 'failed'] as StatusFilter[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {/* View Mode */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            {(['day', 'week', 'month'] as CalendarMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  viewMode === mode
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Calendar Grid */}
      <div
        className={`grid gap-3 ${
          viewMode === 'day'
            ? 'grid-cols-1'
            : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-7'
        }`}
      >
        {visibleDays.map((day) => {
          const dayPosts = filteredPosts.filter((p) => isSameDay(new Date(p.scheduledForIso), day));
          const isToday = isSameDay(day, new Date());
          const mon0 = day.getDay() === 0 ? 6 : day.getDay() - 1;
          const recSlot = bestTimeSummary.weeklySchedule[mon0];

          return (
            <div
              key={day.toISOString()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => void handleDropOnDay(day)}
              className={`bg-white dark:bg-[#111827] border rounded-xl p-3.5 min-h-[150px] flex flex-col transition-colors ${
                isToday
                  ? 'border-rose-400 dark:border-rose-500/70'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {day.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })}
                </span>
                <div className="flex items-center gap-2">
                  {recSlot && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {recSlot.primaryTimeLabel}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Add draft on ${day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}
                    onClick={() => {
                      const preset = new Date(day);
                      preset.setHours(recSlot ? recSlot.primaryHour24 : 18, 0, 0, 0);
                      const localIso = new Date(preset.getTime() - preset.getTimezoneOffset() * 60000)
                        .toISOString()
                        .slice(0, 16);
                      setDraftDateTime(localIso);
                      setShowNewDraft(true);
                    }}
                    className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 p-0.5 rounded transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-2.5 space-y-2 flex-1">
                {dayPosts.map((post) => (
                  <div
                    key={post.id}
                    draggable={post.status !== 'published'}
                    onDragStart={() => setDraggedPostId(post.id)}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-grab active:cursor-grabbing space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-1">
                        {post.title}
                      </span>
                      {post.status !== 'published' && (
                        <button
                          type="button"
                          aria-label={`Delete ${post.title}`}
                          onClick={() => void deleteScheduledPost(post.id)}
                          className="text-slate-400 hover:text-red-600 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span className={`capitalize font-medium ${statusTextColor(post.status)}`}>
                        {post.status}
                      </span>
                      {' · '}
                      {formatDateTimeInTimezone(post.scheduledForIso, preferences.timezone)}
                    </div>
                    {post.errorMessage && (
                      <p className="text-[11px] text-red-600 dark:text-red-400 line-clamp-2">
                        {post.errorMessage}
                      </p>
                    )}
                  </div>
                ))}

                {dayPosts.length === 0 && viewMode === 'day' && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                    No posts planned for this day. Create a draft above or optimize a video in AI Video Studio.
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
