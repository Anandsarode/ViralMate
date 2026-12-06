# VIRALMATE AI Firestore Security Specification

## 1. Data Invariants
1. **Strict Per-User Data Isolation**: Every document across all 12 collections belongs exclusively to a single authenticated, email-verified user (`userId == request.auth.uid` or `userId == pathParam`). No user can read, list, update, or delete another user's documents.
2. **Zero Client Secret Storage**: Instagram OAuth access tokens and Meta App Secrets are strictly prohibited in Firestore; they are stored AES-256-GCM encrypted in server-only backend storage.
3. **Immutable Ownership & Timestamps**: `userId`/`uid` and `createdAt` are immutable after creation; `createdAt` on create and `updatedAt` on update must equal `request.time`.
4. **Terminal State Locking**: Once a `scheduledPosts` document reaches `status == 'published'`, it cannot be mutated further by client writes.
5. **Strict Schema & Bounds**: Every string has explicit `.size()` bounds, every array has explicit `.size() <= MAX` bounds and first-element type validation, and every create/update enforces `keys().hasOnly(...)` / `affectedKeys().hasOnly(...)` to block shadow fields.
6. **Path ID Hardening**: All single-document operations (`get`, `create`, `update`, `delete`) validate document IDs via `isValidId()`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Cross-User Read (`users/{otherUid}`)**: Authenticated User A attempts `get` on User B's profile containing PII (`email`).
2. **Identity Spoofing on Create (`scheduledPosts`)**: User A creates a scheduled post with `userId: "user_B"`.
3. **Shadow Field Injection (`userPreferences`)**: User A updates preferences with an extra unlisted field `isAdmin: true`.
4. **Unverified Email Write (`competitors`)**: Authenticated user with `email_verified == false` attempts to create a competitor record.
5. **Blanket List Query (`scheduledPosts`)**: User A issues an unfiltered collection list query without `where('userId', '==', uid)`.
6. **Path ID Poisoning (`uploadedVideos/{maliciousId}`)**: User A attempts to create a document with a 200-character invalid ID containing spaces/symbols.
7. **Timestamp Forgery (`uploadedVideos`)**: User A creates a video document with backdated client timestamp `createdAt` instead of `serverTimestamp()`.
8. **Immutable Field Tampering (`aiContent`)**: User A attempts to change `userId` or `createdAt` during an update.
9. **Terminal State Bypass (`scheduledPosts`)**: User A attempts to mutate a post whose existing `status == 'published'` back to `'draft'`.
10. **Array Overflow / Resource Exhaustion (`aiContent`)**: User A writes 45 hashtags (exceeding max 30) into `hashtags`.
11. **Value Type Poisoning (`userPreferences`)**: User A updates `theme` to a non-enum value `"neon-hack"` or boolean `true`.
12. **Unregistered Collection Write (`secrets/meta`)**: User A attempts to write to a collection outside the 12 explicit match blocks (blocked by default-deny catch-all).
