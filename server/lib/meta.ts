const META_API_VERSION = process.env.META_API_VERSION || 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${META_API_VERSION}`;

export const REQUIRED_META_SCOPES = [
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_insights',
  'pages_show_list',
  'pages_read_engagement',
  'business_management',
] as const;

export interface MetaPermissionDetail {
  scope: string;
  label: string;
  requiredFor: string;
  requiresAppReview: boolean;
}

export const META_PERMISSION_CATALOG: MetaPermissionDetail[] = [
  {
    scope: 'instagram_basic',
    label: 'Instagram Basic Profile & Media',
    requiredFor: 'Reading profile picture, username, follower counts, Reels, and posts',
    requiresAppReview: true,
  },
  {
    scope: 'instagram_manage_insights',
    label: 'Instagram Insights & Audience Activity',
    requiredFor: 'Reach, impressions, saves, shares, watch metrics, and active hours',
    requiresAppReview: true,
  },
  {
    scope: 'instagram_content_publish',
    label: 'Instagram Content Publishing',
    requiredFor: 'Publishing and automatically scheduling Reels via the Media Container API',
    requiresAppReview: true,
  },
  {
    scope: 'pages_show_list',
    label: 'Linked Facebook Pages Discovery',
    requiredFor: 'Locating the Instagram Business or Creator account linked to your Facebook Page',
    requiresAppReview: false,
  },
  {
    scope: 'pages_read_engagement',
    label: 'Page Engagement Metadata',
    requiredFor: 'Verifying page linkage and reading linked business account metadata',
    requiresAppReview: true,
  },
  {
    scope: 'business_management',
    label: 'Meta Business Portfolio Access',
    requiredFor: 'Accessing Instagram accounts managed inside Meta Business Manager',
    requiresAppReview: true,
  },
];

export function getAppBaseUrl(): string {
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl && /^https?:\/\//i.test(appUrl) && !appUrl.includes('MY_APP_URL')) {
    return appUrl;
  }
  return 'http://localhost:3000';
}

export function getMetaCallbackUrl(): string {
  return `${getAppBaseUrl()}/api/auth/instagram/callback`;
}

export function getMetaConfigStatus() {
  const appId = (process.env.META_APP_ID || '').trim();
  const appSecret = (process.env.META_APP_SECRET || '').trim();
  const configured = Boolean(appId && appSecret);
  return {
    configured,
    apiVersion: META_API_VERSION,
    hasAppId: Boolean(appId),
    hasAppSecret: Boolean(appSecret),
    callbackUrl: getMetaCallbackUrl(),
    requiredEnvVars: ['META_APP_ID', 'META_APP_SECRET'],
    optionalEnvVars: ['META_API_VERSION', 'TOKEN_ENCRYPTION_KEY'],
    requiredScopes: META_PERMISSION_CATALOG,
  };
}

export function buildInstagramOAuthUrl(state: string, redirectUri: string): string {
  const appId = (process.env.META_APP_ID || '').trim();
  if (!appId) {
    throw new Error('META_APP_ID is not configured on the server.');
  }
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    response_type: 'code',
    scope: REQUIRED_META_SCOPES.join(','),
  });
  return `https://www.facebook.com/${META_API_VERSION}/dialog/oauth?${params.toString()}`;
}

async function metaJsonFetch<T>(url: string, init?: RequestInit): Promise<{ data: T; status: number }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok || parsed.error) {
    const errObj = parsed.error as { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } | undefined;
    const msg =
      errObj?.error_user_msg ||
      errObj?.message ||
      `Meta Graph API request failed with HTTP ${res.status}`;
    const err = new Error(msg) as Error & { httpStatus?: number; metaCode?: number };
    err.httpStatus = res.status;
    err.metaCode = errObj?.code;
    throw err;
  }
  return { data: parsed as T, status: res.status };
}

export interface ConnectedMetaAccountResult {
  igUserId: string;
  pageId: string | null;
  username: string;
  name: string;
  biography: string;
  profilePictureUrl: string;
  accountType: 'BUSINESS' | 'CREATOR' | 'MEDIA_CREATOR';
  followersCount: number;
  followsCount: number;
  mediaCount: number;
  accessToken: string;
  expiresAt: number;
  grantedPermissions: string[];
  missingPermissions: string[];
}

