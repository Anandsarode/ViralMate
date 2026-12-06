import React, { useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson } from '../../lib/api';
import type { AlgorithmReportOutput } from '../../types/viralmate';

export function AlgorithmInsightsView() {
  const {
    igAccount,
    analytics,
    preferences,
    algorithmReport,
    setAlgorithmReport,
    setActiveSection,
    syncInstagramInsights,
    syncingInstagram,
    pushToast,
  } = useWorkspace();

  const [generating, setGenerating] = useState(false);

  const handleGenerateReport = async () => {
    if (!igAccount || !analytics || analytics.mediaSnapshots.length === 0) {
      pushToast('error', 'Connect and sync an Instagram account with published media first.');
      return;
    }

    setGenerating(true);
    try {
      const report = await apiJson<AlgorithmReportOutput>('/api/ai/algorithm-report', {
        method: 'POST',
        body: {
          accountUsername: igAccount.username,
          followersCount: igAccount.followersCount,
          reach28d: analytics.reach28d,
          impressions28d: analytics.impressions28d,
          engagementRate: analytics.engagementRate,
          niche: preferences.defaultNiche,
          mediaSnapshots: analytics.mediaSnapshots,
        },
      });
      setAlgorithmReport(report);
      pushToast('success', 'Generated account growth & algorithm analysis report.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Algorithm analysis failed.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Algorithm Insights &amp; Account Analysis
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Measured Instagram Graph API performance separated transparently from Gemini strategic predictions.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {igAccount && (
            <button
              type="button"
              onClick={() => void syncInstagramInsights()}
              disabled={syncingInstagram}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${syncingInstagram ? 'animate-spin' : ''}`} />
              <span>Sync Data</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleGenerateReport()}
            disabled={generating || !analytics || analytics.mediaSnapshots.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
          >
            <span>{generating ? 'Analyzing Account...' : 'Generate Growth Report'}</span>
          </button>
        </div>
      </div>

      {/* Transparency Boundary Notice */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-sm text-slate-600 dark:text-slate-300">
        <span className="font-semibold text-slate-900 dark:text-white">Data Boundary: </span>
        VIRALMATE AI reads only authorized metrics exposed by Meta&apos;s official Instagram Graph API (reach, likes, comments, saves, shares, and Reel average watch time where granted). It never claims access to Instagram&apos;s proprietary ranking source code; strategic recommendations below are explicitly labeled as AI analysis based on your measured account history.
      </div>

      {!igAccount || !analytics ? (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Connect Instagram to analyze real account performance
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            Once your Instagram Business or Creator account is linked via Meta OAuth, VIRALMATE AI will ingest your recent Reels, retention metrics, saves, and shares to identify winning formats and hook patterns.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection('connect')}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors"
          >
            <span>Go to Connect Instagram</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </section>
      ) : (
        <>
          {/* Section 1: Measured Media Table */}
          <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Measured Media Performance (Meta Graph API)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {analytics.limitationNote || `Synced ${analytics.mediaSnapshots.length} recent posts for @${igAccount.username}`}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Post / Caption</th>
                    <th className="py-3 px-3">Format</th>
                    <th className="py-3 px-3 text-right">Reach</th>
                    <th className="py-3 px-3 text-right">Likes</th>
                    <th className="py-3 px-3 text-right">Comments</th>
                    <th className="py-3 px-3 text-right">Saves</th>
                    <th className="py-3 px-3 text-right">Shares</th>
                    <th className="py-3 px-6 text-right">Avg Watch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {analytics.mediaSnapshots.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-6 max-w-xs">
                        <div className="text-slate-900 dark:text-slate-100 truncate">
                          {m.caption || 'Untitled media'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {new Date(m.timestamp).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {m.mediaProductType}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">
                        {m.reach !== null ? m.reach.toLocaleString() : 'N/A'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">
                        {m.likeCount.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">
                        {m.commentsCount.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">
                        {m.saved !== null ? m.saved.toLocaleString() : 'N/A'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">
                        {m.shares !== null ? m.shares.toLocaleString() : 'N/A'}
                      </td>
                      <td className="py-3 px-6 text-right font-mono text-xs tabular-nums">
                        {m.avgWatchTimeMs !== null ? `${(m.avgWatchTimeMs / 1000).toFixed(1)}s` : 'N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 2: AI Strategic Predictions & Growth Report */}
          {algorithmReport && (
            <section className="space-y-6">
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Individual Account Growth Report (AI Analysis)
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Recommended Cadence: {algorithmReport.recommendedPostingFrequency}
                  </span>
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {algorithmReport.measuredSummary}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {algorithmReport.aiPredictionsDisclaimer}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                    Best Performing Content Patterns
                  </h4>
                  <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc pl-5">
                    {algorithmReport.bestPerformingContent.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                    Formats Needing Improvement
                  </h4>
                  <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc pl-5">
                    {algorithmReport.formatsNeedingImprovement.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                    Opening Hooks Driving Retention
                  </h4>
                  <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc pl-5">
                    {algorithmReport.winningHooks.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                    Topics with Growth Potential
                  </h4>
                  <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc pl-5">
                    {algorithmReport.highPotentialTopics.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <h4 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-4">
                  Next Content Strategy Action Plan
                </h4>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {algorithmReport.nextContentStrategy.map((step, i) => (
                    <div key={i} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          0{i + 1}. {step.step}
                        </div>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{step.rationale}</p>
                      </div>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                        Watch: {step.metricToWatch}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
