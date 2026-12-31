import type {
  AdSettings,
  AdminOverviewResponse,
  AdminStatusResponse,
  AppControlSettings,
  BankDetails,
  BroadcastNotification,
  GuestAccountSummary,
  GuestDashboardResponse,
  GuestInitResponse,
  GuestLoginResponse,
  GuestProfileUpdatePayload,
  OfferItem,
  OrderNotificationRecord,
  OrderRecord,
  OrderStatus,
  PaymentRequestRecord,
  PaymentRules,
  PaymentSettings,
  PlatformCategory,
  ReferralSettings,
  ReferralSummaryResponse,
  ServiceItem,
  ServiceQuality,
  SupportSettings,
  SupportTicketRecord,
  TicketStatus,
  WithdrawalRequestRecord,
} from '../types';
import {
  supaApplyReferralCode,
  supaConvertCoinsToWallet,
  supaCreateCustomerOrder,
  supaCreateSupportTicket,
  supaCreateWithdrawalRequest,
  supaFetchGuestDashboard,
  supaFetchReferralSummary,
  supaFetchSupportTickets,
  supaLoginGuestWithContact,
  supaRegisterCustomerWithContact,
  supaResetCustomerPassword,
  supaSendAuthOtp,
  supaSubmitPaymentRequest,
  supaSyncGuestCoins,
  supaUpdateGuestProfile,
} from './supabaseClientOps';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase';

export interface StoredGuestCredentials {
  guestId: string;
  guestKey: string;
  recoveryCode: string;
}

const GUEST_STORAGE_KEY = 'swh_guest_credentials_v1';

export function loadStoredGuest(): StoredGuestCredentials | null {
  try {
    const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGuestCredentials>;
    if (
      typeof parsed.guestId === 'string' &&
      typeof parsed.guestKey === 'string' &&
      parsed.guestId.length > 0 &&
      parsed.guestKey.length > 0
    ) {
      if (parsed.guestId.startsWith('SWH-')) {
        window.localStorage.removeItem(GUEST_STORAGE_KEY);
        return null;
      }
      return {
        guestId: parsed.guestId,
        guestKey: parsed.guestKey,
        recoveryCode: typeof parsed.recoveryCode === 'string' ? parsed.recoveryCode : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredGuest(creds: StoredGuestCredentials): void {
  try {
    window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(creds));
  } catch {
    // Ignore storage quota errors
  }
}

export function updateStoredRecoveryCode(recoveryCode: string): void {
  const current = loadStoredGuest();
  if (!current) return;
  saveStoredGuest({ ...current, recoveryCode });
}

export function clearStoredGuest(): void {
  try {
    window.localStorage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // Ignore storage error
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function resolveApiUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  const base = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!base) {
    return path;
  }
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

function isStandaloneNoBackend(): boolean {
  if (typeof window === 'undefined') return false;
  const base = (import.meta.env.VITE_API_BASE_URL || '').trim();
  if (base) return false;
  const proto = window.location?.protocol || '';
  const host = window.location?.hostname || '';
  const port = window.location?.port || '';
  // Capacitor Android/iOS WebView loads from https://localhost (no port) or capacitor://localhost
  return (
    proto === 'capacitor:' ||
    proto === 'file:' ||
    ((host === 'localhost' || host === '127.0.0.1') && port === '')
  );
}

async function withSupabaseFallback<T>(
  apiFn: () => Promise<T>,
  supaFn: () => Promise<T>,
): Promise<T> {
  if (isStandaloneNoBackend()) {
    return supaFn();
  }
  try {
    return await apiFn();
  } catch (err) {
    const isBackendMissing =
      !(err instanceof ApiError) ||
      err.status === 503 ||
      err.status === 404 ||
      err.status === 502;
    if (isBackendMissing) {
      return supaFn();
    }
    throw err;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(resolveApiUrl(url), {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(
      response.redirected
        ? 'API server redirected to sign-in. Configure a public backend URL or use cloud sync.'
        : 'Server endpoint unavailable right now.',
      response.status === 200 ? 503 : response.status || 503,
    );
  }

  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new ApiError(payload.error || 'Request failed. Please try again.', response.status);
  }
  return payload as T;
}

function guestHeaders(creds: StoredGuestCredentials): HeadersInit {
  return {
    'X-Guest-Id': creds.guestId,
    'X-Guest-Key': creds.guestKey,
  };
}

function adminHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
  };
}

export async function fetchBootstrap(): Promise<{
  services: ServiceItem[];
  paymentSettings: PaymentSettings;
  paymentRules?: PaymentRules;
  supportSettings: SupportSettings;
  referralSettings: ReferralSettings;
  broadcastNotification?: BroadcastNotification;
  bankDetails?: Partial<BankDetails>;
  offers?: OfferItem[];
  adSettings?: Partial<AdSettings>;
  appControl?: Partial<AppControlSettings>;
  razorpayAutoPayEnabled?: boolean;
}> {
  return requestJson('/api/bootstrap');
}

export async function initGuestSession(
  existing: StoredGuestCredentials | null,
): Promise<{
  reused: boolean;
  guest: GuestInitResponse['guest'];
  guestKey?: string;
  recoveryCode?: string;
}> {
  return requestJson('/api/guest/init', {
    method: 'POST',
    headers: existing ? guestHeaders(existing) : undefined,
  });
}

export async function recoverGuestByCode(recoveryCode: string): Promise<GuestInitResponse> {
  return requestJson('/api/guest/recover', {
    method: 'POST',
    body: JSON.stringify({ recoveryCode }),
  });
}

export async function updateGuestProfile(
  creds: StoredGuestCredentials,
  payload: GuestProfileUpdatePayload,
): Promise<{ guest: GuestAccountSummary }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/guest/profile', {
        method: 'PUT',
        headers: guestHeaders(creds),
        body: JSON.stringify(payload),
      }),
    () => supaUpdateGuestProfile(creds, payload),
  );
}

