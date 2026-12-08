import React, { useState } from 'react';
import { CheckCircle2, Clapperboard, RefreshCw, ShieldAlert } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson } from '../../lib/api';
import type { DiagnosticCheck } from '../../types/viralmate';

interface StyleSelftestRow {
  style: string;
  styleName: string;
  ok: boolean;
  durationMs: number;
  mp4Bytes: number;
  contactSheetBytes: number;
  framesRendered: number;
  meanVolumeDb: number | null;
  width: number;
  height: number;
  error?: string;
}

interface SelftestReport {
  passed: boolean;
  checkedAt: string;
  totalDurationMs: number;
  passedCount: number;
  totalCount: number;
  results: StyleSelftestRow[];
}

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Los_Angeles',
  'America/Chicago',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
  'UTC',
];

export function SettingsView() {
  const { user, signInWithGoogle, preferences, savePreferences, publishingLogs, pushToast } = useWorkspace();

  const [timezone, setTimezone] = useState(preferences.timezone);
  const [defaultCountry, setDefaultCountry] = useState(preferences.defaultCountry);
  const [defaultLanguage, setDefaultLanguage] = useState(preferences.defaultLanguage);
  const [defaultNiche, setDefaultNiche] = useState(preferences.defaultNiche);
  const [defaultIndustry, setDefaultIndustry] = useState(preferences.defaultIndustry);
  const [defaultAudience, setDefaultAudience] = useState(preferences.defaultAudience);
  const [defaultAgeGroup, setDefaultAgeGroup] = useState(preferences.defaultAgeGroup);
  const [saving, setSaving] = useState(false);

  const [runningDiagnostics, setRunningDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState<{
    checkedAt: string;
    checks: DiagnosticCheck[];
  } | null>(null);
  const [runningSelftest, setRunningSelftest] = useState(false);
  const [selftestReport, setSelftestReport] = useState<SelftestReport | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await savePreferences({
        timezone,
        defaultCountry,
        defaultLanguage,
        defaultNiche,
        defaultIndustry,
        defaultAudience,
        defaultAgeGroup,
      });
      pushToast('success', 'Workspace preferences saved.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunDiagnostics = async () => {
    if (!user) {
      pushToast('info', 'Sign in with Google to run full server diagnostics.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    setRunningDiagnostics(true);
    try {
      const [coreRes, facelessEnv] = await Promise.all([
        apiJson<{ checkedAt: string; checks: DiagnosticCheck[] }>('/api/diagnostics'),
        apiJson<{ allSet: boolean; checkedAt: string; checks: DiagnosticCheck[] }>('/api/faceless/setup-check', {
          requireAuth: false,
        }),
      ]);
      const existingIds = new Set(coreRes.checks.map((c) => c.id));
      const mergedChecks = [
        ...coreRes.checks,
        ...facelessEnv.checks
          .filter((c) => !existingIds.has(c.id))
          .map((c) => ({ ...c, id: `faceless_${c.id}` })),
      ];
      setDiagnostics({
        checkedAt: coreRes.checkedAt,
        checks: mergedChecks,
      });
      pushToast('success', 'Daily integration & Faceless Shorts setup check complete.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Diagnostics failed.');
    } finally {
      setRunningDiagnostics(false);
    }
  };

  const handleRunFacelessSelftest = async () => {
    if (!user) {
      pushToast('info', 'Sign in with Google to run the 6-style pipeline self-test.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    setRunningSelftest(true);
    try {
      const report = await apiJson<SelftestReport>('/api/faceless/selftest', {
        method: 'POST',
        body: {},
      });
      setSelftestReport(report);
      if (report.passed) {
        pushToast(
          'success',
          `All ${report.passedCount}/${report.totalCount} Faceless Shorts styles rendered real MP4 + audio cleanly (${(report.totalDurationMs / 1000).toFixed(1)}s).`
        );
      } else {
        pushToast(
          'error',
          `Self-test completed with issues: ${report.passedCount}/${report.totalCount} styles passed.`
        );
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Pipeline self-test failed.');
    } finally {
      setRunningSelftest(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Workspace Settings &amp; System Health
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Configure your audience timezone, niche defaults, appearance, and run integration health checks.
        </p>
      </div>

      {/* Preferences Form */}
      <form
        onSubmit={(e) => void handleSave(e)}
        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Audience &amp; Timezone Defaults
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="pref-timezone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Audience Timezone
            </label>
            <select
              id="pref-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              {!COMMON_TIMEZONES.includes(timezone) && <option value={timezone}>{timezone}</option>}
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="pref-country" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Default Country
            </label>
            <input
              id="pref-country"
              type="text"
              value={defaultCountry}
              onChange={(e) => setDefaultCountry(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="pref-language" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Default Content Language
            </label>
            <select
              id="pref-language"
              value={defaultLanguage}
              onChange={(e) => setDefaultLanguage(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="Marathi">Marathi</option>
              <option value="Hinglish">Hinglish</option>
              <option value="Spanish">Spanish</option>
            </select>
          </div>

          <div>
            <label htmlFor="pref-niche" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Primary Niche
            </label>
            <input
              id="pref-niche"
              type="text"
              value={defaultNiche}
              onChange={(e) => setDefaultNiche(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="pref-industry" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Industry
            </label>
            <input
              id="pref-industry"
              type="text"
              value={defaultIndustry}
              onChange={(e) => setDefaultIndustry(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="pref-audience" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Audience
            </label>
            <input
              id="pref-audience"
              type="text"
              value={defaultAudience}
              onChange={(e) => setDefaultAudience(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="pref-age" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Age Group
            </label>
            <select
              id="pref-age"
              value={defaultAgeGroup}
              onChange={(e) => setDefaultAgeGroup(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="18-24">18–24</option>
              <option value="18-34">18–34</option>
              <option value="25-44">25–44</option>
              <option value="35-54">35–54</option>
              <option value="All Ages">All Ages</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </form>

      {/* Daily Error & Integration Diagnostics */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Daily Integration &amp; Pipeline Self-Test
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verify server readiness (Node, FFmpeg, Chrome, Meta Graph API, publishing queue) and run a real 6-style MP4 + audio loudness self-test.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRunDiagnostics()}
              disabled={runningDiagnostics}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${runningDiagnostics ? 'animate-spin' : ''}`} />
              <span>{runningDiagnostics ? 'Checking...' : 'Run Setup & Health Check'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRunFacelessSelftest()}
              disabled={runningSelftest}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap disabled:opacity-50"
            >
              <Clapperboard className="w-3.5 h-3.5" />
              <span>{runningSelftest ? 'Testing All 6 Styles...' : 'Run 6-Style MP4 Self-Test'}</span>
            </button>
          </div>
        </div>

        {diagnostics && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
            {diagnostics.checks.map((c) => (
              <div key={c.id} className="py-3 flex items-start justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{c.label}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{c.detail}</div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    c.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {c.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <ShieldAlert className="w-3.5 h-3.5" />}
                  <span>{c.ok ? 'Healthy' : 'Action Needed'}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        {selftestReport && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-white">
                6-Style MP4 &amp; Audio QA Self-Test ({selftestReport.passedCount}/{selftestReport.totalCount} passed)
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {(selftestReport.totalDurationMs / 1000).toFixed(1)}s total
              </span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {selftestReport.results.map((r) => (
                <div key={r.style} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{r.styleName}</div>
                    <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {r.ok
                        ? `${r.width}×${r.height} · ${(r.mp4Bytes / 1024).toFixed(0)} KB MP4 · ${r.meanVolumeDb !== null ? `${r.meanVolumeDb.toFixed(1)} dB audio` : 'audio ok'} · ${(r.durationMs / 1000).toFixed(1)}s`
                        : r.error || 'Failed'}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      r.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {r.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <ShieldAlert className="w-3.5 h-3.5" />}
                    <span>{r.ok ? 'Passed' : 'Failed'}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Publishing Audit Log */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Publishing &amp; OAuth Activity Log
          </h3>
        </div>
        {publishingLogs.length === 0 ? (
          <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
            No publishing or Meta OAuth events recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {publishingLogs.slice(0, 15).map((log) => (
              <div key={log.id} className="px-6 py-3 flex items-start justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100 mr-2">
                    {log.action}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">{log.message}</span>
                </div>
                <span className="font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
