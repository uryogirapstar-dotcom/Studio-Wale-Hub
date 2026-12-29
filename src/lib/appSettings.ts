import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AdProvider,
  AdSettings,
  AppControlSettings,
  AppSettingsDoc,
  BankDetails,
  BroadcastNotification,
  CloudReferralSettings,
  CloudSupportSettings,
  OfferItem,
  PaymentRules,
  PlatformCategory,
  ServiceItem,
  ServiceQuality,
} from '../types';
import {
  OperationType,
  auth,
  db,
  ensureFreshOwnerToken,
  handleFirestoreError,
  isPermissionDeniedError,
} from './firebase';

export const APP_VERSION_CODE = 4;
export const APP_SETTINGS_COLLECTION = 'app_settings';
export const APP_SETTINGS_DOC_ID = 'main';
export const APP_SETTINGS_PATH = `${APP_SETTINGS_COLLECTION}/${APP_SETTINGS_DOC_ID}`;

export const EMPTY_BANK_DETAILS: BankDetails = {
  accountHolderName: '',
  bankName: '',
  accountNumber: '',
  ifscCode: '',
  branchName: '',
};

export const DEFAULT_AD_SETTINGS: AdSettings = {
  enabled: true,
  provider: 'startio',
  appId: '211427072',
  bannerUnitId: 'swh_banner_main',
  interstitialUnitId: 'swh_interstitial_main',
  rewardedUnitId: 'swh_rewarded_main',
  adsterraScriptUrl: '',
};

export const DEFAULT_PAYMENT_RULES: PaymentRules = {
  minWithdrawal: 50,
  rewardCoinsPerAd: 15,
  dailyLoginCoins: 20,
  dailyAdLimit: 10,
  milestoneBonusCoins: 100,
};

export const DEFAULT_APP_CONTROL: AppControlSettings = {
  maintenanceMode: false,
  maintenanceMessage: 'App is temporarily under maintenance. We will be back shortly.',
  forceUpdateEnabled: false,
  minVersionCode: 1,
  latestVersionName: '1.3.0',
  updateUrl: '',
  privacyPolicyUrl: '',
  supportLink: '',
};

export const DEFAULT_BROADCAST_NOTIFICATION: BroadcastNotification = {
  id: '',
  title: '',
  message: '',
  level: 'info',
  active: false,
  createdAt: '',
};

const VALID_PLATFORMS: PlatformCategory[] = ['instagram', 'facebook', 'youtube'];
const VALID_QUALITIES: ServiceQuality[] = ['normal', 'best', 'premium'];
const VALID_AD_PROVIDERS: AdProvider[] = ['admob', 'startio', 'adsterra'];
const VALID_BROADCAST_LEVELS: BroadcastNotification['level'][] = ['info', 'promo', 'alert'];
const UPI_REGEX = /^(|[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64})$/;
const QR_URL_REGEX = /^(|https:\/\/[^\s]+|\/api\/[a-zA-Z0-9/_\-.?=&%+:]+)$/;
const HTTPS_URL_REGEX = /^(|https:\/\/[^\s]+)$/;
const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const ACCOUNT_NUM_REGEX = /^[0-9A-Za-z\- ]*$/;
const IFSC_REGEX = /^[0-9A-Za-z]*$/;

function clampStr(raw: unknown, maxLen: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, maxLen) : '';
}

function safeHttpsOrEmpty(raw: unknown, maxLen = 500): string {
  const s = clampStr(raw, maxLen);
  return HTTPS_URL_REGEX.test(s) ? s : '';
}

export function isBlockedExternalAdUrl(raw?: string): boolean {
  if (typeof raw !== 'string') return false;
  const lower = raw.trim().toLowerCase();
  if (!lower) return false;
  return lower.includes('full-measure.org') || !lower.endsWith('.js');
}

