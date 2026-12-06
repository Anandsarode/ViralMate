import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson } from '../../lib/api';
import type { GroundedSource } from '../../types/viralmate';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  sources?: GroundedSource[];
  isError?: boolean;
  retryQuestion?: string;
}

const STARTER_PROMPTS = [
  'Why are my Reels not getting views?',
  'What should I upload today?',
  'Generate 10 viral Reel ideas for my niche',
  'Create a 7-day Instagram content strategy',
  'Which hashtags should I use this week?',
  'When should I upload my next Reel?',
];

export function GrowthAssistantView() {
  const { user, signInWithGoogle, igAccount, analytics, preferences, trendReports, pushToast } = useWorkspace();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendQuestion = async (questionText: string) => {
    const clean = questionText.trim();
    if (!clean || sending) return;
    if (!user) {
      pushToast('info', 'Sign in with Google to chat with the AI Growth Assistant.');
      const signedIn = await signInWithGoogle();
      if (!signedIn) return;
    }

    const priorValidHistory = messages
      .filter((m) => !m.isError)
      .map((m) => ({ role: m.role, text: m.text }));

    const userMsg: ChatMessage = {
      id: `m_${Date.now()}_u`,
      role: 'user',
      text: clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const response = await apiJson<{ answer: string; sources?: GroundedSource[] }>('/api/ai/assistant', {
        method: 'POST',
        body: {
          question: clean,
          history: priorValidHistory,
          accountContext: igAccount
            ? {
                connected: true,
                username: igAccount.username,
                followersCount: igAccount.followersCount,
                reach28d: analytics?.reach28d ?? 0,
                engagementRate: analytics?.engagementRate ?? 0,
                recentMedia: (analytics?.mediaSnapshots || []).slice(0, 10).map((m) => ({
                  caption: m.caption,
                  likeCount: m.likeCount,
                  commentsCount: m.commentsCount,
                  reach: m.reach,
                  plays: m.plays,
                  saved: m.saved,
                  shares: m.shares,
                  timestamp: m.timestamp,
                })),
              }
            : { connected: false },
          preferences: {
            country: preferences.defaultCountry,
            language: preferences.defaultLanguage,
            niche: preferences.defaultNiche,
            timezone: preferences.timezone,
          },
          recentTrends: (trendReports[0]?.trends || []).slice(0, 6).map((t) => ({
            trendName: t.trendName,
            freshness: t.freshness,
          })),
        },
      });

      const replyText = (response.answer || '').trim();
      if (!replyText) {
        throw new Error('The assistant returned an empty reply. Please try again.');
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}_a`,
          role: 'model',
          text: replyText,
          sources: response.sources || [],
        },
      ]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Growth Assistant request failed.';
      pushToast('error', errMsg);
      setMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}_e`,
          role: 'model',
          text: errMsg,
          isError: true,
          retryQuestion: clean,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6 flex flex-col h-[calc(100vh-10rem)] min-h-[520px]">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 shrink-0">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Growth Assistant
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Evidence-based Instagram strategy powered by Gemini with your connected account data and niche context.
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>
            {igAccount
              ? `Grounded in @${igAccount.username} (${analytics?.mediaSnapshots.length || 0} synced posts)`
              : `Niche context: ${preferences.defaultNiche} · ${preferences.defaultCountry}`}
          </span>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              disabled={sending}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Chat Transcript */}
      <div className="flex-1 overflow-y-auto bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col justify-center max-w-2xl mx-auto space-y-5">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Ask an actionable Instagram growth question
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Choose a prompt below or paste your caption, hook, or strategy question.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendQuestion(prompt)}
                  className="text-left p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-rose-400 dark:hover:border-rose-500 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-3xl rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-slate-900 text-white dark:bg-rose-600'
                    : msg.isError
                      ? 'bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-200'
                      : 'bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                }`}
              >
                {msg.text}
                {msg.isError && msg.retryQuestion && (
                  <div className="mt-3">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void sendQuestion(msg.retryQuestion!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Question</span>
                    </button>
                  </div>
                )}
                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {msg.sources.slice(0, 5).map((s, i) => (
                      <a
                        key={i}
                        href={s.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span className="max-w-[200px] truncate">{s.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        {sending && (
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-rose-600" />
            <span>Generating strategy reply from your account context...</span>
          </div>
        )}
        <div ref={transcriptEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(input);
        }}
        className="flex items-center gap-3 shrink-0"
      >
        <label htmlFor="assistant-input" className="sr-only">
          Ask AI Growth Assistant
        </label>
        <input
          id="assistant-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about your Reels, captions, hashtags, or a 7-day strategy..."
          disabled={sending}
          className="flex-1 px-4 py-3 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-xl bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Send className="w-4 h-4" />
          <span>Send</span>
        </button>
      </form>
    </div>
  );
}
