# Security Specification: NeuroShell Learning Console Firestore Rules

## 1. Data Invariants
1. **Verified Identity Gate**: Every read or write requires `request.auth != null` AND `request.auth.token.email_verified == true`.
2. **Workspace Isolation (Master Gate)**: Every subcollection document under `/workspaces/{workspaceId}/...` must belong to the parent workspace whose `ownerUid == request.auth.uid`.
3. **Immutable Ownership & Timestamps**: `ownerUid` and `createdAt` must equal `request.auth.uid` and `request.time` on `create`, and must remain unchanged (`incoming().ownerUid == existing().ownerUid`, `incoming().createdAt == existing().createdAt`) on `update`. `updatedAt` must equal `request.time` on both `create` and `update`.
4. **No Shadow Fields**: Every `isValid*` helper checks exact `keys().hasAll([...])` and `keys().hasOnly([...])`, and every `update` rule constrains `affectedKeys().hasOnly([...])`.
5. **Path Hardening & Bounded Sizes**: All path IDs pass `isValidId(id)` (`^[a-zA-Z0-9_-]{1,128}$`). Every string and array has strict `.size()` bounds and first-element type validation.
6. **Secret / Auth Split Collection**: Account password hashes live in `/workspaces/{workspaceId}/accountSecrets/{accountId}`, separated from public profile metadata in `/workspaces/{workspaceId}/accounts/{accountId}`.
7. **Secure List Queries**: No blanket `allow list: if isSignedIn()`. Every `allow list` explicitly checks `resource.data.ownerUid == request.auth.uid` and parent workspace ownership.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: `auth = null` attempting `get` or `create` on `/workspaces/u1/courses/c1` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoofing**: `auth = { uid: 'u1', token: { email: 'gpostolskiy@gmail.com', email_verified: false } }` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Workspace Read/List**: `auth.uid = 'attacker'` listing `/workspaces/victim/courseworks` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field Injection**: Creating a `Course` or `StudentAccount` with extra `{ isSuperAdmin: true }` -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
5. **Identity Spoofing on Create**: Creating a `CourseworkProject` in `/workspaces/u1/courseworks/cw1` with `ownerUid: 'other'` -> `PERMISSION_DENIED`.
6. **Immutable Field Tampering on Update**: Updating `CourseworkProject` and changing `ownerUid`, `studentId`, or `createdAt` -> `PERMISSION_DENIED`.
7. **Client-Forged Timestamp**: Creating or updating any doc with `createdAt` or `updatedAt != request.time` -> `PERMISSION_DENIED`.
8. **ID Poisoning Attack**: Writing to `/workspaces/u1/courses/${'x'.repeat(500)}` or `bad/id` -> `PERMISSION_DENIED` (`isValidId`).
9. **Resource Exhaustion (1MB String / Unbounded Array)**: Submitting a `Theme` with `background: "#000000" + "a".repeat(10000)` or `CourseworkProject.files` with 31 entries or non-map element `[0]` -> `PERMISSION_DENIED`.
10. **Invalid Enum / Hex Color Injection**: Creating `UserThemeSettings` with `accent: "javascript:alert(1)"` or `Course.mode: "hacker"` -> `PERMISSION_DENIED`.
11. **Terminal State Lock Bypass on Coursework**: Attempting a non-admin student field update on `courseworks` after `status == 'reviewed'` without `isAdmin()` -> `PERMISSION_DENIED` unless changing via allowed admin review or re-opening explicitly disallowed.
12. **Blanket Unscoped Query**: Listing `/workspaces/u1/accounts` without `where('ownerUid', '==', auth.uid)` -> `PERMISSION_DENIED` by query enforcer.