export function sanitizeAdSettings(raw: Partial<AdSettings> | undefined | null): AdSettings {
  const rawUrl = safeHttpsOrEmpty(raw?.adsterraScriptUrl, 500);
  const blockedUrl = isBlockedExternalAdUrl(rawUrl);
  const cleanUrl = blockedUrl ? '' : rawUrl;
  let provider = VALID_AD_PROVIDERS.includes(raw?.provider as AdProvider)
    ? (raw?.provider as AdProvider)
    : 'startio';
  // Prevent serving legacy external direct-link adult redirects inside Client APK
  if (provider === 'adsterra' && !cleanUrl) {
    provider = 'startio';
  }
  return {
    enabled: raw?.enabled !== false,
    provider,
    appId: clampStr(raw?.appId, 160) || '211427072',
    bannerUnitId: clampStr(raw?.bannerUnitId, 160),
    interstitialUnitId: clampStr(raw?.interstitialUnitId, 160),
    rewardedUnitId: clampStr(raw?.rewardedUnitId, 160),
    adsterraScriptUrl: cleanUrl,
  };
}

export function sanitizePaymentRules(raw: Partial<PaymentRules> | undefined | null): PaymentRules {
  const minW = Number(raw?.minWithdrawal);
  const coins = Number(raw?.rewardCoinsPerAd);
  const dailyCoins = Number(raw?.dailyLoginCoins);
  const adLimit = Number(raw?.dailyAdLimit);
  const milestoneCoins = Number(raw?.milestoneBonusCoins);
  return {
    minWithdrawal: Number.isFinite(minW) && minW >= 0 ? Math.min(1000000, Math.round(minW * 100) / 100) : 50,
    rewardCoinsPerAd: Number.isFinite(coins) && coins >= 0 ? Math.min(100000, Math.round(coins)) : 15,
    dailyLoginCoins: Number.isFinite(dailyCoins) && dailyCoins >= 0 ? Math.min(100000, Math.round(dailyCoins)) : 20,
    dailyAdLimit: Number.isFinite(adLimit) && adLimit >= 0 ? Math.min(500, Math.round(adLimit)) : 10,
    milestoneBonusCoins:
      Number.isFinite(milestoneCoins) && milestoneCoins >= 0
        ? Math.min(1000000, Math.round(milestoneCoins))
        : 100,
  };
}

export function sanitizeAppControl(raw: Partial<AppControlSettings> | undefined | null): AppControlSettings {
  const minVer = Number(raw?.minVersionCode);
  return {
    maintenanceMode: Boolean(raw?.maintenanceMode),
    maintenanceMessage:
      clampStr(raw?.maintenanceMessage, 400) ||
      DEFAULT_APP_CONTROL.maintenanceMessage,
    forceUpdateEnabled: Boolean(raw?.forceUpdateEnabled),
    minVersionCode: Number.isFinite(minVer) && minVer >= 1 ? Math.min(1000000, Math.round(minVer)) : 1,
    latestVersionName: clampStr(raw?.latestVersionName, 40) || '1.3.0',
    updateUrl: safeHttpsOrEmpty(raw?.updateUrl, 500),
    privacyPolicyUrl: safeHttpsOrEmpty(raw?.privacyPolicyUrl, 500),
    supportLink: safeHttpsOrEmpty(raw?.supportLink, 500),
  };
}

export function sanitizeCloudSupportSettings(
  raw: Partial<CloudSupportSettings> | undefined | null,
): CloudSupportSettings {
  return {
    whatsappNumber: clampStr(raw?.whatsappNumber, 40),
    telegramHandle: clampStr(raw?.telegramHandle, 60),
    email: clampStr(raw?.email, 120),
    hoursText: clampStr(raw?.hoursText, 80),
    welcomeMessage: clampStr(raw?.welcomeMessage, 400),
  };
}

export function sanitizeCloudReferralSettings(
  raw: Partial<CloudReferralSettings> | undefined | null,
): CloudReferralSettings {
  const pct = Number(raw?.commissionPercent);
  const minDep = Number(raw?.minDepositForBonus);
  return {
    enabled: raw?.enabled !== false,
    commissionPercent:
      Number.isFinite(pct) && pct >= 0 ? Math.min(50, Math.round(pct * 100) / 100) : 5,
    minDepositForBonus:
      Number.isFinite(minDep) && minDep >= 1
        ? Math.min(1000000, Math.round(minDep * 100) / 100)
        : 50,
  };
}

