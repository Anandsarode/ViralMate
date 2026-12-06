import type { BestTimeSlotRecommendation, SyncedMediaItem } from '../types/viralmate';

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export function calculateEngagementRate(
  mediaItems: SyncedMediaItem[],
  followersCount: number
): number {
  if (!mediaItems.length) return 0;
  let totalRate = 0;
  let counted = 0;

  for (const item of mediaItems) {
    const interactions =
      (item.likeCount || 0) +
      (item.commentsCount || 0) +
      (item.saved || 0) +
      (item.shares || 0);
    const denominator = item.reach && item.reach > 0 ? item.reach : followersCount;
    if (denominator > 0) {
      totalRate += (interactions / denominator) * 100;
      counted += 1;
    }
  }

  if (counted === 0) return 0;
  return Number(Math.min(100, totalRate / counted).toFixed(2));
}

export function formatHour12(hour24: number, minute = 0): string {
  const normalizedHour = ((hour24 % 24) + 24) % 24;
  const period = normalizedHour >= 12 ? 'PM' : 'AM';
  const displayHour = normalizedHour % 12 === 0 ? 12 : normalizedHour % 12;
  const displayMin = String(Math.max(0, Math.min(59, minute))).padStart(2, '0');
  return `${displayHour}:${displayMin} ${period}`;
}

export function getLocalDayAndHour(isoTimestamp: string, timezone: string): { dayIndexMon0: number; hour24: number } {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return { dayIndexMon0: 0, hour24: 12 };
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: 'numeric',
      hour12: false,
    }).formatToParts(date);
    const weekday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const hourStr = parts.find((p) => p.type === 'hour')?.value || '12';
    const weekdayMap: Record<string, number> = {
      Mon: 0,
      Tue: 1,
      Wed: 2,
      Thu: 3,
      Fri: 4,
      Sat: 5,
      Sun: 6,
    };
    const parsedHour = Number(hourStr);
    return {
      dayIndexMon0: weekdayMap[weekday] ?? 0,
      hour24: Number.isFinite(parsedHour) ? parsedHour % 24 : 12,
    };
  } catch {
    const jsDay = date.getUTCDay();
    return {
      dayIndexMon0: jsDay === 0 ? 6 : jsDay - 1,
      hour24: date.getUTCHours(),
    };
  }
}

export interface BestTimeAnalysisSummary {
  hasSufficientData: boolean;
  recommendedDay: string | null;
  bestSlotOverall: BestTimeSlotRecommendation | null;
  weeklySchedule: BestTimeSlotRecommendation[];
  dataSourceLabel: string;
}

/**
 * Computes personalized best posting times strictly from real connected account data
 * (Meta online_followers active hours and/or synced historical Reel engagement).
 * When no real account data exists, returns hasSufficientData = false instead of fabricating recommendations.
 */
