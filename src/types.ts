export type PlatformCategory = 'instagram' | 'facebook' | 'youtube';

export type ServiceQuality = 'normal' | 'best' | 'premium';

export type OrderStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'refunded';

export type PaymentStatus = 'pending' | 'approved' | 'rejected';

export interface ServiceItem {
  id: string;
  platform: PlatformCategory;
  quality?: ServiceQuality;
  name: string;
  description: string;
  ratePer1000: number;
  minQuantity: number;
  maxQuantity: number;
  active: boolean;
  deliveryNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface WalletTransaction {
  id: string;
  guestId: string;
  type: 'credit' | 'debit' | 'refund';
  amount: number;
  reason: string;
  referenceId: string | null;
  createdAt: string;
}

export interface OrderRecord {
  id: string;
  guestId: string;
  serviceId: string;
  serviceName: string;
  platform: PlatformCategory;
  serviceQuality?: ServiceQuality;
  targetLink: string;
  quantity: number;
  unitRatePer1000: number;
  totalAmount: number;
  status: OrderStatus;
  adminNote: string;
  refundedAmount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRequestRecord {
  id: string;
  guestId: string;
  amount: number;
  utrReference: string;
  senderNote: string;
  status: PaymentStatus;
  adminNote: string;
  createdAt: string;
  reviewedAt: string | null;
}

export interface PaymentSettings {
  qrImageAvailable: boolean;
  qrImageUrl: string | null;
  upiId: string;
  accountLabel: string;
  instructions: string;
  updatedAt: string;
}

export interface BankDetails {
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
}

export interface OfferItem {
  id: string;
  title: string;
  description: string;
  badge: string;
  active: boolean;
}

export type AdProvider = 'admob' | 'startio' | 'adsterra';

export interface AdSettings {
  enabled: boolean;
  provider: AdProvider;
  appId: string;
  bannerUnitId: string;
  interstitialUnitId: string;
  rewardedUnitId: string;
  adsterraScriptUrl: string;
}

export interface PaymentRules {
  minWithdrawal: number;
  rewardCoinsPerAd: number;
  dailyLoginCoins?: number;
  dailyAdLimit?: number;
  milestoneBonusCoins?: number;
}

export interface AppControlSettings {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  forceUpdateEnabled: boolean;
  minVersionCode: number;
  latestVersionName: string;
  updateUrl: string;
  privacyPolicyUrl: string;
  supportLink: string;
}

export interface CloudSupportSettings {
  whatsappNumber: string;
  telegramHandle: string;
  email: string;
  hoursText: string;
  welcomeMessage: string;
}

export interface CloudReferralSettings {
  enabled: boolean;
  commissionPercent: number;
  minDepositForBonus: number;
}

export interface AppSettingsDoc {
  upiId: string;
  accountLabel: string;
  qrImageUrl: string;
  instructions: string;
  bankDetails: BankDetails;
  offers: OfferItem[];
  serviceRates: ServiceItem[];
  adSettings?: AdSettings;
  paymentRules?: PaymentRules;
  appControl?: AppControlSettings;
  supportSettings?: CloudSupportSettings;
  referralSettings?: CloudReferralSettings;
  updatedAt?: unknown;
  updatedBy?: string;
}

export interface CloudAdminMeta {
  totalUsers: number;
  totalOrders: number;
  totalPayments: number;
  totalServices: number;
  totalTickets: number;
  totalReferrals: number;
  lastSyncedAt?: unknown;
  updatedBy?: string;
}

export interface CloudAdminSnapshotData {
  users: AdminCustomerRow[];
  orders: OrderRecord[];
  payments: PaymentRequestRecord[];
  tickets: SupportTicketRecord[];
  referrals: ReferralRecord[];
  meta: CloudAdminMeta | null;
}

export interface GuestAccountSummary {
  guestId: string;
  walletBalance: number;
  createdAt: string;
  displayName?: string;
  username?: string;
  contactEmail?: string;
  contactPhone?: string;
  contactHint?: string;
  hasProfilePassword?: boolean;
  referralCode?: string;
  referredByGuestId?: string | null;
}

export type TicketStatus = 'open' | 'replied' | 'resolved';

export interface SupportSettings {
  whatsappNumber: string;
  telegramHandle: string;
  email: string;
  hoursText: string;
  welcomeMessage: string;
  updatedAt: string;
}

export interface SupportTicketRecord {
  id: string;
  guestId: string;
  subject: string;
  message: string;
  referenceId: string;
  status: TicketStatus;
  adminReply: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralSettings {
  enabled: boolean;
  commissionPercent: number;
  minDepositForBonus: number;
  updatedAt: string;
}

export interface ReferralRecord {
  id: string;
  referrerGuestId: string;
  referredGuestId: string;
  bonusEarned: number;
  qualifyingDeposits: number;
  createdAt: string;
  lastRewardAt: string | null;
}

export interface ReferralSummaryResponse {
  settings: ReferralSettings;
  referralCode: string;
  referredByCode: string | null;
  stats: {
    totalInvited: number;
    totalEarned: number;
  };
  referrals: ReferralRecord[];
}

export interface GuestProfileUpdatePayload {
  displayName?: string;
  email?: string;
  phone?: string;
  password?: string;
}

export interface GuestLoginResponse {
  guest: GuestAccountSummary;
  guestKey: string;
}

export interface GuestInitResponse {
  guest: GuestAccountSummary;
  guestKey: string;
  recoveryCode: string;
}

export interface GuestDashboardResponse {
  guest: GuestAccountSummary;
  orders: OrderRecord[];
  payments: PaymentRequestRecord[];
  transactions: WalletTransaction[];
}

export interface AdminStatusResponse {
  configured: boolean;
  envManaged: boolean;
  authenticated: boolean;
}

export interface AdminCustomerRow {
  guestId: string;
  displayName?: string;
  username?: string;
  contactEmail?: string;
  contactPhone?: string;
  hasProfilePassword?: boolean;
  walletBalance: number;
  orderCount: number;
  pendingPayments: number;
  createdAt: string;
}

export interface AdminOverviewResponse {
  stats: {
    totalCustomers: number;
    pendingPayments: number;
    pendingOrders: number;
    openTickets: number;
    totalWalletLiability: number;
    approvedDepositsTotal: number;
    totalReferralPayouts: number;
  };
  paymentSettings: PaymentSettings;
  supportSettings: SupportSettings;
  referralSettings: ReferralSettings;
  services: ServiceItem[];
  payments: PaymentRequestRecord[];
  orders: OrderRecord[];
  tickets: SupportTicketRecord[];
  referrals: ReferralRecord[];
  customers: AdminCustomerRow[];
}

export type AppTab = 'orders' | 'create' | 'menu';
export type MenuSection = 'overview' | 'wallet' | 'recovery' | 'admin';
