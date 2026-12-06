import React, { useState } from 'react';
import { ExternalLink, Search, Trash2 } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson } from '../../lib/api';
import type { CompetitorRecord, GroundedSource } from '../../types/viralmate';

export function CompetitorAnalysisView() {
  const { user, signInWithGoogle, preferences, competitors, saveCompetitor, deleteCompetitor, pushToast } =
    useWorkspace();

  const [usernameInput, setUsernameInput] = useState('');
  const [nicheInput, setNicheInput] = useState(preferences.defaultNiche);
  const [analyzing, setAnalyzing] = useState(false);

  const handleAnalyzeCompetitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('info', 'Sign in with Google to analyze and track competitors.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }

    const cleanHandle = usernameInput.trim().replace(/^@+/, '');
    if (!/^[a-zA-Z0-9._]{1,30}$/.test(cleanHandle)) {
      pushToast('error', 'Enter a valid public Instagram handle (letters, numbers, periods, underscores).');
      return;
    }

    setAnalyzing(true);
    try {
      const result = await apiJson<
        NonNullable<CompetitorRecord['analysis']> & { sources: GroundedSource[] }
      >('/api/ai/competitor-research', {
        method: 'POST',
        body: { username: cleanHandle, niche: nicheInput.trim() || preferences.defaultNiche },
      });

      const { sources, ...analysis } = result;
      await saveCompetitor({
        username: cleanHandle.toLowerCase(),
        niche: nicheInput.trim() || preferences.defaultNiche,
        analysis,
        sources,
        lastAnalyzedAt: new Date().toISOString(),
      });
      setUsernameInput('');
      pushToast('success', `Completed public research for @${cleanHandle}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Competitor analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Competitor Analysis
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Analyze publicly indexed competitor themes, Reels patterns, and differentiation opportunities without scraping private accounts or bypassing Instagram restrictions.
        </p>
      </div>

      {/* Add & Research Competitor Form */}
      <form
        onSubmit={(e) => void handleAnalyzeCompetitor(e)}
        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5">
            <label htmlFor="comp-username" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Public Instagram Username
            </label>
            <input
              id="comp-username"
              type="text"
              value={usernameInput}
              onChange={(e) => setUsernameInput(e.target.value)}
              placeholder="@creatorhandle"
              required
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="comp-niche" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Niche / Category Context
            </label>
            <input
              id="comp-niche"
              type="text"
              value={nicheInput}
              onChange={(e) => setNicheInput(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={analyzing}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Search className="w-4 h-4" />
              <span>{analyzing ? 'Researching...' : 'Analyze Publicly'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Competitor Results */}
      {competitors.length === 0 ? (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            No competitors tracked yet
          </h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
            Add a public Instagram creator or brand handle above to evaluate their public positioning, Reels format patterns, and untapped content gaps.
          </p>
        </section>
      ) : (
        <div className="space-y-6">
          {competitors.map((comp) => (
            <article
              key={comp.id}
              className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    @{comp.username}
                  </h3>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {comp.niche}
                    {comp.analysis?.estimatedPostingCadence ? ` · Cadence: ${comp.analysis.estimatedPostingCadence}` : ''}
                    {comp.lastAnalyzedAt ? ` · Researched ${new Date(comp.lastAnalyzedAt).toLocaleDateString()}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Remove @${comp.username}`}
                  onClick={() => void deleteCompetitor(comp.id)}
                  className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {comp.analysis && (
                <>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {comp.analysis.publicOverview}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <div>
                      <h4 className="font-semibold text-slate-900 dark:text-white mb-2">
                        Content Categories &amp; Reels Patterns
                      </h4>
                      <ul className="list-disc pl-4 space-y-1.5 text-slate-600 dark:text-slate-300">
                        {[...comp.analysis.contentCategories, ...comp.analysis.reelsPatterns].map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <h4 className="font-semibold text-slate-900 dark:text-white mb-2">
                        Content Gaps &amp; Opportunities
                      </h4>
                      <ul className="list-disc pl-4 space-y-1.5 text-slate-600 dark:text-slate-300">
                        {comp.analysis.contentGapsAndOpportunities.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <h4 className="font-semibold text-slate-900 dark:text-white mb-2">
                        Ideas to Differentiate Your Content
                      </h4>
                      <ul className="list-disc pl-4 space-y-1.5 text-slate-600 dark:text-slate-300">
                        {comp.analysis.differentiationIdeas.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-2">
                    <p>{comp.analysis.dataBoundaryNote}</p>
                    {comp.sources && comp.sources.length > 0 && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {comp.sources.slice(0, 6).map((s, i) => (
                          <a
                            key={i}
                            href={s.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span className="max-w-[220px] truncate">{s.title}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
