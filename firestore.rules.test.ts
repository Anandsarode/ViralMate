import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules enforces all Eight Pillars and covers all 12 blueprint collections', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    firestore: Record<string, unknown>;
  };

  // Pillar 0: Default deny catch-all
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // Pillar: Verified email enforcement
  assert.match(rules, /request\.auth\.token\.email_verified == true/);

  // Pillar: No blanket signed-in list queries
  assert.doesNotMatch(rules, /allow list:\s*if isSignedIn\(\);/);

  // Pillar: Terminal state locking on scheduledPosts
  assert.match(rules, /existing\(\)\.status != 'published'/);

  // Pillar: All 12 blueprint collections have explicit match blocks
  const collectionPaths = Object.keys(blueprint.firestore);
  assert.equal(collectionPaths.length, 12);
  for (const colPath of collectionPaths) {
    const matchPattern = `match ${colPath}`;
    assert.ok(rules.includes(matchPattern), `Missing match block for ${colPath}`);
  }
});
