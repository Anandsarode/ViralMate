import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBeatSheet,
  classifyHookFormula,
  detectHumanScore,
  getHooksData,
  getProfileRubric,
  getSlopLexicon,
  humanizeText,
  lintCaption,
  rankHooks,
  rankSwipeOutliers,
  scoreHook,
} from './tools';

test('authentic Instagram agent data assets load completely', () => {
  assert.equal(getHooksData().hooks.length, 26);
  assert.equal(getProfileRubric().items.length, 12);
  assert.equal(getProfileRubric().total, 100);
  assert.ok(getSlopLexicon().words.length >= 90);
  assert.ok(getSlopLexicon().phrases.length >= 50);
  assert.ok(getSlopLexicon().invisible.length >= 15);
});

test('hook scorer separates concrete high-stakes hooks from greetings and classifies formulas', () => {
  const strong = scoreHook('$18,000 is what one missing clause cost me.');
  const weak = scoreHook('Hey guys, today I wanted to talk about content strategy');
  assert.ok(strong.overall > weak.overall + 30);
  assert.equal(strong.verdict, 'STRONG');
  assert.equal(weak.verdict, 'WEAK');
  assert.ok(weak.dealbreakers.length >= 1);

  const classified = classifyHookFormula('$18,000 is what one missing clause cost me.');
  assert.equal(classified.id, 1);
  assert.equal(classified.name, 'Cost Confession');

  const ranked = rankHooks([weak.hook, strong.hook]);
  assert.equal(ranked[0].hook, strong.hook);
});

test('beat sheet times spoken lines and flags long beats and loop-back', () => {
  const script = [
    'I lost $18,000 because of one missing clause.',
    'Section 4 says payment on delivery, not on approval.',
    'Approval is a feeling. Delivery is a date.',
    'That one clause saved me $18,000 on my next deal.',
  ].join('\n');
  const sheet = buildBeatSheet(script, 25);
  assert.equal(sheet.beats.length, 4);
  assert.equal(sheet.loopsBack, true);
  assert.ok(sheet.estimatedSec > 5 && sheet.estimatedSec < 25);
});

test('caption linter enforces 125-char feed preview and 5-hashtag cap', () => {
  const good = lintCaption(
    'I lost $18,000 on one missing clause.\n\nComment CLAUSE and I will send the exact 3 lines.\n\n#freelance #contracts #creators',
    ['clause', 'contracts']
  );
  assert.equal(good.overallPass, true);
  assert.equal(good.hashtagCount, 3);
  assert.equal(good.checks.find((c) => c.name === 'HASHTAGS')?.status, 'PASS');

  const tooManyTags = lintCaption('Check this out #a #b #c #d #e #f #g');
  assert.equal(tooManyTags.checks.find((c) => c.name === 'HASHTAGS')?.status, 'WARN');
});

test('humanizer strips invisible characters, em dashes, and AI slop and lifts human score', () => {
  const sloppy =
    'In today\'s fast-paced world\u200B, let us delve into a transformative game-changer — seamlessly unlocking your potential! It\'s not just content, it\'s a revolution.';
  const before = detectHumanScore(sloppy);
  const res = humanizeText(sloppy);
  const after = detectHumanScore(res.cleaned);

  assert.ok(res.invisibleCharsRemoved >= 1);
  assert.ok(res.typographicFixes >= 1);
  assert.ok(res.slopReplacements.length >= 3);
  assert.ok(res.flaggedStructures.length >= 1);
  assert.ok(after.overall > before.overall);
});

test('swipe ranker ranks by outlier multiple over account median rather than raw views', () => {
  const ranked = rankSwipeOutliers([
    { account: '@big', views: 400_000, accountMedianViews: 300_000, hookText: 'In this video I show my routine' },
    { account: '@small', views: 180_000, accountMedianViews: 3_000, hookText: 'Steal this 4 line follow up it took me 2 years' },
  ]);
  assert.equal(ranked[0].account, '@small');
  assert.equal(ranked[0].outlierMultiple, 60);
  assert.equal(ranked[0].tier, 'TOP_OUTLIER');
});
