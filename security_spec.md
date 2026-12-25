# RAVION Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Default-Deny Baseline:** Any path not explicitly matched (`/test/connection`, unknown collections, nested subcollections) returns `PERMISSION_DENIED`.
2. **Verified Identity Mandate:** All user profile, appearance preference, settings, PII, saved place, note, conversation, automation, and media asset metadata reads and writes require an authenticated Firebase user with `request.auth.token.email_verified == true && request.auth.uid == userId` (or verified `isAdmin()`).
3. **Atomic Unique Username Claims:** `/usernames/{usernameNormalized}` forbids `list` and `update` completely. Creation requires `request.auth != null`, strict lowercase handle regex `^[a-z0-9_\-]{3,32}$`, `incoming().uid == request.auth.uid`, `incoming().email == request.auth.token.email`, `incoming().createdAt == request.time`, and `!exists(...)` so concurrent sign-ups inside a transaction cannot steal or overwrite an existing handle.
4. **Path-to-Payload Identity Integrity:** Every document under `/users/{userId}` and its subcollections MUST carry `uid == userId == request.auth.uid` (and `automationId`/`assetId`/`sessionId` matching the document path ID).
5. **Master Gate Relational Sync:** Subcollections (`/users/{userId}/private/*`, `/users/{userId}/savedPlaces/*`, `/users/{userId}/notes/*`, `/users/{userId}/conversations/*`, `/users/{userId}/conversations/{sessionId}/turns/*`, `/users/{userId}/automations/*`, `/users/{userId}/mediaAssets/*`) require the parent `/users/{userId}` profile (and parent conversation thread for turns) to exist (`exists(...)` or `existsAfter(...)` in atomic batch writes).
6. **PII Split-Collection Isolation:** Email and profile photo URLs live in `/users/{userId}/private/info` and are strictly restricted to `isVerifiedOwner(userId)` or `isAdmin()`.
7. **Temporal Integrity & Immutability:** `createdAt` must equal `request.time` on `create` and remain strictly equal to `existing().createdAt` on `update`; `updatedAt` must always equal `request.time`. `uid`, `sessionId`, `automationId`, and `assetId` are strictly immutable. Conversation turns are append-only (`allow update: if false`).
8. **Anti-Update-Gap & Action-Based Updates:** Every `create` validates exact `hasAll` + `hasOnly` keys and field boundaries; every `update` begins with `isValid[Entity]()` and restricts `incoming().diff(existing()).affectedKeys().hasOnly(...)` to explicit action allowlists (including `themeAccent` and `uiDensity` on `/users/{userId}`).
9. **Terminal State Locking:** A `SyncedNote` whose `existing().status == 'archived'` cannot be modified by non-admin clients.
10. **Total Array & Blob Guarding:** `SyncedNote.tags` is strictly bounded to `size() <= 8`, with element type/size checks (`tags.size() == 0 || (tags[0] is string && tags[0].size() >= 1 && tags[0].size() <= 32)`). `MediaAssetMetadata.externalUrl` only allows `http(s)://` URLs <= 1000 chars and forbids inline `data:` base64 blobs to prevent 1MB document exhaustion.
11. **Admin Privilege Boundary & Zero Self-Escalation:** `/admins/{adminUid}` forbids all client writes; users cannot self-assign `role`, `ravionRole`, or `isAdmin` fields on `/users/{userId}` (rejected by `hasOnly`). Bootstrapped founder email (`hraj554400@gmail.com`) requires `request.auth.token.email_verified == true`.
12. **Secure List Queries & Path Hardening:** Every `allow list` rule evaluates `resource.data.uid == request.auth.uid` (or `isAdmin()`); single-document operations validate `isValidId(...)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Adversarial Payload / Context | Expected Result |
|---|---------------|-------------|-------------------------------|-----------------|
| 1 | **Shadow Field / Role Self-Escalation** | `CREATE /users/u1` | `{ uid: "u1", displayName: "A", persona: "male", companionName: "RIVO", preferredProvider: "gemini", role: "master", isAdmin: true, createdAt: ts, updatedAt: ts }` | `PERMISSION_DENIED` (blocked by `hasOnly`) |
| 2 | **Identity Spoofing** | `CREATE /users/u1` (as `u2`) | `{ uid: "u1", ... }` | `PERMISSION_DENIED` (`uid != request.auth.uid`) |
| 3 | **Email Verification Spoof** | `GET/CREATE /users/u1` | Auth token `email: "hraj554400@gmail.com"`, `email_verified: false` | `PERMISSION_DENIED` (`email_verified == true` required) |
| 4 | **PII Blanket Read Leak** | `GET /users/u1/private/info` (as `u2`) | Verified non-owner reads PII doc | `PERMISSION_DENIED` (owner/admin only) |
| 5 | **Username Hijack / Enumeration** | `LIST /usernames` or `UPDATE /usernames/founder` or `CREATE /usernames/alice` with spoofed `uid`/`email` | Enumerating handles or hijacking another user's handle | `PERMISSION_DENIED` (`list`/`update` false; `uid`/`email` must match `request.auth`) |
| 6 | **Orphaned Subcollection Write** | `CREATE /users/u1/automations/a1` or `/users/u1/mediaAssets/m1` | Parent `/users/u1` does not exist | `PERMISSION_DENIED` (Master Gate `exists(...)`) |
| 7 | **ID Poisoning (Resource Exhaustion)** | `CREATE /users/u1/notes/<200-char-id-with-slashes>` | Path ID exceeds 128 chars or fails `^[a-zA-Z0-9_\-]+$` | `PERMISSION_DENIED` (`isValidId`) |
| 8 | **Client Timestamp Forgery** | `CREATE /users/u1/automations/a1` | `createdAt: "2020-01-01T00:00:00Z"` (not `request.time`) | `PERMISSION_DENIED` (Temporal Integrity) |
| 9 | **Immutable Turn / Field Tampering** | `UPDATE /users/u1/conversations/s1/turns/t1` or modifying `uid`/`automationId`/`assetId` | Modifying an append-only conversation turn or immutable key | `PERMISSION_DENIED` (`allow update: if false` / immutability check) |
| 10 | **Terminal State Bypass** | `UPDATE /users/u1/notes/n1` | `existing().status == "archived"`, client tries to edit `content` or reopen `status: "active"` | `PERMISSION_DENIED` (Terminal State Lock) |
| 11 | **Value Poisoning / Base64 Blob Injection** | `UPDATE /users/u1` (`themeAccent: "invalid"`) or `CREATE /users/u1/mediaAssets/m1` (`externalUrl: "data:image/png;base64,..."`) | Disallowed enum value or base64 data URI in Firestore metadata | `PERMISSION_DENIED` (`isValidUserProfile` / `isValidMediaAssetMetadata`) |
| 12 | **Unauthorized Admin Self-Promotion** | `CREATE /admins/u2` | `{ uid: "u2", grantedAt: ts }` | `PERMISSION_DENIED` (`allow write: if false`) |
