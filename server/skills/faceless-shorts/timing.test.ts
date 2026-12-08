import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignScriptWords,
  detectPcmSilences,
  estimateFacelessTiming,
  FACELESS_STYLES,
  groupLinesIntoSentences,
  recommendFacelessStyle,
  spreadWordsInsideTimedLines,
} from './timing';
import { parseCaptionChunks } from '../../../shared/facelessCanvasEngine';

test('all 6 Faceless Shorts styles are registered with valid metadata', () => {
  assert.equal(FACELESS_STYLES.length, 6);
  assert.deepEqual(
    FACELESS_STYLES.map((s) => s.id),
    ['deep-dive', 'night-file', 'inside-out', 'stick-story', 'paper-atlas', 'tall-tale']
  );
});

test('recommendFacelessStyle routes topics per SKILL.md rules', () => {
  assert.equal(recommendFacelessStyle('What happens if you hold your breath for 5 minutes?'), 'deep-dive');
  assert.equal(recommendFacelessStyle('The unsolved 1971 plane hijacking mystery of DB Cooper'), 'night-file');
  assert.equal(recommendFacelessStyle('What would you do if the power went out for 3 days?'), 'stick-story');
  assert.equal(recommendFacelessStyle('How one bakery burned down London in 1666'), 'paper-atlas');
  assert.equal(recommendFacelessStyle('The funny true story of a guy who used a pudding loophole'), 'tall-tale');
});

test('estimateFacelessTiming reproduces estimate.py pacing with punctuation pauses and outro', () => {
  const result = estimateFacelessTiming({
    lines: [
      { text: 'What happens if you swallow gum?', caps: 'WHAT IF *YOU | SWALLOW *GUM?' },
      { text: 'Well, it slides down your throat,', caps: 'SLIDES DOWN | YOUR *THROAT' },
      { text: 'and lands right in your stomach.', caps: 'LANDS IN | YOUR *STOMACH' },
    ],
    lead: 0.4,
    gap: 0.3,
    outro: 0.9,
  });

  assert.equal(result.lines.length, 3);
  assert.equal(result.words.length, 18);
  assert.equal(result.lines[0].start, 0.4);
  assert.ok(result.duration > result.lines[2].end);
  assert.ok(result.lines[1].start >= result.lines[0].end + 0.29);
});

test('groupLinesIntoSentences groups multi-cut sentences cleanly like voice.py', () => {
  const groups = groupLinesIntoSentences([
    { text: 'It slides down your throat,', caps: 'SLIDES *DOWN' },
    { text: 'where stomach acid gets to work on it.', caps: 'ACID *ATTACKS' },
    { text: 'But gum base refuses to dissolve.', caps: 'REFUSES TO *DISSOLVE' },
  ]);
  assert.deepEqual(groups, [[0, 1], [2]]);
});

test('alignScriptWords preserves script spelling while interpolating missed words', () => {
  const aligned = alignScriptWords(
    ['seven', 'years', 'inside', 'your', 'stomach'],
    [
      { word: '7', s: 0.1, e: 0.35 },
      { word: 'years', s: 0.4, e: 0.7 },
      { word: 'stomach', s: 1.4, e: 1.9 },
    ],
    0,
    2.0
  );
  assert.equal(aligned.length, 5);
  assert.equal(aligned[1].s, 0.4);
  assert.ok(aligned[2].s >= 0.7 && aligned[3].e <= 1.4);
  assert.equal(aligned[4].e, 1.9);
});

test('spreadWordsInsideTimedLines keeps every word inside its exact TTS window', () => {
  const scriptLines = [
    { text: 'Your heart beats faster,', caps: 'HEART *RACES' },
    { text: 'pushing oxygen to your brain.', caps: 'OXYGEN TO *BRAIN' },
  ];
  const timedLines = [
    { i: 0, text: scriptLines[0].text, start: 0.4, end: 1.8 },
    { i: 1, text: scriptLines[1].text, start: 1.9, end: 3.6 },
  ];
  const words = spreadWordsInsideTimedLines(scriptLines, timedLines);
  assert.equal(words.length, 9);
  for (const w of words) {
    const line = timedLines[w.line];
    assert.ok(w.s >= line.start - 0.001 && w.e <= line.end + 0.001);
  }
});

test('detectPcmSilences locates quiet pauses inside a PCM buffer', () => {
  const sr = 24000;
  const total = sr * 1; // 1 second
  const pcm = new Int16Array(total);
  // Loud speech 0.0-0.3s, quiet pause 0.3-0.5s, loud speech 0.5-1.0s
  for (let i = 0; i < total; i++) {
    const sec = i / sr;
    pcm[i] = sec >= 0.3 && sec <= 0.5 ? 0 : Math.round(Math.sin(i * 0.2) * 14000);
  }
  const pauses = detectPcmSilences(pcm, sr, 0.015, 0.06);
  assert.ok(pauses.length >= 1);
  assert.ok(pauses[0].start >= 0.28 && pauses[0].end <= 0.53);
});

test('parseCaptionChunks splits pipes and flags *highlighted words', () => {
  const chunks = parseCaptionChunks('WHAT IF *YOU | SWALLOW *GUM?');
  assert.equal(chunks.length, 2);
  assert.deepEqual(chunks[0].tokens, [
    { text: 'WHAT', highlight: false },
    { text: 'IF', highlight: false },
    { text: 'YOU', highlight: true },
  ]);
  assert.deepEqual(chunks[1].tokens, [
    { text: 'SWALLOW', highlight: false },
    { text: 'GUM?', highlight: true },
  ]);
});
