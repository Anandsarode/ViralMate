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
import { ArrowRight } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { computeBestTimeRecommendations, formatHour12 } from '../../lib/analyticsEngine';

export function BestTimeView() {
  const { analytics, preferences, setActiveSection } = useWorkspace();

  const summary = useMemo(
    () =>
      computeBestTimeRecommendations(
        analytics?.mediaSnapshots || [],
        analytics?.activeHours || {},
        preferences.timezone
      ),
    [analytics, preferences.timezone]
  );

  const hourlyChartData = useMemo(() => {
    const active = analytics?.activeHours || {};
    return Array.from({ length: 24 }, (_, hour) => ({
      hourLabel: formatHour12(hour, 0).replace(':00 ', ' '),
      followersOnline: Number(active[String(hour)] || 0),
    }));
  }, [analytics]);

  const hasHourlyData = hourlyChartData.some((d) => d.followersOnline > 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Best Time to Post
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Personalized weekly Reel publishing windows calculated strictly from your connected Instagram audience activity and historical engagement in {preferences.timezone}.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveSection('settings')}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          Timezone: {preferences.timezone}
        </button>
      </div>

      {!summary.hasSufficientData ? (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Awaiting real Instagram account data
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            {summary.dataSourceLabel}. VIRALMATE AI never invents generic posting schedules—connect and sync your Instagram Professional account so recommendations adapt directly to your real followers.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection('connect')}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors"
          >
            <span>Connect Instagram Account</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </section>
      ) : (
        <>
          {/* Highlight Strip */}
          {summary.bestSlotOverall && (
            <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Recommended Publishing Day</div>
                <div className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-white">
                  {summary.recommendedDay}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Highest combined audience &amp; historical engagement weight
                </div>
              </div>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Primary / Backup Window</div>
                <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  {summary.bestSlotOverall.primaryTimeLabel}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Backup: {summary.bestSlotOverall.secondaryTimeLabel} ({preferences.timezone})
                </div>
              </div>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Confidence Score</div>
                <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  {summary.bestSlotOverall.confidenceScore}%
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                  {summary.dataSourceLabel}
                </div>
              </div>
            </section>
          )}

          {/* Weekly Schedule Table */}
          <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Day-by-Day Personalized Publishing Schedule
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Day</th>
                    <th className="py-3 px-4">Best Time</th>
                    <th className="py-3 px-4">Second-Best Time</th>
                    <th className="py-3 px-4 text-right">Confidence</th>
                    <th className="py-3 px-6">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {summary.weeklySchedule.map((slot) => (
                    <tr key={slot.dayName} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3.5 px-6 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {slot.dayName}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs font-semibold tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap">
                        {slot.primaryTimeLabel}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {slot.secondaryTimeLabel}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {slot.confidenceScore}%
                      </td>
                      <td className="py-3.5 px-6 text-xs text-slate-600 dark:text-slate-400">
                        {slot.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Hourly Audience Online Activity Chart */}
          {hasHourlyData && (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
                Measured Followers Online by Hour
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
                Direct Meta Graph API online_followers distribution
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourlyChartData} margin={{ top: 4, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
                    <XAxis dataKey="hourLabel" tick={{ fontSize: 11 }} interval={2} stroke="#64748b" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#1e293b',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="followersOnline" name="Active Followers" fill="#e11d48" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
