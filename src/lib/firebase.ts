import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const ADMIN_OWNER_EMAIL = 'uryogirapstar@gmail.com';
export const ADMIN_OWNER_UID = 'jY9DlkSXGySjEMxETXsBPmZtc313';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;
export const FIREBASE_AUTH_DOMAIN = firebaseConfig.authDomain;
export const FIREBASE_OAUTH_CLIENT_ID = firebaseConfig.oAuthClientId;
export const FIREBASE_AUTH_HANDLER_URL = `https://${firebaseConfig.authDomain}/__/auth/handler`;

const app = initializeApp(firebaseConfig);

export const db = initializeFirestore(
  app,
  {
    experimentalForceLongPolling: true,
  },
  firebaseConfig.firestoreDatabaseId,
);

// Initialize Auth synchronously with multi-tier persistence + popup/redirect resolver
// to avoid setPersistence/getRedirectResult race conditions on load.
export const auth = initializeAuth(app, {
  persistence: [
    indexedDBLocalPersistence,
    browserLocalPersistence,
    browserSessionPersistence,
  ],
  popupRedirectResolver: browserPopupRedirectResolver,
});

export async function waitForAuthReady(): Promise<User | null> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  return auth.currentUser;
}

export function getResolvedUserEmail(user: User | null | undefined): string {
  if (!user) return '';
  if (typeof user.email === 'string' && user.email.trim()) {
    return user.email.trim();
  }
  const providerEmail = user.providerData?.find(
    (p) => typeof p?.email === 'string' && p.email.trim().length > 0,
  )?.email;
  return providerEmail ? providerEmail.trim() : '';
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
  login_hint: ADMIN_OWNER_EMAIL,
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const activeUser = auth.currentUser;
  const resolvedEmail = getResolvedUserEmail(activeUser);
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: activeUser?.uid ?? null,
      email: resolvedEmail || null,
      emailVerified: activeUser?.emailVerified ?? null,
      isAnonymous: activeUser?.isAnonymous ?? null,
      tenantId: activeUser?.tenantId ?? null,
      providerInfo:
        activeUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isPermissionDeniedError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'permission-denied' ||
    msg.includes('permission-denied') ||
    msg.includes('Missing or insufficient permissions')
  );
}

function tryParseFirestoreErrorInfo(rawMessage: string): FirestoreErrorInfo | null {
  const trimmed = rawMessage.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('"authInfo"')) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<FirestoreErrorInfo>;
    if (parsed && typeof parsed === 'object' && 'authInfo' in parsed) {
      return parsed as FirestoreErrorInfo;
    }
  } catch {
    // Not structured JSON
  }
  return null;
}

