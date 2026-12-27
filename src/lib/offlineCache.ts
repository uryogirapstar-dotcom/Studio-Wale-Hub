import type {
  GuestAccountSummary,
  OrderRecord,
  PaymentRequestRecord,
  PaymentSettings,
  ReferralSettings,
  ReferralSummaryResponse,
  ServiceItem,
  SupportSettings,
  SupportTicketRecord,
  WalletTransaction,
} from '../types';

const OFFLINE_CACHE_KEY = 'swh_offline_snapshot_v1';

export interface OfflineSnapshot {
  updatedAt: string;
  services?: ServiceItem[];
  paymentSettings?: PaymentSettings;
  supportSettings?: SupportSettings;
  referralSettings?: ReferralSettings | null;
  guestSummary?: GuestAccountSummary | null;
  walletBalance?: number;
  orders?: OrderRecord[];
  payments?: PaymentRequestRecord[];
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
      supportSettings: current.supportSettings,
      referralSettings: current.referralSettings,
    };
    window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}
