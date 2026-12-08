import React, { useState } from 'react';
import {
  BarChart3,
  Calendar,
  Clapperboard,
  Clock,
  Cpu,
  Database,
  ExternalLink,
  Film,
  Instagram,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import type { NavSection } from '../types/viralmate';

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'connect', label: 'Connect Instagram', icon: Instagram },
  { id: 'studio', label: 'AI Video Studio', icon: Film },
  { id: 'faceless', label: 'Faceless Shorts', icon: Clapperboard },
  { id: 'agents', label: 'Autonomous Agents', icon: Cpu },
  { id: 'trends', label: 'Trend Research', icon: TrendingUp },
  { id: 'algorithm', label: 'Algorithm Insights', icon: BarChart3 },
  { id: 'best-time', label: 'Best Time to Post', icon: Clock },
  { id: 'calendar', label: 'Content Calendar', icon: Calendar },
  { id: 'competitors', label: 'Competitor Analysis', icon: Users },
  { id: 'assistant', label: 'AI Growth Assistant', icon: MessageSquare },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const {
    user,
    authReady,
    firestoreStatus,
    recheckFirestore,
    activeSection,
    setActiveSection,
    preferences,
    toggleTheme,
    signInWithGoogle,
    signOutUser,
    igAccount,
    toasts,
    dismissToast,
  } = useWorkspace();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [checkingFirestore, setCheckingFirestore] = useState(false);

  const handleRecheckFirestore = async () => {
    setCheckingFirestore(true);
    try {
      await recheckFirestore();
    } finally {
      setCheckingFirestore(false);
    }
  };

  const activeItem = NAV_ITEMS.find((item) => item.id === activeSection) || NAV_ITEMS[0];

  const handleSelectNav = (id: NavSection) => {
    setActiveSection(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 z-30">
        <div className="h-16 px-6 flex items-center border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleSelectNav('overview')}
            className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded"
          >
            VIRALMATE <span className="text-rose-600 dark:text-rose-500">AI</span>
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800">
          <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
            <div className="font-medium text-slate-700 dark:text-slate-300 truncate">
              {igAccount ? `@${igAccount.username}` : 'Instagram not connected'}
            </div>
            <div className="truncate">
              {igAccount
                ? `${igAccount.accountType} · ${igAccount.followersCount.toLocaleString()} followers`
                : 'Connect via Meta Graph API'}
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                VIRALMATE <span className="text-rose-600 dark:text-rose-500">AI</span>
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <header className="sticky top-0 z-20 h-16 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">
                Workspace
              </span>
              <span className="text-slate-300 dark:text-slate-600 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-white truncate">
                {activeItem.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={preferences.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {preferences.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {authReady && user ? (
              <div className="flex items-center gap-3">
                <span className="hidden md:inline text-sm text-slate-600 dark:text-slate-300 max-w-[180px] truncate">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In with Google</span>
              </button>
            )}
          </div>
        </header>

        {/* Firestore Database Setup Notice when (default) database has not been created yet */}
        {firestoreStatus?.missingDatabase && (
          <div
            role="status"
            className="bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/60 px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200 min-w-0">
              <Database className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <p className="leading-snug">
                Firestore database <span className="font-mono font-semibold">{firestoreStatus.databaseId}</span> is not created yet in Firebase project{' '}
                <span className="font-mono font-semibold">{firestoreStatus.projectId}</span>. Create it in Firebase Console to enable cloud persistence.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={`https://console.firebase.google.com/project/${encodeURIComponent(firestoreStatus.projectId)}/firestore`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors whitespace-nowrap"
              >
                <span>Create Firestore DB</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                disabled={checkingFirestore}
                onClick={() => void handleRecheckFirestore()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#111827] text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-900/40 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingFirestore ? 'animate-spin' : ''}`} />
                <span>{checkingFirestore ? 'Checking...' : 'Re-check'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Compact Workspace Sign-In Notice when unauthenticated */}
        {authReady && !user && (
          <div className="bg-slate-100 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Sign in with Google above to persist your private workspace, connect Instagram via Meta OAuth, and run Gemini analyses.
            </p>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Non-blocking Toast Notifications */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md w-[calc(100vw-2rem)]"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`flex items-start justify-between gap-3 px-4 py-3 rounded-lg border text-sm shadow-sm ${
                toast.tone === 'error'
                  ? 'bg-white dark:bg-[#111827] border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300'
                  : toast.tone === 'success'
                    ? 'bg-white dark:bg-[#111827] border-emerald-300 dark:border-emerald-900/70 text-emerald-800 dark:text-emerald-300'
                    : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
              }`}
            >
              <span className="leading-snug">{toast.message}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
