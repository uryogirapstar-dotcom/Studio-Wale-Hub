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
import { supabase } from './supabase';

export type Unsubscribe = () => void;

export const APP_VERSION_CODE = 12;
export const APP_VERSION_NAME = '1.0.11';
export const DEFAULT_CLIENT_APK_URL =
  'https://github.com/uryogirapstar-dotcom/Studio-Wale-Hub/releases/latest/download/Studio-Wale-Hub-Final-Release.apk';
export const DEFAULT_ADMIN_APK_URL =
  'https://github.com/uryogirapstar-dotcom/Studio-Wale-Hub/releases/latest/download/SW-Admin-Final-Release.apk';
export const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/uryogirapstar-dotcom/Studio-Wale-Hub/releases/latest';
export const APP_SETTINGS_COLLECTION = 'app_settings';
export const APP_SETTINGS_DOC_ID = 'main';
export const OFFERS_TABLE = 'offers';
export const DEFAULT_MERCHANT_UPI_ID = 'yogesh549408.rzp@rxairtel';
export const DEFAULT_MERCHANT_LABEL = 'Studio Wale';
export const DEFAULT_MERCHANT_QR_PATH = '/assets/aistudio/razorpay-qr-card-1798694715517_fd6aa80c.png';
export const DEFAULT_MERCHANT_UPI_URI =
  'upi://pay?cu=INR&mc=5942&mode=19&pa=yogesh549408.rzp@rxairtel&tn=Payment%20To%20Yogesh&tr=UIMhWrO96AKpKVqrv2';
export const DEFAULT_MERCHANT_EXTERNAL_QR_URL =
  `https://quickchart.io/qr?text=${encodeURIComponent(DEFAULT_MERCHANT_UPI_URI)}&size=500&margin=2`;

export function buildExternalQrUrlFromUpi(upiId: string, accountLabel = 'Studio Wale'): string {
  const cleanUpi = upiId.trim();
  if (!cleanUpi) return '';
  if (cleanUpi.toLowerCase() === DEFAULT_MERCHANT_UPI_ID) {
    return DEFAULT_MERCHANT_EXTERNAL_QR_URL;
  }
  const cleanName =
    (accountLabel || 'Studio Wale')
      .replace(/[^a-zA-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40) || 'Studio Wale';
  const uri = `upi://pay?cu=INR&pa=${encodeURIComponent(cleanUpi)}&pn=${encodeURIComponent(cleanName)}`;
  return `https://quickchart.io/qr?text=${encodeURIComponent(uri)}&size=500&margin=2`;
}

export const EMPTY_BANK_DETAILS: BankDetails = {
  accountHolderName: '',
  bankName: '',
  accountNumber: '',
  ifscCode: '',
  branchName: '',
};

export const DEFAULT_AD_SETTINGS: AdSettings = {
  enabled: true,
  activeAdNetwork: 'startio',
  provider: 'startio',
  appId: '211427072',
  startioAppId: '211427072',
  startioScriptUrl: '',
  admobAppId: '',
  admobCustomLink: '',
  bannerUnitId: '',
  interstitialUnitId: '',
  rewardedUnitId: '',
  adsterraScriptUrl: '',
};

export const DEFAULT_PAYMENT_RULES: PaymentRules = {
  minWithdrawal: 50,
  rewardCoinsPerAd: 15,
  dailyLoginCoins: 20,
  dailyAdLimit: 10,
  milestoneBonusCoins: 100,
  coinsPerInr: 100,
  minCoinsToConvert: 100,
};

export const DEFAULT_APP_CONTROL: AppControlSettings = {
  maintenanceMode: false,
  maintenanceMessage: 'App is temporarily under maintenance. We will be back shortly.',
  forceUpdateEnabled: false,
  minVersionCode: 1,
  latestVersionName: '1.0.11',
  updateUrl: DEFAULT_CLIENT_APK_URL,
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
const VALID_AD_PROVIDERS: AdProvider[] = ['adsterra', 'startio', 'admob'];
const VALID_BROADCAST_LEVELS: BroadcastNotification['level'][] = ['info', 'promo', 'alert'];
const HTTPS_URL_REGEX = /^(|https:\/\/[^\s]+)$/;
const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const ACCOUNT_NUM_REGEX = /^[0-9A-Za-z\- ]*$/;
const IFSC_REGEX = /^[0-9A-Za-z]*$/;

function clampStr(raw: unknown, maxLen: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, maxLen) : '';
}

function safeHttpsOrEmpty(raw: unknown, maxLen = 600): string {
  const s = clampStr(raw, maxLen);
  return HTTPS_URL_REGEX.test(s) ? s : '';
}

const MAX_QR_DATA_URL_LENGTH = 450000;
const QR_DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

export function sanitizeQrImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) {
    if (trimmed.length <= MAX_QR_DATA_URL_LENGTH && QR_DATA_URL_REGEX.test(trimmed)) {
      return trimmed;
    }
    return '';
  }
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/api/') ||
    trimmed.startsWith('/assets/')
  ) {
    return trimmed.slice(0, 2000);
  }
  return '';
}

