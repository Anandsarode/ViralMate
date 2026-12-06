import assert from 'node:assert/strict';
import test from 'node:test';
import { formatGeminiError } from './gemini';

test('formatGeminiError translates 429 RESOURCE_EXHAUSTED JSON into actionable plain text', () => {
  const err = new Error(
    '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}'
  );
  const formatted = formatGeminiError(err);
  assert.ok(formatted.includes('quota limit'));
  assert.ok(!formatted.includes('{"error"'));
});

test('formatGeminiError translates 503 UNAVAILABLE high-demand JSON into friendly retry guidance', () => {
  const err = new Error(
    '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
  );
  const formatted = formatGeminiError(err);
  assert.ok(formatted.includes('high demand'));
  assert.ok(!formatted.includes('{"error"'));
});

test('formatGeminiError translates 403 PERMISSION_DENIED into API key guidance', () => {
  const err = new Error(
    '{"error":{"code":403,"message":"API_KEY_INVALID","status":"PERMISSION_DENIED"}}'
  );
  const formatted = formatGeminiError(err);
  assert.ok(formatted.includes('Settings > Secrets'));
  assert.ok(!formatted.includes('{"error"'));
});