export async function exchangeCodeAndDiscoverInstagramAccount(
  code: string,
  redirectUri: string
): Promise<ConnectedMetaAccountResult> {
  const appId = (process.env.META_APP_ID || '').trim();
  const appSecret = (process.env.META_APP_SECRET || '').trim();
  if (!appId || !appSecret) {
    throw new Error('META_APP_ID and META_APP_SECRET must be set on the server.');
  }

  // Step 1: Exchange authorization code for short-lived user access token
  const tokenParams = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code,
  });
  const shortResp = await metaJsonFetch<{ access_token: string; expires_in?: number }>(
    `${GRAPH_BASE}/oauth/access_token?${tokenParams.toString()}`
  );

  // Step 2: Exchange short-lived token for 60-day long-lived token
  let finalToken = shortResp.data.access_token;
  let expiresIn = shortResp.data.expires_in ?? 3600;
  try {
    const longParams = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortResp.data.access_token,
    });
    const longResp = await metaJsonFetch<{ access_token: string; expires_in?: number }>(
      `${GRAPH_BASE}/oauth/access_token?${longParams.toString()}`
    );
    if (longResp.data.access_token) {
      finalToken = longResp.data.access_token;
      expiresIn = longResp.data.expires_in ?? 60 * 24 * 3600;
    }
  } catch {
    // Keep short-lived token if long-lived exchange is unavailable
  }

  // Step 3: Inspect granted permissions from /me/permissions
  const grantedPermissions: string[] = [];
  try {
    const permResp = await metaJsonFetch<{ data?: Array<{ permission: string; status: string }> }>(
      `${GRAPH_BASE}/me/permissions?access_token=${encodeURIComponent(finalToken)}`
    );
    for (const p of permResp.data.data || []) {
      if (p.status === 'granted') {
        grantedPermissions.push(p.permission);
      }
    }
  } catch {
    // Permission endpoint unavailable
  }
  const missingPermissions = REQUIRED_META_SCOPES.filter((s) => !grantedPermissions.includes(s));

  // Step 4: Discover linked Instagram Business / Creator account via connected Facebook Pages
  const pagesResp = await metaJsonFetch<{
    data?: Array<{
      id: string;
      name: string;
      instagram_business_account?: { id: string };
      connected_instagram_account?: { id: string };
    }>;
  }>(
    `${GRAPH_BASE}/me/accounts?fields=id,name,instagram_business_account,connected_instagram_account&access_token=${encodeURIComponent(finalToken)}`
  );

  const pageWithIg = (pagesResp.data.data || []).find(
    (p) => p.instagram_business_account?.id || p.connected_instagram_account?.id
  );
  const igUserId =
    pageWithIg?.instagram_business_account?.id || pageWithIg?.connected_instagram_account?.id;

  if (!igUserId) {
    throw new Error(
      'No Instagram Business or Creator account linked to a Facebook Page was found for this Meta login. Convert your Instagram account to Professional and link it to a Facebook Page in Meta Business Suite.'
    );
  }

  // Step 5: Fetch real Instagram profile fields
  const profileResp = await metaJsonFetch<{
    id: string;
    username?: string;
    name?: string;
    biography?: string;
    profile_picture_url?: string;
    followers_count?: number;
    follows_count?: number;
    media_count?: number;
  }>(
    `${GRAPH_BASE}/${encodeURIComponent(igUserId)}?fields=id,username,name,biography,profile_picture_url,followers_count,follows_count,media_count&access_token=${encodeURIComponent(finalToken)}`
  );

  return {
    igUserId: profileResp.data.id,
    pageId: pageWithIg?.id || null,
    username: profileResp.data.username || igUserId,
    name: profileResp.data.name || profileResp.data.username || '',
    biography: profileResp.data.biography || '',
    profilePictureUrl: profileResp.data.profile_picture_url || '',
    accountType: pageWithIg?.instagram_business_account ? 'BUSINESS' : 'CREATOR',
    followersCount: profileResp.data.followers_count ?? 0,
    followsCount: profileResp.data.follows_count ?? 0,
    mediaCount: profileResp.data.media_count ?? 0,
    accessToken: finalToken,
    expiresAt: Date.now() + expiresIn * 1000,
    grantedPermissions,
    missingPermissions,
  };
}

