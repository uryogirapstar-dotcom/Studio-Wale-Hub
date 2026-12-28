# Security Specification — STUDIO WALE HUB (Firestore)

## 1. Data Invariants
1. **Single Public Settings Document (`app_settings/main`)**:
   - Only document ID `main` may be read publicly via `get` (no `list` queries allowed).
   - Stores non-secret public display settings: UPI ID, Account Label, QR Image URL, Instructions, Bank Transfer Details, Offers (max 20), Service Rates (max 100), Ad Settings, Payment Rules, App Control, Support Contact Settings, and Referral Rules.
   - Never stores passwords, API keys, private keys, guest credentials, or customer PII.
2. **Strict Owner/Admin-Only Collections**:
   - `/admin_users/{guestId}`, `/admin_orders/{orderId}`, `/admin_payments/{paymentId}`, `/admin_tickets/{ticketId}`, `/admin_referrals/{referralId}`, and `/admin_meta/snapshot` are strictly restricted to verified admin access (`isAdmin()`) for **both reads and writes**.
   - Non-admin or unauthenticated requests receive `PERMISSION_DENIED`.
   - Customer auth secrets (`keyHash`, `recoveryHash`, `profilePasswordHash`) are never stored in Firestore.
3. **Strict Admin Identity Check**:
   - `isAdmin()` requires `request.auth != null`, `request.auth.token.email_verified == true`, and either `request.auth.token.email.lower() == 'uryogirapstar@gmail.com'` or an existing `/admins/{request.auth.uid}` document.
   - Writing to `/admins/{adminUid}` from any client SDK is strictly forbidden.
4. **Integrity & Bounds**:
   - `updatedBy` must equal `request.auth.uid`.
   - `updatedAt` (settings) / `syncedAt` (admin records) / `lastSyncedAt` (meta) must equal `request.time`.
   - `qrImageUrl` must be empty, an `https://` URL, or a relative `/api/...` path (max 2,000 chars — base64 blobs are blocked).
   - `offers` array size must be `<= 20`; `serviceRates` array size must be `<= 100`.
   - Unknown/shadow keys are rejected via `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` on update.

## 2. Red Team Verification Checklist
- [x] Catch-all default-deny rule placed first inside `match /databases/{database}/documents`.
- [x] Zero `allow list` on `app_settings`, `admins`, and `admin_meta`.
- [x] Strict `isAdmin()` gate on every read/write/list/delete of `admin_users`, `admin_orders`, `admin_payments`, `admin_tickets`, `admin_referrals`, `admin_meta`.
- [x] `email_verified == true` and string type guard enforced on owner email check.
- [x] All strings have explicit `.size()` bounds and IDs match `^[a-zA-Z0-9_\-]+$`.
- [x] Immutable document IDs enforced on both `create` and `update`.
- [x] `request.time` enforced for server timestamps.
- [x] ESLint (`@firebase/eslint-plugin-security-rules`) passed with 0 errors.
