# Security Specification — STUDIO WALE HUB (Firestore)

## 1. Data Invariants
1. **Single Public Settings Document (`app_settings/main`)**:
   - Only document ID `main` may be read publicly via `get` (no `list` queries allowed).
   - Stores non-secret public display settings: UPI ID, Account Label, QR Image URL, Instructions, Bank Transfer Details, Offers (max 20), and Service Rates (max 100).
   - Never stores passwords, API keys, guest credentials, or customer PII.
2. **Strict Admin-Only Writes**:
   - Creating or updating `app_settings/main` requires a verified Firebase Auth session (`email_verified == true`) matching either the bootstrapped owner email (`uryogirapstar@gmail.com`) or an existing `/admins/{request.auth.uid}` document.
   - Deleting `app_settings/main` is strictly forbidden from the client SDK.
   - Writing to `/admins/{adminUid}` from any client SDK is strictly forbidden.
3. **Integrity & Bounds**:
   - `updatedBy` must equal `request.auth.uid`.
   - `updatedAt` must equal `request.time` (server timestamp).
   - `qrImageUrl` must be empty, an `https://` URL, or a relative `/api/...` path (max 2,000 chars — base64 blobs are blocked).
   - `upiId` must be empty or match a valid UPI handle pattern (max 120 chars).
   - `offers` array size must be `<= 20`; `serviceRates` array size must be `<= 100`.
   - Unknown/shadow keys are rejected via `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` on update.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Write** to `app_settings/main` -> `PERMISSION_DENIED`.
2. **Non-Admin Signed-In User Write** (`attacker@gmail.com`, `email_verified: true`) -> `PERMISSION_DENIED`.
3. **Email Spoofing Attack** (`uryogirapstar@gmail.com`, `email_verified: false`) -> `PERMISSION_DENIED`.
4. **Shadow Field Injection** (`isAdmin: true` or `extraField: "hack"` added on create/update) -> `PERMISSION_DENIED`.
5. **Identity Spoofing** (`updatedBy: "other-uid"` != `request.auth.uid`) -> `PERMISSION_DENIED`.
6. **Client Timestamp Forgery** (`updatedAt: "2020-01-01T00:00:00Z"` != `request.time`) -> `PERMISSION_DENIED`.
7. **Base64 QR Blob Poisoning** (`qrImageUrl: "data:image/png;base64,..."`) -> `PERMISSION_DENIED`.
8. **XSS URI Injection** (`qrImageUrl: "javascript:alert(1)"`) -> `PERMISSION_DENIED`.
9. **Oversized String Exhaustion** (`instructions` > 500 chars or `accountLabel` > 80 chars) -> `PERMISSION_DENIED`.
10. **Unbounded Array Bomb** (`offers.size() == 25` or `serviceRates.size() == 150`) -> `PERMISSION_DENIED`.
11. **Malformed Document ID / Delete** (`app_settings/other`, `list /app_settings`, or `delete app_settings/main`) -> `PERMISSION_DENIED`.
12. **Privilege Escalation** (writing `/admins/{attackerUid}` from client) -> `PERMISSION_DENIED`.

## 3. Red Team Verification Checklist
- [x] Catch-all default-deny rule placed first inside `match /databases/{database}/documents`.
- [x] Zero `allow list` on `app_settings` and `admins`.
- [x] `isValidAppSettings()` runs on both `create` and `update`.
- [x] `email_verified == true` enforced on admin email check.
- [x] All strings have explicit `.size()` bounds.
- [x] Arrays bounded and first-element typed when non-empty.
- [x] `request.time` enforced for `updatedAt`.
- [x] No `request.resource` referenced inside `read` or `delete`.