export interface SyncedMediaItem {
  id: string;
  caption: string;
  mediaType: string;
  mediaProductType: string;
  permalink: string;
  thumbnailUrl: string;
  timestamp: string;
  likeCount: number;
  commentsCount: number;
  reach: number | null;
  plays: number | null;
  saved: number | null;
  shares: number | null;
  avgWatchTimeMs: number | null;
}

export interface SyncedInstagramAnalytics {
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
}

export async function syncInstagramAccountAnalytics(
  igUserId: string,
  accessToken: string
): Promise<SyncedInstagramAnalytics> {
  const profileResp = await metaJsonFetch<{
    id: string;
    username?: string;
    name?: string;
    biography?: string;
    profile_picture_url?: string;
    followers_count?: number;
    follows_count?: number;
    media_count?: number;
  }>(
    `${GRAPH_BASE}/${encodeURIComponent(igUserId)}?fields=id,username,name,biography,profile_picture_url,followers_count,follows_count,media_count&access_token=${encodeURIComponent(accessToken)}`
  );

  // Account-level insights (requires instagram_manage_insights)
  let reach = 0;
  let impressions = 0;
  let profileViews = 0;
  let insightsAvailable = false;
  let limitationNote: string | undefined;

  try {
    const insightsResp = await metaJsonFetch<{
      data?: Array<{ name: string; values?: Array<{ value: number }> }>;
    }>(
      `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/insights?metric=reach,profile_views&period=days_28&access_token=${encodeURIComponent(accessToken)}`
    );
    insightsAvailable = true;
    for (const metric of insightsResp.data.data || []) {
      const latest = metric.values?.[metric.values.length - 1]?.value ?? 0;
      if (metric.name === 'reach') reach = Number(latest) || 0;
      if (metric.name === 'profile_views') profileViews = Number(latest) || 0;
    }
    try {
      const impResp = await metaJsonFetch<{
        data?: Array<{ name: string; values?: Array<{ value: number }> }>;
      }>(
        `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/insights?metric=views&metric_type=total_value&period=days_28&access_token=${encodeURIComponent(accessToken)}`
      );
      const val = (impResp.data.data?.[0] as { total_value?: { value?: number } } | undefined)?.total_value?.value;
      impressions = Number(val) || reach;
    } catch {
      impressions = reach;
    }
  } catch (err) {
    limitationNote =
      err instanceof Error
        ? `Account-level insights unavailable (${err.message}). Ensure instagram_manage_insights is granted and account has 100+ followers.`
        : 'Account-level insights unavailable.';
  }

  // Audience active hours (online_followers — requires 100+ followers and instagram_manage_insights)
  let activeHours: Record<string, number> = {};
  let activeHoursAvailable = false;
  try {
    const onlineResp = await metaJsonFetch<{
      data?: Array<{ name: string; values?: Array<{ value: Record<string, number> }> }>;
    }>(
      `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/insights?metric=online_followers&period=lifetime&access_token=${encodeURIComponent(accessToken)}`
    );
    const val = onlineResp.data.data?.[0]?.values?.[0]?.value;
    if (val && typeof val === 'object' && Object.keys(val).length > 0) {
      activeHours = val;
      activeHoursAvailable = true;
    }
  } catch {
    activeHoursAvailable = false;
  }

  // Recent media & Reels
  const mediaResp = await metaJsonFetch<{
    data?: Array<{
      id: string;
      caption?: string;
      media_type?: string;
      media_product_type?: string;
      permalink?: string;
      thumbnail_url?: string;
      media_url?: string;
      timestamp?: string;
      like_count?: number;
      comments_count?: number;
    }>;
  }>(
    `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media?fields=id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count&limit=25&access_token=${encodeURIComponent(accessToken)}`
  );

  const rawMedia = mediaResp.data.data || [];
  const media: SyncedMediaItem[] = [];

  for (const item of rawMedia.slice(0, 15)) {
    let mReach: number | null = null;
    let mPlays: number | null = null;
    let mSaved: number | null = null;
    let mShares: number | null = null;
    let avgWatchTimeMs: number | null = null;

    if (insightsAvailable) {
      try {
        const metrics =
          item.media_product_type === 'REELS'
            ? 'reach,saved,shares,ig_reels_avg_watch_time,views'
            : 'reach,saved,shares';
        const mIns = await metaJsonFetch<{
          data?: Array<{ name: string; values?: Array<{ value: number }> }>;
        }>(
          `${GRAPH_BASE}/${encodeURIComponent(item.id)}/insights?metric=${metrics}&access_token=${encodeURIComponent(accessToken)}`
        );
        for (const row of mIns.data.data || []) {
          const v = Number(row.values?.[0]?.value ?? 0);
          if (row.name === 'reach') mReach = v;
          if (row.name === 'views' || row.name === 'plays') mPlays = v;
          if (row.name === 'saved') mSaved = v;
          if (row.name === 'shares') mShares = v;
          if (row.name === 'ig_reels_avg_watch_time') avgWatchTimeMs = v;
        }
      } catch {
        // Individual media insight unavailable
      }
    }

    media.push({
      id: item.id,
      caption: item.caption || '',
      mediaType: item.media_type || 'VIDEO',
      mediaProductType: item.media_product_type || 'REELS',
      permalink: item.permalink || '',
      thumbnailUrl: item.thumbnail_url || item.media_url || '',
      timestamp: item.timestamp || new Date().toISOString(),
      likeCount: item.like_count ?? 0,
      commentsCount: item.comments_count ?? 0,
      reach: mReach,
      plays: mPlays,
      saved: mSaved,
      shares: mShares,
      avgWatchTimeMs,
    });
  }

  return {
    profile: {
      igUserId: profileResp.data.id,
      username: profileResp.data.username || igUserId,
      name: profileResp.data.name || '',
      biography: profileResp.data.biography || '',
      profilePictureUrl: profileResp.data.profile_picture_url || '',
      followersCount: profileResp.data.followers_count ?? 0,
      followsCount: profileResp.data.follows_count ?? 0,
      mediaCount: profileResp.data.media_count ?? 0,
    },
    insights28d: {
      reach,
      impressions,
      profileViews,
      available: insightsAvailable,
      limitationNote,
    },
    activeHours,
    activeHoursAvailable,
    media,
    syncedAt: new Date().toISOString(),
  };
}

