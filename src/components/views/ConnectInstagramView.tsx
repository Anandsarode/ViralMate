import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, ExternalLink, RefreshCw, ShieldAlert, Unlink } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { apiJson } from '../../lib/api';

export function ConnectInstagramView() {
  const {
    user,
    signInWithGoogle,
    metaConfig,
    igAccount,
    refreshInstagramState,
    syncInstagramInsights,
    disconnectInstagram,
    syncingInstagram,
    pushToast,
  } = useWorkspace();

  const [connecting, setConnecting] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Listen for OAuth popup completion via postMessage
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (!origin.endsWith('.run.app') && !origin.includes('localhost') && origin !== window.location.origin) {
        return;
      }
      if (event.data?.type === 'META_OAUTH_SUCCESS') {
        setConnecting(false);
        pushToast('success', `Connected Instagram account @${event.data.username || 'account'}.`);
        void refreshInstagramState().then(() => syncInstagramInsights());
      } else if (event.data?.type === 'META_OAUTH_ERROR') {
        setConnecting(false);
        pushToast('error', event.data.error || 'Instagram OAuth authorization did not complete.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [pushToast, refreshInstagramState, syncInstagramInsights]);

  const handleConnectInstagram = async () => {
    if (!user) {
      pushToast('info', 'Sign in with Google first to connect your Instagram account.');
      const ok = await signInWithGoogle();
      if (!ok) return;
    }

    setConnecting(true);
    try {
      const { url } = await apiJson<{ url: string; redirectUri: string }>('/api/meta/auth-url');
      const popup = window.open(url, 'meta_instagram_oauth', 'width=640,height=760');
      if (!popup) {
        setConnecting(false);
        pushToast('error', 'Popup was blocked by your browser. Allow popups for this site and click Connect again.');
      }
    } catch (err) {
      setConnecting(false);
      pushToast('error', err instanceof Error ? err.message : 'Unable to start Meta OAuth flow.');
    }
  };

  const handleCopyCallback = async () => {
    const uri = metaConfig?.callbackUrl || `${window.location.origin}/api/auth/instagram/callback`;
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
      pushToast('success', 'OAuth Redirect URI copied to clipboard.');
    } catch {
      pushToast('error', 'Copy failed—select and copy the URL manually.');
    }
  };

  const grantedSet = new Set(igAccount?.grantedPermissions || []);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Instagram Graph API Integration
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Official Meta OAuth 2.0 authentication for Instagram Business and Creator accounts. Access tokens are AES-256-GCM encrypted on the backend and never exposed to the browser.
          </p>
        </div>

        {igAccount ? (
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void syncInstagramInsights()}
              disabled={syncingInstagram}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${syncingInstagram ? 'animate-spin' : ''}`} />
              <span>{syncingInstagram ? 'Syncing...' : 'Sync Insights Now'}</span>
            </button>
            <button
              type="button"
              onClick={() => void disconnectInstagram()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
            >
              <Unlink className="w-4 h-4" />
              <span>Disconnect</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleConnectInstagram()}
            disabled={connecting || !metaConfig?.configured}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
          >
            <span>{connecting ? 'Waiting for Meta Authorization...' : 'Connect Instagram Account'}</span>
            <ExternalLink className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Connected Account Profile Card OR Configuration Setup Screen */}
      {igAccount ? (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
            {igAccount.profilePictureUrl ? (
              <img
                src={igAccount.profilePictureUrl}
                alt={`@${igAccount.username} profile`}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-display text-xl font-bold text-slate-600 dark:text-slate-300 shrink-0">
                {igAccount.username.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  @{igAccount.username}
                </h3>
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  Connected · {igAccount.accountType}
                </span>
              </div>
              {igAccount.name && (
                <p className="text-sm text-slate-700 dark:text-slate-300">{igAccount.name}</p>
              )}
              {igAccount.biography && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
                  {igAccount.biography}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                <span>{igAccount.followersCount.toLocaleString()} followers</span>
                <span>{igAccount.followsCount.toLocaleString()} following</span>
                <span>{igAccount.mediaCount.toLocaleString()} media items</span>
                {igAccount.lastSyncedAt && (
                  <span className="text-slate-500 dark:text-slate-400">
                    Last synced {new Date(igAccount.lastSyncedAt).toLocaleString()}
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Meta Developer App Configuration Status
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {metaConfig?.configured
                  ? 'Server credentials detected. Click "Connect Instagram Account" above to authorize your Business or Creator account via Meta OAuth.'
                  : 'Complete these server credentials in Settings > Secrets to enable live Instagram OAuth, insights syncing, and Reels publishing.'}
              </p>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                metaConfig?.configured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {metaConfig?.configured ? 'Credentials Ready' : 'Credentials Required'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-sm">
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100">META_APP_ID</span>
                <span className={metaConfig?.hasAppId ? 'text-xs font-medium text-emerald-600 dark:text-emerald-400' : 'text-xs font-medium text-amber-600 dark:text-amber-400'}>
                  {metaConfig?.hasAppId ? 'Configured' : 'Missing'}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                Your Meta Developer App ID from developers.facebook.com (App Settings &gt; Basic).
              </p>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-sm">
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100">META_APP_SECRET</span>
                <span className={metaConfig?.hasAppSecret ? 'text-xs font-medium text-emerald-600 dark:text-emerald-400' : 'text-xs font-medium text-amber-600 dark:text-amber-400'}>
                  {metaConfig?.hasAppSecret ? 'Configured' : 'Missing'}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                Server-only App Secret used to exchange OAuth codes for 60-day long-lived access tokens.
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="meta-callback-uri" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Valid OAuth Redirect URI (add to Meta App &gt; Facebook Login for Business &gt; Settings)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="meta-callback-uri"
                type="text"
                readOnly
                value={metaConfig?.callbackUrl || `${window.location.origin}/api/auth/instagram/callback`}
                className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={() => void handleCopyCallback()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedUrl ? 'Copied' : 'Copy URI'}</span>
              </button>
            </div>
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <p className="font-semibold text-slate-800 dark:text-slate-200">Meta Account Prerequisites</p>
            <p>1. Your Instagram account must be switched to a Professional account (Business or Creator).</p>
            <p>2. Link that Instagram Professional account to a Facebook Page in Meta Business Suite.</p>
            <p>3. In Meta App Dashboard, add the Instagram Graph API and Facebook Login products, then register the exact callback URI above.</p>
          </div>
        </section>
      )}

      {/* Permissions & Meta App Review Matrix */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Instagram Permissions &amp; App Review Requirements
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Transparent visibility into granted scopes versus features requiring additional Meta permissions or Live Mode App Review.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Permission Scope</th>
                <th className="py-3 px-4">Capabilities Unlocked</th>
                <th className="py-3 px-4">Meta App Review</th>
                <th className="py-3 px-6 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {(metaConfig?.requiredScopes || []).map((perm) => {
                const isGranted = grantedSet.has(perm.scope);
                return (
                  <tr key={perm.scope} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-3.5 px-6">
                      <div className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                        {perm.scope}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{perm.label}</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-md">
                      {perm.requiredFor}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {perm.requiresAppReview ? 'Required for Live Mode' : 'Standard Access'}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      {igAccount ? (
                        isGranted ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Granted
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Not Granted
                          </span>
                        )
                      ) : (
                        <span className="text-xs text-slate-400">Pending OAuth</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
