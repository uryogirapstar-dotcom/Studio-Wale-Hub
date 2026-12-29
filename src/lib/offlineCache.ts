import type {
  AdSettings,
  AppControlSettings,
  BankDetails,
  BroadcastNotification,
  GuestAccountSummary,
  OfferItem,
  OrderRecord,
  PaymentRequestRecord,
  PaymentRules,
  PaymentSettings,
  ReferralSettings,
  ReferralSummaryResponse,
  ServiceItem,
  SupportSettings,
  SupportTicketRecord,
  WalletTransaction,
  WithdrawalRequestRecord,
} from '../types';

const OFFLINE_CACHE_KEY = 'swh_offline_snapshot_v1';

export interface OfflineSnapshot {
  updatedAt: string;
  services?: ServiceItem[];
  paymentSettings?: PaymentSettings;
  bankDetails?: BankDetails;
  offers?: OfferItem[];
  supportSettings?: SupportSettings;
  referralSettings?: ReferralSettings | null;
  adSettings?: AdSettings;
  paymentRules?: PaymentRules;
  appControl?: AppControlSettings;
  broadcastNotification?: BroadcastNotification | null;
  guestSummary?: GuestAccountSummary | null;
  walletBalance?: number;
  orders?: OrderRecord[];
  payments?: PaymentRequestRecord[];
  withdrawals?: WithdrawalRequestRecord[];
  transactions?: WalletTransaction[];
  tickets?: SupportTicketRecord[];
  referralSummary?: ReferralSummaryResponse | null;
}

export function loadOfflineSnapshot(): OfflineSnapshot | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveOfflineSnapshot(patch: Partial<OfflineSnapshot>): void {
  try {
    const current = loadOfflineSnapshot() ?? { updatedAt: new Date().toISOString() };
    const next: OfflineSnapshot = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOfflineGuestSnapshot(): void {
  try {
    const current = loadOfflineSnapshot();
    if (!current) return;
    const next: OfflineSnapshot = {
      updatedAt: new Date().toISOString(),
      services: current.services,
      paymentSettings: current.paymentSettings,
      bankDetails: current.bankDetails,
      offers: current.offers,
      supportSettings: current.supportSettings,
      referralSettings: current.referralSettings,
      adSettings: current.adSettings,
      paymentRules: current.paymentRules,
      appControl: current.appControl,
      broadcastNotification: current.broadcastNotification,
    };
    window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}