export interface PublishReelResult {
  igContainerId: string;
  igMediaId: string;
  permalink: string;
}

export async function publishReelToInstagram(
  igUserId: string,
  accessToken: string,
  videoPublicUrl: string,
  caption: string
): Promise<PublishReelResult> {
  if (!videoPublicUrl.startsWith('https://')) {
    throw new Error(
      'Meta Instagram Graph API requires a publicly reachable HTTPS video_url. Ensure APP_URL is configured to your HTTPS service URL.'
    );
  }

  // Step 1: Create REELS media container
  const createParams = new URLSearchParams({
    media_type: 'REELS',
    video_url: videoPublicUrl,
    caption: caption.slice(0, 2200),
    share_to_feed: 'true',
    access_token: accessToken,
  });

  const containerResp = await metaJsonFetch<{ id: string }>(
    `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: createParams.toString(),
    }
  );

  const igContainerId = containerResp.data.id;
  if (!igContainerId) {
    throw new Error('Meta API did not return a media container ID.');
  }

  // Step 2: Poll container processing status (up to 120 seconds)
  const deadline = Date.now() + 120_000;
  let statusCode = 'IN_PROGRESS';
  while (Date.now() < deadline) {
    const statusResp = await metaJsonFetch<{ status_code?: string; status?: string }>(
      `${GRAPH_BASE}/${encodeURIComponent(igContainerId)}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`
    );
    statusCode = statusResp.data.status_code || 'IN_PROGRESS';
    if (statusCode === 'FINISHED') {
      break;
    }
    if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
      throw new Error(`Meta media container failed processing (${statusCode}: ${statusResp.data.status || 'unknown'}).`);
    }
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }

  if (statusCode !== 'FINISHED') {
    throw new Error('Timed out waiting for Meta video container processing to complete.');
  }

  // Step 3: Publish the finished media container
  const publishParams = new URLSearchParams({
    creation_id: igContainerId,
    access_token: accessToken,
  });
  const publishResp = await metaJsonFetch<{ id: string }>(
    `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media_publish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: publishParams.toString(),
    }
  );

  const igMediaId = publishResp.data.id;
  let permalink = '';
  try {
    const linkResp = await metaJsonFetch<{ permalink?: string }>(
      `${GRAPH_BASE}/${encodeURIComponent(igMediaId)}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`
    );
    permalink = linkResp.data.permalink || '';
  } catch {
    permalink = '';
  }

  return {
    igContainerId,
    igMediaId,
    permalink,
  };
}
