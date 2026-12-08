import React, { useState } from 'react';
import { BookmarkPlus, Clapperboard, ExternalLink, Search } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson } from '../../lib/api';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { GroundedSource, TrendItem } from '../../types/viralmate';

export function TrendResearchView() {
  const {
    user,
    firestoreStatus,
    signInWithGoogle,
    preferences,
    trendReports,
    saveTrendReport,
    pushToast,
    openFacelessWithTopic,
  } = useWorkspace();

  const [country, setCountry] = useState(preferences.defaultCountry);
  const [niche, setNiche] = useState(preferences.defaultNiche);
  const [industry, setIndustry] = useState(preferences.defaultIndustry);
  const [language, setLanguage] = useState(preferences.defaultLanguage);
  const [targetAudience, setTargetAudience] = useState(preferences.defaultAudience);
  const [ageGroup, setAgeGroup] = useState(preferences.defaultAgeGroup);

  const [loading, setLoading] = useState(false);
  const [activeReportIdx, setActiveReportIdx] = useState(0);

  const activeReport = trendReports[activeReportIdx] || null;

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('info', 'Sign in with Google to run live trend research.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }
    if (!country.trim() || !niche.trim() || !language.trim()) {
      pushToast('error', 'Country, niche, and language are required.');
      return;
    }

    setLoading(true);
    try {
      const result = await apiJson<{
        reportDate: string;
        summary: string;
        audioAndFormatNotes: string[];
        trends: TrendItem[];
        sources: GroundedSource[];
      }>('/api/ai/trends', {
        method: 'POST',
        body: { country, targetAudience, language, niche, industry, ageGroup },
      });

      await saveTrendReport({
        country,
        targetAudience,
        language,
        niche,
        industry,
        ageGroup,
        reportDate: result.reportDate,
        summary: result.summary,
        audioAndFormatNotes: result.audioAndFormatNotes,
        trends: result.trends,
        sources: result.sources,
      });
      setActiveReportIdx(0);
      pushToast('success', `Generated daily trend report with ${result.trends.length} verified topics.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Trend research failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Real-Time Trending Content Research
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Live Google Search-grounded research identifying emerging Instagram Reels topics, seasonal angles, formats, and hooks without fabricated viral statistics.
        </p>
      </div>

      {/* Filter & Target Audience Form */}
      <form
        onSubmit={(e) => void handleRunResearch(e)}
        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label htmlFor="trend-country" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Country / Region
            </label>
            <input
              id="trend-country"
              type="text"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="trend-niche" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Niche
            </label>
            <input
              id="trend-niche"
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="trend-industry" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Industry
            </label>
            <input
              id="trend-industry"
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="trend-language" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Content Language
            </label>
            <select
              id="trend-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="Marathi">Marathi</option>
              <option value="Hinglish">Hinglish</option>
              <option value="Tamil">Tamil</option>
              <option value="Spanish">Spanish</option>
            </select>
          </div>

          <div>
            <label htmlFor="trend-audience" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Audience
            </label>
            <input
              id="trend-audience"
              type="text"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="trend-age" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Age Group
            </label>
            <select
              id="trend-age"
              value={ageGroup}
              onChange={(e) => setAgeGroup(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="13-17">13–17</option>
              <option value="18-24">18–24</option>
              <option value="18-34">18–34</option>
              <option value="25-44">25–44</option>
              <option value="35-54">35–54</option>
              <option value="All Ages">All Ages</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Powered by live web search grounding. Every trend cites verifiable public evidence.
          </span>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Search className="w-4 h-4" />
            <span>{loading ? 'Researching Live Trends...' : 'Generate Daily Trend Report'}</span>
          </button>
        </div>
      </form>

      {/* Saved Reports Selector */}
      {trendReports.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {trendReports.map((rep, idx) => (
            <button
              key={rep.id}
              type="button"
              onClick={() => setActiveReportIdx(idx)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap transition-colors ${
                idx === activeReportIdx
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                  : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {rep.reportDate} · {rep.niche} ({rep.country})
            </button>
          ))}
        </div>
      )}

      {/* Trend Results */}
      {activeReport ? (
        <div className="space-y-6">
          <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Daily Trend Briefing — {activeReport.niche}
              </h3>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {activeReport.reportDate} · {activeReport.country} · {activeReport.language}
              </span>
            </div>
            {activeReport.summary && (
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {activeReport.summary}
              </p>
            )}
            {activeReport.audioAndFormatNotes && activeReport.audioAndFormatNotes.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  Current Format &amp; Audio Signals
                </div>
                <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                  {activeReport.audioAndFormatNotes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {activeReport.trends.map((trend, idx) => (
              <article
                key={`${trend.trendName}-${idx}`}
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
              >
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {trend.freshness} · {trend.growthOpportunity} Opportunity · {trend.formatType}
                  </div>
                  <h4 className="mt-1 font-display text-base font-bold text-slate-900 dark:text-white">
                    {trend.trendName}
                  </h4>
                </div>

                <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <p>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Why it is trending: </span>
                    {trend.whyTrending}
                  </p>
                  <p>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Niche relevance: </span>
                    {trend.relevanceToNiche}
                  </p>
                  {trend.evidenceSummary && (
                    <p>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">Supporting evidence: </span>
                      {trend.evidenceSummary}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Suggested Reel Idea: </span>
                    <span className="text-slate-700 dark:text-slate-300">{trend.suggestedReelIdea}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Suggested Hook: </span>
                    <span className="text-slate-700 dark:text-slate-300">&ldquo;{trend.suggestedHook}&rdquo;</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Caption Draft: </span>
                    <span className="text-slate-700 dark:text-slate-300">{trend.suggestedCaption}</span>
                  </div>
                  {trend.recommendedHashtags?.length > 0 && (
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {trend.recommendedHashtags.join(' ')}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!auth.currentUser) {
                            pushToast('info', 'Sign in with Google to save hashtag research.');
                            return;
                          }
                          if (!firestoreStatus?.ready) {
                            pushToast(
                              'info',
                              `Create the Firestore database in project "${firestoreStatus?.projectId || 'Firebase'}" first to save hashtag sets.`
                            );
                            return;
                          }
                          const id = `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                          try {
                            await setDoc(doc(db, 'hashtagResearch', id), {
                              userId: auth.currentUser.uid,
                              niche: activeReport.niche.slice(0, 120),
                              country: activeReport.country.slice(0, 80),
                              language: activeReport.language.slice(0, 64),
                              hashtags: trend.recommendedHashtags.slice(0, 30),
                              notes: `Saved from trend: ${trend.trendName}`.slice(0, 1500),
                              createdAt: serverTimestamp(),
                              updatedAt: serverTimestamp(),
                            });
                            pushToast('success', `Saved ${trend.recommendedHashtags.length} hashtags to your research library.`);
                          } catch (err) {
                            handleFirestoreError(err, OperationType.CREATE, `hashtagResearch/${id}`);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap shrink-0"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Save Hashtags</span>
                      </button>
                    </div>
                  )}
                  <div className="pt-2 flex items-center justify-end border-t border-slate-100 dark:border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => openFacelessWithTopic(trend.suggestedReelIdea || trend.trendName)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                    >
                      <Clapperboard className="w-3.5 h-3.5" />
                      <span>Turn into Faceless Short</span>
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {activeReport.sources.length > 0 && (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                Verified Search Grounding Sources
              </h4>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {activeReport.sources.map((src, i) => (
                  <li key={`${src.uri}-${i}`} className="truncate">
                    <a
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 hover:underline truncate max-w-full"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            No trend reports saved yet
          </h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
            Select your country, niche, language, and audience above, then run live search-grounded trend research.
          </p>
        </section>
      )}
    </div>
  );
}
