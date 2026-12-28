import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const ADMIN_OWNER_EMAIL = 'uryogirapstar@gmail.com';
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
export const auth = getAuth(app);

// Persist Firebase Auth session across reloads and standalone APK restarts
void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Ignore persistence fallback errors in restricted private browsing modes
});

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
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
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
    const activeEmail = parsedInfo.authInfo?.email || '';
    const isVerified = parsedInfo.authInfo?.emailVerified === true;
    const targetPath = parsedInfo.path || 'Firestore';
    if (!activeEmail) {
      return `Please sign in with your Owner Google Account (${ADMIN_OWNER_EMAIL}) to access ${targetPath}.`;
    }
    if (activeEmail.toLowerCase() !== ADMIN_OWNER_EMAIL.toLowerCase()) {
      return `Access denied: you are signed in as ${activeEmail}, but only ${ADMIN_OWNER_EMAIL} has Admin access. Sign out and choose ${ADMIN_OWNER_EMAIL}.`;
    }
    if (!isVerified) {
      return `Your Google account (${activeEmail}) email is not marked verified. Please sign out and sign in again with Google.`;
    }
    const uid = parsedInfo.authInfo?.userId || 'none';
    const shortErr = parsedInfo.error ? ` (${parsedInfo.error})` : '';
    return `Firestore denied ${parsedInfo.operationType} on ${targetPath} for ${activeEmail} [uid:${uid}]${shortErr}. Tap Sign Out, then sign in again with ${ADMIN_OWNER_EMAIL}.`;
  }

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
    return `Domain "${currentHost}" is not authorized in Firebase Authentication. Add "${currentHost}" in Firebase Console → Authentication → Settings → Authorized domains, then tap Sign In with Google again.`;
  }
  if (code === 'auth/operation-not-allowed' || rawMessage.includes('auth/operation-not-allowed')) {
    return 'Google Sign-In is disabled in Firebase Console. Enable Google provider in Firebase Console → Authentication → Sign-in method.';
  }
  if (code === 'auth/popup-blocked' || rawMessage.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by your browser or APK. Allow popups for this site and try again.';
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
    const email = auth.currentUser?.email;
    if (email && email.toLowerCase() !== ADMIN_OWNER_EMAIL.toLowerCase()) {
      return `Access denied: signed in as ${email}. Only ${ADMIN_OWNER_EMAIL} can save Admin data.`;
    }
    return `Permission denied by Firestore rules. Sign out and sign in again with the verified owner account (${ADMIN_OWNER_EMAIL}).`;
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

export function isVerifiedOwner(user: User | null): boolean {
  if (!user || !user.emailVerified || !user.email) return false;
  return user.email.toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
}

export async function ensureFreshOwnerToken(forceRefresh = false): Promise<User> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error(`Sign in with your verified Owner Google Account (${ADMIN_OWNER_EMAIL}) to sync Firestore.`);
  }
  if (!user.emailVerified) {
    throw new Error(`Your Google Account (${user.email || 'unknown'}) email is not verified. Sign in again with Google.`);
  }
  if (!isVerifiedOwner(user)) {
    throw new Error(
      `Access denied: signed in as ${user.email || 'another account'}. Sign out and sign in with ${ADMIN_OWNER_EMAIL}.`,
    );
  }
  await user.getIdToken(forceRefresh);
  return user;
}

function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export async function consumeGoogleRedirectResult(): Promise<User | null> {
  try {
    const result = await getRedirectResult(auth);
    return result?.user ?? null;
  } catch (error) {
    throw new Error(formatFirebaseErrorMessage(error));
  }
}

export async function signInAdminWithGoogle(): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';

    // Never redirect inside iframes or for unauthorized domain errors; only fallback on popup blocks in standalone browsers/APKs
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