export function sanitizeAdSettings(
  raw: Partial<AdSettings> | undefined | null,
  flatColumns?: {
    active_ad_network?: unknown;
    adsterra_url?: unknown;
    startio_app_id?: unknown;
    admob_unit_id?: unknown;
  },
): AdSettings {
  const preferredNetwork =
    flatColumns?.active_ad_network ?? raw?.activeAdNetwork ?? raw?.provider;
  const activeAdNetwork: AdProvider = VALID_AD_PROVIDERS.includes(preferredNetwork as AdProvider)
    ? (preferredNetwork as AdProvider)
    : 'startio';

  const startioAppId =
    clampStr(flatColumns?.startio_app_id, 160) ||
    clampStr(raw?.startioAppId, 160) ||
    (activeAdNetwork === 'startio' ? clampStr(raw?.appId, 160) : '');

  const admobAppId =
    clampStr(raw?.admobAppId, 160) ||
    (activeAdNetwork === 'admob' ? clampStr(raw?.appId, 160) : '');

  const adsterraScriptUrl =
    safeHttpsOrEmpty(flatColumns?.adsterra_url, 600) ||
    safeHttpsOrEmpty(raw?.adsterraScriptUrl, 600);

  const admobFlatUnit = clampStr(flatColumns?.admob_unit_id, 160);
  const bannerUnitId = clampStr(raw?.bannerUnitId, 160);
  const interstitialUnitId = clampStr(raw?.interstitialUnitId, 160);
  const rewardedUnitId = clampStr(raw?.rewardedUnitId, 160) || admobFlatUnit;

  const activePrimaryAppId =
    activeAdNetwork === 'startio'
      ? startioAppId
      : activeAdNetwork === 'admob'
        ? admobAppId || rewardedUnitId || bannerUnitId
        : adsterraScriptUrl;

  return {
    enabled: raw?.enabled !== false,
    activeAdNetwork,
    provider: activeAdNetwork,
    appId: activePrimaryAppId || clampStr(raw?.appId, 160),
    startioAppId,
    startioScriptUrl: safeHttpsOrEmpty(raw?.startioScriptUrl, 600),
    admobAppId,
    admobCustomLink: safeHttpsOrEmpty(raw?.admobCustomLink, 600),
    bannerUnitId,
    interstitialUnitId,
    rewardedUnitId,
    adsterraScriptUrl,
  };
}