export function sanitizeBroadcastNotification(
  raw: Partial<BroadcastNotification> | undefined | null,
): BroadcastNotification {
  const rawId = clampStr(raw?.id, 80).replace(/[^a-zA-Z0-9_-]/g, '');
  const level = VALID_BROADCAST_LEVELS.includes(raw?.level as BroadcastNotification['level'])
    ? (raw?.level as BroadcastNotification['level'])
    : 'info';
  return {
    id: rawId,
    title: clampStr(raw?.title, 120),
    message: clampStr(raw?.message, 500),
    level,
    active: Boolean(raw?.active),
    createdAt: clampStr(raw?.createdAt, 40),
  };
}

export function sanitizeBankDetails(raw: Partial<BankDetails> | undefined | null): BankDetails {
  const accountNumber = clampStr(raw?.accountNumber, 40);
  const ifscCode = clampStr(raw?.ifscCode, 20).toUpperCase();
  return {
    accountHolderName: clampStr(raw?.accountHolderName, 100),
    bankName: clampStr(raw?.bankName, 100),
    accountNumber: ACCOUNT_NUM_REGEX.test(accountNumber)
      ? accountNumber
      : accountNumber.replace(/[^0-9A-Za-z\- ]/g, '').slice(0, 40),
    ifscCode: IFSC_REGEX.test(ifscCode)
      ? ifscCode
      : ifscCode.replace(/[^0-9A-Za-z]/g, '').slice(0, 20),
    branchName: clampStr(raw?.branchName, 100),
  };
}

export function sanitizeOffers(raw: unknown): OfferItem[] {
  if (!Array.isArray(raw)) return [];
  const out: OfferItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<OfferItem>;
    const cleanId = clampStr(obj.id, 80).replace(/[^a-zA-Z0-9_-]/g, '');
    const title = clampStr(obj.title, 100);
    if (!cleanId || !ID_REGEX.test(cleanId) || !title) continue;
    out.push({
      id: cleanId,
      title,
      description: clampStr(obj.description, 300),
      badge: clampStr(obj.badge, 40),
      active: Boolean(obj.active),
    });
    if (out.length >= 20) break;
  }
  return out;
}

export function sanitizeServiceRates(raw: unknown): ServiceItem[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const out: ServiceItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<ServiceItem>;
    const cleanId = clampStr(obj.id, 80).replace(/[^a-zA-Z0-9_-]/g, '');
    const platform = VALID_PLATFORMS.includes(obj.platform as PlatformCategory)
      ? (obj.platform as PlatformCategory)
      : 'instagram';
    const quality = VALID_QUALITIES.includes(obj.quality as ServiceQuality)
      ? (obj.quality as ServiceQuality)
      : 'normal';
    const name = clampStr(obj.name, 100);
    const rateNum = Number(obj.ratePer1000);
    const minQty = Math.max(1, Math.min(10000000, Math.round(Number(obj.minQuantity) || 1)));
    const maxQty = Math.max(minQty, Math.min(10000000, Math.round(Number(obj.maxQuantity) || minQty)));

    if (!cleanId || seen.has(cleanId) || !name || !Number.isFinite(rateNum) || rateNum <= 0) {
      continue;
    }

    seen.add(cleanId);
    out.push({
      id: cleanId,
      platform,
      quality,
      name,
      description: clampStr(obj.description, 300),
      ratePer1000: Math.min(100000, Math.round((rateNum + Number.EPSILON) * 100) / 100),
      minQuantity: minQty,
      maxQuantity: maxQty,
      active: obj.active !== false,
      deliveryNote: clampStr(obj.deliveryNote, 160) || 'Manual queue · Admin processed',
      createdAt: clampStr(obj.createdAt, 40) || now,
      updatedAt: clampStr(obj.updatedAt, 40) || now,
    });
    if (out.length >= 100) break;
  }
  return out;
}

