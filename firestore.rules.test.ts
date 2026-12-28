/**
 * Dirty Dozen Security Test Matrix for STUDIO WALE HUB Firestore rules.
 * Run against the Firebase Emulator Suite when @firebase/rules-unit-testing is installed:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */

export const DIRTY_DOZEN_PAYLOADS = [
  { name: '1. Unauthenticated write', auth: null, path: 'app_settings/main', expected: 'PERMISSION_DENIED' },
  {
    name: '2. Non-admin verified user write',
    auth: { uid: 'u1', email: 'attacker@gmail.com', email_verified: true },
    path: 'app_settings/main',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Spoofed unverified admin email',
    auth: { uid: 'u2', email: 'uryogirapstar@gmail.com', email_verified: false },
    path: 'app_settings/main',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Shadow field injection',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    patch: { isAdmin: true, ghostField: 'hack' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Identity spoofing via updatedBy',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    patch: { updatedBy: 'someone-else' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Client timestamp forgery',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    patch: { updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Base64 QR blob poisoning',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    patch: { qrImageUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. JavaScript URI injection in QR URL',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    patch: { qrImageUrl: 'javascript:alert(1)' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Oversized instructions string (> 500 chars)',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    patch: { instructions: 'A'.repeat(501) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Unbounded offers array (> 20)',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    patch: { offersCount: 25 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Wrong document ID or delete attempt',
    auth: { uid: 'admin1', email: 'uryogirapstar@gmail.com', email_verified: true },
    path: 'app_settings/other',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Client self-grant into /admins',
    auth: { uid: 'u1', email: 'attacker@gmail.com', email_verified: true },
    path: 'admins/u1',
    expected: 'PERMISSION_DENIED',
  },
] as const;
