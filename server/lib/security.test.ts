import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  resolveConfinedPath,
  sanitizeInstagramUsername,
  signMediaUrlToken,
  signOAuthState,
  verifyMediaUrlToken,
  verifyOAuthState,
} from './security';

test('encryptSecret and decryptSecret round-trip and reject tampered ciphertext', () => {
  const secret = 'EAAGm0PX4ZCpsBA_real_long_lived_token_sample';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(decryptSecret(encrypted), secret);

  const tampered = encrypted.slice(0, -4) + 'AAAA';
  assert.throws(() => decryptSecret(tampered));
});

test('signOAuthState and verifyOAuthState bind uid and enforce expiry', () => {
  const state = signOAuthState('user_abc123', 60);
  const verified = verifyOAuthState(state);
  assert.ok(verified !== null);
  assert.equal(verified.uid, 'user_abc123');

  const expired = signOAuthState('user_abc123', -10);
  assert.equal(verifyOAuthState(expired), null);

  assert.equal(verifyOAuthState(`${state}x`), null);
});

test('signMediaUrlToken and verifyMediaUrlToken validate HMAC signatures', () => {
  const { exp, sig } = signMediaUrlToken('vid_12345', 300);
  assert.equal(verifyMediaUrlToken('vid_12345', exp, sig), true);
  assert.equal(verifyMediaUrlToken('vid_other', exp, sig), false);
  assert.equal(verifyMediaUrlToken('vid_12345', exp - 10000, sig), false);
});

test('resolveConfinedPath blocks directory traversal attempts', () => {
  const base = path.resolve('/tmp/viralmate_uploads');
  const safe = resolveConfinedPath(base, 'vid_123.mp4');
  assert.equal(safe, path.join(base, 'vid_123.mp4'));

  assert.throws(() => resolveConfinedPath(base, '../etc/passwd'));
  assert.throws(() => resolveConfinedPath(base, '../../secret.env'));
});

test('sanitizeInstagramUsername normalizes valid handles and rejects invalid input', () => {
  assert.equal(sanitizeInstagramUsername('@Creator.Name_1'), 'creator.name_1');
  assert.equal(sanitizeInstagramUsername('invalid handle!'), null);
  assert.equal(sanitizeInstagramUsername('../admin'), null);
});