export async function loginGuestWithContact(
  identifier: string,
  password: string,
): Promise<GuestLoginResponse> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/guest/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      }),
    () => supaLoginGuestWithContact(identifier, password),
  );
}

export async function registerCustomerWithContact(payload: {
  identifier: string;
  password: string;
  displayName?: string;
}): Promise<GuestLoginResponse> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    () => supaRegisterCustomerWithContact(payload),
  );
}

export async function resetCustomerPassword(payload: {
  identifier: string;
  otp: string;
  newPassword: string;
}): Promise<GuestLoginResponse> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    () => supaResetCustomerPassword(payload),
  );
}

export async function fetchAuthProviders(): Promise<{
  emailOtp: boolean;
  emailResendConfigured: boolean;
  phoneSmsConfigured: boolean;
}> {
  return withSupabaseFallback(
    () => requestJson('/api/auth/providers'),
    async () => ({ emailOtp: true, emailResendConfigured: false, phoneSmsConfigured: false }),
  );
}

export async function sendAuthOtp(payload: {
  channel: 'phone' | 'email';
  identifier: string;
}): Promise<{
  ok: boolean;
  useSupabaseAuth?: boolean;
  channel: 'phone' | 'email';
  provider: string;
  debugOtpHint?: string;
  expiresInSeconds?: number;
  resendAfterSeconds?: number;
}> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    () => supaSendAuthOtp(payload),
  );
}

export async function verifyAuthOtp(payload: {
  channel: 'phone' | 'email';
  identifier: string;
  otp: string;
  displayName?: string;
}): Promise<GuestLoginResponse> {
  return requestJson('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function exchangeSupabaseOtpSession(payload: {
  accessToken: string;
  displayName?: string;
}): Promise<GuestLoginResponse> {
  return requestJson('/api/auth/supabase-login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function rotateGuestRecoveryCode(
  creds: StoredGuestCredentials,
): Promise<{ recoveryCode: string }> {
  return requestJson('/api/guest/rotate-recovery', {
    method: 'POST',
    headers: guestHeaders(creds),
  });
}

export async function fetchSupportTickets(
  creds: StoredGuestCredentials,
): Promise<{ tickets: SupportTicketRecord[]; supportSettings: SupportSettings }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/support/tickets', {
        headers: guestHeaders(creds),
      }),
    () => supaFetchSupportTickets(creds),
  );
}

