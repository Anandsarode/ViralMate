import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { apiJson } from '../lib/api';
import { calculateEngagementRate } from '../lib/analyticsEngine';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
  type FirestoreStatus,
} from '../lib/firebase';
import type {
  AccountAnalyticsState,
  AlgorithmReportOutput,
  CompetitorRecord,
  ConnectedInstagramAccount,
  MetaConfigStatus,
  NavSection,
  PublishingLogRecord,
  ScheduledPostItem,
  SyncedMediaItem,
  TrendReportRecord,
  UserPreferences,
} from '../types/viralmate';

const DEFAULT_PREFERENCES: UserPreferences = {
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  defaultCountry: 'India',
  defaultLanguage: 'English',
  defaultNiche: 'Tech & Creator Education',
  defaultIndustry: 'Digital Media',
  defaultAudience: 'Creators & Young Professionals',
  defaultAgeGroup: '18-34',
  theme: 'light',
};

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

interface WorkspaceContextValue {
  user: User | null;
  authReady: boolean;
  firestoreStatus: FirestoreStatus | null;
  recheckFirestore: () => Promise<void>;
  activeSection: NavSection;
  setActiveSection: (section: NavSection) => void;
  preferences: UserPreferences;
  savePreferences: (next: Partial<UserPreferences>) => Promise<void>;
  toggleTheme: () => void;
  signInWithGoogle: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  metaConfig: MetaConfigStatus | null;
  igAccount: ConnectedInstagramAccount | null;
  analytics: AccountAnalyticsState | null;
  algorithmReport: AlgorithmReportOutput | null;
  setAlgorithmReport: (report: AlgorithmReportOutput | null) => void;
  trendReports: TrendReportRecord[];
  saveTrendReport: (report: Omit<TrendReportRecord, 'id'>) => Promise<TrendReportRecord>;
  scheduledPosts: ScheduledPostItem[];
  createScheduledPost: (post: Omit<ScheduledPostItem, 'id'>) => Promise<ScheduledPostItem>;
  updateScheduledPost: (postId: string, patch: Partial<ScheduledPostItem>) => Promise<void>;
  deleteScheduledPost: (postId: string) => Promise<void>;
  competitors: CompetitorRecord[];
  saveCompetitor: (comp: Omit<CompetitorRecord, 'id'> & { id?: string }) => Promise<CompetitorRecord>;
  deleteCompetitor: (id: string) => Promise<void>;
  publishingLogs: PublishingLogRecord[];
  refreshInstagramState: () => Promise<void>;
  syncInstagramInsights: () => Promise<void>;
  disconnectInstagram: () => Promise<void>;
  syncingInstagram: boolean;
  toasts: ToastItem[];
  pushToast: (tone: ToastItem['tone'], message: string) => void;
  dismissToast: (id: string) => void;
  facelessTopicDraft: string;
  setFacelessTopicDraft: (topic: string) => void;
  openFacelessWithTopic: (topic: string) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [firestoreStatus, setFirestoreStatus] = useState<FirestoreStatus | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    const savedTheme = typeof window !== 'undefined' ? window.localStorage.getItem('viralmate_theme') : null;
    return {
      ...DEFAULT_PREFERENCES,
      theme: savedTheme === 'dark' ? 'dark' : 'light',
    };
  });

  const [metaConfig, setMetaConfig] = useState<MetaConfigStatus | null>(null);
  const [igAccount, setIgAccount] = useState<ConnectedInstagramAccount | null>(null);
  const [analytics, setAnalytics] = useState<AccountAnalyticsState | null>(null);
  const [algorithmReport, setAlgorithmReport] = useState<AlgorithmReportOutput | null>(null);
  const [trendReports, setTrendReports] = useState<TrendReportRecord[]>([]);
  const [scheduledPosts, setScheduledPosts] = useState<ScheduledPostItem[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorRecord[]>([]);
  const [publishingLogs, setPublishingLogs] = useState<PublishingLogRecord[]>([]);
  const [syncingInstagram, setSyncingInstagram] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [facelessTopicDraft, setFacelessTopicDraft] = useState('');

  const openFacelessWithTopic = useCallback((topic: string) => {
    setFacelessTopicDraft(topic);
    setActiveSection('faceless');
  }, []);

  const pushToast = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Apply Tailwind v4 dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (preferences.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('viralmate_theme', preferences.theme);
    } catch {
      // Ignore storage failures
    }
  }, [preferences.theme]);

  const recheckFirestore = useCallback(async () => {
    const status = await testFirestoreConnection();
    setFirestoreStatus(status);
  }, []);

  // Fetch public Meta configuration status and verify Firestore database readiness on mount
  useEffect(() => {
    apiJson<MetaConfigStatus>('/api/meta/config-status', { requireAuth: false })
      .then((cfg) => setMetaConfig(cfg))
      .catch(() => {
        // Server unavailable
      });
    void recheckFirestore();
  }, [recheckFirestore]);

  // Observe Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setIgAccount(null);
        setAnalytics(null);
        setAlgorithmReport(null);
        setTrendReports([]);
        setScheduledPosts([]);
        setCompetitors([]);
        setPublishingLogs([]);
      }
    });
    return () => unsub();
  }, []);

  const refreshInstagramState = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const [acctRes, jobsRes] = await Promise.all([
        apiJson<{ connected: boolean; account: ConnectedInstagramAccount | null }>('/api/instagram/account'),
        apiJson<{
          jobs: Array<{
            id: string;
            firestore_post_id: string | null;
            video_id: string;
            ig_user_id: string;
            title: string;
            caption: string;
            hashtags_json: string;
            scheduled_for_iso: string;
            timezone: string;
            status: ScheduledPostItem['status'];
            error_message: string | null;
            ig_media_id: string | null;
            permalink: string | null;
          }>;
          logs: Array<{
            id: string;
            job_id: string | null;
            action: string;
            status: 'success' | 'error' | 'info';
            message: string;
            created_at: number;
          }>;
        }>('/api/publishing/jobs'),
      ]);

      setIgAccount(acctRes.connected ? acctRes.account : null);
      setPublishingLogs(
        jobsRes.logs.map((l) => ({
          id: l.id,
          postId: l.job_id || undefined,
          action: l.action,
          status: l.status,
          message: l.message,
          createdAt: new Date(l.created_at).toISOString(),
        }))
      );

      // Sync latest backend job statuses into local scheduled posts list
      if (jobsRes.jobs.length > 0) {
        setScheduledPosts((prev) => {
          const byId = new Map(prev.map((p) => [p.id, p]));
          for (const j of jobsRes.jobs) {
            const key = j.firestore_post_id || j.id;
            let parsedTags: string[] = [];
            try {
              parsedTags = JSON.parse(j.hashtags_json) as string[];
            } catch {
              parsedTags = [];
            }
            byId.set(key, {
              id: key,
              videoId: j.video_id,
              igUserId: j.ig_user_id,
              title: j.title,
              caption: j.caption,
              hashtags: parsedTags,
              scheduledForIso: j.scheduled_for_iso,
              timezone: j.timezone,
              status: j.status,
              errorMessage: j.error_message || undefined,
              igMediaId: j.ig_media_id || undefined,
              permalink: j.permalink || undefined,
            });
          }
          return Array.from(byId.values()).sort(
            (a, b) => Date.parse(a.scheduledForIso) - Date.parse(b.scheduledForIso)
          );
        });
      }
    } catch (err) {
      console.error('Failed to refresh Instagram state:', err);
    }
  }, []);

  // Load backend Instagram state once authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    void refreshInstagramState();
  }, [authReady, user, refreshInstagramState]);

  // Load user's Firestore data once authenticated and Firestore database is ready
  useEffect(() => {
    if (!authReady || !user || !firestoreStatus?.ready) return;
    const uid = user.uid;

    const loadUserWorkspace = async () => {
      try {
        // 0. Ensure user profile doc exists in Firestore
        const userRef = doc(db, 'users', uid);
        const userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
          await setDoc(userRef, {
            uid,
            email: (user.email || '').slice(0, 254),
            displayName: (user.displayName || 'Creator').slice(0, 120),
            photoURL: (user.photoURL || '').slice(0, 1024),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        // 1. UserPreferences
        const prefRef = doc(db, 'userPreferences', uid);
        const prefSnap = await getDoc(prefRef);
        if (prefSnap.exists()) {
          const data = prefSnap.data() as Partial<UserPreferences>;
          setPreferences((prev) => ({
            ...prev,
            timezone: data.timezone || prev.timezone,
            defaultCountry: data.defaultCountry || prev.defaultCountry,
            defaultLanguage: data.defaultLanguage || prev.defaultLanguage,
            defaultNiche: data.defaultNiche || prev.defaultNiche,
            defaultIndustry: data.defaultIndustry || prev.defaultIndustry,
            defaultAudience: data.defaultAudience || prev.defaultAudience,
            defaultAgeGroup: data.defaultAgeGroup || prev.defaultAgeGroup,
            theme: data.theme === 'dark' ? 'dark' : 'light',
          }));
        }

        // 2. AccountAnalytics (most recent snapshot)
        const analyticsQ = query(collection(db, 'accountAnalytics'), where('userId', '==', uid), limit(5));
        const analyticsSnaps = await getDocs(analyticsQ);
        if (!analyticsSnaps.empty) {
          const docs = analyticsSnaps.docs.map((d) => d.data());
          const latest = docs[0];
          if (latest) {
            setAnalytics({
              igUserId: String(latest.igUserId || ''),
              reach28d: Number(latest.reach28d) || 0,
              impressions28d: Number(latest.impressions28d) || 0,
              profileViews28d: Number(latest.profileViews28d) || 0,
              followersCount: Number(latest.followersCount) || 0,
              engagementRate: Number(latest.engagementRate) || 0,
              insightsAvailable: true,
              activeHours: (latest.activeHours as Record<string, number>) || {},
              activeHoursAvailable: Object.keys((latest.activeHours as Record<string, number>) || {}).length > 0,
              mediaSnapshots: (latest.mediaSnapshots as SyncedMediaItem[]) || [],
              syncedAt: new Date().toISOString(),
            });
          }
        }

        // 3. TrendingTopics
        const trendsQ = query(collection(db, 'trendingTopics'), where('userId', '==', uid), limit(10));
        const trendsSnaps = await getDocs(trendsQ);
        setTrendReports(
          trendsSnaps.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              country: String(data.country || ''),
              targetAudience: String(data.targetAudience || ''),
              language: String(data.language || ''),
              niche: String(data.niche || ''),
              industry: String(data.industry || ''),
              ageGroup: String(data.ageGroup || ''),
              reportDate: String(data.reportDate || ''),
              trends: Array.isArray(data.trends) ? data.trends : [],
              sources: Array.isArray(data.sources) ? data.sources : [],
            };
          })
        );

        // 4. ScheduledPosts
        const postsQ = query(collection(db, 'scheduledPosts'), where('userId', '==', uid), limit(50));
        const postsSnaps = await getDocs(postsQ);
        setScheduledPosts(
          postsSnaps.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                videoId: data.videoId ? String(data.videoId) : undefined,
                contentId: data.contentId ? String(data.contentId) : undefined,
                igUserId: data.igUserId ? String(data.igUserId) : undefined,
                title: String(data.title || 'Untitled Reel'),
                caption: String(data.caption || ''),
                hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
                scheduledForIso: String(data.scheduledForIso || new Date().toISOString()),
                timezone: String(data.timezone || 'UTC'),
                status: (data.status as ScheduledPostItem['status']) || 'draft',
                errorMessage: data.errorMessage ? String(data.errorMessage) : undefined,
                igMediaId: data.igMediaId ? String(data.igMediaId) : undefined,
              };
            })
            .sort((a, b) => Date.parse(a.scheduledForIso) - Date.parse(b.scheduledForIso))
        );

        // 5. Competitors
        const compQ = query(collection(db, 'competitors'), where('userId', '==', uid), limit(25));
        const compSnaps = await getDocs(compQ);
        setCompetitors(
          compSnaps.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              username: String(data.username || ''),
              niche: String(data.niche || ''),
              notes: data.notes ? String(data.notes) : undefined,
              lastAnalyzedAt: data.lastAnalyzedAt ? String(data.lastAnalyzedAt) : undefined,
              analysis: data.analysis as CompetitorRecord['analysis'],
              sources: Array.isArray(data.sources) ? data.sources : [],
            };
          })
        );
      } catch (err) {
        console.error('Workspace load error:', err);
      }
    };

    void loadUserWorkspace();
  }, [authReady, user, firestoreStatus?.ready]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (result.user) {
        setUser(result.user);
        pushToast('success', 'Signed in with Google.');
        return true;
      }
      return false;
    } catch (err) {
      const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
      if (code === 'auth/popup-blocked') {
        pushToast('error', 'Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        pushToast('info', 'Google sign-in was closed before completing.');
      } else if (code === 'auth/unauthorized-domain') {
        pushToast(
          'error',
          `Add "${window.location.hostname}" to Firebase Console > Authentication > Settings > Authorized domains for this Firebase project.`
        );
      } else {
        const msg = err instanceof Error ? err.message : 'Sign-in failed.';
        pushToast('error', msg);
      }
      return false;
    }
  }, [pushToast]);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    pushToast('info', 'Signed out.');
  }, [pushToast]);

  const savePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      const merged: UserPreferences = { ...preferences, ...patch };
      setPreferences(merged);
      if (!auth.currentUser || !firestoreStatus?.ready) return;
      const uid = auth.currentUser.uid;
      const prefPath = `userPreferences/${uid}`;
      try {
        await setDoc(
          doc(db, 'userPreferences', uid),
          {
            userId: uid,
            timezone: merged.timezone.slice(0, 64),
            defaultCountry: merged.defaultCountry.slice(0, 80),
            defaultLanguage: merged.defaultLanguage.slice(0, 64),
            defaultNiche: merged.defaultNiche.slice(0, 120),
            defaultIndustry: merged.defaultIndustry.slice(0, 120),
            defaultAudience: merged.defaultAudience.slice(0, 160),
            defaultAgeGroup: merged.defaultAgeGroup.slice(0, 64),
            theme: merged.theme,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, prefPath);
      }
    },
    [preferences, firestoreStatus?.ready]
  );

  const toggleTheme = useCallback(() => {
    const nextTheme = preferences.theme === 'dark' ? 'light' : 'dark';
    void savePreferences({ theme: nextTheme });
  }, [preferences.theme, savePreferences]);

  const syncInstagramInsights = useCallback(async () => {
    if (!auth.currentUser) {
      pushToast('error', 'Sign in with Google first.');
      return;
    }
    setSyncingInstagram(true);
    try {
      const synced = await apiJson<{
        profile: {
          igUserId: string;
          username: string;
          name: string;
          biography: string;
          profilePictureUrl: string;
          followersCount: number;
          followsCount: number;
          mediaCount: number;
        };
        insights28d: {
          reach: number;
          impressions: number;
          profileViews: number;
          available: boolean;
          limitationNote?: string;
        };
        activeHours: Record<string, number>;
        activeHoursAvailable: boolean;
        media: SyncedMediaItem[];
        syncedAt: string;
      }>('/api/instagram/sync', { method: 'POST' });

      const engagementRate = calculateEngagementRate(synced.media, synced.profile.followersCount);
      const nextAnalytics: AccountAnalyticsState = {
        igUserId: synced.profile.igUserId,
        reach28d: synced.insights28d.reach,
        impressions28d: synced.insights28d.impressions,
        profileViews28d: synced.insights28d.profileViews,
        followersCount: synced.profile.followersCount,
        engagementRate,
        insightsAvailable: synced.insights28d.available,
        limitationNote: synced.insights28d.limitationNote,
        activeHours: synced.activeHours,
        activeHoursAvailable: synced.activeHoursAvailable,
        mediaSnapshots: synced.media,
        syncedAt: synced.syncedAt,
      };
      setAnalytics(nextAnalytics);

      // Persist snapshot to Firestore accountAnalytics when database is ready
      if (firestoreStatus?.ready) {
        const uid = auth.currentUser.uid;
        const docId = `ig_${uid}_${synced.profile.igUserId}`.slice(0, 128);
        try {
          const existingSnaps = await getDocs(
            query(collection(db, 'accountAnalytics'), where('userId', '==', uid), limit(5))
          );
          const existingDoc = existingSnaps.docs.find((d) => d.id === docId);
          const ref = doc(db, 'accountAnalytics', docId);
          const payload = {
            userId: uid,
            igUserId: synced.profile.igUserId,
            reach28d: Math.max(0, Math.round(synced.insights28d.reach)),
            impressions28d: Math.max(0, Math.round(synced.insights28d.impressions)),
            profileViews28d: Math.max(0, Math.round(synced.insights28d.profileViews)),
            followersCount: Math.max(0, Math.round(synced.profile.followersCount)),
            engagementRate,
            mediaSnapshots: synced.media.slice(0, 25),
            activeHours: synced.activeHours,
            updatedAt: serverTimestamp(),
          };
          if (existingDoc) {
            const { userId: _u, igUserId: _ig, ...updatable } = payload;
            await updateDoc(ref, updatable);
          } else {
            await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
          }
        } catch (fsErr) {
          console.error('Failed to persist analytics snapshot:', fsErr);
        }
      }

      await refreshInstagramState();
      pushToast('success', `Synced @${synced.profile.username} analytics from Meta Graph API.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Instagram sync failed.');
    } finally {
      setSyncingInstagram(false);
    }
  }, [pushToast, refreshInstagramState, firestoreStatus?.ready]);

  const disconnectInstagram = useCallback(async () => {
    try {
      await apiJson('/api/instagram/account', { method: 'DELETE' });
      setIgAccount(null);
      setAnalytics(null);
      setAlgorithmReport(null);
      pushToast('info', 'Instagram account disconnected.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to disconnect account.');
    }
  }, [pushToast]);

  const saveTrendReport = useCallback(
    async (report: Omit<TrendReportRecord, 'id'>): Promise<TrendReportRecord> => {
      const id = `trend_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const full: TrendReportRecord = { ...report, id };
      setTrendReports((prev) => [full, ...prev.slice(0, 9)]);

      if (auth.currentUser && firestoreStatus?.ready) {
        const uid = auth.currentUser.uid;
        try {
          await setDoc(doc(db, 'trendingTopics', id), {
            userId: uid,
            country: report.country.slice(0, 80),
            targetAudience: report.targetAudience.slice(0, 160),
            language: report.language.slice(0, 64),
            niche: report.niche.slice(0, 120),
            industry: report.industry.slice(0, 120),
            ageGroup: report.ageGroup.slice(0, 64),
            reportDate: report.reportDate.slice(0, 32),
            trends: report.trends.slice(0, 15),
            sources: report.sources.slice(0, 30),
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `trendingTopics/${id}`);
        }
      }
      return full;
    },
    [firestoreStatus?.ready]
  );

  const createScheduledPost = useCallback(
    async (post: Omit<ScheduledPostItem, 'id'>): Promise<ScheduledPostItem> => {
      const id = `post_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const full: ScheduledPostItem = { ...post, id };
      setScheduledPosts((prev) =>
        [...prev, full].sort((a, b) => Date.parse(a.scheduledForIso) - Date.parse(b.scheduledForIso))
      );

      if (auth.currentUser && firestoreStatus?.ready) {
        const uid = auth.currentUser.uid;
        try {
          const payload: Record<string, unknown> = {
            userId: uid,
            title: post.title.slice(0, 180),
            caption: post.caption.slice(0, 2200),
            hashtags: post.hashtags.slice(0, 30),
            scheduledForIso: post.scheduledForIso,
            timezone: post.timezone.slice(0, 64),
            status: post.status === 'scheduled' ? 'scheduled' : 'draft',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (post.videoId) payload.videoId = post.videoId;
          if (post.contentId) payload.contentId = post.contentId;
          if (post.igUserId) payload.igUserId = post.igUserId;
          await setDoc(doc(db, 'scheduledPosts', id), payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `scheduledPosts/${id}`);
        }
      }
      return full;
    },
    [firestoreStatus?.ready]
  );

  const updateScheduledPost = useCallback(
    async (postId: string, patch: Partial<ScheduledPostItem>) => {
      setScheduledPosts((prev) =>
        prev
          .map((p) => (p.id === postId ? { ...p, ...patch } : p))
          .sort((a, b) => Date.parse(a.scheduledForIso) - Date.parse(b.scheduledForIso))
      );

      if (auth.currentUser) {
        if (firestoreStatus?.ready) {
          try {
            const updatePayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
            if (patch.scheduledForIso !== undefined) updatePayload.scheduledForIso = patch.scheduledForIso;
            if (patch.timezone !== undefined) updatePayload.timezone = patch.timezone.slice(0, 64);
            if (patch.title !== undefined) updatePayload.title = patch.title.slice(0, 180);
            if (patch.caption !== undefined) updatePayload.caption = patch.caption.slice(0, 2200);
            if (patch.hashtags !== undefined) updatePayload.hashtags = patch.hashtags.slice(0, 30);
            if (patch.status !== undefined) updatePayload.status = patch.status;
            if (patch.errorMessage !== undefined) updatePayload.errorMessage = patch.errorMessage.slice(0, 1000);
            if (patch.igMediaId !== undefined) updatePayload.igMediaId = patch.igMediaId.slice(0, 128);
            await updateDoc(doc(db, 'scheduledPosts', postId), updatePayload);
          } catch (err) {
            console.error('Failed to update scheduled post in Firestore:', err);
          }
        }

        // Also update server cron queue if rescheduled
        if (patch.scheduledForIso) {
          apiJson(`/api/publishing/jobs/${encodeURIComponent(postId)}`, {
            method: 'PATCH',
            body: { scheduledForIso: patch.scheduledForIso, timezone: patch.timezone },
          }).catch(() => {
            // Draft-only post may not exist in backend queue yet
          });
        }
      }
    },
    [firestoreStatus?.ready]
  );

  const deleteScheduledPost = useCallback(
    async (postId: string) => {
      setScheduledPosts((prev) => prev.filter((p) => p.id !== postId));
      if (auth.currentUser && firestoreStatus?.ready) {
        try {
          await deleteDoc(doc(db, 'scheduledPosts', postId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `scheduledPosts/${postId}`);
        }
      }
    },
    [firestoreStatus?.ready]
  );

  const saveCompetitor = useCallback(
    async (comp: Omit<CompetitorRecord, 'id'> & { id?: string }): Promise<CompetitorRecord> => {
      const id = comp.id || `comp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const full: CompetitorRecord = { ...comp, id };
      setCompetitors((prev) => {
        const idx = prev.findIndex((c) => c.id === id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = full;
          return copy;
        }
        return [full, ...prev];
      });

      if (auth.currentUser && firestoreStatus?.ready) {
        const uid = auth.currentUser.uid;
        try {
          const ref = doc(db, 'competitors', id);
          const basePayload: Record<string, unknown> = {
            userId: uid,
            username: comp.username.slice(0, 64),
            niche: comp.niche.slice(0, 120),
            notes: (comp.notes || '').slice(0, 1000),
            updatedAt: serverTimestamp(),
          };
          if (comp.analysis) basePayload.analysis = comp.analysis;
          if (comp.sources) basePayload.sources = comp.sources.slice(0, 20);
          if (comp.lastAnalyzedAt) basePayload.lastAnalyzedAt = comp.lastAnalyzedAt;

          if (comp.id) {
            const { userId: _u, username: _un, ...updatable } = basePayload;
            await updateDoc(ref, updatable);
          } else {
            await setDoc(ref, { ...basePayload, createdAt: serverTimestamp() });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `competitors/${id}`);
        }
      }
      return full;
    },
    [firestoreStatus?.ready]
  );

  const deleteCompetitor = useCallback(
    async (id: string) => {
      setCompetitors((prev) => prev.filter((c) => c.id !== id));
      if (auth.currentUser && firestoreStatus?.ready) {
        try {
          await deleteDoc(doc(db, 'competitors', id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `competitors/${id}`);
        }
      }
    },
    [firestoreStatus?.ready]
  );

  return (
    <WorkspaceContext.Provider
      value={{
        user,
        authReady,
        firestoreStatus,
        recheckFirestore,
        activeSection,
        setActiveSection,
        preferences,
        savePreferences,
        toggleTheme,
        signInWithGoogle,
        signOutUser,
        metaConfig,
        igAccount,
        analytics,
        algorithmReport,
        setAlgorithmReport,
        trendReports,
        saveTrendReport,
        scheduledPosts,
        createScheduledPost,
        updateScheduledPost,
        deleteScheduledPost,
        competitors,
        saveCompetitor,
        deleteCompetitor,
        publishingLogs,
        refreshInstagramState,
        syncInstagramInsights,
        disconnectInstagram,
        syncingInstagram,
        toasts,
        pushToast,
        dismissToast,
        facelessTopicDraft,
        setFacelessTopicDraft,
        openFacelessWithTopic,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
