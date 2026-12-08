import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import {
  computeBestTimeRecommendations,
  formatCompactNumber,
  formatDateTimeInTimezone,
} from '../../lib/analyticsEngine';

export function OverviewView() {
  const {
    igAccount,
    analytics,
    scheduledPosts,
    trendReports,
    preferences,
    setActiveSection,
    openFacelessWithTopic,
    syncInstagramInsights,
    syncingInstagram,
  } = useWorkspace();

  const bestTimeSummary = useMemo(
    () =>
      computeBestTimeRecommendations(
        analytics?.mediaSnapshots || [],
        analytics?.activeHours || {},
        preferences.timezone
      ),
    [analytics, preferences.timezone]
  );

  const chartData = useMemo(() => {
    const items = analytics?.mediaSnapshots || [];
    return items.slice(0, 8).map((item, idx) => ({
      name: `Reel ${items.length - idx}`,
      likes: item.likeCount,
      comments: item.commentsCount,
      saves: item.saved ?? 0,
      shares: item.shares ?? 0,
      reach: item.reach ?? 0,
    }));
  }, [analytics]);

  const topMedia = useMemo(() => {
    const items = [...(analytics?.mediaSnapshots || [])];
    return items
      .sort((a, b) => (b.likeCount + b.commentsCount * 2 + (b.saved || 0) * 3) - (a.likeCount + a.commentsCount * 2 + (a.saved || 0) * 3))
      .slice(0, 4);
  }, [analytics]);

  const upcomingPosts = useMemo(
    () =>
      scheduledPosts
        .filter((p) => p.status === 'scheduled' || p.status === 'draft')
        .slice(0, 5),
    [scheduledPosts]
  );

  const latestTrends = trendReports[0]?.trends.slice(0, 4) || [];

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            {igAccount ? `@${igAccount.username} Performance Overview` : 'Instagram Growth Overview'}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {igAccount
              ? `Measured Meta Graph API insights · Timezone ${preferences.timezone}`
              : 'Connect your Instagram Professional account to populate measured follower, reach, and Reel analytics.'}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {igAccount ? (
            <button
              type="button"
              onClick={() => void syncInstagramInsights()}
              disabled={syncingInstagram}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${syncingInstagram ? 'animate-spin' : ''}`} />
              <span>{syncingInstagram ? 'Syncing...' : 'Refresh Insights'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveSection('connect')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors whitespace-nowrap"
            >
              <span>Connect Instagram</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <section aria-label="Account KPIs" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Followers</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {igAccount ? formatCompactNumber(igAccount.followersCount) : '—'}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {igAccount ? `${igAccount.followsCount.toLocaleString()} following · ${igAccount.mediaCount} posts` : 'Connect Instagram to measure'}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">28-Day Total Reach</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {analytics ? formatCompactNumber(analytics.reach28d) : '—'}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {analytics ? `${formatCompactNumber(analytics.impressions28d)} views / impressions` : 'Requires instagram_manage_insights'}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Average Engagement</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {analytics ? `${analytics.engagementRate.toFixed(2)}%` : '—'}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {analytics ? `Across ${analytics.mediaSnapshots.length} synced Reels & posts` : 'Calculated from real post interactions'}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Best Posting Window</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {bestTimeSummary.bestSlotOverall
              ? `${bestTimeSummary.bestSlotOverall.dayName.slice(0, 3)} ${bestTimeSummary.bestSlotOverall.primaryTimeLabel}`
              : '—'}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {bestTimeSummary.bestSlotOverall
              ? `${bestTimeSummary.bestSlotOverall.confidenceScore}% confidence · ${preferences.timezone}`
              : 'Sync account data to calculate'}
          </div>
        </div>
      </section>

      {/* Main Analytics + Schedule Split */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Reel Performance Chart */}
        <section className="xl:col-span-2 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-6">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Recent Reel Engagement Breakdown
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Measured likes, comments, saves, and shares from synced Meta Graph API media
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveSection('algorithm')}
              className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
            >
              Open Algorithm Insights
            </button>
          </div>

          {chartData.length > 0 ? (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 12 }} stroke="#64748b" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#1e293b',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="likes" name="Likes" fill="#e11d48" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="saves" name="Saves" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="shares" name="Shares" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-6">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No synced Instagram media yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md">
                VIRALMATE AI displays only real measured metrics from your connected Instagram Professional account—never simulated numbers.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveSection('connect')}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors"
                >
                  Connect Instagram Account
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('studio')}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Upload Video to Studio
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('faceless')}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Create Faceless Short
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Upcoming Scheduled Posts */}
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Upcoming Queue
            </h3>
            <button
              type="button"
              onClick={() => setActiveSection('calendar')}
              className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
            >
              View Calendar
            </button>
          </div>

          {upcomingPosts.length > 0 ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 flex-1">
              {upcomingPosts.map((post) => (
                <li key={post.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {post.title}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span className="capitalize">{post.status}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">
                      {formatDateTimeInTimezone(post.scheduledForIso, preferences.timezone)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
              <p className="text-sm text-slate-700 dark:text-slate-300 font-medium">
                No scheduled Reels queued
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Optimize a video in AI Video Studio to publish immediately or schedule on the server cron queue.
              </p>
              <button
                type="button"
                onClick={() => setActiveSection('studio')}
                className="mt-4 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                Open AI Video Studio
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Bottom Row: Best Performing Content & Verified Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Best Performing Content
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">Measured by interactions</span>
          </div>

          {topMedia.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {topMedia.map((item) => (
                <div key={item.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 line-clamp-1">
                      {item.caption || 'Untitled Reel'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {item.mediaProductType} · {new Date(item.timestamp).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                    <div>{item.likeCount.toLocaleString()} likes</div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {item.commentsCount.toLocaleString()} comments
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6">
              Connect and sync your Instagram account to rank your top-performing Reels by likes, comments, saves, and shares.
            </p>
          )}
        </section>

        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Latest Verified Trending Topics
            </h3>
            <button
              type="button"
              onClick={() => setActiveSection('trends')}
              className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
            >
              Run Trend Research
            </button>
          </div>

          {latestTrends.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {latestTrends.map((t, idx) => (
                <div key={`${t.trendName}-${idx}`} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {t.trendName}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                      {t.freshness} · {t.growthOpportunity}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-3">
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 flex-1">
                      {t.whyTrending}
                    </p>
                    <button
                      type="button"
                      onClick={() => openFacelessWithTopic(t.suggestedReelIdea || t.trendName)}
                      className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Make Short
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-6">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No trend report generated yet. Run real-time web-grounded trend research tailored to your country, niche, and language.
              </p>
              <button
                type="button"
                onClick={() => setActiveSection('trends')}
                className="mt-4 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                Research Today&apos;s Trends
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