export function computeBestTimeRecommendations(
  mediaItems: SyncedMediaItem[],
  activeHours: Record<string, number>,
  timezone: string
): BestTimeAnalysisSummary {
  const activeHourEntries = Object.entries(activeHours || {})
    .map(([h, count]) => ({ hour: Number(h), count: Number(count) }))
    .filter((entry) => Number.isInteger(entry.hour) && entry.hour >= 0 && entry.hour <= 23 && entry.count > 0)
    .sort((a, b) => b.count - a.count);

  const hasActiveHours = activeHourEntries.length >= 3;
  const hasMediaHistory = mediaItems.length >= 3;

  if (!hasActiveHours && !hasMediaHistory) {
    return {
      hasSufficientData: false,
      recommendedDay: null,
      bestSlotOverall: null,
      weeklySchedule: [],
      dataSourceLabel: 'Awaiting real Instagram account sync (minimum 3 published Reels or online_followers insights)',
    };
  }

  // Bucket historical post engagement by day of week (Mon=0..Sun=6) and hour
  const dayHourScores: Array<Map<number, { scoreSum: number; count: number }>> = Array.from(
    { length: 7 },
    () => new Map()
  );
  const dayTotals = new Array<number>(7).fill(0);
  const dayCounts = new Array<number>(7).fill(0);

  for (const item of mediaItems) {
    const { dayIndexMon0, hour24 } = getLocalDayAndHour(item.timestamp, timezone);
    const weightedEngagement =
      (item.likeCount || 0) +
      (item.commentsCount || 0) * 2 +
      (item.saved || 0) * 3 +
      (item.shares || 0) * 4 +
      ((item.plays || item.reach || 0) * 0.02);

    const existing = dayHourScores[dayIndexMon0].get(hour24) || { scoreSum: 0, count: 0 };
    existing.scoreSum += weightedEngagement;
    existing.count += 1;
    dayHourScores[dayIndexMon0].set(hour24, existing);

    dayTotals[dayIndexMon0] += weightedEngagement;
    dayCounts[dayIndexMon0] += 1;
  }

  const topActiveHour = activeHourEntries[0]?.hour ?? 19;
  const secondActiveHour = activeHourEntries.find((e) => Math.abs(e.hour - topActiveHour) >= 2)?.hour ?? ((topActiveHour + 3) % 24);
  const maxActiveCount = activeHourEntries[0]?.count || 1;

  const weeklySchedule: BestTimeSlotRecommendation[] = DAY_NAMES.map((dayName, dayIndex) => {
    const dayMap = dayHourScores[dayIndex];
    const rankedHistoricalHours = Array.from(dayMap.entries())
      .map(([hour, stats]) => ({
        hour,
        avgScore: stats.scoreSum / stats.count,
        count: stats.count,
      }))
      .sort((a, b) => b.avgScore - a.avgScore);

    let primaryHour = topActiveHour;
    let secondaryHour = secondActiveHour;
    let dataBasis: BestTimeSlotRecommendation['dataBasis'] = hasActiveHours ? 'measured_insights' : 'historical_posts';
    let confidenceScore = 50;
    let reason = '';

    if (rankedHistoricalHours.length > 0 && hasActiveHours) {
      const histTop = rankedHistoricalHours[0];
      primaryHour = histTop.hour;
      secondaryHour = topActiveHour !== primaryHour ? topActiveHour : secondActiveHour;
      const activeRatio = (activeHours[String(primaryHour)] || 0) / maxActiveCount;
      confidenceScore = Math.min(95, Math.round(64 + Math.min(20, histTop.count * 6) + activeRatio * 12));
      reason = `Derived from ${histTop.count} synced ${dayName} post(s) peaking around ${formatHour12(primaryHour, 0)} and measured follower activity (${Math.round(activeRatio * 100)}% of peak online audience).`;
    } else if (rankedHistoricalHours.length > 0) {
      const histTop = rankedHistoricalHours[0];
      primaryHour = histTop.hour;
      secondaryHour = rankedHistoricalHours[1]?.hour ?? ((histTop.hour + 3) % 24);
      confidenceScore = Math.min(86, Math.round(52 + Math.min(25, histTop.count * 7)));
      dataBasis = 'historical_posts';
      reason = `Based on ${histTop.count} historical ${dayName} post(s) in ${timezone}; connect online_followers insights (100+ followers) to refine further.`;
    } else {
      primaryHour = topActiveHour;
      secondaryHour = secondActiveHour;
      confidenceScore = Math.min(84, Math.round(58 + Math.min(20, activeHourEntries.length)));
      reason = `Based on measured Meta online_followers peak activity window in ${timezone}; no historical ${dayName} posts synced yet.`;
    }

    return {
      dayIndex,
      dayName,
      primaryTimeLabel: formatHour12(primaryHour, 0),
      primaryHour24: primaryHour,
      primaryMinute: 0,
      secondaryTimeLabel: formatHour12(secondaryHour, 0),
      secondaryHour24: secondaryHour,
      secondaryMinute: 0,
      confidenceScore,
      dataBasis,
      reason,
    };
  });

  // Identify strongest overall day based on average historical engagement or highest confidence
  let bestDayIndex = 0;
  let bestDayScore = -1;
  for (let i = 0; i < 7; i++) {
    const avgHist = dayCounts[i] > 0 ? dayTotals[i] / dayCounts[i] : 0;
    const composite = avgHist + weeklySchedule[i].confidenceScore * 0.5;
    if (composite > bestDayScore) {
      bestDayScore = composite;
      bestDayIndex = i;
    }
  }

  return {
    hasSufficientData: true,
    recommendedDay: DAY_NAMES[bestDayIndex],
    bestSlotOverall: weeklySchedule[bestDayIndex],
    weeklySchedule,
    dataSourceLabel:
      hasActiveHours && hasMediaHistory
        ? `Combined Meta online_followers insights + ${mediaItems.length} synced posts (${timezone})`
        : hasActiveHours
          ? `Meta online_followers audience activity (${timezone})`
          : `Historical engagement across ${mediaItems.length} synced posts (${timezone})`,
  };
}