export async function createSupportTicket(
  creds: StoredGuestCredentials,
  payload: { subject: string; message: string; referenceId?: string },
): Promise<{ ticket: SupportTicketRecord }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/support/tickets', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify(payload),
      }),
    () => supaCreateSupportTicket(creds, payload),
  );
}

export async function fetchReferralSummary(
  creds: StoredGuestCredentials,
): Promise<ReferralSummaryResponse> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/referrals/me', {
        headers: guestHeaders(creds),
      }),
    () => supaFetchReferralSummary(creds),
  );
}

export async function applyReferralCode(
  creds: StoredGuestCredentials,
  referralCode: string,
): Promise<{ ok: boolean; referredByCode: string }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/referrals/apply', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify({ referralCode }),
      }),
    () => supaApplyReferralCode(creds, referralCode),
  );
}

export async function fetchGuestDashboard(
  creds: StoredGuestCredentials,
): Promise<GuestDashboardResponse> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/guest/me', {
        headers: guestHeaders(creds),
      }),
    () => supaFetchGuestDashboard(creds),
  );
}

export async function submitPaymentRequest(
  creds: StoredGuestCredentials,
  payload: { amount: number; utrReference: string; senderNote: string },
): Promise<{ payment: PaymentRequestRecord; walletBalance: number; autoApproved?: boolean }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/payments', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify(payload),
      }),
    () => supaSubmitPaymentRequest(creds, payload),
  );
}

async function invokeSupabaseEdgeFunction<T>(
  fnName: string,
  body: Record<string, unknown>,
  fallbackError: string,
): Promise<T> {
  const baseUrl = SUPABASE_URL.replace(/\/+$/, '');
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/functions/v1/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not connect to Instant Auto-Pay server. Check internet connection and try again.');
  }

  const rawText = await response.text().catch(() => '');
  let parsed: Record<string, unknown> = {};
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!response.ok) {
    const serverMsg = typeof parsed.error === 'string' ? parsed.error.trim() : '';
    if (serverMsg) {
      throw new Error(serverMsg);
    }
    const gwMsg = typeof parsed.message === 'string' ? parsed.message.trim() : '';
    const gwCode = typeof parsed.code === 'string' ? parsed.code.trim() : '';
    if (response.status === 404 || gwCode === 'NOT_FOUND' || /requested function was not found/i.test(gwMsg)) {
      throw new Error(
        `Instant Auto-Pay Edge Function (${fnName}) deploy nahi hua hai. Supabase me deploy karein.`,
      );
    }
    throw new Error(gwMsg || fallbackError);
  }

  if (typeof parsed.error === 'string' && parsed.error.trim()) {
    throw new Error(parsed.error.trim());
  }

  return parsed as T;
}

export async function createRazorpayPaymentLink(
  creds: StoredGuestCredentials,
  amount: number,
): Promise<{
  payment: PaymentRequestRecord;
  paymentLinkId: string;
  shortUrl: string;
}> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/payments/razorpay/create-link', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify({ amount }),
      }),
    async () => {
      const data = await invokeSupabaseEdgeFunction<{
        payment?: PaymentRequestRecord;
        paymentLinkId?: string;
        shortUrl?: string;
      }>(
        'create-razorpay-link',
        { guestId: creds.guestId, amount },
        'Could not create Razorpay payment link.',
      );
      if (!data.shortUrl || !data.payment || !data.paymentLinkId) {
        throw new Error('Could not create Razorpay payment link.');
      }
      return {
        payment: data.payment,
        paymentLinkId: data.paymentLinkId,
        shortUrl: data.shortUrl,
      };
    },
  );
}