export function normalizeAppSettingsSnapshot(data: Record<string, unknown>): AppSettingsDoc {
  return {
    upiId: clampStr(data.upiId, 120),
    accountLabel: clampStr(data.accountLabel, 80) || 'STUDIO WALE HUB',
    qrImageUrl: clampStr(data.qrImageUrl, 2000),
    instructions: clampStr(data.instructions, 500),
    bankDetails: sanitizeBankDetails(data.bankDetails as Partial<BankDetails>),
    offers: sanitizeOffers(data.offers),
    serviceRates: sanitizeServiceRates(data.serviceRates),
    adSettings: sanitizeAdSettings(data.adSettings as Partial<AdSettings>),
    paymentRules: sanitizePaymentRules(data.paymentRules as Partial<PaymentRules>),
    appControl: sanitizeAppControl(data.appControl as Partial<AppControlSettings>),
    supportSettings: data.supportSettings
      ? sanitizeCloudSupportSettings(data.supportSettings as Partial<CloudSupportSettings>)
      : undefined,
    referralSettings: data.referralSettings
      ? sanitizeCloudReferralSettings(data.referralSettings as Partial<CloudReferralSettings>)
      : undefined,
    broadcastNotification: data.broadcastNotification
      ? sanitizeBroadcastNotification(data.broadcastNotification as Partial<BroadcastNotification>)
      : undefined,
    updatedAt: data.updatedAt,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}

export function hasBankDetails(bank: BankDetails | undefined | null): boolean {
  if (!bank) return false;
  return Boolean(bank.accountNumber.trim() || bank.bankName.trim() || bank.ifscCode.trim());
}

type SettingsListener = {
  onData: (settings: AppSettingsDoc | null) => void;
  onError?: (err: Error) => void;
};

let sharedUnsubscribe: Unsubscribe | null = null;
let sharedListeners = new Set<SettingsListener>();
let hasSharedSnapshot = false;
let lastSharedSnapshot: AppSettingsDoc | null = null;

function isTransientNetworkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string }).code;
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    message.includes('client is offline') ||
    message.includes('could not reach cloud firestore')
  );
}

function startSharedListener(): void {
  if (sharedUnsubscribe) return;
  const ref = doc(db, APP_SETTINGS_COLLECTION, APP_SETTINGS_DOC_ID);
  sharedUnsubscribe = onSnapshot(
    ref,
    (snap) => {
      hasSharedSnapshot = true;
      lastSharedSnapshot = snap.exists()
        ? normalizeAppSettingsSnapshot(snap.data() as Record<string, unknown>)
        : null;
      for (const listener of sharedListeners) {
        listener.onData(lastSharedSnapshot);
      }
    },
    (error) => {
      if (!isTransientNetworkError(error)) {
        console.error('Firestore listener error:', error);
        try {
          handleFirestoreError(error, OperationType.GET, APP_SETTINGS_PATH);
        } catch {
          // Structured error already logged; keep UI alive with fallback cache
        }
      }
      const errObj = error instanceof Error ? error : new Error(String(error));
      for (const listener of sharedListeners) {
        if (listener.onError) listener.onError(errObj);
      }
    },
  );
}

