import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEngagementRate,
  computeBestTimeRecommendations,
  formatHour12,
  parseHashtagString,
  validateReelSubmission,
} from './analyticsEngine';
import type { SyncedMediaItem } from '../types/viralmate';

test('calculateEngagementRate computes weighted rate against reach or followers', () => {
  const items: SyncedMediaItem[] = [
    {
      id: '1',
      caption: 'Reel 1',
      mediaType: 'VIDEO',
      mediaProductType: 'REELS',
      permalink: '',
      thumbnailUrl: '',
      timestamp: '2026-12-01T14:00:00Z',
      likeCount: 100,
      commentsCount: 20,
      reach: 2000,
      plays: 2500,
      saved: 30,
      shares: 10,
      avgWatchTimeMs: 9500,
    },
  ];
  // (100 + 20 + 30 + 10) / 2000 * 100 = 8.0%
  assert.equal(calculateEngagementRate(items, 5000), 8);
  assert.equal(calculateEngagementRate([], 5000), 0);
});

test('computeBestTimeRecommendations refuses to fabricate times when real data is insufficient', () => {
  const emptyResult = computeBestTimeRecommendations([], {}, 'Asia/Kolkata');
  assert.equal(emptyResult.hasSufficientData, false);
  assert.equal(emptyResult.weeklySchedule.length, 0);
  assert.equal(emptyResult.bestSlotOverall, null);
});

test('computeBestTimeRecommendations derives weekly windows from real active hours and historical posts', () => {
  const activeHours: Record<string, number> = {
    '10': 120,
    '14': 210,
    '19': 540,
    '21': 420,
  };
  const items: SyncedMediaItem[] = [
    {
      id: 'm1',
      caption: 'Mon post',
      mediaType: 'VIDEO',
      mediaProductType: 'REELS',
      permalink: '',
      thumbnailUrl: '',
      timestamp: '2026-11-30T19:00:00Z',
      likeCount: 300,
      commentsCount: 40,
      reach: 5000,
      plays: 6000,
      saved: 80,
      shares: 35,
      avgWatchTimeMs: 12000,
    },
    {
      id: 'm2',
      caption: 'Wed post',
      mediaType: 'VIDEO',
      mediaProductType: 'REELS',
      permalink: '',
      thumbnailUrl: '',
      timestamp: '2026-12-02T19:00:00Z',
      likeCount: 180,
      commentsCount: 15,
      reach: 3200,
      plays: 3900,
      saved: 40,
      shares: 12,
      avgWatchTimeMs: 8500,
    },
    {
      id: 'm3',
      caption: 'Fri post',
      mediaType: 'VIDEO',
      mediaProductType: 'REELS',
      permalink: '',
      thumbnailUrl: '',
      timestamp: '2026-12-04T20:00:00Z',
      likeCount: 250,
      commentsCount: 25,
      reach: 4100,
      plays: 4900,
      saved: 60,
      shares: 20,
      avgWatchTimeMs: 10500,
    },
  ];

  const result = computeBestTimeRecommendations(items, activeHours, 'UTC');
  assert.equal(result.hasSufficientData, true);
  assert.equal(result.weeklySchedule.length, 7);
  assert.ok(result.bestSlotOverall !== null);
  assert.ok(result.bestSlotOverall.confidenceScore >= 50 && result.bestSlotOverall.confidenceScore <= 95);
});

test('validateReelSubmission enforces Instagram caption, hashtag, duration, and schedule limits', () => {
  const valid = validateReelSubmission({
    title: 'Strong Reel Title',
    caption: 'Clear human caption',
    hashtags: ['#creator', '#reels'],
    fileSizeBytes: 12 * 1024 * 1024,
    mimeType: 'video/mp4',
    durationSec: 28,
    scheduledForIso: new Date(Date.now() + 3600_000).toISOString(),
    requireFutureSchedule: true,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.errors.length, 0);

  const invalid = validateReelSubmission({
    title: '',
    caption: 'a'.repeat(2300),
    hashtags: Array.from({ length: 35 }, (_, i) => `#tag${i}`),
    fileSizeBytes: 1024,
    mimeType: 'video/mp4',
    durationSec: 1.5,
    scheduledForIso: '2020-01-01T00:00:00Z',
    requireFutureSchedule: true,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 4);
});

test('parseHashtagString normalizes and deduplicates hashtags up to 30', () => {
  const parsed = parseHashtagString('reels, #reels creator #growth  growth');
  assert.deepEqual(parsed, ['#reels', '#creator', '#growth']);
  assert.equal(formatHour12(0, 0), '12:00 AM');
  assert.equal(formatHour12(19, 30), '7:30 PM');
});