export async function verifyRazorpayPaymentLink(
  creds: StoredGuestCredentials,
  payload: { paymentLinkId?: string; paymentId?: string },
): Promise<{
  ok: boolean;
  paid: boolean;
  alreadyCredited?: boolean;
  status?: string;
  payment: PaymentRequestRecord;
  walletBalance: number;
}> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/payments/razorpay/verify', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify(payload),
      }),
    async () => {
      const data = await invokeSupabaseEdgeFunction<{
        ok?: boolean;
        paid?: boolean;
        alreadyCredited?: boolean;
        status?: string;
        payment?: PaymentRequestRecord;
        walletBalance?: number;
      }>(
        'verify-razorpay-link',
        {
          guestId: creds.guestId,
          paymentLinkId: payload.paymentLinkId || '',
          paymentId: payload.paymentId || '',
        },
        'Could not verify Razorpay payment status.',
      );
      if (!data.ok || !data.payment) {
        throw new Error('Could not verify Razorpay payment status.');
      }
      return {
        ok: true,
        paid: Boolean(data.paid),
        alreadyCredited: data.alreadyCredited,
        status: data.status,
        payment: data.payment,
        walletBalance: Number(data.walletBalance) || 0,
      };
    },
  );
}

export async function createCustomerOrder(
  creds: StoredGuestCredentials,
  payload: { serviceId: string; targetLink: string; quantity: number },
): Promise<{ order: OrderRecord; walletBalance: number }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/orders', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify(payload),
      }),
    () => supaCreateCustomerOrder(creds, payload),
  );
}

export async function syncGuestCoins(
  creds: StoredGuestCredentials,
  coinBalance: number,
): Promise<{ coinBalance: number }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/guest/coins', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify({ coinBalance }),
      }),
    () => supaSyncGuestCoins(creds, coinBalance),
  );
}

export async function convertCoinsToWallet(
  creds: StoredGuestCredentials,
  coinsToConvert: number,
): Promise<{
  coinBalance: number;
  walletBalance: number;
  convertedCoins: number;
  creditedInr: number;
}> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/guest/convert-coins', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify({ coinsToConvert }),
      }),
    () => supaConvertCoinsToWallet(creds, coinsToConvert),
  );
}

export async function createWithdrawalRequest(
  creds: StoredGuestCredentials,
  payload: { amount: number; upiId: string; accountHolder: string },
): Promise<{ withdrawal: WithdrawalRequestRecord; walletBalance: number }> {
  return withSupabaseFallback(
    () =>
      requestJson('/api/withdrawals', {
        method: 'POST',
        headers: guestHeaders(creds),
        body: JSON.stringify(payload),
      }),
    () => supaCreateWithdrawalRequest(creds, payload),
  );
}

// Admin API (token held only in React memory)
export async function fetchAdminStatus(token: string | null): Promise<AdminStatusResponse> {
  return requestJson('/api/admin/status', {
    headers: token ? adminHeaders(token) : undefined,
  });
}