export interface ReelValidationInput {
  title: string;
  caption: string;
  hashtags: string[];
  fileSizeBytes?: number;
  mimeType?: string;
  durationSec?: number;
  scheduledForIso?: string;
  requireFutureSchedule?: boolean;
}

export interface ReelValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateReelSubmission(input: ReelValidationInput): ReelValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input.title.trim()) {
    errors.push('Reel title is required.');
  } else if (input.title.trim().length > 180) {
    errors.push('Reel title must be 180 characters or fewer.');
  }

  if (!input.caption.trim()) {
    errors.push('Instagram caption is required.');
  } else if (input.caption.length > 2200) {
    errors.push(`Caption exceeds Instagram's 2,200 character limit (${input.caption.length} chars).`);
  }

  const cleanTags = input.hashtags.map((h) => h.trim()).filter(Boolean);
  if (cleanTags.length > 30) {
    errors.push(`Instagram allows a maximum of 30 hashtags per post (${cleanTags.length} provided).`);
  }

  const allowedMimes = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/3gpp', 'video/mpeg'];
  if (input.mimeType && !allowedMimes.includes(input.mimeType)) {
    errors.push('Unsupported video format. Meta Reels requires MP4 or MOV (QuickTime).');
  }
  if (input.mimeType && input.mimeType !== 'video/mp4' && input.mimeType !== 'video/quicktime') {
    warnings.push('This format works for Gemini analysis, and AI Self-Enhance exports an Instagram-ready MP4 (H.264/AAC).');
  }

  if (typeof input.fileSizeBytes === 'number') {
    if (input.fileSizeBytes <= 0) {
      errors.push('Video file appears empty.');
    } else if (input.fileSizeBytes > 250 * 1024 * 1024) {
      errors.push('Video file exceeds the 250 MB upload limit.');
    }
  }

  if (typeof input.durationSec === 'number' && input.durationSec > 0) {
    if (input.durationSec < 3) {
      errors.push('Instagram Reels must be at least 3 seconds long.');
    } else if (input.durationSec > 900) {
      errors.push('Instagram Reels cannot exceed 15 minutes (900 seconds).');
    }
  }

  if (input.requireFutureSchedule) {
    if (!input.scheduledForIso) {
      errors.push('Select a scheduled date and time.');
    } else {
      const ts = Date.parse(input.scheduledForIso);
      if (!Number.isFinite(ts)) {
        errors.push('Invalid scheduled date/time format.');
      } else if (ts <= Date.now()) {
        errors.push('Scheduled publishing time must be in the future.');
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function formatDateTimeInTimezone(isoString: string, timezone: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(num);
}

export function parseHashtagString(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`))
        .filter((t) => t.length > 1 && t.length <= 60)
    )
  ).slice(0, 30);
}