export function formatFirebaseErrorMessage(error: unknown): string {
  if (!error) return 'Authentication failed. Please try again.';
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error);
  const currentHost =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'studio-wale-hub.onrender.com';

  const parsedInfo = tryParseFirestoreErrorInfo(rawMessage);
  if (parsedInfo) {
    const providerEmail =
      parsedInfo.authInfo?.providerInfo?.find((p) => typeof p?.email === 'string' && p.email)?.email ||
      '';
    const activeEmail = parsedInfo.authInfo?.email || providerEmail;
    const activeUid = parsedInfo.authInfo?.userId || '';
    const isVerified = parsedInfo.authInfo?.emailVerified === true;
    const targetPath = parsedInfo.path || 'Firestore';
    if (!activeUid && !activeEmail) {
      return `Firebase session disconnected for ${targetPath}. Sign out and sign in with your Owner Google Account (${ADMIN_OWNER_EMAIL}).`;
    }
    if (
      activeUid !== ADMIN_OWNER_UID &&
      activeEmail &&
      activeEmail.toLowerCase() !== ADMIN_OWNER_EMAIL.toLowerCase()
    ) {
      return `Access denied: you are signed in as ${activeEmail}, but only ${ADMIN_OWNER_EMAIL} has Admin access. Sign out and choose ${ADMIN_OWNER_EMAIL}.`;
    }
    if (activeUid !== ADMIN_OWNER_UID && !isVerified) {
      return `Your Google account (${activeEmail || activeUid}) email is not marked verified. Please sign out and sign in again with Google.`;
    }
    const uidLabel = activeUid || 'none';
    const emailLabel = activeEmail || ADMIN_OWNER_EMAIL;
    const shortErr = parsedInfo.error ? ` (${parsedInfo.error})` : '';
    return `Firestore denied ${parsedInfo.operationType} on ${targetPath} for ${emailLabel} [uid:${uidLabel}]${shortErr}.`;
  }

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
    return `Domain "${currentHost}" is not authorized in Firebase Authentication. Add "${currentHost}" in Firebase Console → Authentication → Settings → Authorized domains, then tap Sign In with Google again.`;
  }
  if (code === 'auth/operation-not-allowed' || rawMessage.includes('auth/operation-not-allowed')) {
    return 'Google Sign-In is disabled in Firebase Console. Enable Google provider in Firebase Console → Authentication → Sign-in method.';
  }
  if (code === 'auth/popup-blocked' || rawMessage.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by your browser or iframe. Allow popups or open SW Admin in a full browser tab and try again.';
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    rawMessage.includes('auth/popup-closed-by-user')
  ) {
    return 'Google Sign-In window was closed before completing login. Please try again.';
  }
  if (
    code === 'auth/invalid-oauth-client-id' ||
    code === 'auth/invalid-credential' ||
    rawMessage.includes('redirect_uri_mismatch')
  ) {
    return `OAuth redirect URL mismatch. Ensure "${FIREBASE_AUTH_HANDLER_URL}" is listed as an Authorized redirect URI in Google Cloud Console for OAuth Client ID ${FIREBASE_OAUTH_CLIENT_ID}.`;
  }
  if (code === 'auth/network-request-failed' || rawMessage.includes('network-request-failed')) {
    return 'Network error while connecting to Google Sign-In. Check your internet connection and retry.';
  }
  if (rawMessage.includes('permission-denied') || rawMessage.includes('Missing or insufficient permissions')) {
    const activeUser = auth.currentUser;
    const email = getResolvedUserEmail(activeUser);
    if (activeUser && activeUser.uid !== ADMIN_OWNER_UID && email && email.toLowerCase() !== ADMIN_OWNER_EMAIL.toLowerCase()) {
      return `Access denied: signed in as ${email}. Only ${ADMIN_OWNER_EMAIL} can save Admin data.`;
    }
    if (activeUser) {
      return `Firestore denied write for ${email || ADMIN_OWNER_EMAIL} [uid:${activeUser.uid}]. Tap Sign Out, then sign in again with ${ADMIN_OWNER_EMAIL}.`;
    }
    return `Firebase session expired. Sign in with the Owner Google Account (${ADMIN_OWNER_EMAIL}).`;
  }
  return rawMessage || 'Google Sign-In failed. Please try again.';
}

export async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export interface AdminCloudAccessStatus {
  signedIn: boolean;
  email: string;
  uid: string;
  emailVerified: boolean;
  hasAdminClaim: boolean;
  hasAdminRoleDoc: boolean;
  isOwnerEmail: boolean;
  isOwnerUid: boolean;
  isAuthorized: boolean;
}

export function isVerifiedOwner(user: User | null): boolean {
  if (!user) return false;
  if (user.uid === ADMIN_OWNER_UID) return true;
  const email = getResolvedUserEmail(user);
  if (!user.emailVerified || !email) return false;
  return email.toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
}

async function checkAdminClaimOrRoleDoc(user: User, forceRefresh: boolean): Promise<{
  hasAdminClaim: boolean;
  hasAdminRoleDoc: boolean;
  tokenEmail: string;
  tokenEmailVerified: boolean;
}> {
  let hasAdminClaim = false;
  let tokenEmail = '';
  let tokenEmailVerified = false;
  try {
    const tokenResult = await user.getIdTokenResult(forceRefresh);
    hasAdminClaim =
      tokenResult.claims?.admin === true || tokenResult.claims?.role === 'admin';
    if (typeof tokenResult.claims?.email === 'string') {
      tokenEmail = tokenResult.claims.email;
    }
    tokenEmailVerified = tokenResult.claims?.email_verified === true;
  } catch {
    hasAdminClaim = false;
  }

  let hasAdminRoleDoc = false;
  try {
    const roleSnap = await getDoc(doc(db, 'admins', user.uid));
    hasAdminRoleDoc = roleSnap.exists() && roleSnap.data()?.role === 'admin';
  } catch {
    hasAdminRoleDoc = false;
  }

  return { hasAdminClaim, hasAdminRoleDoc, tokenEmail, tokenEmailVerified };
}

