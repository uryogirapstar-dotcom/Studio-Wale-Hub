export type PlatformCategory = 'instagram' | 'facebook' | 'youtube';

export type ServiceQuality = 'normal' | 'best' | 'premium';

export type OrderStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'refunded';

export type PaymentStatus = 'pending' | 'approved' | 'rejected';

export type WithdrawalStatus = 'pending' | 'approved' | 'rejected';

export interface WithdrawalRequestRecord {
  id: string;
  guestId: string;
  amount: number;
  upiId: string;
  accountHolder: string;
  status: WithdrawalStatus;
  adminNote: string;
  createdAt: string;
  reviewedAt: string | null;
}

export interface BroadcastNotification {
  id: string;
  title: string;
  message: string;
  level: 'info' | 'promo' | 'alert';
  active: boolean;
  createdAt: string;
}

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
  gatewayTxnId?: string;
  source?: 'manual' | 'webhook' | 'razorpay_link';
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

export type AdProvider = 'adsterra' | 'startio' | 'admob';

export interface AdSettings {
  enabled: boolean;
  activeAdNetwork: AdProvider;
  provider: AdProvider;
  appId: string;
  startioAppId: string;
  startioScriptUrl?: string;
  admobAppId?: string;
  admobCustomLink?: string;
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
  coinsPerInr?: number;
  minCoinsToConvert?: number;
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
  activeAdNetwork?: AdProvider;
  paymentRules?: PaymentRules;
  appControl?: AppControlSettings;
  supportSettings?: CloudSupportSettings;
  referralSettings?: CloudReferralSettings;
  broadcastNotification?: BroadcastNotification;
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
  withdrawals?: WithdrawalRequestRecord[];
  tickets: SupportTicketRecord[];
  referrals: ReferralRecord[];
  meta: CloudAdminMeta | null;
}

export type AuthMethod = 'phone_otp' | 'email_otp' | 'password' | 'guest';

export interface GuestAccountSummary {
  guestId: string;
  walletBalance: number;
  coinBalance?: number;
  blocked?: boolean;
  blockedReason?: string;
  createdAt: string;
  displayName?: string;
  username?: string;
  contactEmail?: string;
  contactPhone?: string;
  contactHint?: string;
  hasProfilePassword?: boolean;
  authMethod?: AuthMethod;
  isVerified?: boolean;
  isGuest?: boolean;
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
  newAccount?: boolean;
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
  withdrawals?: WithdrawalRequestRecord[];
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
  authMethod?: AuthMethod;
  isVerified?: boolean;
  isGuest?: boolean;
  walletBalance: number;
  coinBalance?: number;
  blocked?: boolean;
  blockedReason?: string;
  orderCount: number;
  pendingPayments: number;
  lastActiveAt?: string;
  createdAt: string;
}

export interface AdminOverviewResponse {
  stats: {
    totalCustomers: number;
    activeCustomers?: number;
    blockedCustomers?: number;
    pendingPayments: number;
    pendingWithdrawals?: number;
    pendingOrders: number;
    openTickets: number;
    totalWalletLiability: number;
    approvedDepositsTotal: number;
    totalReferralPayouts: number;
  };
  paymentSettings: PaymentSettings;
  paymentRules?: PaymentRules;
  supportSettings: SupportSettings;
  referralSettings: ReferralSettings;
  broadcastNotification?: BroadcastNotification;
  services: ServiceItem[];
  payments: PaymentRequestRecord[];
  withdrawals?: WithdrawalRequestRecord[];
  orders: OrderRecord[];
  tickets: SupportTicketRecord[];
  referrals: ReferralRecord[];
  transactions?: WalletTransaction[];
  customers: AdminCustomerRow[];
  bankDetails?: any;
  offers?: any[];
  adSettings?: any;
  appControl?: any;
}

export type AppTab = 'orders' | 'create' | 'menu';
export type MenuSection = 'overview' | 'wallet' | 'recovery' | 'admin';

export type NotificationAudience = 'admin' | 'client';

export interface OrderNotificationRecord {
  id: string;
  audience: NotificationAudience;
  guestId: string;
  orderId: string;
  eventType: string;
  status: OrderStatus | string;
  title: string;
  body: string;
  amount: number;
  refundedAmount: number;
  serviceName: string;
  createdAt: string;
  read?: boolean;
}