export function sanitizePaymentRules(raw: Partial<PaymentRules> | undefined | null): PaymentRules {
  const minW = Number(raw?.minWithdrawal);
  const coins = Number(raw?.rewardCoinsPerAd);
  const dailyCoins = Number(raw?.dailyLoginCoins);
  const adLimit = Number(raw?.dailyAdLimit);
  const milestoneCoins = Number(raw?.milestoneBonusCoins);
  const coinsPerInr = Number(raw?.coinsPerInr);
  const minCoinsToConvert = Number(raw?.minCoinsToConvert);
  return {
    minWithdrawal: Number.isFinite(minW) && minW >= 0 ? Math.min(1000000, Math.round(minW * 100) / 100) : 50,
    rewardCoinsPerAd: Number.isFinite(coins) && coins >= 0 ? Math.min(100000, Math.round(coins)) : 15,
    dailyLoginCoins: Number.isFinite(dailyCoins) && dailyCoins >= 0 ? Math.min(100000, Math.round(dailyCoins)) : 20,
    dailyAdLimit: Number.isFinite(adLimit) && adLimit >= 0 ? Math.min(500, Math.round(adLimit)) : 10,
    milestoneBonusCoins:
      Number.isFinite(milestoneCoins) && milestoneCoins >= 0
        ? Math.min(1000000, Math.round(milestoneCoins))
        : 100,
    coinsPerInr:
      Number.isFinite(coinsPerInr) && coinsPerInr >= 1
        ? Math.min(1000000, Math.round(coinsPerInr))
        : 100,
    minCoinsToConvert:
      Number.isFinite(minCoinsToConvert) && minCoinsToConvert >= 1
        ? Math.min(1000000, Math.round(minCoinsToConvert))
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
    latestVersionName: clampStr(raw?.latestVersionName, 40) || APP_VERSION_NAME,
    updateUrl: safeHttpsOrEmpty(raw?.updateUrl, 500) || DEFAULT_CLIENT_APK_URL,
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
  const adSettings = sanitizeAdSettings(data.adSettings as Partial<AdSettings>);
  return {
    upiId: clampStr(data.upiId, 120),
    accountLabel: clampStr(data.accountLabel, 80) || 'STUDIO WALE HUB',
    qrImageUrl: sanitizeQrImageUrl(data.qrImageUrl),
    instructions: clampStr(data.instructions, 500),
    bankDetails: sanitizeBankDetails(data.bankDetails as Partial<BankDetails>),
    offers: sanitizeOffers(data.offers),
    serviceRates: sanitizeServiceRates(data.serviceRates),
    adSettings,
    activeAdNetwork: adSettings.activeAdNetwork,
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
const sharedListeners = new Set<SettingsListener>();
let hasSharedSnapshot = false;
let lastSharedSnapshot: AppSettingsDoc | null = null;

function mapSupabaseRowToAppSettings(
  row: Record<string, any>,
  dedicatedOffers?: OfferItem[],
): AppSettingsDoc {
  const rawAds = (row.ad_settings ?? row.adSettings ?? {}) as Partial<AdSettings>;
  const adSettings = sanitizeAdSettings(rawAds, {
    active_ad_network: row.active_ad_network,
    adsterra_url: row.adsterra_url,
    startio_app_id: row.startio_app_id,
    admob_unit_id: row.admob_unit_id,
  });

  const resolvedOffers = Array.isArray(dedicatedOffers)
    ? dedicatedOffers
    : Array.isArray(row.offers)
      ? row.offers
      : [];

  return {
    upiId: clampStr(row.upi_id ?? row.upiId ?? '', 120),
    accountLabel: clampStr(row.account_label ?? row.accountLabel ?? '', 80) || 'STUDIO WALE HUB',
    qrImageUrl: sanitizeQrImageUrl(row.qr_image_url ?? row.qrImageUrl ?? ''),
    instructions: clampStr(row.instructions ?? '', 500),
    bankDetails: sanitizeBankDetails((row.bank_details ?? row.bankDetails ?? {}) as Partial<BankDetails>),
    offers: sanitizeOffers(resolvedOffers),
    serviceRates: sanitizeServiceRates(
      Array.isArray(row.service_rates)
        ? row.service_rates
        : Array.isArray(row.serviceRates)
          ? row.serviceRates
          : [],
    ),
    adSettings,
    activeAdNetwork: adSettings.activeAdNetwork,
    paymentRules: sanitizePaymentRules((row.payment_rules ?? row.paymentRules ?? {}) as Partial<PaymentRules>),
    appControl: sanitizeAppControl((row.app_control ?? row.appControl ?? {}) as Partial<AppControlSettings>),
    supportSettings:
      row.support_settings ?? row.supportSettings
        ? sanitizeCloudSupportSettings((row.support_settings ?? row.supportSettings) as Partial<CloudSupportSettings>)
        : undefined,
    referralSettings:
      row.referral_settings ?? row.referralSettings
        ? sanitizeCloudReferralSettings((row.referral_settings ?? row.referralSettings) as Partial<CloudReferralSettings>)
        : undefined,
    broadcastNotification:
      row.broadcast_notification ?? row.broadcastNotification
        ? sanitizeBroadcastNotification(
            (row.broadcast_notification ?? row.broadcastNotification) as Partial<BroadcastNotification>,
          )
        : undefined,
    updatedAt: row.updated_at ?? row.updatedAt,
    updatedBy: typeof (row.updated_by ?? row.updatedBy) === 'string' ? (row.updated_by ?? row.updatedBy) : undefined,
  };
}

function broadcastSnapshot(snapshot: AppSettingsDoc | null): void {
  hasSharedSnapshot = true;
  lastSharedSnapshot = snapshot;
  for (const listener of sharedListeners) {
    listener.onData(lastSharedSnapshot);
  }
}

function startSharedListener(): void {
  if (sharedUnsubscribe) return;

  const refreshFromSource = () => {
    void fetchAppSettingsOnce()
      .then((snap) => {
        if (snap) {
          broadcastSnapshot(snap);
        }
      })
      .catch((err) => {
        const errObj = err instanceof Error ? err : new Error(String(err));
        for (const listener of sharedListeners) {
          if (listener.onError) listener.onError(errObj);
        }
      });
  };

  refreshFromSource();

  // Live Supabase Realtime subscription on both app_settings and offers tables
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    const channelName = `app_settings_and_offers_realtime_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: APP_SETTINGS_COLLECTION, filter: `id=eq.${APP_SETTINGS_DOC_ID}` },
        (payload) => {
          const nextRow = (payload.new || null) as Record<string, any> | null;
          if (nextRow && typeof nextRow === 'object') {
            const mapped = mapSupabaseRowToAppSettings(nextRow);
            broadcastSnapshot(mapped);
          }
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: OFFERS_TABLE },
        () => {
          refreshFromSource();
        },
      )
      .subscribe();
  } catch {
    channel = null;
  }

  const pollId =
    typeof window !== 'undefined' ? window.setInterval(refreshFromSource, 15000) : null;
  const onFocus = () => refreshFromSource();
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocus);
  }

  sharedUnsubscribe = () => {
    if (pollId !== null && typeof window !== 'undefined') {
      window.clearInterval(pollId);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onFocus);
    }
    if (channel) {
      void supabase.removeChannel(channel).catch(() => undefined);
    }
  };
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

async function fetchAppSettingsViaServerProxy(): Promise<AppSettingsDoc | null> {
  try {
    const res = await fetch('/api/app-settings', { cache: 'no-store' });
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    if (!json || typeof json !== 'object') return null;
    const normalized = normalizeAppSettingsSnapshot(json);
    hasSharedSnapshot = true;
    lastSharedSnapshot = normalized;
    return normalized;
  } catch {
    return null;
  }
}

function getTimestampMs(raw: unknown): number {
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export async function fetchAppSettingsOnce(): Promise<AppSettingsDoc | null> {
  const [supaResult, proxied] = await Promise.all([
    (async (): Promise<AppSettingsDoc | null> => {
      try {
        const [{ data, error }, { data: offerRows, error: offerErr }] = await Promise.all([
          supabase
            .from(APP_SETTINGS_COLLECTION)
            .select('*')
            .eq('id', APP_SETTINGS_DOC_ID)
            .maybeSingle(),
          supabase
            .from(OFFERS_TABLE)
            .select('*')
            .order('created_at', { ascending: true }),
        ]);

        if (!error && data) {
          const dedicatedOffers =
            !offerErr && Array.isArray(offerRows)
              ? sanitizeOffers(
                  offerRows.map((o: any) => ({
                    id: o.id,
                    title: o.title,
                    description: o.description,
                    badge: o.badge,
                    active: o.active,
                  })),
                )
              : undefined;

          return mapSupabaseRowToAppSettings(data as Record<string, any>, dedicatedOffers);
        }
        return null;
      } catch {
        return null;
      }
    })(),
    fetchAppSettingsViaServerProxy(),
  ]);

  let chosen: AppSettingsDoc | null = null;
  if (supaResult && proxied) {
    const supaMs = getTimestampMs(supaResult.updatedAt);
    const proxyMs = getTimestampMs(proxied.updatedAt);
    // Prefer whichever snapshot is newer so live updates reflect immediately even before cloud sync runs
    chosen = proxyMs > supaMs ? proxied : supaResult;
  } else {
    chosen = supaResult ?? proxied ?? lastSharedSnapshot;
  }

  if (chosen) {
    hasSharedSnapshot = true;
    lastSharedSnapshot = chosen;
  }
  return chosen;
}