export function subscribeAppSettings(
  onData: (settings: AppSettingsDoc | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const entry: SettingsListener = { onData, onError };
  sharedListeners.add(entry);

  if (hasSharedSnapshot) {
    onData(lastSharedSnapshot);
  }
  startSharedListener();

  return () => {
    sharedListeners.delete(entry);
    if (sharedListeners.size === 0 && sharedUnsubscribe) {
      sharedUnsubscribe();
      sharedUnsubscribe = null;
    }
  };
}

export async function fetchAppSettingsOnce(): Promise<AppSettingsDoc | null> {
  try {
    const ref = doc(db, APP_SETTINGS_COLLECTION, APP_SETTINGS_DOC_ID);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return normalizeAppSettingsSnapshot(snap.data() as Record<string, unknown>);
  } catch (error) {
    if (isTransientNetworkError(error)) {
      return lastSharedSnapshot;
    }
    handleFirestoreError(error, OperationType.GET, APP_SETTINGS_PATH);
  }
}

export async function saveAppSettingsToFirestore(
  input: Omit<AppSettingsDoc, 'updatedAt' | 'updatedBy'>,
): Promise<AppSettingsDoc> {
  const upiId = clampStr(input.upiId, 120);
  if (!UPI_REGEX.test(upiId)) {
    throw new Error('Invalid UPI ID format. Use a valid handle like name@ybl or leave blank.');
  }

  const accountLabel = clampStr(input.accountLabel, 80) || 'STUDIO WALE HUB';
  const qrImageUrl = clampStr(input.qrImageUrl, 2000);
  if (!QR_URL_REGEX.test(qrImageUrl)) {
    throw new Error('QR Code URL must start with https:// (base64 data URLs are not stored in Firestore).');
  }

  const adSettings = sanitizeAdSettings(input.adSettings);
  const paymentRules = sanitizePaymentRules(input.paymentRules);
  const appControl = sanitizeAppControl(input.appControl);
  const supportSettings = input.supportSettings
    ? sanitizeCloudSupportSettings(input.supportSettings)
    : undefined;
  const referralSettings = input.referralSettings
    ? sanitizeCloudReferralSettings(input.referralSettings)
    : undefined;
  const broadcastNotification = input.broadcastNotification
    ? sanitizeBroadcastNotification(input.broadcastNotification)
    : undefined;

  // Reject unsafe non-HTTPS URLs explicitly before writing to Firestore
  for (const [label, val] of [
    ['Adsterra Script URL', input.adSettings?.adsterraScriptUrl],
    ['Update URL', input.appControl?.updateUrl],
    ['Privacy Policy URL', input.appControl?.privacyPolicyUrl],
    ['Support Link', input.appControl?.supportLink],
  ] as const) {
    const trimmed = clampStr(val, 500);
    if (trimmed && !HTTPS_URL_REGEX.test(trimmed)) {
      throw new Error(`${label} must start with https://`);
    }
  }

  try {
    const user = await ensureFreshOwnerToken(false);
    const payload: Record<string, unknown> = {
      upiId,
      accountLabel,
      qrImageUrl,
      instructions: clampStr(input.instructions, 500),
      bankDetails: sanitizeBankDetails(input.bankDetails),
      offers: sanitizeOffers(input.offers),
      serviceRates: sanitizeServiceRates(input.serviceRates),
      adSettings,
      paymentRules,
      appControl,
      supportSettings: supportSettings || {
        whatsappNumber: '',
        telegramHandle: '',
        email: '',
        hoursText: '',
        welcomeMessage: '',
      },
      referralSettings: referralSettings || {
        enabled: true,
        commissionPercent: 5,
        minDepositForBonus: 50,
      },
      ...(broadcastNotification ? { broadcastNotification } : {}),
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    const ref = doc(db, APP_SETTINGS_COLLECTION, APP_SETTINGS_DOC_ID);
    try {
      await setDoc(ref, payload, { merge: false });
    } catch (firstError) {
      if (!isPermissionDeniedError(firstError)) {
        throw firstError;
      }
      // Retry once after force-refreshing the owner ID token (handles stale JWTs in APK/WebView)
      const refreshedUser = await ensureFreshOwnerToken(true);
      payload.updatedBy = refreshedUser.uid;
      try {
        await setDoc(ref, payload, { merge: false });
      } catch (secondError) {
        if (isPermissionDeniedError(secondError)) {
          const tokenResult = await refreshedUser.getIdTokenResult(false).catch(() => null);
          const tokenEmail = typeof tokenResult?.claims?.email === 'string' ? tokenResult.claims.email : 'missing';
          const tokenVerified = tokenResult?.claims?.email_verified === true;
          console.error('app_settings/main permission denied after token refresh:', {
            uid: refreshedUser.uid,
            tokenEmail,
            tokenVerified,
            keys: Object.keys(payload),
          });
        }
        throw secondError;
      }
    }
    return {
      upiId: payload.upiId as string,
      accountLabel: payload.accountLabel as string,
      qrImageUrl: payload.qrImageUrl as string,
      instructions: payload.instructions as string,
      bankDetails: payload.bankDetails as BankDetails,
      offers: payload.offers as OfferItem[],
      serviceRates: payload.serviceRates as ServiceItem[],
      adSettings,
      paymentRules,
      appControl,
      ...(supportSettings ? { supportSettings } : {}),
      ...(referralSettings ? { referralSettings } : {}),
      ...(broadcastNotification ? { broadcastNotification } : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: (payload.updatedBy as string) || auth.currentUser?.uid || user.uid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, APP_SETTINGS_PATH);
  }
}