export async function verifyAdminCloudAccess(forceRefresh = false): Promise<AdminCloudAccessStatus> {
  const user = await waitForAuthReady();
  if (!user) {
    return {
      signedIn: false,
      email: '',
      uid: '',
      emailVerified: false,
      hasAdminClaim: false,
      hasAdminRoleDoc: false,
      isOwnerEmail: false,
      isOwnerUid: false,
      isAuthorized: false,
    };
  }
  const { hasAdminClaim, hasAdminRoleDoc, tokenEmail, tokenEmailVerified } =
    await checkAdminClaimOrRoleDoc(user, forceRefresh);
  const resolvedEmail = getResolvedUserEmail(user) || tokenEmail;
  const emailVerified = Boolean(user.emailVerified || tokenEmailVerified);
  const isOwnerUid = user.uid === ADMIN_OWNER_UID;
  const isOwnerEmail =
    emailVerified && resolvedEmail.toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
  const isAuthorized = hasAdminClaim || hasAdminRoleDoc || isOwnerUid || isOwnerEmail;
  return {
    signedIn: true,
    email: resolvedEmail || (isOwnerUid ? ADMIN_OWNER_EMAIL : ''),
    uid: user.uid,
    emailVerified: emailVerified || isOwnerUid,
    hasAdminClaim,
    hasAdminRoleDoc,
    isOwnerEmail,
    isOwnerUid,
    isAuthorized,
  };
}

export async function isAuthorizedAdminUser(
  user: User | null,
  forceRefresh = false,
): Promise<boolean> {
  if (!user) return false;
  if (isVerifiedOwner(user)) return true;
  const { hasAdminClaim, hasAdminRoleDoc, tokenEmail, tokenEmailVerified } =
    await checkAdminClaimOrRoleDoc(user, forceRefresh);
  const tokenIsOwner =
    tokenEmailVerified && tokenEmail.toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
  return hasAdminClaim || hasAdminRoleDoc || tokenIsOwner;
}

export async function ensureFreshOwnerToken(forceRefresh = false): Promise<User> {
  const user = await waitForAuthReady();
  if (!user) {
    throw new Error(`Sign in with your Owner Google Account (${ADMIN_OWNER_EMAIL}) to sync Firestore.`);
  }
  if (isVerifiedOwner(user)) {
    await user.getIdToken(forceRefresh);
    return user;
  }
  const { hasAdminClaim, hasAdminRoleDoc, tokenEmail, tokenEmailVerified } =
    await checkAdminClaimOrRoleDoc(user, forceRefresh);
  const tokenIsOwner =
    tokenEmailVerified && tokenEmail.toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
  if (hasAdminClaim || hasAdminRoleDoc || tokenIsOwner) {
    return user;
  }
  const resolvedEmail = getResolvedUserEmail(user) || tokenEmail;
  if (!user.emailVerified && !tokenEmailVerified) {
    throw new Error(`Your Google Account (${resolvedEmail || user.uid}) email is not verified. Sign in again with Google.`);
  }
  throw new Error(
    `Access denied: signed in as ${resolvedEmail || 'another account'} [uid:${user.uid}]. Sign out and sign in with ${ADMIN_OWNER_EMAIL}.`,
  );
}

export function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export async function consumeGoogleRedirectResult(): Promise<User | null> {
  try {
    await waitForAuthReady();
    const result = await getRedirectResult(auth);
    return result?.user ?? null;
  } catch (error) {
    throw new Error(formatFirebaseErrorMessage(error));
  }
}

export async function signInAdminWithGoogle(): Promise<User | null> {
  await waitForAuthReady();
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';

    const canFallbackToRedirect =
      !isInsideIframe() &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment');

    if (canFallbackToRedirect) {
      try {
        await signInWithRedirect(auth, googleProvider);
        return null;
      } catch (redirectError) {
        throw new Error(formatFirebaseErrorMessage(redirectError));
      }
    }

    throw new Error(formatFirebaseErrorMessage(error));
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}