export async function setupAdminPassword(
  password: string,
): Promise<{ token: string; expiresAt: number }> {
  return requestJson('/api/admin/setup', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}

export async function loginAdmin(
  password: string,
): Promise<{ token: string; expiresAt: number }> {
  return requestJson('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}

export async function logoutAdmin(token: string | null): Promise<void> {
  if (!token) return;
  await requestJson('/api/admin/logout', {
    method: 'POST',
    headers: adminHeaders(token),
  }).catch(() => undefined);
}

export async function changeAdminPassword(
  token: string,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean }> {
  return requestJson('/api/admin/change-password', {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}


export async function fetchAdminOverview(token: string): Promise<AdminOverviewResponse> {
  return requestJson('/api/admin/overview', {
    headers: adminHeaders(token),
  });
}

export async function saveAdminPaymentSettings(
  token: string,
  payload: {
    upiId: string;
    accountLabel: string;
    instructions: string;
    qrImageUrl?: string;
    qrDataUrl?: string;
    removeQr?: boolean;
    bankDetails?: BankDetails;
  },
): Promise<{ paymentSettings: PaymentSettings; savedToSupabase?: boolean; warning?: string }> {
  return requestJson('/api/admin/payment-settings', {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function saveAdminAppSettings(
  token: string,
  payload: Partial<{
    upiId: string;
    accountLabel: string;
    qrImageUrl: string;
    instructions: string;
    bankDetails: BankDetails;
    offers: OfferItem[];
    serviceRates: ServiceItem[];
    adSettings: AdSettings;
    appControl: AppControlSettings;
    paymentRules: PaymentRules;
    supportSettings: Omit<SupportSettings, 'updatedAt'>;
    referralSettings: Omit<ReferralSettings, 'updatedAt'>;
    broadcastNotification: BroadcastNotification;
  }>,
): Promise<{ ok: boolean; message?: string }> {
  return requestJson('/api/admin/app-settings', {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function syncAdminServicesFromCloud(
  token: string,
  services: ServiceItem[],
): Promise<{ ok: boolean; count: number; services: ServiceItem[] }> {
  return requestJson('/api/admin/services/sync', {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify({ services }),
  });
}

export async function createAdminService(
  token: string,
  payload: {
    platform: PlatformCategory;
    quality?: ServiceQuality;
    name: string;
    description: string;
    ratePer1000: number;
    minQuantity: number;
    maxQuantity: number;
    deliveryNote: string;
    active: boolean;
  },
): Promise<{ service: ServiceItem }> {
  return requestJson('/api/admin/services', {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function updateAdminService(
  token: string,
  id: string,
  payload: Partial<{
    platform: PlatformCategory;
    quality?: ServiceQuality;
    name: string;
    description: string;
    ratePer1000: number;
    minQuantity: number;
    maxQuantity: number;
    deliveryNote: string;
    active: boolean;
  }>,
): Promise<{ service: ServiceItem }> {
  return requestJson(`/api/admin/services/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function deleteAdminService(token: string, id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/services/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: adminHeaders(token),
  });
}

export async function approveAdminPayment(
  token: string,
  id: string,
  payload: { creditAmount?: number; adminNote?: string },
): Promise<{ payment: PaymentRequestRecord; walletBalance: number }> {
  return requestJson(`/api/admin/payments/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function rejectAdminPayment(
  token: string,
  id: string,
  adminNote: string,
): Promise<{ payment: PaymentRequestRecord }> {
  return requestJson(`/api/admin/payments/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify({ adminNote }),
  });
}

export async function creditCustomerWallet(
  token: string,
  guestId: string,
  amount: number,
  reason: string,
): Promise<{ guestId: string; walletBalance: number }> {
  return requestJson(`/api/admin/customers/${encodeURIComponent(guestId)}/credit`, {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify({ amount, reason }),
  });
}

export async function updateAdminOrder(
  token: string,
  id: string,
  payload: { status?: Exclude<OrderStatus, 'refunded'>; adminNote?: string },
): Promise<{ order: OrderRecord }> {
  return requestJson(`/api/admin/orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function refundAdminOrder(
  token: string,
  id: string,
  payload: { amount?: number; reason?: string },
): Promise<{ order: OrderRecord; walletBalance: number }> {
  return requestJson(`/api/admin/orders/${encodeURIComponent(id)}/refund`, {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function saveAdminSupportSettings(
  token: string,
  payload: Omit<SupportSettings, 'updatedAt'>,
): Promise<{ supportSettings: SupportSettings }> {
  return requestJson('/api/admin/support-settings', {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function updateAdminTicket(
  token: string,
  id: string,
  payload: { status?: TicketStatus; adminReply?: string },
): Promise<{ ticket: SupportTicketRecord }> {
  return requestJson(`/api/admin/tickets/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function saveAdminReferralSettings(
  token: string,
  payload: Omit<ReferralSettings, 'updatedAt'>,
): Promise<{ referralSettings: ReferralSettings }> {
  return requestJson('/api/admin/referral-settings', {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function blockAdminCustomer(
  token: string,
  guestId: string,
  blocked: boolean,
  blockedReason = '',
): Promise<{ guestId: string; blocked: boolean; blockedReason: string }> {
  return requestJson(`/api/admin/customers/${encodeURIComponent(guestId)}/block`, {
    method: 'PATCH',
    headers: adminHeaders(token),
    body: JSON.stringify({ blocked, blockedReason }),
  });
}

export async function adjustAdminCustomer(
  token: string,
  guestId: string,
  payload: {
    target: 'wallet' | 'coins';
    action: 'add' | 'deduct';
    amount: number;
    reason: string;
  },
): Promise<{ guestId: string; walletBalance: number; coinBalance: number }> {
  return requestJson(`/api/admin/customers/${encodeURIComponent(guestId)}/adjust`, {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify(payload),
  });
}

export async function approveAdminWithdrawal(
  token: string,
  id: string,
  adminNote: string,
): Promise<{ withdrawal: WithdrawalRequestRecord }> {
  return requestJson(`/api/admin/withdrawals/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify({ adminNote }),
  });
}

export async function rejectAdminWithdrawal(
  token: string,
  id: string,
  adminNote: string,
): Promise<{ withdrawal: WithdrawalRequestRecord; walletBalance: number }> {
  return requestJson(`/api/admin/withdrawals/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    headers: adminHeaders(token),
    body: JSON.stringify({ adminNote }),
  });
}

export async function saveAdminPaymentRules(
  token: string,
  rules: PaymentRules,
): Promise<{ paymentRules: PaymentRules }> {
  return requestJson('/api/admin/payment-rules', {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(rules),
  });
}

export async function saveAdminBroadcast(
  token: string,
  broadcast: BroadcastNotification,
): Promise<{ broadcastNotification: BroadcastNotification }> {
  return requestJson('/api/admin/broadcast', {
    method: 'PUT',
    headers: adminHeaders(token),
    body: JSON.stringify(broadcast),
  });
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export async function fetchSupabaseStatus(token: string | null): Promise<{
  ok: boolean;
  connected: boolean;
  appSettings: any;
  totalUsers: number;
  totalOrders: number;
  totalPayments: number;
}> {
  return requestJson('/api/admin/supabase-status', {
    headers: token ? adminHeaders(token) : undefined,
  });
}

export async function triggerSupabaseSync(token: string): Promise<{ ok: boolean; message: string }> {
  return requestJson('/api/admin/supabase-sync', {
    method: 'POST',
    headers: adminHeaders(token),
  });
}

export async function registerDevicePushToken(payload: {
  pushToken: string;
  audience: 'admin' | 'client';
  guestCreds?: StoredGuestCredentials | null;
  adminToken?: string | null;
  platform?: string;
}): Promise<{ ok: boolean }> {
  const headers: Record<string, string> = {};
  if (payload.audience === 'admin' && payload.adminToken) {
    headers.Authorization = `Bearer ${payload.adminToken}`;
  } else if (payload.audience === 'client' && payload.guestCreds) {
    headers['X-Guest-Id'] = payload.guestCreds.guestId;
    headers['X-Guest-Key'] = payload.guestCreds.guestKey;
  }
  return requestJson('/api/push/register', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      token: payload.pushToken,
      audience: payload.audience,
      platform: payload.platform || 'android',
    }),
  });
}

export async function fetchClientNotifications(
  creds: StoredGuestCredentials,
): Promise<{ notifications: OrderNotificationRecord[] }> {
  return requestJson('/api/notifications/client', {
    headers: guestHeaders(creds),
  });
}

export async function fetchAdminNotifications(
  token: string,
): Promise<{ notifications: OrderNotificationRecord[] }> {
  return requestJson('/api/notifications/admin', {
    headers: adminHeaders(token),
  });
}
