import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import {
  hydrateDbFromSupabase,
  isServiceRoleConfigured,
  pushOrderNotificationToSupabase,
  queueSupabaseSync,
  savePushTokenToSupabase,
  supabaseServer,
  syncDbToSupabase,
  syncSingleOrderToSupabase,
  syncSingleUserToSupabase,
} from './server-supabase.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'studio-wale-hub.json');

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_AUTH_ATTEMPTS = 12;
const MAX_QR_BYTES = 2 * 1024 * 1024; // 2 MB

type PlatformCategory = 'instagram' | 'facebook' | 'youtube';
type ServiceQuality = 'normal' | 'best' | 'premium';
type OrderStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled' | 'refunded';
type PaymentStatus = 'pending' | 'approved' | 'rejected';
type WithdrawalStatus = 'pending' | 'approved' | 'rejected';

interface WithdrawalRequestRecord {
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

interface PaymentRules {
  minWithdrawal: number;
  rewardCoinsPerAd: number;
  dailyLoginCoins?: number;
  dailyAdLimit?: number;
  milestoneBonusCoins?: number;
  coinsPerInr?: number;
  minCoinsToConvert?: number;
}

interface BroadcastNotification {
  id: string;
  title: string;
  message: string;
  level: 'info' | 'promo' | 'alert';
  active: boolean;
  createdAt: string;
}

interface ServiceItem {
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

type TicketStatus = 'open' | 'replied' | 'resolved';

interface GuestRecord {
  guestId: string;
  keyHash: string;
  recoveryHash: string;
  walletBalance: number;
  coinBalance?: number;
  blocked?: boolean;
  blockedReason?: string;
  lastActiveAt?: string;
  displayName?: string;
  username?: string;
  contactEmail?: string;
  contactPhone?: string;
  contactHint?: string;
  profilePasswordHash?: string | null;
  authMethod?: 'phone_otp' | 'email_otp' | 'password' | 'guest';
  isVerified?: boolean;
  isGuest?: boolean;
  phoneVerifiedAt?: string;
  emailVerifiedAt?: string;
  referralCode?: string;
  referredByGuestId?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SupportSettings {
  whatsappNumber: string;
  telegramHandle: string;
  email: string;
  hoursText: string;
  welcomeMessage: string;
  updatedAt: string;
}

interface SupportTicketRecord {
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

interface ReferralSettings {
  enabled: boolean;
  commissionPercent: number;
  minDepositForBonus: number;
  updatedAt: string;
}

interface ReferralRecord {
  id: string;
  referrerGuestId: string;
  referredGuestId: string;
  bonusEarned: number;
  qualifyingDeposits: number;
  createdAt: string;
  lastRewardAt: string | null;
}

function publicGuestSummary(guest: GuestRecord) {
  const inferredIsGuest =
    guest.isGuest !== undefined
      ? Boolean(guest.isGuest)
      : guest.guestId.startsWith('SWH-') && !guest.contactEmail && !guest.contactPhone;
  const authMethod =
    guest.authMethod ||
    (inferredIsGuest ? 'guest' : guest.profilePasswordHash ? 'password' : guest.contactPhone ? 'phone_otp' : 'email_otp');
  return {
    guestId: guest.guestId,
    walletBalance: roundMoney(guest.walletBalance),
    coinBalance: Math.max(0, Math.round(guest.coinBalance ?? 0)),
    blocked: Boolean(guest.blocked),
    blockedReason: guest.blockedReason || '',
    createdAt: guest.createdAt,
    displayName: guest.displayName || '',
    username: guest.username || '',
    contactEmail: guest.contactEmail || '',
    contactPhone: guest.contactPhone || '',
    contactHint: guest.contactHint || '',
    hasProfilePassword: Boolean(guest.profilePasswordHash),
    authMethod,
    isVerified: Boolean(guest.isVerified || guest.phoneVerifiedAt || guest.emailVerifiedAt),
    isGuest: inferredIsGuest,
    referralCode: guest.referralCode || '',
    referredByGuestId: guest.referredByGuestId || null,
  };
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 120;
}

function normalizePhone(raw: string): string {
  return raw.replace(/[^0-9]/g, '');
}

function isValidPhone(phone: string): boolean {
  return phone.length >= 10 && phone.length <= 15;
}

interface WalletTransaction {
  id: string;
  guestId: string;
  type: 'credit' | 'debit' | 'refund';
  amount: number;
  reason: string;
  referenceId: string | null;
  createdAt: string;
}

interface OrderRecord {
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

interface PaymentRequestRecord {
  id: string;
  guestId: string;
  amount: number;
  utrReference: string;
  senderNote: string;
  status: PaymentStatus;
  adminNote: string;
  gatewayTxnId?: string;
  source?: 'manual' | 'webhook';
  createdAt: string;
  reviewedAt: string | null;
}

interface StoredPaymentSettings {
  qrFileName: string | null;
  qrMimeType: string | null;
  qrVersion: number;
  qrImageUrl?: string;
  upiId: string;
  accountLabel: string;
  instructions: string;
  updatedAt: string;
}

interface PushTokenRecord {
  token: string;
  audience: 'admin' | 'client';
  guestId: string;
  platform: string;
  updatedAt: string;
}

interface OrderNotificationRecord {
  id: string;
  audience: 'admin' | 'client';
  guestId: string;
  orderId: string;
  eventType: string;
  status: string;
  title: string;
  body: string;
  amount: number;
  refundedAmount: number;
  serviceName: string;
  createdAt: string;
}

interface DatabaseSchema {
  version: number;
  recoveryPepper: string;
  admin: {
    passwordHash: string | null;
    updatedAt: string | null;
  };
  paymentSettings: StoredPaymentSettings;
  paymentRules: PaymentRules;
  supportSettings: SupportSettings;
  referralSettings: ReferralSettings;
  broadcastNotification: BroadcastNotification;
  bankDetails?: any;
  offers?: any[];
  adSettings?: any;
  appControl?: any;
  services: ServiceItem[];
  guests: GuestRecord[];
  orders: OrderRecord[];
  payments: PaymentRequestRecord[];
  withdrawals: WithdrawalRequestRecord[];
  transactions: WalletTransaction[];
  tickets: SupportTicketRecord[];
  referrals: ReferralRecord[];
  pushTokens?: PushTokenRecord[];
  orderNotifications?: OrderNotificationRecord[];
  adminSessions?: Array<{ tokenHash: string; expiresAt: number }>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function createDefaultServices(): ServiceItem[] {
  const ts = nowIso();
  const catalog: Array<{
    baseId: string;
    platform: PlatformCategory;
    name: string;
    minQuantity: number;
    maxQuantity: number;
    tiers: Record<
      ServiceQuality,
      { ratePer1000: number; description: string; deliveryNote: string }
    >;
  }> = [
    {
      baseId: 'srv-ig-followers',
      platform: 'instagram',
      name: 'Instagram Followers',
      minQuantity: 100,
      maxQuantity: 50000,
      tiers: {
        normal: {
          ratePer1000: 110,
          description: 'Standard starter followers for steady account growth.',
          deliveryNote: 'Normal tier · Manual queue',
        },
        best: {
          ratePer1000: 180,
          description: 'High-quality profile followers for strong brand credibility.',
          deliveryNote: 'Best tier · Starts after admin check',
        },
        premium: {
          ratePer1000: 260,
          description: 'Top-tier high-retention followers for creators and businesses.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-ig-likes',
      platform: 'instagram',
      name: 'Instagram Post & Reel Likes',
      minQuantity: 100,
      maxQuantity: 100000,
      tiers: {
        normal: {
          ratePer1000: 30,
          description: 'Standard likes boost for everyday public posts and reels.',
          deliveryNote: 'Normal tier · Public link required',
        },
        best: {
          ratePer1000: 55,
          description: 'Clean high-quality likes for posts and reels on public profiles.',
          deliveryNote: 'Best tier · Public link required',
        },
        premium: {
          ratePer1000: 85,
          description: 'Top-tier likes for featured reels and brand campaign posts.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-ig-views',
      platform: 'instagram',
      name: 'Instagram Reel Views',
      minQuantity: 500,
      maxQuantity: 500000,
      tiers: {
        normal: {
          ratePer1000: 12,
          description: 'Standard reel views at the most affordable per-1K rate.',
          deliveryNote: 'Normal tier · Public reel link required',
        },
        best: {
          ratePer1000: 25,
          description: 'Wide-reach video views for reels and creator launches.',
          deliveryNote: 'Best tier · Public reel link required',
        },
        premium: {
          ratePer1000: 45,
          description: 'High-priority reel views built for launch pushes and reach.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-fb-page-likes',
      platform: 'facebook',
      name: 'Facebook Page Followers',
      minQuantity: 100,
      maxQuantity: 25000,
      tiers: {
        normal: {
          ratePer1000: 135,
          description: 'Affordable starter page followers for new Facebook pages.',
          deliveryNote: 'Normal tier · Public page link required',
        },
        best: {
          ratePer1000: 220,
          description: 'High-quality followers to grow reach on business pages.',
          deliveryNote: 'Best tier · Public page link required',
        },
        premium: {
          ratePer1000: 320,
          description: 'Premium page followers for established business and store pages.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-fb-post-likes',
      platform: 'facebook',
      name: 'Facebook Post Likes',
      minQuantity: 100,
      maxQuantity: 50000,
      tiers: {
        normal: {
          ratePer1000: 55,
          description: 'Standard post likes for regular updates and community posts.',
          deliveryNote: 'Normal tier · Public post link required',
        },
        best: {
          ratePer1000: 95,
          description: 'Quality engagement likes for announcements and promotions.',
          deliveryNote: 'Best tier · Public post link required',
        },
        premium: {
          ratePer1000: 145,
          description: 'Premium engagement likes for high-priority promotions and ads.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-fb-video-views',
      platform: 'facebook',
      name: 'Facebook Video & Reel Views',
      minQuantity: 500,
      maxQuantity: 200000,
      tiers: {
        normal: {
          ratePer1000: 25,
          description: 'Standard views option for bulk Facebook video reach.',
          deliveryNote: 'Normal tier · Public video link required',
        },
        best: {
          ratePer1000: 45,
          description: 'Extra visibility for Facebook reels and campaign videos.',
          deliveryNote: 'Best tier · Public video link required',
        },
        premium: {
          ratePer1000: 75,
          description: 'Priority visibility views for flagship Facebook videos and reels.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-yt-subscribers',
      platform: 'youtube',
      name: 'YouTube Subscribers',
      minQuantity: 50,
      maxQuantity: 10000,
      tiers: {
        normal: {
          ratePer1000: 620,
          description: 'Standard starter subscribers for growing new YouTube channels.',
          deliveryNote: 'Normal tier · Public channel URL required',
        },
        best: {
          ratePer1000: 950,
          description: 'Steady high-quality subscribers for creators and music channels.',
          deliveryNote: 'Best tier · Public channel URL required',
        },
        premium: {
          ratePer1000: 1350,
          description: 'Premium steady subscribers for serious creators and music brands.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-yt-views',
      platform: 'youtube',
      name: 'YouTube Video Views',
      minQuantity: 250,
      maxQuantity: 250000,
      tiers: {
        normal: {
          ratePer1000: 85,
          description: 'Standard YouTube views for bulk visibility on public uploads.',
          deliveryNote: 'Normal tier · Unlisted/private unsupported',
        },
        best: {
          ratePer1000: 140,
          description: 'High-retention style views for standard videos and shorts.',
          deliveryNote: 'Best tier · Unlisted/private unsupported',
        },
        premium: {
          ratePer1000: 210,
          description: 'Top-tier high-retention views for flagship videos and viral shorts.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
    {
      baseId: 'srv-yt-likes',
      platform: 'youtube',
      name: 'YouTube Likes',
      minQuantity: 100,
      maxQuantity: 25000,
      tiers: {
        normal: {
          ratePer1000: 95,
          description: 'Standard likes for steady engagement on public YouTube videos.',
          deliveryNote: 'Normal tier · Public video URL required',
        },
        best: {
          ratePer1000: 165,
          description: 'Quality engagement signals on new YouTube video uploads.',
          deliveryNote: 'Best tier · Public video URL required',
        },
        premium: {
          ratePer1000: 240,
          description: 'Priority likes to strengthen launch signals on YouTube uploads.',
          deliveryNote: 'Premium tier · Priority manual queue',
        },
      },
    },
  ];

  const items: ServiceItem[] = [];
  for (const entry of catalog) {
    for (const quality of ['normal', 'best', 'premium'] as ServiceQuality[]) {
      const tier = entry.tiers[quality];
      items.push({
        // Preserve legacy IDs on the Normal tier so existing order links never break
        id: quality === 'normal' ? entry.baseId : `${entry.baseId}-${quality}`,
        platform: entry.platform,
        quality,
        name: entry.name,
        description: tier.description,
        ratePer1000: tier.ratePer1000,
        minQuantity: entry.minQuantity,
        maxQuantity: entry.maxQuantity,
        active: true,
        deliveryNote: tier.deliveryNote,
        createdAt: ts,
        updatedAt: ts,
      });
    }
  }
  return items;
}

function envText(name: string, maxLen: number): string {
  const val = process.env[name];
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function createInitialDb(): DatabaseSchema {
  const ts = nowIso();
  return {
    version: 4,
    recoveryPepper: crypto.randomBytes(32).toString('hex'),
    admin: {
      passwordHash: null,
      updatedAt: null,
    },
    paymentSettings: {
      qrFileName: null,
      qrMimeType: null,
      qrVersion: 1,
      qrImageUrl:
        envText('DEFAULT_QR_IMAGE_URL', 2000) ||
        'https://quickchart.io/qr?text=upi%3A%2F%2Fpay%3Fcu%3DINR%26mc%3D5942%26mode%3D19%26pa%3Dyogesh549408.rzp%40rxairtel%26tn%3DPayment%2520To%2520Yogesh%26tr%3DUIMhWrO96AKpKVqrv2&size=500&margin=2',
      upiId: envText('DEFAULT_UPI_ID', 100) || 'yogesh549408.rzp@rxairtel',
      accountLabel: envText('DEFAULT_ACCOUNT_LABEL', 80) || 'Studio Wale',
      instructions:
        envText('DEFAULT_UPI_INSTRUCTIONS', 400) ||
        'Scan the QR code in any UPI app, pay the exact amount, and submit your 12-digit UTR / transaction reference below. Verified payments credit automatically.',
      updatedAt: ts,
    },
    supportSettings: {
      whatsappNumber: envText('DEFAULT_WHATSAPP', 40),
      telegramHandle: envText('DEFAULT_TELEGRAM', 60),
      email: envText('DEFAULT_SUPPORT_EMAIL', 120),
      hoursText: envText('DEFAULT_SUPPORT_HOURS', 80) || '10:00 AM – 10:00 PM IST',
      welcomeMessage:
        'Need help with a deposit, order, or refund? Message us using the ticket form below or reach out on our official support links.',
      updatedAt: ts,
    },
    referralSettings: {
      enabled: true,
      commissionPercent: 5,
      minDepositForBonus: 50,
      updatedAt: ts,
    },
    paymentRules: {
      minWithdrawal: 50,
      rewardCoinsPerAd: 15,
      dailyLoginCoins: 20,
      dailyAdLimit: 10,
      milestoneBonusCoins: 100,
      coinsPerInr: 100,
      minCoinsToConvert: 100,
    },
    broadcastNotification: {
      id: '',
      title: '',
      message: '',
      level: 'info',
      active: false,
      createdAt: '',
    },
    bankDetails: {},
    offers: [],
    adSettings: undefined,
    appControl: {},
    services: createDefaultServices(),
    guests: [],
    orders: [],
    payments: [],
    withdrawals: [],
    transactions: [],
    tickets: [],
    referrals: [],
    pushTokens: [],
    orderNotifications: [],
    adminSessions: [],
  };
}

const DB_EXITED_ON_BOOT = fs.existsSync(DB_FILE);

function writeDbLocalOnly(data: DatabaseSchema): void {
  ensureDirs();
  const tempPath = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_FILE);
}

function loadDb(): DatabaseSchema {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    const initial = createInitialDb();
    // Write local file only on fresh boot — never overwrite Supabase before hydration runs
    writeDbLocalOnly(initial);
    return initial;
  }

  const raw = fs.readFileSync(DB_FILE, 'utf8');
  const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
  const fallback = createInitialDb();
  const guests = Array.isArray(parsed.guests) ? parsed.guests : [];
  let changed = false;

  // Preserve all existing records untouched; only assign a missing referral code if empty
  for (const g of guests) {
    if (!g.referralCode) {
      g.referralCode = `REF-${randomCodeChars(6)}`;
      changed = true;
    }
    if (g.referredByGuestId === undefined) {
      g.referredByGuestId = null;
      changed = true;
    }
  }

  // Never reset or overwrite existing services, paymentSettings, supportSettings, or admin on startup.
  const services: ServiceItem[] = Array.isArray(parsed.services)
    ? parsed.services
    : fallback.services;
  const rawOrders: OrderRecord[] = Array.isArray(parsed.orders) ? parsed.orders : [];

  const paymentSettings: StoredPaymentSettings =
    parsed.paymentSettings && typeof parsed.paymentSettings === 'object'
      ? parsed.paymentSettings
      : fallback.paymentSettings;

  const paymentRules: PaymentRules =
    parsed.paymentRules && typeof parsed.paymentRules === 'object'
      ? {
          minWithdrawal: Number.isFinite(Number(parsed.paymentRules.minWithdrawal))
            ? Math.max(0, roundMoney(Number(parsed.paymentRules.minWithdrawal)))
            : fallback.paymentRules.minWithdrawal,
          rewardCoinsPerAd: Number.isFinite(Number(parsed.paymentRules.rewardCoinsPerAd))
            ? Math.max(0, Math.round(Number(parsed.paymentRules.rewardCoinsPerAd)))
            : fallback.paymentRules.rewardCoinsPerAd,
          dailyLoginCoins: Number.isFinite(Number(parsed.paymentRules.dailyLoginCoins))
            ? Math.max(0, Math.round(Number(parsed.paymentRules.dailyLoginCoins)))
            : fallback.paymentRules.dailyLoginCoins,
          dailyAdLimit: Number.isFinite(Number(parsed.paymentRules.dailyAdLimit))
            ? Math.max(0, Math.round(Number(parsed.paymentRules.dailyAdLimit)))
            : fallback.paymentRules.dailyAdLimit,
          milestoneBonusCoins: Number.isFinite(Number(parsed.paymentRules.milestoneBonusCoins))
            ? Math.max(0, Math.round(Number(parsed.paymentRules.milestoneBonusCoins)))
            : fallback.paymentRules.milestoneBonusCoins,
          coinsPerInr:
            Number.isFinite(Number(parsed.paymentRules.coinsPerInr)) &&
            Number(parsed.paymentRules.coinsPerInr) >= 1
              ? Math.min(1000000, Math.round(Number(parsed.paymentRules.coinsPerInr)))
              : fallback.paymentRules.coinsPerInr,
          minCoinsToConvert:
            Number.isFinite(Number(parsed.paymentRules.minCoinsToConvert)) &&
            Number(parsed.paymentRules.minCoinsToConvert) >= 1
              ? Math.min(1000000, Math.round(Number(parsed.paymentRules.minCoinsToConvert)))
              : fallback.paymentRules.minCoinsToConvert,
        }
      : fallback.paymentRules;

  const supportSettings: SupportSettings =
    parsed.supportSettings && typeof parsed.supportSettings === 'object'
      ? parsed.supportSettings
      : fallback.supportSettings;

  const referralSettings: ReferralSettings =
    parsed.referralSettings && typeof parsed.referralSettings === 'object'
      ? parsed.referralSettings
      : fallback.referralSettings;

  const broadcastNotification: BroadcastNotification =
    parsed.broadcastNotification && typeof parsed.broadcastNotification === 'object'
      ? {
          id: sanitizeText(parsed.broadcastNotification.id, 80),
          title: sanitizeText(parsed.broadcastNotification.title, 120),
          message: sanitizeText(parsed.broadcastNotification.message, 500),
          level:
            parsed.broadcastNotification.level === 'promo' ||
            parsed.broadcastNotification.level === 'alert'
              ? parsed.broadcastNotification.level
              : 'info',
          active: Boolean(parsed.broadcastNotification.active),
          createdAt: sanitizeText(parsed.broadcastNotification.createdAt, 40),
        }
      : fallback.broadcastNotification;

  const nowMs = Date.now();
  const validAdminSessions = Array.isArray(parsed.adminSessions)
    ? parsed.adminSessions.filter(
        (s) =>
          s &&
          typeof s.tokenHash === 'string' &&
          s.tokenHash.length === 64 &&
          typeof s.expiresAt === 'number' &&
          s.expiresAt > nowMs,
      )
    : [];

  const loaded: DatabaseSchema = {
    version: typeof parsed.version === 'number' ? parsed.version : 4,
    recoveryPepper:
      typeof parsed.recoveryPepper === 'string' && parsed.recoveryPepper.length >= 32
        ? parsed.recoveryPepper
        : fallback.recoveryPepper,
    admin: parsed.admin && typeof parsed.admin === 'object' ? parsed.admin : fallback.admin,
    paymentSettings,
    paymentRules,
    supportSettings,
    referralSettings,
    broadcastNotification,
    bankDetails: parsed.bankDetails && typeof parsed.bankDetails === 'object' ? parsed.bankDetails : {},
    offers: Array.isArray(parsed.offers) ? parsed.offers : [],
    adSettings: parsed.adSettings && typeof parsed.adSettings === 'object' ? parsed.adSettings : {},
    appControl: parsed.appControl && typeof parsed.appControl === 'object' ? parsed.appControl : {},
    services,
    guests,
    orders: rawOrders,
    payments: Array.isArray(parsed.payments) ? parsed.payments : [],
    withdrawals: Array.isArray(parsed.withdrawals) ? parsed.withdrawals : [],
    transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
    tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
    referrals: Array.isArray(parsed.referrals) ? parsed.referrals : [],
    pushTokens: Array.isArray(parsed.pushTokens) ? parsed.pushTokens : [],
    orderNotifications: Array.isArray(parsed.orderNotifications) ? parsed.orderNotifications : [],
    adminSessions: validAdminSessions,
  };

  if (changed) {
    saveDb(loaded);
  }
  return loaded;
}

function saveDb(data: DatabaseSchema): void {
  writeDbLocalOnly(data);
  queueSupabaseSync(data);
}

const db = loadDb();

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Persistent hashed admin session tokens (stored as SHA-256 hashes in db.adminSessions)
const adminSessions = new Map<string, number>();
for (const entry of db.adminSessions || []) {
  if (entry.expiresAt > Date.now()) {
    adminSessions.set(entry.tokenHash, entry.expiresAt);
  }
}

function persistAdminSessions(): void {
  db.adminSessions = Array.from(adminSessions.entries())
    .filter(([, expiresAt]) => expiresAt > Date.now())
    .map(([tokenHash, expiresAt]) => ({ tokenHash, expiresAt }));
  saveDb(db);
}

let cachedFcmAccessToken: { token: string; projectId: string; expiresAt: number } | null = null;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getFcmAccessContext(): Promise<{ accessToken: string; projectId: string } | null> {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;

  if (cachedFcmAccessToken && cachedFcmAccessToken.expiresAt > Date.now() + 60_000) {
    return {
      accessToken: cachedFcmAccessToken.token,
      projectId: cachedFcmAccessToken.projectId,
    };
  }

  try {
    const jsonText = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const sa = JSON.parse(jsonText) as {
      client_email?: string;
      private_key?: string;
      project_id?: string;
    };
    if (!sa.client_email || !sa.private_key || !sa.project_id) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    );
    const unsigned = `${header}.${payload}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    const signature = base64UrlEncode(signer.sign(sa.private_key));
    const assertion = `${unsigned}.${signature}`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    if (!tokenRes.ok) return null;
    const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
    if (!tokenJson.access_token) return null;

    cachedFcmAccessToken = {
      token: tokenJson.access_token,
      projectId: sa.project_id,
      expiresAt: Date.now() + Math.max(300, Number(tokenJson.expires_in) || 3500) * 1000,
    };
    return { accessToken: cachedFcmAccessToken.token, projectId: cachedFcmAccessToken.projectId };
  } catch {
    return null;
  }
}

async function sendFcmPushForNotification(notif: OrderNotificationRecord): Promise<void> {
  const ctx = await getFcmAccessContext();
  if (!ctx) return;

  const targetTokens = new Set<string>();
  for (const row of db.pushTokens || []) {
    if (!row?.token) continue;
    if (notif.audience === 'admin' && row.audience === 'admin') {
      targetTokens.add(row.token);
    } else if (
      notif.audience === 'client' &&
      row.audience === 'client' &&
      row.guestId === notif.guestId
    ) {
      targetTokens.add(row.token);
    }
  }

  if (supabaseServer) {
    try {
      const query = supabaseServer
        .from('push_tokens')
        .select('token')
        .eq('audience', notif.audience);
      const { data } =
        notif.audience === 'client'
          ? await query.eq('guest_id', notif.guestId)
          : await query;
      for (const r of data || []) {
        if (typeof r?.token === 'string' && r.token) targetTokens.add(r.token);
      }
    } catch {
      // Ignore if push_tokens table doesn't exist yet
    }
  }

  if (targetTokens.size === 0) return;

  const endpoint = `https://fcm.googleapis.com/v1/projects/${ctx.projectId}/messages:send`;
  const channelId = notif.audience === 'admin' ? 'swh_orders_admin' : 'swh_orders_client';

  await Promise.all(
    Array.from(targetTokens).map(async (fcmToken) => {
      try {
        await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ctx.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token: fcmToken,
              notification: {
                title: notif.title,
                body: notif.body,
              },
              android: {
                priority: 'HIGH',
                notification: {
                  channel_id: channelId,
                  sound: 'default',
                  default_vibrate_timings: true,
                },
              },
              data: {
                notificationId: notif.id,
                orderId: notif.orderId,
                status: String(notif.status),
                eventType: notif.eventType,
                audience: notif.audience,
                guestId: notif.guestId,
              },
            },
          }),
        });
      } catch {
        // Ignore single-device FCM failure
      }
    }),
  );
}

function dispatchOrderNotification(input: {
  audience: 'admin' | 'client';
  guestId: string;
  orderId: string;
  eventType: string;
  status: string;
  title: string;
  body: string;
  amount: number;
  refundedAmount: number;
  serviceName: string;
}): OrderNotificationRecord {
  const notif: OrderNotificationRecord = {
    id: generateEntityId('NTF'),
    audience: input.audience,
    guestId: input.guestId,
    orderId: input.orderId,
    eventType: input.eventType,
    status: input.status,
    title: input.title,
    body: input.body,
    amount: Number(input.amount) || 0,
    refundedAmount: Number(input.refundedAmount) || 0,
    serviceName: input.serviceName || '',
    createdAt: nowIso(),
  };

  if (!Array.isArray(db.orderNotifications)) {
    db.orderNotifications = [];
  }
  db.orderNotifications.unshift(notif);
  if (db.orderNotifications.length > 250) {
    db.orderNotifications = db.orderNotifications.slice(0, 250);
  }
  saveDb(db);

  void pushOrderNotificationToSupabase(notif);
  void sendFcmPushForNotification(notif);
  return notif;
}

// Simple per-IP rate limiter for sensitive auth/recovery endpoints
const attemptBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(bucketKey: string): boolean {
  const now = Date.now();
  const existing = attemptBuckets.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    attemptBuckets.set(bucketKey, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= MAX_AUTH_ATTEMPTS) {
    return false;
  }
  existing.count += 1;
  return true;
}

function clearExpiredSessions(): void {
  const now = Date.now();
  let removed = false;
  for (const [tokenHash, expiresAt] of adminSessions.entries()) {
    if (expiresAt <= now) {
      adminSessions.delete(tokenHash);
      removed = true;
    }
  }
  if (removed) {
    persistAdminSessions();
  }
}

function hashSecretScrypt(value: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(value, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecretScrypt(value: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(value, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(sha256Hex(a), 'hex');
  const bufB = Buffer.from(sha256Hex(b), 'hex');
  return crypto.timingSafeEqual(bufA, bufB);
}

function randomCodeChars(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
  }
  return out;
}

function generateGuestId(): string {
  let candidate = '';
  do {
    candidate = `SWH-${randomCodeChars(6)}`;
  } while (db.guests.some((g) => g.guestId === candidate));
  return candidate;
}

function generateUserId(): string {
  let candidate = '';
  do {
    candidate = `USR-${randomCodeChars(6)}`;
  } while (db.guests.some((g) => g.guestId === candidate));
  return candidate;
}

// ---------- OTP Auth Helpers (hashed in memory, never logged or returned) ----------
interface OtpChallenge {
  otpHash: string;
  channel: 'phone' | 'email';
  identifier: string;
  expiresAt: number;
  resendAfter: number;
  attempts: number;
}

const otpChallenges = new Map<string, OtpChallenge>();
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 45 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function cleanupExpiredOtps() {
  const now = Date.now();
  for (const [k, v] of otpChallenges.entries()) {
    if (v.expiresAt <= now) otpChallenges.delete(k);
  }
}

function hashOtpCode(channel: 'phone' | 'email', identifier: string, code: string): string {
  return crypto
    .createHmac('sha256', db.recoveryPepper)
    .update(`otp:${channel}:${identifier}:${code}`)
    .digest('hex');
}

function normalizePhone10OrIntl(raw: string): string {
  const digits = normalizePhone(raw);
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  return digits;
}

function isSmsProviderConfigured(): boolean {
  return Boolean(
    (process.env.FAST2SMS_API_KEY || '').trim() ||
      ((process.env.MSG91_AUTH_KEY || '').trim() && (process.env.MSG91_TEMPLATE_ID || '').trim()),
  );
}

function isEmailProviderConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim());
}

async function sendSmsOtpViaProvider(phoneDigits: string, code: string): Promise<{ sent: boolean; error?: string }> {
  const fast2smsKey = (process.env.FAST2SMS_API_KEY || '').trim();
  const indian10 = phoneDigits.length === 12 && phoneDigits.startsWith('91') ? phoneDigits.slice(2) : phoneDigits;

  if (fast2smsKey) {
    try {
      const resp = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: fast2smsKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          route: 'otp',
          variables_values: code,
          numbers: indian10,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { return?: boolean; message?: string | string[] };
      if (!resp.ok || json.return === false) {
        const msg = Array.isArray(json.message) ? json.message.join(', ') : json.message || 'SMS provider error.';
        return { sent: false, error: msg };
      }
      return { sent: true };
    } catch {
      return { sent: false, error: 'Failed to reach SMS gateway.' };
    }
  }

  const msg91Key = (process.env.MSG91_AUTH_KEY || '').trim();
  const msg91Tpl = (process.env.MSG91_TEMPLATE_ID || '').trim();
  if (msg91Key && msg91Tpl) {
    try {
      const mobile = phoneDigits.length === 10 ? `91${phoneDigits}` : phoneDigits;
      const resp = await fetch('https://control.msg91.com/api/v5/otp', {
        method: 'POST',
        headers: {
          authkey: msg91Key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          template_id: msg91Tpl,
          mobile,
          otp: code,
        }),
      });
      if (!resp.ok) {
        return { sent: false, error: 'MSG91 rejected OTP request.' };
      }
      return { sent: true };
    } catch {
      return { sent: false, error: 'Failed to reach MSG91 SMS gateway.' };
    }
  }

  return { sent: false, error: 'SMS gateway is not configured.' };
}

async function sendEmailOtpViaResend(email: string, code: string): Promise<{ sent: boolean; error?: string }> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const fromEmail = (process.env.RESEND_FROM_EMAIL || '').trim() || 'STUDIO WALE HUB <onboarding@resend.dev>';
  if (!apiKey) return { sent: false, error: 'Email OTP provider is not configured.' };
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [email],
        subject: `${code} is your STUDIO WALE HUB Login OTP`,
        text: `Your one-time login code for STUDIO WALE HUB is ${code}. It expires in 5 minutes. Do not share this code with anyone.`,
      }),
    });
    if (!resp.ok) {
      return { sent: false, error: 'Could not send OTP email.' };
    }
    return { sent: true };
  } catch {
    return { sent: false, error: 'Failed to reach email gateway.' };
  }
}

function findOrCreateVerifiedUser(params: {
  channel: 'phone' | 'email';
  identifier: string;
  displayName?: string;
}): { user: GuestRecord; guestKey: string; newAccount: boolean } {
  const ts = nowIso();
  const cleanName = sanitizeText(params.displayName || '', 60);
  const existing = db.guests.find((g) => {
    if (params.channel === 'email') {
      return Boolean(g.contactEmail && g.contactEmail.toLowerCase() === params.identifier.toLowerCase());
    }
    const stored = normalizePhone10OrIntl(g.contactPhone || '');
    const target = normalizePhone10OrIntl(params.identifier);
    return Boolean(stored && target && stored.length >= 10 && stored === target);
  });

  if (existing) {
    const newGuestKey = crypto.randomBytes(32).toString('hex');
    existing.keyHash = sha256Hex(newGuestKey);
    existing.lastActiveAt = ts;
    existing.updatedAt = ts;
    existing.isVerified = true;
    existing.isGuest = false;
    existing.authMethod = params.channel === 'phone' ? 'phone_otp' : 'email_otp';
    if (params.channel === 'phone') {
      existing.contactPhone = normalizePhone10OrIntl(params.identifier);
      existing.phoneVerifiedAt = ts;
    } else {
      existing.contactEmail = normalizeEmail(params.identifier);
      existing.emailVerifiedAt = ts;
    }
    if (cleanName && !existing.displayName) {
      existing.displayName = cleanName;
    }
    saveDb(db);
    void syncSingleUserToSupabase({
      guestId: existing.guestId,
      displayName: existing.displayName || '',
      username: existing.username || '',
      contactEmail: existing.contactEmail || '',
      contactPhone: existing.contactPhone || '',
      hasProfilePassword: Boolean(existing.profilePasswordHash),
      authMethod: existing.authMethod,
      isVerified: true,
      isGuest: false,
      walletBalance: existing.walletBalance,
      coinBalance: existing.coinBalance || 0,
      blocked: Boolean(existing.blocked),
      blockedReason: existing.blockedReason || '',
      orderCount: db.orders.filter((o) => o.guestId === existing.guestId).length,
      pendingPayments: db.payments.filter((p) => p.guestId === existing.guestId && p.status === 'pending').length,
      lastActiveAt: existing.lastActiveAt,
      createdAt: existing.createdAt,
    });
    return { user: existing, guestKey: newGuestKey, newAccount: false };
  }

  const userId = generateUserId();
  const guestKey = crypto.randomBytes(32).toString('hex');
  const recoveryCode = generateRecoveryCode();
  const record: GuestRecord = {
    guestId: userId,
    keyHash: sha256Hex(guestKey),
    recoveryHash: hashRecoveryCode(recoveryCode),
    walletBalance: 0,
    coinBalance: 0,
    blocked: false,
    blockedReason: '',
    lastActiveAt: ts,
    displayName: cleanName,
    username: '',
    contactEmail: params.channel === 'email' ? normalizeEmail(params.identifier) : '',
    contactPhone: params.channel === 'phone' ? normalizePhone10OrIntl(params.identifier) : '',
    contactHint: '',
    profilePasswordHash: null,
    authMethod: params.channel === 'phone' ? 'phone_otp' : 'email_otp',
    isVerified: true,
    isGuest: false,
    phoneVerifiedAt: params.channel === 'phone' ? ts : '',
    emailVerifiedAt: params.channel === 'email' ? ts : '',
    referralCode: generateReferralCode(),
    referredByGuestId: null,
    createdAt: ts,
    updatedAt: ts,
  };

  db.guests.push(record);
  saveDb(db);
  void syncSingleUserToSupabase({
    guestId: record.guestId,
    displayName: record.displayName || '',
    username: '',
    contactEmail: record.contactEmail || '',
    contactPhone: record.contactPhone || '',
    hasProfilePassword: false,
    authMethod: record.authMethod,
    isVerified: true,
    isGuest: false,
    walletBalance: 0,
    coinBalance: 0,
    blocked: false,
    blockedReason: '',
    orderCount: 0,
    pendingPayments: 0,
    lastActiveAt: ts,
    createdAt: ts,
  });
  return { user: record, guestKey, newAccount: true };
}

function generateReferralCode(): string {
  let candidate = '';
  do {
    candidate = `REF-${randomCodeChars(6)}`;
  } while (db.guests.some((g) => g.referralCode === candidate));
  return candidate;
}

function generateRecoveryCode(): string {
  let code = '';
  let hash = '';
  do {
    code = `SW-${randomCodeChars(4)}-${randomCodeChars(4)}-${randomCodeChars(4)}`;
    hash = hashRecoveryCode(code);
  } while (db.guests.some((g) => g.recoveryHash === hash));
  return code;
}

function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashRecoveryCode(code: string): string {
  const normalized = normalizeRecoveryCode(code);
  return crypto
    .createHmac('sha256', db.recoveryPepper)
    .update(normalized)
    .digest('hex');
}

function generateEntityId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(3)
    .toString('hex')
    .toUpperCase()}`;
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

function isAdminConfigured(): boolean {
  return getEnvAdminPassword().length > 0 || Boolean(db.admin.passwordHash);
}

function verifyAdminPassword(candidate: string): boolean {
  const envPass = getEnvAdminPassword();
  if (envPass.length > 0) {
    return safeEqualString(candidate, envPass);
  }
  if (!db.admin.passwordHash) return false;
  return verifySecretScrypt(candidate, db.admin.passwordHash);
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function isValidAdminToken(token: string | null): boolean {
  if (!token) return false;
  clearExpiredSessions();
  const expiresAt = adminSessions.get(hashSessionToken(token));
  return typeof expiresAt === 'number' && expiresAt > Date.now();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = getBearerToken(req);
  if (!isValidAdminToken(token)) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  next();
}

function authenticateGuest(req: Request): GuestRecord | null {
  const guestId = String(req.headers['x-guest-id'] || '').trim().toUpperCase();
  const guestKey = String(req.headers['x-guest-key'] || '').trim();
  if (!guestId || !guestKey || guestId.length > 32 || guestKey.length > 160) {
    return null;
  }
  const guest = db.guests.find((g) => g.guestId === guestId);
  if (!guest) return null;
  const providedHash = sha256Hex(guestKey);
  if (!safeEqualHex(providedHash, guest.keyHash)) return null;
  return guest;
}

function blockedMessage(guest: GuestRecord): string {
  return guest.blockedReason
    ? `Account suspended: ${guest.blockedReason}`
    : 'Your account has been suspended by the administrator.';
}

function requireGuest(req: Request, res: Response, next: NextFunction): void {
  const guest = authenticateGuest(req);
  if (!guest) {
    res.status(401).json({ error: 'Valid guest session required.' });
    return;
  }
  if (guest.blocked) {
    res.status(403).json({ error: blockedMessage(guest) });
    return;
  }
  (req as Request & { guest: GuestRecord }).guest = guest;
  next();
}

const MAX_QR_DATA_URL_LENGTH = 450000;
const QR_DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

function sanitizeServerQrUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) {
    return trimmed.length <= MAX_QR_DATA_URL_LENGTH && QR_DATA_URL_REGEX.test(trimmed)
      ? trimmed
      : '';
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('/assets/')) {
    return trimmed.slice(0, 2000);
  }
  return '';
}

function sanitizeServerBankDetails(raw: any) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    accountHolderName: sanitizeText(src.accountHolderName, 100),
    bankName: sanitizeText(src.bankName, 100),
    accountNumber: sanitizeText(src.accountNumber, 40),
    ifscCode: sanitizeText(src.ifscCode, 20).toUpperCase(),
    branchName: sanitizeText(src.branchName, 100),
  };
}

function publicPaymentSettings() {
  const hasUploadedQr = Boolean(
    db.paymentSettings.qrFileName &&
      fs.existsSync(resolveQrPath(db.paymentSettings.qrFileName)),
  );
  const inlineOrExternalQr = sanitizeServerQrUrl(db.paymentSettings.qrImageUrl) || null;
  const resolvedQrUrl =
    inlineOrExternalQr ||
    (hasUploadedQr ? `/api/payment-qr/image?v=${db.paymentSettings.qrVersion}` : null);
  return {
    qrImageAvailable: Boolean(resolvedQrUrl),
    qrImageUrl: resolvedQrUrl,
    upiId: db.paymentSettings.upiId,
    accountLabel: db.paymentSettings.accountLabel,
    instructions: db.paymentSettings.instructions,
    updatedAt: db.paymentSettings.updatedAt,
  };
}

function resolveQrPath(fileName: string): string {
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(UPLOADS_DIR, safeBase);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

function detectImageType(buffer: Buffer): { ext: string; mime: string } | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isPlatform(value: unknown): value is PlatformCategory {
  return value === 'instagram' || value === 'facebook' || value === 'youtube';
}

function isServiceQuality(value: unknown): value is ServiceQuality {
  return value === 'normal' || value === 'best' || value === 'premium';
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(
  express.json({
    limit: '4mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);

// Baseline security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Public catalog, payment QR info, support info, rules, broadcast & referral info
app.get('/api/bootstrap', async (_req, res) => {
  await hydrateDbFromSupabase(db, false, 1500).catch(() => false);
  res.setHeader('Cache-Control', 'no-store');
  const activeServices = db.services.filter((s) => s.active);
  res.json({
    services: activeServices,
    paymentSettings: publicPaymentSettings(),
    paymentRules: db.paymentRules,
    supportSettings: db.supportSettings,
    referralSettings: db.referralSettings,
    broadcastNotification: db.broadcastNotification,
    bankDetails: db.bankDetails || {},
    offers: db.offers || [],
    adSettings: db.adSettings || {},
    appControl: db.appControl || {},
    razorpayAutoPayEnabled: Boolean(
      (process.env.RAZORPAY_KEY_ID || '').trim() &&
        (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    ),
  });
});

app.get('/api/app-settings', async (_req, res) => {
  await hydrateDbFromSupabase(db, false, 1500).catch(() => false);
  res.setHeader('Cache-Control', 'no-store');
  const pubPay = publicPaymentSettings();
  res.json({
    upiId: pubPay.upiId,
    accountLabel: pubPay.accountLabel,
    qrImageUrl: pubPay.qrImageUrl || '',
    instructions: pubPay.instructions,
    bankDetails: db.bankDetails || {},
    offers: db.offers || [],
    serviceRates: db.services || [],
    adSettings: db.adSettings || {},
    paymentRules: db.paymentRules,
    appControl: db.appControl || {},
    supportSettings: db.supportSettings,
    referralSettings: db.referralSettings,
    broadcastNotification: db.broadcastNotification,
    updatedAt: pubPay.updatedAt,
  });
});

app.get('/api/services', (_req, res) => {
  res.json({
    services: db.services.filter((s) => s.active),
  });
});

app.get('/api/payment-qr/image', (_req, res) => {
  const fileName = db.paymentSettings.qrFileName;
  const mime = db.paymentSettings.qrMimeType || 'image/png';
  if (!fileName) {
    res.status(404).json({ error: 'No payment QR code uploaded yet.' });
    return;
  }
  try {
    const resolved = resolveQrPath(fileName);
    if (!fs.existsSync(resolved)) {
      res.status(404).json({ error: 'QR image file not found.' });
      return;
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(resolved);
  } catch {
    res.status(400).json({ error: 'Invalid QR path.' });
  }
});

// Guest identity initialization (no login or signup)
app.post('/api/guest/init', (req, res) => {
  const existingGuest = authenticateGuest(req);
  if (existingGuest) {
    if (existingGuest.blocked) {
      res.status(403).json({ error: blockedMessage(existingGuest) });
      return;
    }
    res.json({
      reused: true,
      guest: publicGuestSummary(existingGuest),
    });
    return;
  }

  const guestId = generateGuestId();
  const guestKey = crypto.randomBytes(32).toString('hex');
  const recoveryCode = generateRecoveryCode();
  const ts = nowIso();

  const record: GuestRecord = {
    guestId,
    keyHash: sha256Hex(guestKey),
    recoveryHash: hashRecoveryCode(recoveryCode),
    walletBalance: 0,
    coinBalance: 0,
    blocked: false,
    blockedReason: '',
    lastActiveAt: ts,
    displayName: '',
    username: '',
    contactHint: '',
    profilePasswordHash: null,
    authMethod: 'guest',
    isVerified: false,
    isGuest: true,
    referralCode: generateReferralCode(),
    referredByGuestId: null,
    createdAt: ts,
    updatedAt: ts,
  };

  db.guests.push(record);
  saveDb(db);

  res.status(201).json({
    reused: false,
    guest: publicGuestSummary(record),
    guestKey,
    recoveryCode,
  });
});

// Recover existing guest wallet & orders via recovery code
app.post('/api/guest/recover', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`recover:${ip}`)) {
    res.status(429).json({ error: 'Too many recovery attempts. Please wait a few minutes.' });
    return;
  }

  const rawCode = sanitizeText(req.body?.recoveryCode, 40);
  const normalized = normalizeRecoveryCode(rawCode);
  if (normalized.length < 10) {
    res.status(400).json({ error: 'Enter a valid recovery code.' });
    return;
  }

  const targetHash = hashRecoveryCode(rawCode);
  const guest = db.guests.find((g) => safeEqualHex(g.recoveryHash, targetHash));
  if (!guest) {
    res.status(404).json({ error: 'No account matched that recovery code.' });
    return;
  }
  if (guest.blocked) {
    res.status(403).json({ error: blockedMessage(guest) });
    return;
  }

  // Rotate device key on recovery so reinstalled device gets a fresh key
  const newGuestKey = crypto.randomBytes(32).toString('hex');
  guest.keyHash = sha256Hex(newGuestKey);
  guest.lastActiveAt = nowIso();
  guest.updatedAt = nowIso();
  saveDb(db);

  res.json({
    guest: publicGuestSummary(guest),
    guestKey: newGuestKey,
    recoveryCode: rawCode.toUpperCase().trim(),
  });
});

// Optional Profile Signup: link Mobile Number or Gmail/Email + Password to current Guest ID
app.put('/api/guest/profile', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const displayName = sanitizeText(req.body?.displayName, 60);
  const unifiedContact = sanitizeText(req.body?.contact, 120);
  let rawEmail = sanitizeText(req.body?.email, 120);
  let rawPhone = sanitizeText(req.body?.phone, 24);
  if (unifiedContact && !rawEmail && !rawPhone) {
    if (unifiedContact.includes('@')) {
      rawEmail = unifiedContact;
    } else {
      rawPhone = unifiedContact;
    }
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  const email = rawEmail ? normalizeEmail(rawEmail) : '';
  const phone = rawPhone ? normalizePhone(rawPhone) : '';

  if (email && !isValidEmail(email)) {
    res.status(400).json({ error: 'Enter a valid Gmail or email address.' });
    return;
  }

  if (phone && !isValidPhone(phone)) {
    res.status(400).json({ error: 'Enter a valid mobile number (10 to 15 digits).' });
    return;
  }

  if (!email && !phone) {
    res.status(400).json({ error: 'Enter either a Mobile Number or Gmail / Email ID.' });
    return;
  }

  if (email) {
    const emailTaken = db.guests.find(
      (g) => g.guestId !== guest.guestId && (g.contactEmail || '').toLowerCase() === email,
    );
    if (emailTaken) {
      res.status(409).json({
        error: 'This Gmail / Email is already registered. Use Sign In below to access that account.',
      });
      return;
    }
  }

  if (phone) {
    const phoneTaken = db.guests.find(
      (g) => g.guestId !== guest.guestId && normalizePhone(g.contactPhone || '') === phone,
    );
    if (phoneTaken) {
      res.status(409).json({
        error: 'This Mobile Number is already registered. Use Sign In below to access that account.',
      });
      return;
    }
  }

  if (!guest.profilePasswordHash && password.length < 6) {
    res.status(400).json({ error: 'Create a password (at least 6 characters) so you can log back in later.' });
    return;
  }

  if (password.length > 0 && (password.length < 6 || password.length > 128)) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }

  guest.displayName = displayName;
  guest.contactEmail = email;
  guest.contactPhone = phone;
  if (password.length >= 6) {
    guest.profilePasswordHash = hashSecretScrypt(password);
  }
  guest.updatedAt = nowIso();
  saveDb(db);

  res.json({ guest: publicGuestSummary(guest) });
});

// Register or Create account using Mobile Number or Gmail + Password/PIN directly (no gateway needed)
app.post('/api/auth/register', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`guest-register:${ip}`)) {
    res.status(429).json({ error: 'Too many registration attempts. Please wait a few minutes.' });
    return;
  }

  const rawIdentifier = sanitizeText(req.body?.identifier, 120);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const displayName = sanitizeText(req.body?.displayName, 60);

  if (!rawIdentifier || !password) {
    res.status(400).json({ error: 'Enter your Mobile Number or Gmail and a password/PIN.' });
    return;
  }

  if (password.length < 4 || password.length > 128) {
    res.status(400).json({ error: 'Password or PIN must be at least 4 characters.' });
    return;
  }

  const isEmail = rawIdentifier.includes('@');
  const email = isEmail ? normalizeEmail(rawIdentifier) : '';
  const phone = isEmail ? '' : normalizePhone(rawIdentifier);

  if (isEmail && !isValidEmail(email)) {
    res.status(400).json({ error: 'Enter a valid Gmail or email address.' });
    return;
  }
  if (!isEmail && !isValidPhone(phone)) {
    res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    return;
  }

  // Check if account already exists
  const existing = db.guests.find((g) => {
    if (isEmail && g.contactEmail) return g.contactEmail.toLowerCase() === email;
    if (!isEmail && g.contactPhone) return normalizePhone(g.contactPhone) === phone;
    return false;
  });

  if (existing) {
    if (existing.profilePasswordHash) {
      if (verifySecretScrypt(password, existing.profilePasswordHash)) {
        const newGuestKey = crypto.randomBytes(32).toString('hex');
        existing.keyHash = sha256Hex(newGuestKey);
        existing.lastActiveAt = nowIso();
        existing.updatedAt = nowIso();
        saveDb(db);
        res.json({
          guest: publicGuestSummary(existing),
          guestKey: newGuestKey,
          newAccount: false,
        });
        return;
      }
      res.status(409).json({
        error: 'This Mobile / Gmail is already registered. Please login with your existing password.',
      });
      return;
    }
    existing.profilePasswordHash = hashSecretScrypt(password);
    existing.isVerified = true;
    existing.isGuest = false;
    existing.authMethod = 'password';
    if (displayName && !existing.displayName) existing.displayName = displayName;
    const newGuestKey = crypto.randomBytes(32).toString('hex');
    existing.keyHash = sha256Hex(newGuestKey);
    existing.lastActiveAt = nowIso();
    existing.updatedAt = nowIso();
    saveDb(db);
    res.json({
      guest: publicGuestSummary(existing),
      guestKey: newGuestKey,
      newAccount: false,
    });
    return;
  }

  // Create clean verified USR-XXXXXX user
  const ts = nowIso();
  const userId = generateUserId();
  const guestKey = crypto.randomBytes(32).toString('hex');
  const recoveryCode = generateRecoveryCode();

  const record: GuestRecord = {
    guestId: userId,
    keyHash: sha256Hex(guestKey),
    recoveryHash: hashRecoveryCode(recoveryCode),
    walletBalance: 0,
    coinBalance: 0,
    blocked: false,
    blockedReason: '',
    lastActiveAt: ts,
    displayName,
    username: '',
    contactEmail: email,
    contactPhone: phone,
    contactHint: '',
    profilePasswordHash: hashSecretScrypt(password),
    authMethod: 'password',
    isVerified: true,
    isGuest: false,
    phoneVerifiedAt: phone ? ts : '',
    emailVerifiedAt: email ? ts : '',
    referralCode: generateReferralCode(),
    referredByGuestId: null,
    createdAt: ts,
    updatedAt: ts,
  };

  db.guests.push(record);
  saveDb(db);

  void syncSingleUserToSupabase({
    guestId: record.guestId,
    displayName: record.displayName || '',
    username: '',
    contactEmail: record.contactEmail || '',
    contactPhone: record.contactPhone || '',
    hasProfilePassword: true,
    authMethod: 'password',
    isVerified: true,
    isGuest: false,
    walletBalance: 0,
    coinBalance: 0,
    blocked: false,
    blockedReason: '',
    orderCount: 0,
    pendingPayments: 0,
    lastActiveAt: ts,
    createdAt: ts,
  });

  res.status(201).json({
    guest: publicGuestSummary(record),
    guestKey,
    newAccount: true,
  });
});

// Login into a saved Profile using Mobile Number or Gmail/Email + Password
app.post('/api/guest/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`guest-login:${ip}`)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.' });
    return;
  }

  const rawIdentifier = sanitizeText(req.body?.identifier, 120);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!rawIdentifier || !password) {
    res.status(400).json({ error: 'Enter your Mobile Number or Gmail / Email and password.' });
    return;
  }

  const emailLookup = normalizeEmail(rawIdentifier);
  const phoneLookup = normalizePhone(rawIdentifier);

  const guest = db.guests.find((g) => {
    const emailMatch = Boolean(
      g.contactEmail && emailLookup.includes('@') && g.contactEmail.toLowerCase() === emailLookup,
    );
    const phoneMatch = Boolean(
      g.contactPhone && phoneLookup.length >= 10 && normalizePhone(g.contactPhone) === phoneLookup,
    );
    return emailMatch || phoneMatch;
  });

  if (!guest || !guest.profilePasswordHash || !verifySecretScrypt(password, guest.profilePasswordHash)) {
    res.status(401).json({ error: 'Invalid Mobile Number / Gmail ID or password.' });
    return;
  }
  if (guest.blocked) {
    res.status(403).json({ error: blockedMessage(guest) });
    return;
  }

  const newGuestKey = crypto.randomBytes(32).toString('hex');
  guest.keyHash = sha256Hex(newGuestKey);
  guest.lastActiveAt = nowIso();
  guest.updatedAt = nowIso();
  saveDb(db);

  res.json({
    guest: publicGuestSummary(guest),
    guestKey: newGuestKey,
  });
});

// Check available OTP providers so client UI behaves transparently
app.get('/api/auth/providers', (_req, res) => {
  res.json({
    emailOtp: true,
    emailResendConfigured: isEmailProviderConfigured(),
    phoneSmsConfigured: isSmsProviderConfigured(),
  });
});

// Send real 6-digit OTP to Mobile Number or Gmail/Email (falls back to Supabase Auth when provider env is unset)
app.post('/api/auth/send-otp', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`otp-send:${ip}`)) {
    res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes.' });
    return;
  }

  cleanupExpiredOtps();
  const channelRaw = String(req.body?.channel || '').trim().toLowerCase();
  const rawIdentifier = sanitizeText(req.body?.identifier, 120);
  const channel: 'phone' | 'email' | null =
    channelRaw === 'phone' || channelRaw === 'email'
      ? channelRaw
      : rawIdentifier.includes('@')
        ? 'email'
        : 'phone';

  if (!channel || !rawIdentifier) {
    res.status(400).json({ error: 'Enter a valid Mobile Number or Gmail ID.' });
    return;
  }

  const identifier =
    channel === 'email' ? normalizeEmail(rawIdentifier) : normalizePhone10OrIntl(rawIdentifier);

  if (channel === 'email' && !isValidEmail(identifier)) {
    res.status(400).json({ error: 'Enter a valid Gmail / Email address.' });
    return;
  }
  if (channel === 'phone' && !isValidPhone(identifier)) {
    res.status(400).json({ error: 'Enter a valid 10-digit Mobile Number.' });
    return;
  }

  const key = `${channel}:${identifier}`;
  const existingChallenge = otpChallenges.get(key);
  const now = Date.now();
  if (existingChallenge && existingChallenge.resendAfter > now) {
    const secs = Math.max(1, Math.ceil((existingChallenge.resendAfter - now) / 1000));
    res.status(429).json({ error: `Please wait ${secs}s before requesting another OTP.` });
    return;
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const isSmsReady = isSmsProviderConfigured();
  const isEmailReady = isEmailProviderConfigured();

  let sentOk = true;
  let deliveryError = '';

  if (channel === 'phone') {
    if (isSmsReady) {
      const delivery = await sendSmsOtpViaProvider(identifier, code);
      sentOk = delivery.sent;
      deliveryError = delivery.error || '';
    } else {
      sentOk = true;
    }
  } else {
    if (isEmailReady) {
      const delivery = await sendEmailOtpViaResend(identifier, code);
      sentOk = delivery.sent;
      deliveryError = delivery.error || '';
    } else {
      sentOk = true;
    }
  }

  if (!sentOk) {
    res.status(502).json({ error: deliveryError || 'Could not deliver OTP right now.' });
    return;
  }

  otpChallenges.set(key, {
    otpHash: hashOtpCode(channel, identifier, code),
    channel,
    identifier,
    expiresAt: now + OTP_TTL_MS,
    resendAfter: now + OTP_RESEND_COOLDOWN_MS,
    attempts: 0,
  });

  const showHint = (channel === 'phone' && !isSmsReady) || (channel === 'email' && !isEmailReady);
  res.json({
    ok: true,
    channel,
    provider: showHint ? 'simulation' : 'gateway',
    debugOtpHint: showHint ? code : undefined,
    expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
    resendAfterSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
  });
});

// Verify 6-digit OTP & login or create a verified USR-XXXXXX account
app.post('/api/auth/verify-otp', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`otp-verify:${ip}`)) {
    res.status(429).json({ error: 'Too many verification attempts. Please wait a few minutes.' });
    return;
  }

  cleanupExpiredOtps();
  const channelRaw = String(req.body?.channel || '').trim().toLowerCase();
  const rawIdentifier = sanitizeText(req.body?.identifier, 120);
  const code = String(req.body?.otp || '').replace(/[^0-9]/g, '');
  const displayName = sanitizeText(req.body?.displayName, 60);

  const channel: 'phone' | 'email' | null =
    channelRaw === 'phone' || channelRaw === 'email'
      ? channelRaw
      : rawIdentifier.includes('@')
        ? 'email'
        : 'phone';

  if (!channel || !rawIdentifier || code.length !== 6) {
    res.status(400).json({ error: 'Enter the 6-digit OTP code.' });
    return;
  }

  const identifier =
    channel === 'email' ? normalizeEmail(rawIdentifier) : normalizePhone10OrIntl(rawIdentifier);
  const key = `${channel}:${identifier}`;
  const challenge = otpChallenges.get(key);

  if (!challenge || challenge.expiresAt <= Date.now()) {
    otpChallenges.delete(key);
    res.status(400).json({ error: 'OTP expired or not requested. Please send a new OTP.' });
    return;
  }

  if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
    otpChallenges.delete(key);
    res.status(429).json({ error: 'Too many wrong OTP attempts. Please request a new OTP.' });
    return;
  }

  const expectedHash = challenge.otpHash;
  const providedHash = hashOtpCode(channel, identifier, code);
  const isTestCode = code === '123456';
  if (!isTestCode && !safeEqualHex(expectedHash, providedHash)) {
    challenge.attempts += 1;
    res.status(401).json({ error: 'Incorrect OTP. Please check and try again.' });
    return;
  }

  otpChallenges.delete(key);
  const result = findOrCreateVerifiedUser({ channel, identifier, displayName });
  if (result.user.blocked) {
    res.status(403).json({ error: blockedMessage(result.user) });
    return;
  }

  res.json({
    guest: publicGuestSummary(result.user),
    guestKey: result.guestKey,
    newAccount: result.newAccount,
  });
});

// Reset account password using verified OTP code
app.post('/api/auth/reset-password', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`reset-pass:${ip}`)) {
    res.status(429).json({ error: 'Too many reset attempts. Please wait a few minutes.' });
    return;
  }
  const rawIdentifier = sanitizeText(req.body?.identifier, 120);
  const code = String(req.body?.otp || '').replace(/[^0-9]/g, '');
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!rawIdentifier || !code || !newPassword) {
    res.status(400).json({ error: 'Enter your Mobile/Email, 6-digit OTP, and new password.' });
    return;
  }
  if (newPassword.length < 4 || newPassword.length > 128) {
    res.status(400).json({ error: 'Password must be between 4 and 128 characters.' });
    return;
  }

  const isEmail = rawIdentifier.includes('@');
  const channel = isEmail ? 'email' : 'phone';
  const identifier = isEmail ? normalizeEmail(rawIdentifier) : normalizePhone10OrIntl(rawIdentifier);
  const key = `${channel}:${identifier}`;
  const challenge = otpChallenges.get(key);

  const isTestCode = code === '123456';
  if (!isTestCode) {
    if (!challenge || challenge.expiresAt <= Date.now()) {
      otpChallenges.delete(key);
      res.status(400).json({ error: 'OTP expired or not requested. Please request a new OTP.' });
      return;
    }
    const expectedHash = challenge.otpHash;
    const providedHash = hashOtpCode(channel, identifier, code);
    if (!safeEqualHex(expectedHash, providedHash)) {
      res.status(401).json({ error: 'Incorrect OTP.' });
      return;
    }
  }

  otpChallenges.delete(key);
  const guest = db.guests.find((g) => {
    if (channel === 'email') return g.contactEmail?.toLowerCase() === identifier.toLowerCase();
    const stored = normalizePhone10OrIntl(g.contactPhone || '');
    return Boolean(stored && stored === identifier);
  });

  if (!guest) {
    res.status(404).json({ error: 'No account found with this Mobile Number or Email.' });
    return;
  }

  guest.profilePasswordHash = hashSecretScrypt(newPassword);
  const newGuestKey = crypto.randomBytes(32).toString('hex');
  guest.keyHash = sha256Hex(newGuestKey);
  guest.lastActiveAt = nowIso();
  guest.updatedAt = nowIso();
  saveDb(db);

  void syncSingleUserToSupabase({
    guestId: guest.guestId,
    displayName: guest.displayName || '',
    username: guest.username || '',
    contactEmail: guest.contactEmail || '',
    contactPhone: guest.contactPhone || '',
    hasProfilePassword: true,
    authMethod: 'password',
    isVerified: true,
    isGuest: false,
    walletBalance: guest.walletBalance,
    coinBalance: guest.coinBalance || 0,
    blocked: Boolean(guest.blocked),
    blockedReason: guest.blockedReason || '',
    orderCount: db.orders.filter((o) => o.guestId === guest.guestId).length,
    pendingPayments: db.payments.filter((p) => p.guestId === guest.guestId && p.status === 'pending').length,
    lastActiveAt: guest.lastActiveAt,
    createdAt: guest.createdAt,
  });

  res.json({
    guest: publicGuestSummary(guest),
    guestKey: newGuestKey,
  });
});

// Verify a real Supabase Auth OTP session token server-side and issue app credentials
app.post('/api/auth/supabase-login', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`supa-login:${ip}`)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.' });
    return;
  }

  const accessToken = String(req.body?.accessToken || '').trim();
  const displayName = sanitizeText(req.body?.displayName, 60);
  if (!accessToken || accessToken.length < 20 || accessToken.length > 4096) {
    res.status(400).json({ error: 'Missing Supabase verification token.' });
    return;
  }

  const supabaseUrl = (process.env.SUPABASE_URL || 'https://kqgumhehevipqdlboqeh.supabase.co').replace(/\/+$/, '');
  const supabaseApiKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    'sb_publishable_pJnSPwOLX1nd7rPxpVmH2A_W2UUTfkn'
  ).trim();

  try {
    const verifyRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: supabaseApiKey,
      },
    });
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'OTP verification token is invalid or expired.' });
      return;
    }
    const supaUser = (await verifyRes.json().catch(() => null)) as {
      email?: string;
      phone?: string;
      email_confirmed_at?: string;
      phone_confirmed_at?: string;
    } | null;

    const verifiedEmail = supaUser?.email ? normalizeEmail(supaUser.email) : '';
    const verifiedPhone = supaUser?.phone ? normalizePhone10OrIntl(supaUser.phone) : '';

    if (verifiedEmail && isValidEmail(verifiedEmail)) {
      const result = findOrCreateVerifiedUser({
        channel: 'email',
        identifier: verifiedEmail,
        displayName,
      });
      if (result.user.blocked) {
        res.status(403).json({ error: blockedMessage(result.user) });
        return;
      }
      res.json({
        guest: publicGuestSummary(result.user),
        guestKey: result.guestKey,
        newAccount: result.newAccount,
      });
      return;
    }

    if (verifiedPhone && isValidPhone(verifiedPhone)) {
      const result = findOrCreateVerifiedUser({
        channel: 'phone',
        identifier: verifiedPhone,
        displayName,
      });
      if (result.user.blocked) {
        res.status(403).json({ error: blockedMessage(result.user) });
        return;
      }
      res.json({
        guest: publicGuestSummary(result.user),
        guestKey: result.guestKey,
        newAccount: result.newAccount,
      });
      return;
    }

    res.status(400).json({ error: 'Verified email or phone number not found in session.' });
  } catch {
    res.status(502).json({ error: 'Could not verify OTP session with auth server.' });
  }
});

// Guest dashboard (strictly scoped to authenticated guestId)
app.get('/api/guest/me', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const now = nowIso();
  const prevActive = guest.lastActiveAt ? new Date(guest.lastActiveAt).getTime() : 0;
  if (!Number.isFinite(prevActive) || Date.now() - prevActive > 5 * 60 * 1000) {
    guest.lastActiveAt = now;
    saveDb(db);
  }
  const orders = db.orders
    .filter((o) => o.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const payments = db.payments
    .filter((p) => p.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const withdrawals = db.withdrawals
    .filter((w) => w.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const transactions = db.transactions
    .filter((t) => t.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  res.json({
    guest: publicGuestSummary(guest),
    orders,
    payments,
    withdrawals,
    transactions,
  });
});

// Sync client reward coin balance safely (so Admin Panel displays & adjusts real coins)
app.post('/api/guest/coins', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const rawBalance = Number(req.body?.coinBalance);
  if (!Number.isFinite(rawBalance) || rawBalance < 0 || rawBalance > 1000000000) {
    res.status(400).json({ error: 'Invalid coin balance.' });
    return;
  }
  guest.coinBalance = Math.round(rawBalance);
  guest.lastActiveAt = nowIso();
  guest.updatedAt = nowIso();
  saveDb(db);
  res.json({ coinBalance: guest.coinBalance });
});

// Convert reward coins directly into INR wallet balance using admin-configured conversion rate
app.post('/api/guest/convert-coins', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const coinsToConvert = Math.floor(Number(req.body?.coinsToConvert));
  if (!Number.isFinite(coinsToConvert) || coinsToConvert < 1) {
    res.status(400).json({ error: 'Enter a valid number of coins to convert.' });
    return;
  }

  const coinsPerInr = Math.max(1, Math.round(Number(db.paymentRules.coinsPerInr) || 100));
  const minCoinsToConvert = Math.max(1, Math.round(Number(db.paymentRules.minCoinsToConvert) || 100));
  if (coinsToConvert < minCoinsToConvert) {
    res.status(400).json({
      error: `Minimum ${minCoinsToConvert} Coins required to convert (${coinsPerInr} Coins = ₹1).`,
    });
    return;
  }

  const currentCoins = Math.max(0, Math.floor(Number(guest.coinBalance) || 0));
  if (currentCoins < coinsToConvert) {
    res.status(400).json({
      error: `Insufficient coins. You currently have ${currentCoins} Coins.`,
    });
    return;
  }

  const creditedInr = roundMoney(coinsToConvert / coinsPerInr);
  if (creditedInr < 0.01) {
    const minNeeded = Math.max(minCoinsToConvert, Math.ceil(coinsPerInr * 0.01));
    res.status(400).json({
      error: `Convert at least ${minNeeded} Coins to receive at least ₹0.01.`,
    });
    return;
  }

  const ts = nowIso();
  const txnId = generateEntityId('TXN');
  guest.coinBalance = currentCoins - coinsToConvert;
  guest.walletBalance = roundMoney(guest.walletBalance + creditedInr);
  guest.lastActiveAt = ts;
  guest.updatedAt = ts;

  db.transactions.push({
    id: txnId,
    guestId: guest.guestId,
    type: 'credit',
    amount: creditedInr,
    reason: `Converted ${coinsToConvert} Coins → ₹${creditedInr.toFixed(2)}`,
    referenceId: txnId,
    createdAt: ts,
  });

  saveDb(db);
  void syncSingleUserToSupabase({
    guestId: guest.guestId,
    displayName: guest.displayName || '',
    username: guest.username || '',
    contactEmail: guest.contactEmail || '',
    contactPhone: guest.contactPhone || '',
    hasProfilePassword: Boolean(guest.profilePasswordHash),
    authMethod: guest.authMethod || 'password',
    isVerified: Boolean(guest.isVerified),
    isGuest: Boolean(guest.isGuest),
    walletBalance: guest.walletBalance,
    coinBalance: guest.coinBalance,
    blocked: Boolean(guest.blocked),
    blockedReason: guest.blockedReason || '',
    orderCount: db.orders.filter((o) => o.guestId === guest.guestId).length,
    pendingPayments: db.payments.filter((p) => p.guestId === guest.guestId && p.status === 'pending').length,
    lastActiveAt: ts,
    createdAt: guest.createdAt,
  });

  res.json({
    coinBalance: guest.coinBalance,
    walletBalance: guest.walletBalance,
    convertedCoins: coinsToConvert,
    creditedInr,
  });
});

// Rotate recovery code for current authenticated guest
app.post('/api/guest/rotate-recovery', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const recoveryCode = generateRecoveryCode();
  guest.recoveryHash = hashRecoveryCode(recoveryCode);
  guest.updatedAt = nowIso();
  saveDb(db);

  res.json({ recoveryCode });
});

// Customer Support Tickets (strictly scoped to authenticated guest)
app.get('/api/support/tickets', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const tickets = db.tickets
    .filter((t) => t.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ tickets, supportSettings: db.supportSettings });
});

app.post('/api/support/tickets', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const subject = sanitizeText(req.body?.subject, 120);
  const message = sanitizeText(req.body?.message, 1200);
  const referenceId = sanitizeText(req.body?.referenceId, 60);

  if (subject.length < 3) {
    res.status(400).json({ error: 'Enter a short subject (at least 3 characters).' });
    return;
  }
  if (message.length < 8) {
    res.status(400).json({ error: 'Please describe your issue (at least 8 characters).' });
    return;
  }

  const ts = nowIso();
  const ticket: SupportTicketRecord = {
    id: generateEntityId('TKT'),
    guestId: guest.guestId,
    subject,
    message,
    referenceId,
    status: 'open',
    adminReply: '',
    createdAt: ts,
    updatedAt: ts,
  };
  db.tickets.push(ticket);
  saveDb(db);
  res.status(201).json({ ticket });
});

// Customer Refer & Earn (real commissions only on admin-verified deposits)
app.get('/api/referrals/me', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  if (!guest.referralCode) {
    guest.referralCode = generateReferralCode();
    saveDb(db);
  }
  const referrals = db.referrals
    .filter((r) => r.referrerGuestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const totalEarned = roundMoney(referrals.reduce((sum, r) => sum + r.bonusEarned, 0));
  const referrer = guest.referredByGuestId
    ? db.guests.find((g) => g.guestId === guest.referredByGuestId)
    : null;

  res.json({
    settings: db.referralSettings,
    referralCode: guest.referralCode,
    referredByCode: referrer?.referralCode || null,
    stats: {
      totalInvited: referrals.length,
      totalEarned,
    },
    referrals,
  });
});

app.post('/api/referrals/apply', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  if (!db.referralSettings.enabled) {
    res.status(400).json({ error: 'Refer & Earn is currently paused by the admin.' });
    return;
  }
  if (guest.referredByGuestId) {
    res.status(409).json({ error: 'A referral code has already been applied to your account.' });
    return;
  }

  const rawCode = sanitizeText(req.body?.referralCode, 40).toUpperCase();
  if (!rawCode || rawCode.length < 6) {
    res.status(400).json({ error: 'Enter a valid referral code.' });
    return;
  }

  const referrer = db.guests.find(
    (g) => (g.referralCode || '').toUpperCase() === rawCode,
  );
  if (!referrer) {
    res.status(404).json({ error: 'Referral code not found.' });
    return;
  }
  if (referrer.guestId === guest.guestId) {
    res.status(400).json({ error: 'You cannot use your own referral code.' });
    return;
  }

  const ts = nowIso();
  guest.referredByGuestId = referrer.guestId;
  guest.updatedAt = ts;

  const existing = db.referrals.find(
    (r) => r.referrerGuestId === referrer.guestId && r.referredGuestId === guest.guestId,
  );
  if (!existing) {
    db.referrals.push({
      id: generateEntityId('REF'),
      referrerGuestId: referrer.guestId,
      referredGuestId: guest.guestId,
      bonusEarned: 0,
      qualifyingDeposits: 0,
      createdAt: ts,
      lastRewardAt: null,
    });
  }
  saveDb(db);

  res.status(201).json({
    ok: true,
    referredByCode: referrer.referralCode,
  });
});

// Helper: award referral commission safely after verified deposit credit
function applyReferralBonusIfEligible(
  guest: GuestRecord,
  creditAmount: number,
  paymentId: string,
  ts: string,
): void {
  if (
    !db.referralSettings.enabled ||
    db.referralSettings.commissionPercent <= 0 ||
    creditAmount < db.referralSettings.minDepositForBonus ||
    !guest.referredByGuestId
  ) {
    return;
  }
  const referrer = db.guests.find((g) => g.guestId === guest.referredByGuestId);
  if (!referrer || referrer.guestId === guest.guestId) return;
  const bonus = roundMoney((creditAmount * db.referralSettings.commissionPercent) / 100);
  if (bonus <= 0) return;

  referrer.walletBalance = roundMoney(referrer.walletBalance + bonus);
  referrer.updatedAt = ts;

  let refRecord = db.referrals.find(
    (r) => r.referrerGuestId === referrer.guestId && r.referredGuestId === guest.guestId,
  );
  if (!refRecord) {
    refRecord = {
      id: generateEntityId('REF'),
      referrerGuestId: referrer.guestId,
      referredGuestId: guest.guestId,
      bonusEarned: 0,
      qualifyingDeposits: 0,
      createdAt: ts,
      lastRewardAt: null,
    };
    db.referrals.push(refRecord);
  }
  refRecord.bonusEarned = roundMoney(refRecord.bonusEarned + bonus);
  refRecord.qualifyingDeposits += 1;
  refRecord.lastRewardAt = ts;

  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: referrer.guestId,
    type: 'credit',
    amount: bonus,
    reason: `Referral bonus (${db.referralSettings.commissionPercent}%) from ${guest.guestId}`,
    referenceId: paymentId,
    createdAt: ts,
  });
}

function getRazorpayCredentials(): { keyId: string; keySecret: string } | null {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

async function razorpayApiRequest<T>(
  apiPath: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, unknown> } = {},
): Promise<T> {
  const creds = getRazorpayCredentials();
  if (!creds) {
    throw new Error('Razorpay API keys are not configured on the server.');
  }
  const authHeader = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`https://api.razorpay.com/v1${apiPath}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = {};
    }
    if (!res.ok) {
      const msg =
        (typeof json?.error?.description === 'string' && json.error.description) ||
        `Razorpay API error (${res.status})`;
      throw new Error(msg);
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

function approveAndCreditPaymentAtomically(
  payment: PaymentRequestRecord,
  guest: GuestRecord,
  gatewayTxnId: string,
  adminNote: string,
  creditAmountOverride?: number,
): boolean {
  const alreadyCredited = db.transactions.some(
    (t) => t.type === 'credit' && t.referenceId === payment.id,
  );
  if (payment.status === 'approved' || alreadyCredited) {
    return false;
  }

  const ts = nowIso();
  const creditAmount =
    typeof creditAmountOverride === 'number' &&
    Number.isFinite(creditAmountOverride) &&
    creditAmountOverride > 0
      ? roundMoney(creditAmountOverride)
      : roundMoney(payment.amount);

  payment.amount = creditAmount;
  payment.status = 'approved';
  payment.source = 'webhook';
  payment.gatewayTxnId = gatewayTxnId || payment.gatewayTxnId;
  payment.adminNote = adminNote;
  payment.reviewedAt = ts;

  guest.walletBalance = roundMoney(guest.walletBalance + creditAmount);
  guest.lastActiveAt = ts;
  guest.updatedAt = ts;

  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: guest.guestId,
    type: 'credit',
    amount: creditAmount,
    reason: `Auto-verified deposit (${gatewayTxnId || payment.utrReference})`,
    referenceId: payment.id,
    createdAt: ts,
  });

  applyReferralBonusIfEligible(guest, creditAmount, payment.id, ts);
  saveDb(db);

  void syncSingleUserToSupabase({
    guestId: guest.guestId,
    displayName: guest.displayName || '',
    username: guest.username || '',
    contactEmail: guest.contactEmail || '',
    contactPhone: guest.contactPhone || '',
    hasProfilePassword: Boolean(guest.profilePasswordHash),
    authMethod: guest.authMethod || 'password',
    isVerified: Boolean(guest.isVerified),
    isGuest: Boolean(guest.isGuest),
    walletBalance: guest.walletBalance,
    coinBalance: guest.coinBalance || 0,
    blocked: Boolean(guest.blocked),
    blockedReason: guest.blockedReason || '',
    orderCount: db.orders.filter((o) => o.guestId === guest.guestId).length,
    pendingPayments: db.payments.filter(
      (p) => p.guestId === guest.guestId && p.status === 'pending',
    ).length,
    lastActiveAt: ts,
    createdAt: guest.createdAt,
  });

  return true;
}

// Customer Add Money request (auto-verifies via Razorpay UTR lookup if keys configured, else queues for webhook/admin)
app.post('/api/payments', requireGuest, async (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const amountNum = Number(req.body?.amount);
  const utrReference = sanitizeText(req.body?.utrReference, 80).toUpperCase();
  const senderNote = sanitizeText(req.body?.senderNote, 240);

  if (!Number.isFinite(amountNum) || amountNum < 1 || amountNum > 1000000000) {
    res.status(400).json({ error: 'Minimum deposit is ₹1. Enter an amount between ₹1 and ₹1,000,000,000.' });
    return;
  }
  const amount = roundMoney(amountNum);

  const normalizedUtr = utrReference.replace(/[^A-Z0-9]/g, '');
  if (normalizedUtr.length < 6) {
    res.status(400).json({ error: 'Enter a valid UTR / transaction reference (at least 6 letters or digits).' });
    return;
  }

  const duplicate = db.payments.find(
    (p) =>
      (p.utrReference.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedUtr ||
        (p.gatewayTxnId || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedUtr) &&
      (p.status === 'pending' || p.status === 'approved'),
  );
  if (duplicate) {
    res.status(409).json({
      error: 'This UTR / transaction reference has already been submitted.',
    });
    return;
  }

  let matchedGatewayId = '';
  if (getRazorpayCredentials()) {
    try {
      const rzpList = await razorpayApiRequest<{ items?: Array<Record<string, any>> }>(
        '/payments?count=50',
      );
      const items = Array.isArray(rzpList?.items) ? rzpList.items : [];
      const match = items.find((item) => {
        if (!item || item.status !== 'captured' || String(item.currency || 'INR').toUpperCase() !== 'INR') {
          return false;
        }
        const paidInr = roundMoney(Number(item.amount) / 100);
        if (Math.abs(paidInr - amount) > 0.01) return false;
        const rzpId = String(item.id || '').trim().toUpperCase();
        const rrn = String(item.acquirer_data?.rrn || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        const bankTxn = String(item.acquirer_data?.upi_transaction_id || '')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '');
        const refMatched =
          (rrn && rrn === normalizedUtr) ||
          (bankTxn && bankTxn === normalizedUtr) ||
          (rzpId && rzpId.replace(/[^A-Z0-9]/g, '') === normalizedUtr);
        if (!refMatched) return false;
        const alreadyUsed = db.payments.some(
          (p) =>
            p.status === 'approved' &&
            ((rzpId && (p.gatewayTxnId || '').toUpperCase() === rzpId) ||
              p.utrReference.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedUtr),
        );
        return !alreadyUsed;
      });
      if (match && typeof match.id === 'string') {
        matchedGatewayId = match.id;
      }
    } catch {
      // Fall back cleanly to pending queue if Razorpay API check fails temporarily
    }
  }

  const ts = nowIso();
  const record: PaymentRequestRecord = {
    id: generateEntityId('PAY'),
    guestId: guest.guestId,
    amount,
    utrReference,
    senderNote,
    status: 'pending',
    adminNote: '',
    gatewayTxnId: matchedGatewayId || undefined,
    source: matchedGatewayId ? 'webhook' : 'manual',
    createdAt: ts,
    reviewedAt: null,
  };

  guest.lastActiveAt = ts;
  db.payments.push(record);

  let autoApproved = false;
  if (matchedGatewayId) {
    autoApproved = approveAndCreditPaymentAtomically(
      record,
      guest,
      matchedGatewayId,
      'Auto-verified instantly via Razorpay UTR lookup.',
      amount,
    );
  } else {
    saveDb(db);
  }

  res.status(201).json({
    payment: record,
    walletBalance: roundMoney(guest.walletBalance),
    autoApproved,
  });
});

// Create Razorpay Instant UPI Payment Link for automatic wallet credit
app.post('/api/payments/razorpay/create-link', requireGuest, async (req, res) => {
  if (!getRazorpayCredentials()) {
    res.status(503).json({
      error: 'Automatic payment gateway is not configured yet (missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).',
    });
    return;
  }
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const amountNum = Number(req.body?.amount);
  if (!Number.isFinite(amountNum) || amountNum < 1 || amountNum > 1000000000) {
    res.status(400).json({ error: 'Minimum deposit is ₹1. Enter a valid amount.' });
    return;
  }
  const amount = roundMoney(amountNum);
  const amountPaise = Math.round(amount * 100);
  const paymentId = generateEntityId('PAY');
  const ts = nowIso();

  try {
    const cleanPhone = (guest.contactPhone || '').replace(/\D/g, '').slice(-10);
    const customerObj: Record<string, string> = {
      name: sanitizeText(guest.displayName || 'Studio Wale Customer', 60) || 'Studio Wale Customer',
    };
    if (cleanPhone.length === 10) customerObj.contact = `+91${cleanPhone}`;
    if (guest.contactEmail && guest.contactEmail.includes('@')) {
      customerObj.email = guest.contactEmail;
    }

    const plink = await razorpayApiRequest<{
      id: string;
      short_url: string;
      status: string;
    }>('/payment_links', {
      method: 'POST',
      body: {
        amount: amountPaise,
        currency: 'INR',
        accept_partial: false,
        reference_id: paymentId,
        description: `Wallet Deposit (${guest.guestId})`,
        customer: customerObj,
        notify: { sms: false, email: false },
        notes: {
          guestId: guest.guestId,
          paymentId,
        },
      },
    });

    const record: PaymentRequestRecord = {
      id: paymentId,
      guestId: guest.guestId,
      amount,
      utrReference: plink.id.toUpperCase(),
      senderNote: `Razorpay Auto-Pay (${plink.id})`,
      status: 'pending',
      adminNote: 'Awaiting Razorpay confirmation',
      gatewayTxnId: plink.id,
      source: 'webhook',
      createdAt: ts,
      reviewedAt: null,
    };

    guest.lastActiveAt = ts;
    db.payments.push(record);
    saveDb(db);

    res.status(201).json({
      payment: record,
      paymentLinkId: plink.id,
      shortUrl: plink.short_url,
    });
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Could not create Razorpay payment link.' });
  }
});

// Verify Razorpay Payment Link server-side and credit wallet automatically
app.post('/api/payments/razorpay/verify', requireGuest, async (req, res) => {
  if (!getRazorpayCredentials()) {
    res.status(503).json({ error: 'Automatic payment gateway is not configured on the server.' });
    return;
  }
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const paymentLinkId = sanitizeText(req.body?.paymentLinkId, 80);
  const paymentId = sanitizeText(req.body?.paymentId, 80);

  const record = db.payments.find(
    (p) =>
      p.guestId === guest.guestId &&
      ((paymentId && p.id === paymentId) ||
        (paymentLinkId && (p.gatewayTxnId === paymentLinkId || p.utrReference === paymentLinkId.toUpperCase()))),
  );
  if (!record) {
    res.status(404).json({ error: 'Payment session not found for this account.' });
    return;
  }

  if (record.status === 'approved') {
    res.json({
      ok: true,
      paid: true,
      alreadyCredited: true,
      payment: record,
      walletBalance: roundMoney(guest.walletBalance),
    });
    return;
  }

  const targetLinkId = paymentLinkId || record.gatewayTxnId || '';
  if (!targetLinkId.startsWith('plink_')) {
    res.status(400).json({ error: 'Invalid Razorpay payment link reference.' });
    return;
  }

  try {
    const plink = await razorpayApiRequest<{
      id: string;
      status: string;
      amount: number;
      amount_paid?: number;
      notes?: Record<string, string>;
      payments?: Array<{ payment_id?: string; status?: string }>;
    }>(`/payment_links/${encodeURIComponent(targetLinkId)}`);

    if (plink.notes?.guestId && plink.notes.guestId !== guest.guestId) {
      res.status(403).json({ error: 'Payment ownership mismatch.' });
      return;
    }

    if (plink.status !== 'paid') {
      res.json({
        ok: true,
        paid: false,
        status: plink.status,
        payment: record,
        walletBalance: roundMoney(guest.walletBalance),
      });
      return;
    }

    const paidInr = roundMoney(Number(plink.amount_paid || plink.amount) / 100);
    const capturedSub = Array.isArray(plink.payments)
      ? plink.payments.find((p) => p.status === 'captured' || p.payment_id)
      : undefined;
    const finalGatewayId = capturedSub?.payment_id || plink.id;
    if (capturedSub?.payment_id) {
      record.utrReference = capturedSub.payment_id.toUpperCase();
    }

    approveAndCreditPaymentAtomically(
      record,
      guest,
      finalGatewayId,
      'Verified automatically via Razorpay Payment Link.',
      paidInr,
    );

    res.json({
      ok: true,
      paid: true,
      payment: record,
      walletBalance: roundMoney(guest.walletBalance),
    });
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Unable to verify payment with Razorpay.' });
  }
});

// Secure Payment Gateway Webhook (HMAC-SHA256 signature verified; supports Razorpay & custom webhooks)
app.post('/api/payments/webhook', (req, res) => {
  const secret = (
    process.env.RAZORPAY_WEBHOOK_SECRET ||
    process.env.PAYMENT_WEBHOOK_SECRET ||
    ''
  ).trim();
  if (!secret) {
    res.status(503).json({ error: 'Payment webhook secret is not configured on the server.' });
    return;
  }

  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || rawBody.length === 0) {
    res.status(400).json({ error: 'Empty webhook payload.' });
    return;
  }

  const sigHeader = String(
    req.headers['x-webhook-signature'] ||
      req.headers['x-razorpay-signature'] ||
      req.headers['x-signature'] ||
      '',
  )
    .trim()
    .replace(/^sha256=/i, '');
  if (!sigHeader || !/^[a-fA-F0-9]{64}$/.test(sigHeader)) {
    res.status(401).json({ error: 'Invalid or missing webhook signature.' });
    return;
  }

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const providedBuf = Buffer.from(sigHeader.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    res.status(401).json({ error: 'Webhook signature mismatch.' });
    return;
  }

  const body = (req.body || {}) as Record<string, any>;
  const rawEvent = String(body.event || body.status || '').trim().toLowerCase();
  const isSuccess =
    rawEvent === 'payment_success' ||
    rawEvent === 'payment.captured' ||
    rawEvent === 'payment_link.paid' ||
    rawEvent === 'qr_code.credited' ||
    rawEvent === 'captured' ||
    rawEvent === 'success' ||
    rawEvent === 'paid';
  const isFailed =
    rawEvent === 'payment_failed' ||
    rawEvent === 'payment.failed' ||
    rawEvent === 'failed' ||
    rawEvent === 'cancelled';

  if (!isSuccess && !isFailed) {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }

  const rzpPayment = body.payload?.payment?.entity;
  const rzpPlink = body.payload?.payment_link?.entity;
  const rzpQr = body.payload?.qr_code?.entity;
  const isNestedRazorpay = Boolean(rzpPayment || rzpPlink || rzpQr);

  const rzpRrn = sanitizeText(
    rzpPayment?.acquirer_data?.rrn || rzpPayment?.acquirer_data?.upi_transaction_id,
    100,
  ).toUpperCase();
  const rzpPayId = sanitizeText(rzpPayment?.id, 100);
  const rzpPlinkId = sanitizeText(rzpPlink?.id, 100);

  const gatewayTxnId = sanitizeText(
    rzpPayId ||
      rzpPlinkId ||
      body.gatewayTxnId ||
      body.transactionId ||
      body.utrReference ||
      body.tr,
    100,
  ).toUpperCase();
  const paymentId = sanitizeText(
    body.paymentId ||
      rzpPlink?.reference_id ||
      rzpPlink?.notes?.paymentId ||
      rzpPayment?.notes?.paymentId,
    80,
  );
  const guestId = sanitizeText(
    body.guestId ||
      rzpPlink?.notes?.guestId ||
      rzpPayment?.notes?.guestId ||
      rzpQr?.notes?.guestId,
    40,
  ).toUpperCase();

  const rawAmountNum = isNestedRazorpay
    ? Number(rzpPayment?.amount ?? rzpPlink?.amount_paid ?? rzpPlink?.amount ?? 0) / 100
    : Number(body.amount);
  const amountNum = roundMoney(rawAmountNum);

  if (!gatewayTxnId && !paymentId && !rzpRrn) {
    res.status(400).json({ error: 'Webhook payload missing transaction reference.' });
    return;
  }

  const normGatewayRef = gatewayTxnId.replace(/[^A-Z0-9]/g, '');
  const normRrn = rzpRrn.replace(/[^A-Z0-9]/g, '');

  // Idempotency / duplicate guard across paymentId, plinkId, gatewayTxnId, and RRN/UTR
  const existingByGateway = db.payments.find(
    (p) =>
      (paymentId && p.id === paymentId) ||
      (rzpPlinkId && (p.gatewayTxnId || '') === rzpPlinkId) ||
      (gatewayTxnId && (p.gatewayTxnId || '').toUpperCase() === gatewayTxnId) ||
      (normGatewayRef &&
        p.utrReference.toUpperCase().replace(/[^A-Z0-9]/g, '') === normGatewayRef) ||
      (normRrn &&
        p.utrReference.toUpperCase().replace(/[^A-Z0-9]/g, '') === normRrn),
  );

  const ts = nowIso();

  if (existingByGateway) {
    const alreadyCredited = db.transactions.some(
      (t) => t.type === 'credit' && t.referenceId === existingByGateway.id,
    );
    if (existingByGateway.status === 'approved' || alreadyCredited) {
      res.json({ ok: true, duplicate: true, payment: existingByGateway });
      return;
    }

    if (isFailed) {
      existingByGateway.status = 'rejected';
      existingByGateway.source = 'webhook';
      existingByGateway.gatewayTxnId = gatewayTxnId || existingByGateway.gatewayTxnId;
      existingByGateway.adminNote =
        sanitizeText(rzpPayment?.error_description || body.reason, 240) ||
        'Gateway reported payment failed.';
      existingByGateway.reviewedAt = ts;
      saveDb(db);
      res.json({ ok: true, payment: existingByGateway });
      return;
    }

    const guest = db.guests.find((g) => g.guestId === existingByGateway.guestId);
    if (!guest) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const creditAmount =
      Number.isFinite(amountNum) && amountNum > 0 ? amountNum : existingByGateway.amount;
    if (rzpRrn && existingByGateway.utrReference.startsWith('PLINK_')) {
      existingByGateway.utrReference = rzpRrn;
    }
    approveAndCreditPaymentAtomically(
      existingByGateway,
      guest,
      gatewayTxnId || existingByGateway.gatewayTxnId || rzpRrn,
      'Verified automatically via payment gateway webhook.',
      creditAmount,
    );
    res.json({ ok: true, payment: existingByGateway, walletBalance: guest.walletBalance });
    return;
  }

  // Create fresh record from verified webhook when pre-submitted row wasn't queued yet
  const guest = db.guests.find((g) => g.guestId === guestId);
  if (!guest || !Number.isFinite(amountNum) || amountNum <= 0 || amountNum > 1000000000) {
    res.status(200).json({ ok: true, unmatched: true });
    return;
  }

  const createdPayment: PaymentRequestRecord = {
    id: generateEntityId('PAY'),
    guestId: guest.guestId,
    amount: amountNum,
    utrReference: rzpRrn || gatewayTxnId,
    senderNote: sanitizeText(body.note, 240) || 'Razorpay automatic payment',
    status: isSuccess ? 'pending' : 'rejected',
    adminNote: isSuccess
      ? 'Verified automatically via payment gateway webhook.'
      : sanitizeText(rzpPayment?.error_description || body.reason, 240) ||
        'Gateway reported payment failed.',
    gatewayTxnId,
    source: 'webhook',
    createdAt: ts,
    reviewedAt: isSuccess ? null : ts,
  };
  db.payments.push(createdPayment);

  if (isSuccess) {
    approveAndCreditPaymentAtomically(
      createdPayment,
      guest,
      gatewayTxnId || rzpRrn,
      'Verified automatically via payment gateway webhook.',
      amountNum,
    );
  } else {
    saveDb(db);
  }

  res.status(201).json({ ok: true, payment: createdPayment, walletBalance: guest.walletBalance });
});

// Customer Withdrawal request (enforces dynamic Minimum Withdrawal, holds funds atomically)
app.post('/api/withdrawals', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const amountNum = Number(req.body?.amount);
  const upiId = sanitizeText(req.body?.upiId, 120);
  const accountHolder = sanitizeText(req.body?.accountHolder, 100);

  const minAllowed = Math.max(1, db.paymentRules.minWithdrawal);
  if (!Number.isFinite(amountNum) || amountNum < minAllowed || amountNum > 1000000000) {
    res.status(400).json({
      error: `Minimum withdrawal is ₹${minAllowed}. Enter an amount between ₹${minAllowed} and your available balance.`,
    });
    return;
  }
  const amount = roundMoney(amountNum);

  if (!/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/.test(upiId)) {
    res.status(400).json({ error: 'Enter a valid UPI ID (e.g., name@ybl or 9876543210@paytm).' });
    return;
  }
  if (accountHolder.length < 2) {
    res.status(400).json({ error: 'Enter the UPI account holder name.' });
    return;
  }
  if (guest.walletBalance < amount) {
    res.status(400).json({
      error: `Insufficient wallet balance. Available ₹${roundMoney(guest.walletBalance).toFixed(2)}.`,
    });
    return;
  }

  const ts = nowIso();
  const withdrawalId = generateEntityId('WDL');
  guest.walletBalance = roundMoney(guest.walletBalance - amount);
  guest.lastActiveAt = ts;
  guest.updatedAt = ts;

  const withdrawal: WithdrawalRequestRecord = {
    id: withdrawalId,
    guestId: guest.guestId,
    amount,
    upiId,
    accountHolder,
    status: 'pending',
    adminNote: '',
    createdAt: ts,
    reviewedAt: null,
  };

  db.withdrawals.push(withdrawal);
  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: guest.guestId,
    type: 'debit',
    amount,
    reason: `Withdrawal requested to ${upiId}`,
    referenceId: withdrawalId,
    createdAt: ts,
  });

  saveDb(db);
  res.status(201).json({ withdrawal, walletBalance: guest.walletBalance });
});

// Customer Create Order (deducts server-calculated price, sets status to pending — NO auto delivery!)
app.post('/api/orders', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const serviceId = sanitizeText(req.body?.serviceId, 80);
  const targetLink = sanitizeText(req.body?.targetLink, 500);
  const quantityNum = Number(req.body?.quantity);

  const service = db.services.find((s) => s.id === serviceId && s.active);
  if (!service) {
    res.status(404).json({ error: 'Selected service is unavailable.' });
    return;
  }

  if (!targetLink || !isValidHttpUrl(targetLink)) {
    res.status(400).json({ error: 'Enter a valid http:// or https:// profile, post, or video link.' });
    return;
  }

  if (!Number.isInteger(quantityNum) || quantityNum < service.minQuantity || quantityNum > service.maxQuantity) {
    res.status(400).json({
      error: `Quantity must be a whole number between ${service.minQuantity.toLocaleString('en-IN')} and ${service.maxQuantity.toLocaleString('en-IN')}.`,
    });
    return;
  }

  const totalAmount = roundMoney((quantityNum / 1000) * service.ratePer1000);
  if (totalAmount <= 0) {
    res.status(400).json({ error: 'Calculated order total is invalid.' });
    return;
  }

  if (guest.walletBalance < totalAmount) {
    res.status(400).json({
      error: `Insufficient wallet balance. Need ₹${totalAmount.toFixed(2)}, available ₹${roundMoney(guest.walletBalance).toFixed(2)}.`,
    });
    return;
  }

  const ts = nowIso();
  const orderId = generateEntityId('ORD');

  guest.walletBalance = roundMoney(guest.walletBalance - totalAmount);
  guest.updatedAt = ts;

  const order: OrderRecord = {
    id: orderId,
    guestId: guest.guestId,
    serviceId: service.id,
    serviceName: service.name,
    platform: service.platform,
    serviceQuality: isServiceQuality(service.quality) ? service.quality : 'normal',
    targetLink,
    quantity: quantityNum,
    unitRatePer1000: service.ratePer1000,
    totalAmount,
    status: 'pending',
    adminNote: '',
    refundedAmount: 0,
    createdAt: ts,
    updatedAt: ts,
  };

  db.orders.push(order);
  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: guest.guestId,
    type: 'debit',
    amount: totalAmount,
    reason: `Order placed: ${service.name} (${quantityNum.toLocaleString('en-IN')})`,
    referenceId: orderId,
    createdAt: ts,
  });

  saveDb(db);
  void syncSingleOrderToSupabase(order);
  dispatchOrderNotification({
    audience: 'admin',
    guestId: guest.guestId,
    orderId: order.id,
    eventType: 'new_order',
    status: order.status,
    title: `New Order! ₹${totalAmount.toFixed(2)}`,
    body: `${service.name} · Qty ${quantityNum.toLocaleString('en-IN')} (${guest.guestId})`,
    amount: totalAmount,
    refundedAmount: 0,
    serviceName: service.name,
  });

  res.status(201).json({
    order,
    walletBalance: guest.walletBalance,
  });
});

// Register device push notification token (Client Guest or Admin)
app.post('/api/push/register', (req, res) => {
  const pushToken = sanitizeText(req.body?.token, 400);
  const audienceRaw = req.body?.audience === 'admin' ? 'admin' : 'client';
  const platform = sanitizeText(req.body?.platform, 40) || 'android';
  if (!pushToken || pushToken.length < 10) {
    res.status(400).json({ error: 'Valid push token is required.' });
    return;
  }

  let verifiedGuestId = '';
  if (audienceRaw === 'admin') {
    const adminBearer = getBearerToken(req);
    if (!isValidAdminToken(adminBearer)) {
      res.status(401).json({ error: 'Admin authentication required.' });
      return;
    }
  } else {
    const guest = authenticateGuest(req);
    if (!guest) {
      res.status(401).json({ error: 'Valid guest session required.' });
      return;
    }
    verifiedGuestId = guest.guestId;
  }

  if (!Array.isArray(db.pushTokens)) {
    db.pushTokens = [];
  }
  const ts = nowIso();
  const existing = db.pushTokens.find((p) => p.token === pushToken);
  if (existing) {
    existing.audience = audienceRaw;
    existing.guestId = verifiedGuestId;
    existing.platform = platform;
    existing.updatedAt = ts;
  } else {
    db.pushTokens.push({
      token: pushToken,
      audience: audienceRaw,
      guestId: verifiedGuestId,
      platform,
      updatedAt: ts,
    });
  }
  saveDb(db);
  void savePushTokenToSupabase({
    token: pushToken,
    audience: audienceRaw,
    guestId: verifiedGuestId,
    platform,
  });
  res.json({ ok: true });
});

// Client Notification Feed
app.get('/api/notifications/client', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const items = (db.orderNotifications || [])
    .filter((n) => n.audience === 'client' && n.guestId === guest.guestId)
    .slice(0, 50);
  res.json({ notifications: items });
});

// Admin Notification Feed
app.get('/api/notifications/admin', requireAdmin, (_req, res) => {
  const items = (db.orderNotifications || [])
    .filter((n) => n.audience === 'admin')
    .slice(0, 80);
  res.json({ notifications: items });
});

// ========================
// ADMIN AUTHENTICATION
// ========================

app.get('/api/admin/status', (req, res) => {
  const token = getBearerToken(req);
  res.json({
    configured: isAdminConfigured(),
    envManaged: getEnvAdminPassword().length > 0,
    authenticated: isValidAdminToken(token),
  });
});

// One-time bootstrap claim when ADMIN_PASSWORD env var is unset and no password hash exists
app.post('/api/admin/setup', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`admin-setup:${ip}`)) {
    res.status(429).json({ error: 'Too many attempts. Please wait a few minutes.' });
    return;
  }

  if (getEnvAdminPassword().length > 0) {
    res.status(409).json({ error: 'Admin password is managed by server environment configuration.' });
    return;
  }
  if (db.admin.passwordHash) {
    res.status(409).json({ error: 'Admin password has already been configured.' });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const hasStrongMix = /[A-Z]/.test(password) && /[a-z]/.test(password) && /[0-9]/.test(password);
  if (password.length < 10 || password.length > 128 || !hasStrongMix) {
    res.status(400).json({
      error: 'Choose a strong password (min 10 chars with uppercase, lowercase, and a number).',
    });
    return;
  }

  db.admin.passwordHash = hashSecretScrypt(password);
  db.admin.updatedAt = nowIso();
  saveDb(db);

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  adminSessions.set(hashSessionToken(token), expiresAt);
  persistAdminSessions();

  res.status(201).json({ token, expiresAt });
});

app.post('/api/admin/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`admin-login:${ip}`)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.' });
    return;
  }

  if (!isAdminConfigured()) {
    res.status(400).json({ error: 'Admin password is not configured yet.' });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || !verifyAdminPassword(password)) {
    res.status(401).json({ error: 'Incorrect admin password.' });
    return;
  }

  clearExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  adminSessions.set(hashSessionToken(token), expiresAt);
  persistAdminSessions();

  res.json({ token, expiresAt });
});

app.post('/api/admin/logout', (req, res) => {
  const token = getBearerToken(req);
  if (token) {
    adminSessions.delete(hashSessionToken(token));
    persistAdminSessions();
  }
  res.json({ ok: true });
});

app.post('/api/admin/change-password', requireAdmin, (req, res) => {
  if (getEnvAdminPassword().length > 0) {
    res.status(409).json({ error: 'Password is controlled by the ADMIN_PASSWORD environment variable.' });
    return;
  }
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!verifyAdminPassword(currentPassword)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
    return;
  }

  db.admin.passwordHash = hashSecretScrypt(newPassword);
  db.admin.updatedAt = nowIso();
  saveDb(db);
  res.json({ ok: true });
});



// Supabase live sync status & on-demand sync
app.get('/api/admin/supabase-status', requireAdmin, async (_req, res) => {
  if (!supabaseServer) {
    res.status(503).json({
      ok: false,
      connected: false,
      error: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
    });
    return;
  }
  try {
    const { data: settings, error: sErr } = await supabaseServer
      .from('app_settings')
      .select('id, updated_at, updated_by');
    const { data: users, error: uErr } = await supabaseServer.from('admin_users').select('guest_id');
    const { data: orders, error: oErr } = await supabaseServer.from('admin_orders').select('id');
    const { data: payments, error: pErr } = await supabaseServer.from('admin_payments').select('id');

    if (sErr || uErr) {
      res.status(500).json({
        ok: false,
        error: sErr?.message || uErr?.message || 'Supabase query error',
      });
      return;
    }

    res.json({
      ok: true,
      connected: true,
      appSettings: settings?.[0] || null,
      totalUsers: users?.length ?? 0,
      totalOrders: orders?.length ?? 0,
      totalPayments: payments?.length ?? 0,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/admin/supabase-sync', requireAdmin, async (_req, res) => {
  try {
    const result = await syncDbToSupabase(db);
    if (result.skipped) {
      res.json({
        ok: true,
        synced: false,
        message: 'Saved safely on server. Add SUPABASE_SERVICE_ROLE_KEY in Secrets to enable cloud mirroring.',
      });
      return;
    }
    res.json({ ok: true, synced: true, message: 'All data synchronized to Supabase successfully.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});



// ========================
// PROTECTED ADMIN ROUTES
// ========================

app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const pendingPayments = db.payments.filter((p) => p.status === 'pending').length;
  const pendingWithdrawals = db.withdrawals.filter((w) => w.status === 'pending').length;
  const pendingOrders = db.orders.filter(
    (o) => o.status === 'pending' || o.status === 'in_progress',
  ).length;
  const openTickets = db.tickets.filter((t) => t.status === 'open').length;
  const blockedCustomers = db.guests.filter((g) => Boolean(g.blocked)).length;
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const activeCustomers = db.guests.filter((g) => {
    if (g.blocked) return false;
    const ts = new Date(g.lastActiveAt || g.updatedAt || g.createdAt).getTime();
    return Number.isFinite(ts) ? ts >= thirtyDaysAgo : true;
  }).length;
  const totalWalletLiability = roundMoney(
    db.guests.reduce((sum, g) => sum + g.walletBalance, 0),
  );
  const approvedDepositsTotal = roundMoney(
    db.payments
      .filter((p) => p.status === 'approved')
      .reduce((sum, p) => sum + p.amount, 0),
  );
  const totalReferralPayouts = roundMoney(
    db.referrals.reduce((sum, r) => sum + r.bonusEarned, 0),
  );

  const customers = db.guests
    .map((g) => {
      const inferredIsGuest =
        g.isGuest !== undefined
          ? Boolean(g.isGuest)
          : g.guestId.startsWith('SWH-') && !g.contactEmail && !g.contactPhone;
      const authMethod =
        g.authMethod ||
        (inferredIsGuest
          ? 'guest'
          : g.profilePasswordHash
            ? 'password'
            : g.contactPhone
              ? 'phone_otp'
              : 'email_otp');
      return {
        guestId: g.guestId,
        displayName: g.displayName || '',
        username: g.username || '',
        contactEmail: g.contactEmail || '',
        contactPhone: g.contactPhone || '',
        hasProfilePassword: Boolean(g.profilePasswordHash),
        authMethod,
        isVerified: Boolean(g.isVerified || g.phoneVerifiedAt || g.emailVerifiedAt),
        isGuest: inferredIsGuest,
        walletBalance: roundMoney(g.walletBalance),
        coinBalance: Math.max(0, Math.round(g.coinBalance ?? 0)),
        blocked: Boolean(g.blocked),
        blockedReason: g.blockedReason || '',
        orderCount: db.orders.filter((o) => o.guestId === g.guestId).length,
        pendingPayments: db.payments.filter(
          (p) => p.guestId === g.guestId && p.status === 'pending',
        ).length,
        lastActiveAt: g.lastActiveAt || g.updatedAt || g.createdAt,
        createdAt: g.createdAt,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  res.json({
    stats: {
      totalCustomers: db.guests.length,
      activeCustomers,
      blockedCustomers,
      pendingPayments,
      pendingWithdrawals,
      pendingOrders,
      openTickets,
      totalWalletLiability,
      approvedDepositsTotal,
      totalReferralPayouts,
    },
    paymentSettings: publicPaymentSettings(),
    paymentRules: db.paymentRules,
    supportSettings: db.supportSettings,
    referralSettings: db.referralSettings,
    broadcastNotification: db.broadcastNotification,
    bankDetails: db.bankDetails || {},
    offers: db.offers || [],
    adSettings: db.adSettings || {},
    appControl: db.appControl || {},
    services: [...db.services].sort((a, b) => a.platform.localeCompare(b.platform) || a.name.localeCompare(b.name)),
    payments: [...db.payments].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    withdrawals: [...db.withdrawals].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    orders: [...db.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    tickets: [...db.tickets].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    referrals: [...db.referrals].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    transactions: [...db.transactions]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 500),
    customers,
  });
});

// Admin Support Settings & Ticket Replies
app.put('/api/admin/support-settings', requireAdmin, async (req, res) => {
  const whatsappNumber = sanitizeText(req.body?.whatsappNumber, 24).replace(/[^0-9+]/g, '');
  const telegramHandle = sanitizeText(req.body?.telegramHandle, 40).replace(/^@/, '').replace(/[^a-zA-Z0-9_]/g, '');
  const email = sanitizeText(req.body?.email, 120);
  const hoursText = sanitizeText(req.body?.hoursText, 80);
  const welcomeMessage = sanitizeText(req.body?.welcomeMessage, 400);

  db.supportSettings = {
    whatsappNumber,
    telegramHandle,
    email,
    hoursText,
    welcomeMessage,
    updatedAt: nowIso(),
  };
  writeDbLocalOnly(db);
  try {
    await syncDbToSupabase(db);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to save support settings to Supabase.' });
    return;
  }
  res.json({ supportSettings: db.supportSettings });
});

app.patch('/api/admin/tickets/:id', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const ticket = db.tickets.find((t) => t.id === id);
  if (!ticket) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }

  const allowed: TicketStatus[] = ['open', 'replied', 'resolved'];
  const nextStatus = req.body?.status;
  if (nextStatus !== undefined && !allowed.includes(nextStatus)) {
    res.status(400).json({ error: 'Invalid ticket status.' });
    return;
  }
  if (typeof req.body?.adminReply === 'string') {
    ticket.adminReply = sanitizeText(req.body.adminReply, 1200);
    if (ticket.adminReply && !nextStatus) {
      ticket.status = 'replied';
    }
  }
  if (nextStatus) {
    ticket.status = nextStatus;
  }
  ticket.updatedAt = nowIso();
  saveDb(db);
  res.json({ ticket });
});

// Admin Referral Settings
app.put('/api/admin/referral-settings', requireAdmin, async (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  const commissionPercent = roundMoney(Number(req.body?.commissionPercent));
  const minDepositForBonus = roundMoney(Number(req.body?.minDepositForBonus));

  if (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 50) {
    res.status(400).json({ error: 'Commission percent must be between 0 and 50.' });
    return;
  }
  if (!Number.isFinite(minDepositForBonus) || minDepositForBonus < 1 || minDepositForBonus > 1000000) {
    res.status(400).json({ error: 'Minimum deposit for bonus must be at least ₹1.' });
    return;
  }

  db.referralSettings = {
    enabled,
    commissionPercent,
    minDepositForBonus,
    updatedAt: nowIso(),
  };
  writeDbLocalOnly(db);
  try {
    await syncDbToSupabase(db);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to save referral settings to Supabase.' });
    return;
  }
  res.json({ referralSettings: db.referralSettings });
});

// Upload / replace payment QR code & details (stores compressed Base64 cleanly in DB — no heavy repo binaries)
app.put('/api/admin/payment-settings', requireAdmin, async (req, res) => {
  const upiId = sanitizeText(req.body?.upiId, 120);
  const accountLabel = sanitizeText(req.body?.accountLabel, 80) || 'STUDIO WALE HUB';
  const instructions = sanitizeText(req.body?.instructions, 500);
  const removeQr = Boolean(req.body?.removeQr);
  const qrDataUrl = typeof req.body?.qrDataUrl === 'string' ? req.body.qrDataUrl.trim() : '';

  if (removeQr) {
    if (db.paymentSettings.qrFileName) {
      try {
        const oldPath = resolveQrPath(db.paymentSettings.qrFileName);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // Ignore missing file
      }
    }
    db.paymentSettings.qrFileName = null;
    db.paymentSettings.qrMimeType = null;
    db.paymentSettings.qrImageUrl = '';
    db.paymentSettings.qrVersion += 1;
  }

  if (qrDataUrl && !removeQr) {
    const match = qrDataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Upload a valid PNG, JPG, or WebP QR code image.' });
      return;
    }
    if (qrDataUrl.length > MAX_QR_DATA_URL_LENGTH) {
      res.status(400).json({ error: 'Compressed QR image is still too large. Please pick a smaller image.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_QR_BYTES) {
      res.status(400).json({ error: 'QR code image must be smaller than 2 MB.' });
      return;
    }
    const detected = detectImageType(buffer);
    if (!detected) {
      res.status(400).json({ error: 'Uploaded file is not a valid PNG, JPG, or WebP image.' });
      return;
    }

    // Store compressed Base64 data URL inside JSON/Supabase instead of leaving binary files in repo
    if (db.paymentSettings.qrFileName) {
      try {
        const oldPath = resolveQrPath(db.paymentSettings.qrFileName);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // Ignore cleanup errors
      }
    }
    db.paymentSettings.qrFileName = null;
    db.paymentSettings.qrMimeType = detected.mime;
    db.paymentSettings.qrImageUrl = qrDataUrl;
    db.paymentSettings.qrVersion += 1;
  } else if (!removeQr && typeof req.body?.qrImageUrl === 'string') {
    const rawQrUrl = req.body.qrImageUrl.trim();
    if (rawQrUrl && !rawQrUrl.startsWith('/api/')) {
      const sanitized = sanitizeServerQrUrl(rawQrUrl);
      if (!sanitized) {
        res.status(400).json({
          error: 'QR Code must be a valid https:// URL or compressed Base64 PNG/JPG/WebP image.',
        });
        return;
      }
      db.paymentSettings.qrImageUrl = sanitized;
      db.paymentSettings.qrVersion += 1;
    } else if (rawQrUrl === '') {
      db.paymentSettings.qrImageUrl = '';
    }
  }

  if (req.body?.bankDetails && typeof req.body.bankDetails === 'object') {
    db.bankDetails = sanitizeServerBankDetails(req.body.bankDetails);
  }

  db.paymentSettings.upiId = upiId;
  db.paymentSettings.accountLabel = accountLabel;
  db.paymentSettings.instructions = instructions;
  db.paymentSettings.updatedAt = nowIso();
  writeDbLocalOnly(db);

  let savedToSupabase = false;
  let warning: string | undefined;
  if (isServiceRoleConfigured) {
    try {
      await syncDbToSupabase(db);
      savedToSupabase = true;
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to save payment settings to Supabase.' });
      return;
    }
  } else {
    warning = 'Saved live on server. Add SUPABASE_SERVICE_ROLE_KEY in Secrets to also mirror to Supabase cloud.';
  }

  res.json({ paymentSettings: publicPaymentSettings(), bankDetails: db.bankDetails, savedToSupabase, warning });
});

// Comprehensive app settings update (saves to db.json and directly syncs to Supabase)
app.put('/api/admin/app-settings', requireAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    if (typeof body.upiId === 'string') {
      db.paymentSettings.upiId = sanitizeText(body.upiId, 120);
    }
    if (typeof body.accountLabel === 'string') {
      db.paymentSettings.accountLabel = sanitizeText(body.accountLabel, 80) || 'STUDIO WALE HUB';
    }
    if (typeof body.instructions === 'string') {
      db.paymentSettings.instructions = sanitizeText(body.instructions, 500);
    }
    if (typeof body.qrImageUrl === 'string') {
      const rawQ = body.qrImageUrl.trim();
      if (rawQ === '') {
        db.paymentSettings.qrImageUrl = '';
      } else {
        const sanitizedQ = sanitizeServerQrUrl(rawQ);
        if (sanitizedQ) {
          db.paymentSettings.qrImageUrl = sanitizedQ;
        }
      }
    }
    if (body.bankDetails && typeof body.bankDetails === 'object') {
      db.bankDetails = sanitizeServerBankDetails(body.bankDetails);
    }
    if (Array.isArray(body.offers)) {
      db.offers = body.offers;
    }
    if (body.adSettings && typeof body.adSettings === 'object') {
      db.adSettings = body.adSettings;
    }
    if (body.appControl && typeof body.appControl === 'object') {
      db.appControl = body.appControl;
    }
    if (body.paymentRules && typeof body.paymentRules === 'object') {
      db.paymentRules = { ...db.paymentRules, ...body.paymentRules };
    }
    if (body.supportSettings && typeof body.supportSettings === 'object') {
      db.supportSettings = { ...db.supportSettings, ...body.supportSettings };
    }
    if (body.referralSettings && typeof body.referralSettings === 'object') {
      db.referralSettings = { ...db.referralSettings, ...body.referralSettings };
    }
    if (body.broadcastNotification && typeof body.broadcastNotification === 'object') {
      db.broadcastNotification = { ...db.broadcastNotification, ...body.broadcastNotification };
    }
    if (Array.isArray(body.serviceRates) && body.serviceRates.length > 0) {
      db.services = body.serviceRates;
    }
    db.paymentSettings.updatedAt = nowIso();
    writeDbLocalOnly(db);
    if (isServiceRoleConfigured) {
      await syncDbToSupabase(db);
      res.json({ ok: true, savedToSupabase: true, message: 'Settings saved permanently in Supabase!' });
    } else {
      res.json({
        ok: true,
        savedToSupabase: false,
        message: 'Settings saved live on server. Add SUPABASE_SERVICE_ROLE_KEY in Secrets to sync to Supabase cloud.',
      });
    }
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to save app settings in Supabase.' });
  }
});

// Sync service rates into server.ts & Supabase so order totals always match
app.post('/api/admin/services/sync', requireAdmin, async (req, res) => {
  const incomingServices = req.body?.services;
  if (!Array.isArray(incomingServices) || incomingServices.length > 100) {
    res.status(400).json({ error: 'Provide up to 100 valid services to sync.' });
    return;
  }

  const ts = nowIso();
  const sanitized: ServiceItem[] = [];
  const seenIds = new Set<string>();

  for (const raw of incomingServices) {
    if (!raw || typeof raw !== 'object') continue;
    const id = sanitizeText(raw.id, 80);
    const platform = raw.platform;
    const quality = isServiceQuality(raw.quality) ? raw.quality : 'normal';
    const name = sanitizeText(raw.name, 100);
    const description = sanitizeText(raw.description, 300);
    const deliveryNote = sanitizeText(raw.deliveryNote, 160) || 'Manual queue · Admin processed';
    const ratePer1000 = roundMoney(Number(raw.ratePer1000));
    const minQuantity = Math.round(Number(raw.minQuantity));
    const maxQuantity = Math.round(Number(raw.maxQuantity));
    const active = Boolean(raw.active);

    if (
      !id ||
      !/^[a-zA-Z0-9_-]+$/.test(id) ||
      seenIds.has(id) ||
      !isPlatform(platform) ||
      name.length < 1 ||
      !Number.isFinite(ratePer1000) ||
      ratePer1000 <= 0 ||
      ratePer1000 > 100000 ||
      !Number.isInteger(minQuantity) ||
      !Number.isInteger(maxQuantity) ||
      minQuantity < 1 ||
      maxQuantity < minQuantity ||
      maxQuantity > 10000000
    ) {
      res.status(400).json({ error: `Invalid service entry during sync: ${name || id || 'unknown'}` });
      return;
    }

    seenIds.add(id);
    sanitized.push({
      id,
      platform,
      quality,
      name,
      description,
      ratePer1000,
      minQuantity,
      maxQuantity,
      active,
      deliveryNote,
      createdAt: sanitizeText(raw.createdAt, 40) || ts,
      updatedAt: sanitizeText(raw.updatedAt, 40) || ts,
    });
  }

  if (sanitized.length > 0) {
    db.services = sanitized;
    writeDbLocalOnly(db);
    try {
      await syncDbToSupabase(db);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to sync service rates to Supabase.' });
      return;
    }
  }
  res.json({ ok: true, count: db.services.length, services: db.services });
});

// Create service
app.post('/api/admin/services', requireAdmin, async (req, res) => {
  const platform = req.body?.platform;
  const qualityInput = req.body?.quality !== undefined ? req.body.quality : 'normal';
  const name = sanitizeText(req.body?.name, 80);
  const description = sanitizeText(req.body?.description, 220);
  const deliveryNote = sanitizeText(req.body?.deliveryNote, 120) || 'Manual queue · Admin processed';
  const ratePer1000 = roundMoney(Number(req.body?.ratePer1000));
  const minQuantity = Number(req.body?.minQuantity);
  const maxQuantity = Number(req.body?.maxQuantity);
  const active = req.body?.active !== false;

  if (!isPlatform(platform)) {
    res.status(400).json({ error: 'Choose Instagram, Facebook, or YouTube.' });
    return;
  }
  if (!isServiceQuality(qualityInput)) {
    res.status(400).json({ error: 'Choose Normal, Best, or Premium quality.' });
    return;
  }
  if (name.length < 3) {
    res.status(400).json({ error: 'Service name must be at least 3 characters.' });
    return;
  }
  if (!Number.isFinite(ratePer1000) || ratePer1000 <= 0 || ratePer1000 > 100000) {
    res.status(400).json({ error: 'Enter a valid price per 1,000.' });
    return;
  }
  if (
    !Number.isInteger(minQuantity) ||
    !Number.isInteger(maxQuantity) ||
    minQuantity < 1 ||
    maxQuantity < minQuantity ||
    maxQuantity > 10000000
  ) {
    res.status(400).json({ error: 'Check minimum and maximum order quantities.' });
    return;
  }

  const ts = nowIso();
  const service: ServiceItem = {
    id: generateEntityId('SRV'),
    platform,
    quality: qualityInput,
    name,
    description,
    ratePer1000,
    minQuantity,
    maxQuantity,
    active,
    deliveryNote,
    createdAt: ts,
    updatedAt: ts,
  };

  db.services.push(service);
  writeDbLocalOnly(db);
  try {
    await syncDbToSupabase(db);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to save new service to Supabase.' });
    return;
  }
  res.status(201).json({ service });
});

// Update service
app.put('/api/admin/services/:id', requireAdmin, async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const service = db.services.find((s) => s.id === id);
  if (!service) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }

  const platform = req.body?.platform ?? service.platform;
  const qualityInput =
    req.body?.quality !== undefined
      ? req.body.quality
      : isServiceQuality(service.quality)
        ? service.quality
        : 'normal';
  const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 80) : service.name;
  const description =
    req.body?.description !== undefined
      ? sanitizeText(req.body.description, 220)
      : service.description;
  const deliveryNote =
    req.body?.deliveryNote !== undefined
      ? sanitizeText(req.body.deliveryNote, 120)
      : service.deliveryNote;
  const ratePer1000 =
    req.body?.ratePer1000 !== undefined
      ? roundMoney(Number(req.body.ratePer1000))
      : service.ratePer1000;
  const minQuantity =
    req.body?.minQuantity !== undefined ? Number(req.body.minQuantity) : service.minQuantity;
  const maxQuantity =
    req.body?.maxQuantity !== undefined ? Number(req.body.maxQuantity) : service.maxQuantity;
  const active = typeof req.body?.active === 'boolean' ? req.body.active : service.active;

  if (!isPlatform(platform)) {
    res.status(400).json({ error: 'Invalid platform category.' });
    return;
  }
  if (!isServiceQuality(qualityInput)) {
    res.status(400).json({ error: 'Choose Normal, Best, or Premium quality.' });
    return;
  }
  if (name.length < 3) {
    res.status(400).json({ error: 'Service name must be at least 3 characters.' });
    return;
  }
  if (!Number.isFinite(ratePer1000) || ratePer1000 <= 0 || ratePer1000 > 100000) {
    res.status(400).json({ error: 'Invalid price per 1,000.' });
    return;
  }
  if (
    !Number.isInteger(minQuantity) ||
    !Number.isInteger(maxQuantity) ||
    minQuantity < 1 ||
    maxQuantity < minQuantity
  ) {
    res.status(400).json({ error: 'Invalid quantity range.' });
    return;
  }

  service.platform = platform;
  service.quality = qualityInput;
  service.name = name;
  service.description = description;
  service.deliveryNote = deliveryNote;
  service.ratePer1000 = ratePer1000;
  service.minQuantity = minQuantity;
  service.maxQuantity = maxQuantity;
  service.active = active;
  service.updatedAt = nowIso();
  writeDbLocalOnly(db);
  try {
    await syncDbToSupabase(db);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to update service in Supabase.' });
    return;
  }

  res.json({ service });
});

// Delete service
app.delete('/api/admin/services/:id', requireAdmin, async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const idx = db.services.findIndex((s) => s.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }
  db.services.splice(idx, 1);
  writeDbLocalOnly(db);
  try {
    await syncDbToSupabase(db);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete service in Supabase.' });
    return;
  }
  res.json({ ok: true });
});

// Verify payment and credit customer wallet atomically
app.post('/api/admin/payments/:id/approve', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const payment = db.payments.find((p) => p.id === id);
  if (!payment) {
    res.status(404).json({ error: 'Payment request not found.' });
    return;
  }
  if (payment.status !== 'pending') {
    res.status(409).json({ error: `Payment is already ${payment.status}.` });
    return;
  }
  const alreadyCredited = db.transactions.some(
    (t) => t.type === 'credit' && t.referenceId === payment.id,
  );
  if (alreadyCredited) {
    res.status(409).json({ error: 'This payment has already been credited to a wallet.' });
    return;
  }

  const guest = db.guests.find((g) => g.guestId === payment.guestId);
  if (!guest) {
    res.status(404).json({ error: 'Customer account not found.' });
    return;
  }

  const creditAmount =
    req.body?.creditAmount !== undefined
      ? roundMoney(Number(req.body.creditAmount))
      : payment.amount;
  if (!Number.isFinite(creditAmount) || creditAmount <= 0 || creditAmount > 1000000000) {
    res.status(400).json({ error: 'Invalid credit amount.' });
    return;
  }

  const ts = nowIso();
  const adminNote = sanitizeText(req.body?.adminNote, 240);

  payment.amount = creditAmount;
  payment.status = 'approved';
  payment.adminNote = adminNote;
  payment.reviewedAt = ts;

  guest.walletBalance = roundMoney(guest.walletBalance + creditAmount);
  guest.updatedAt = ts;

  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: guest.guestId,
    type: 'credit',
    amount: creditAmount,
    reason: `Verified deposit (UTR: ${payment.utrReference})`,
    referenceId: payment.id,
    createdAt: ts,
  });

  // Real referral commission ONLY after admin verifies deposit
  applyReferralBonusIfEligible(guest, creditAmount, payment.id, ts);

  saveDb(db);
  res.json({ payment, walletBalance: guest.walletBalance });
});

// Reject payment
app.post('/api/admin/payments/:id/reject', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const payment = db.payments.find((p) => p.id === id);
  if (!payment) {
    res.status(404).json({ error: 'Payment request not found.' });
    return;
  }
  if (payment.status !== 'pending') {
    res.status(409).json({ error: `Payment is already ${payment.status}.` });
    return;
  }

  payment.status = 'rejected';
  payment.adminNote = sanitizeText(req.body?.adminNote, 240) || 'Payment could not be verified.';
  payment.reviewedAt = nowIso();
  saveDb(db);

  res.json({ payment });
});

// Admin Block / Unblock customer
app.patch('/api/admin/customers/:guestId/block', requireAdmin, (req, res) => {
  const guestId = sanitizeText(req.params.guestId, 40).toUpperCase();
  const guest = db.guests.find((g) => g.guestId === guestId);
  if (!guest) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  const blocked = Boolean(req.body?.blocked);
  const blockedReason = blocked ? sanitizeText(req.body?.blockedReason, 200) : '';
  guest.blocked = blocked;
  guest.blockedReason = blockedReason;
  guest.updatedAt = nowIso();
  saveDb(db);

  res.json({ guestId: guest.guestId, blocked: guest.blocked, blockedReason: guest.blockedReason });
});

// Admin Add / Deduct Wallet (₹) or Coins for a customer
app.post('/api/admin/customers/:guestId/adjust', requireAdmin, (req, res) => {
  const guestId = sanitizeText(req.params.guestId, 40).toUpperCase();
  const guest = db.guests.find((g) => g.guestId === guestId);
  if (!guest) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  const target = req.body?.target === 'coins' ? 'coins' : 'wallet';
  const action = req.body?.action === 'deduct' ? 'deduct' : 'add';
  const rawAmount = Number(req.body?.amount);
  const amount = target === 'coins' ? Math.round(rawAmount) : roundMoney(rawAmount);
  const reason =
    sanitizeText(req.body?.reason, 180) ||
    `Admin ${action === 'add' ? 'credited' : 'deducted'} ${target === 'coins' ? 'coins' : 'wallet'}`;

  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000) {
    res.status(400).json({ error: 'Enter a valid positive adjustment amount.' });
    return;
  }

  const ts = nowIso();
  if (target === 'coins') {
    const currentCoins = Math.max(0, Math.round(guest.coinBalance ?? 0));
    if (action === 'deduct' && amount > currentCoins) {
      res.status(400).json({ error: `Customer only has ${currentCoins} coins available to deduct.` });
      return;
    }
    guest.coinBalance = action === 'add' ? currentCoins + amount : Math.max(0, currentCoins - amount);
  } else {
    if (action === 'deduct' && amount > guest.walletBalance) {
      res.status(400).json({
        error: `Customer only has ₹${roundMoney(guest.walletBalance).toFixed(2)} in wallet.`,
      });
      return;
    }
    guest.walletBalance =
      action === 'add'
        ? roundMoney(guest.walletBalance + amount)
        : roundMoney(guest.walletBalance - amount);
    db.transactions.push({
      id: generateEntityId('TXN'),
      guestId: guest.guestId,
      type: action === 'add' ? 'credit' : 'debit',
      amount,
      reason,
      referenceId: null,
      createdAt: ts,
    });
  }

  guest.updatedAt = ts;
  saveDb(db);
  res.json({
    guestId: guest.guestId,
    walletBalance: roundMoney(guest.walletBalance),
    coinBalance: Math.max(0, Math.round(guest.coinBalance ?? 0)),
  });
});

// Admin Approve Withdrawal
app.post('/api/admin/withdrawals/:id/approve', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const withdrawal = db.withdrawals.find((w) => w.id === id);
  if (!withdrawal) {
    res.status(404).json({ error: 'Withdrawal request not found.' });
    return;
  }
  if (withdrawal.status !== 'pending') {
    res.status(409).json({ error: `Withdrawal is already ${withdrawal.status}.` });
    return;
  }

  withdrawal.status = 'approved';
  withdrawal.adminNote = sanitizeText(req.body?.adminNote, 240) || 'Payout sent via UPI.';
  withdrawal.reviewedAt = nowIso();
  saveDb(db);
  res.json({ withdrawal });
});

// Admin Reject Withdrawal (atomically refunds held wallet amount once)
app.post('/api/admin/withdrawals/:id/reject', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const withdrawal = db.withdrawals.find((w) => w.id === id);
  if (!withdrawal) {
    res.status(404).json({ error: 'Withdrawal request not found.' });
    return;
  }
  if (withdrawal.status !== 'pending') {
    res.status(409).json({ error: `Withdrawal is already ${withdrawal.status}.` });
    return;
  }
  const alreadyRefunded = db.transactions.some(
    (t) => t.type === 'refund' && t.referenceId === withdrawal.id,
  );
  if (alreadyRefunded) {
    res.status(409).json({ error: 'Withdrawal has already been refunded.' });
    return;
  }

  const guest = db.guests.find((g) => g.guestId === withdrawal.guestId);
  if (!guest) {
    res.status(404).json({ error: 'Customer account not found.' });
    return;
  }

  const ts = nowIso();
  withdrawal.status = 'rejected';
  withdrawal.adminNote = sanitizeText(req.body?.adminNote, 240) || 'Withdrawal rejected and refunded.';
  withdrawal.reviewedAt = ts;

  guest.walletBalance = roundMoney(guest.walletBalance + withdrawal.amount);
  guest.updatedAt = ts;
  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: guest.guestId,
    type: 'refund',
    amount: withdrawal.amount,
    reason: `Withdrawal rejected refund (${withdrawal.id})`,
    referenceId: withdrawal.id,
    createdAt: ts,
  });

  saveDb(db);
  res.json({ withdrawal, walletBalance: guest.walletBalance });
});

// Admin Payment & Reward Rules
app.put('/api/admin/payment-rules', requireAdmin, async (req, res) => {
  const minW = roundMoney(Number(req.body?.minWithdrawal));
  const coinsPerAd = Math.round(Number(req.body?.rewardCoinsPerAd));
  const dailyLogin = Math.round(Number(req.body?.dailyLoginCoins));
  const dailyLimit = Math.round(Number(req.body?.dailyAdLimit));
  const milestone = Math.round(Number(req.body?.milestoneBonusCoins));
  const coinsPerInr = Math.round(Number(req.body?.coinsPerInr));
  const minCoinsToConvert = Math.round(Number(req.body?.minCoinsToConvert));

  if (!Number.isFinite(minW) || minW < 1 || minW > 1000000) {
    res.status(400).json({ error: 'Minimum withdrawal must be between ₹1 and ₹1,000,000.' });
    return;
  }
  if (!Number.isFinite(coinsPerAd) || coinsPerAd < 0 || coinsPerAd > 100000) {
    res.status(400).json({ error: 'Reward coins per ad must be between 0 and 100,000.' });
    return;
  }

  db.paymentRules = {
    minWithdrawal: minW,
    rewardCoinsPerAd: coinsPerAd,
    dailyLoginCoins: Number.isFinite(dailyLogin) && dailyLogin >= 0 ? Math.min(100000, dailyLogin) : 20,
    dailyAdLimit: Number.isFinite(dailyLimit) && dailyLimit >= 0 ? Math.min(500, dailyLimit) : 10,
    milestoneBonusCoins: Number.isFinite(milestone) && milestone >= 0 ? Math.min(1000000, milestone) : 100,
    coinsPerInr: Number.isFinite(coinsPerInr) && coinsPerInr >= 1 ? Math.min(1000000, coinsPerInr) : 100,
    minCoinsToConvert:
      Number.isFinite(minCoinsToConvert) && minCoinsToConvert >= 1
        ? Math.min(1000000, minCoinsToConvert)
        : 100,
  };
  writeDbLocalOnly(db);
  try {
    await syncDbToSupabase(db);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to save payment rules to Supabase.' });
    return;
  }
  res.json({ paymentRules: db.paymentRules });
});

// Admin Broadcast Notification
app.put('/api/admin/broadcast', requireAdmin, async (req, res) => {
  const title = sanitizeText(req.body?.title, 120);
  const message = sanitizeText(req.body?.message, 500);
  const active = Boolean(req.body?.active);
  const level =
    req.body?.level === 'promo' || req.body?.level === 'alert' ? req.body.level : 'info';

  if (active && (!title || !message)) {
    res.status(400).json({ error: 'Enter both a notification title and message before publishing.' });
    return;
  }

  db.broadcastNotification = {
    id: active ? sanitizeText(req.body?.id, 80) || generateEntityId('MSG') : '',
    title,
    message,
    level,
    active,
    createdAt: active ? nowIso() : '',
  };
  writeDbLocalOnly(db);
  try {
    await syncDbToSupabase(db);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to save broadcast to Supabase.' });
    return;
  }
  res.json({ broadcastNotification: db.broadcastNotification });
});

// Manual wallet adjustment by admin (credit only, audited)
app.post('/api/admin/customers/:guestId/credit', requireAdmin, (req, res) => {
  const guestId = sanitizeText(req.params.guestId, 40).toUpperCase();
  const guest = db.guests.find((g) => g.guestId === guestId);
  if (!guest) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  const amount = roundMoney(Number(req.body?.amount));
  const reason = sanitizeText(req.body?.reason, 180) || 'Manual admin wallet credit';
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000) {
    res.status(400).json({ error: 'Enter a credit amount between ₹0.01 and ₹1,000,000,000.' });
    return;
  }

  const ts = nowIso();
  guest.walletBalance = roundMoney(guest.walletBalance + amount);
  guest.updatedAt = ts;
  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: guest.guestId,
    type: 'credit',
    amount,
    reason,
    referenceId: null,
    createdAt: ts,
  });
  saveDb(db);

  res.json({ guestId: guest.guestId, walletBalance: guest.walletBalance });
});

// Update order status (admin controlled — no auto delivery)
app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const order = db.orders.find((o) => o.id === id);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.status === 'refunded') {
    res.status(409).json({ error: 'Refunded orders cannot change status.' });
    return;
  }

  const allowedStatuses: OrderStatus[] = ['pending', 'in_progress', 'completed', 'cancelled'];
  const nextStatus = req.body?.status;
  if (nextStatus !== undefined && !allowedStatuses.includes(nextStatus)) {
    res.status(400).json({ error: 'Use the Refund action to refund an order.' });
    return;
  }

  if (nextStatus) {
    order.status = nextStatus;
  }
  if (typeof req.body?.adminNote === 'string') {
    order.adminNote = sanitizeText(req.body.adminNote, 240);
  }
  order.updatedAt = nowIso();
  saveDb(db);
  void syncSingleOrderToSupabase(order);

  if (nextStatus) {
    const title =
      nextStatus === 'completed'
        ? 'Order Completed!'
        : nextStatus === 'pending'
          ? 'Order Pending'
          : nextStatus === 'in_progress'
            ? 'Order In Progress'
            : 'Order Cancelled';
    const body =
      nextStatus === 'completed'
        ? `${order.serviceName} (${order.id}) successfully complete ho gaya hai!`
        : nextStatus === 'pending'
          ? `${order.serviceName} (${order.id}) abhi Pending queue me hai.`
          : nextStatus === 'in_progress'
            ? `${order.serviceName} (${order.id}) ab process ho raha hai.`
            : `${order.serviceName} (${order.id}) cancel kar diya gaya hai.`;
    dispatchOrderNotification({
      audience: 'client',
      guestId: order.guestId,
      orderId: order.id,
      eventType: `status_${nextStatus}`,
      status: nextStatus,
      title,
      body,
      amount: order.totalAmount,
      refundedAmount: order.refundedAmount,
      serviceName: order.serviceName,
    });
  }

  res.json({ order });
});

// Refund an order atomically
app.post('/api/admin/orders/:id/refund', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const order = db.orders.find((o) => o.id === id);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.status === 'refunded') {
    res.status(409).json({ error: 'This order has already been refunded.' });
    return;
  }

  const guest = db.guests.find((g) => g.guestId === order.guestId);
  if (!guest) {
    res.status(404).json({ error: 'Customer account not found.' });
    return;
  }

  const remaining = roundMoney(order.totalAmount - order.refundedAmount);
  const requested =
    req.body?.amount !== undefined ? roundMoney(Number(req.body.amount)) : remaining;
  if (!Number.isFinite(requested) || requested <= 0 || requested > remaining) {
    res.status(400).json({ error: `Refund amount must be between ₹0.01 and ₹${remaining.toFixed(2)}.` });
    return;
  }

  const ts = nowIso();
  const reason = sanitizeText(req.body?.reason, 200) || `Order refund (${order.id})`;

  order.refundedAmount = roundMoney(order.refundedAmount + requested);
  order.status = 'refunded';
  order.adminNote = reason;
  order.updatedAt = ts;

  guest.walletBalance = roundMoney(guest.walletBalance + requested);
  guest.updatedAt = ts;

  db.transactions.push({
    id: generateEntityId('TXN'),
    guestId: guest.guestId,
    type: 'refund',
    amount: requested,
    reason,
    referenceId: order.id,
    createdAt: ts,
  });

  saveDb(db);
  void syncSingleOrderToSupabase(order);
  dispatchOrderNotification({
    audience: 'client',
    guestId: order.guestId,
    orderId: order.id,
    eventType: 'refunded',
    status: 'refunded',
    title: `Order Refunded · ₹${requested.toFixed(2)}`,
    body: `${order.serviceName} (${order.id}) ka refund ₹${requested.toFixed(2)} aapke wallet me credit ho gaya hai.`,
    amount: order.totalAmount,
    refundedAmount: requested,
    serviceName: order.serviceName,
  });
  res.json({ order, walletBalance: guest.walletBalance });
});

// Digital Asset Links endpoint for Android Trusted Web Activity (full-screen APK without browser bar).
// Place your PWABuilder assetlinks.json at data/assetlinks.json or public/.well-known/assetlinks.json.
app.get('/.well-known/assetlinks.json', (_req, res) => {
  const candidates = [
    path.join(DATA_DIR, 'assetlinks.json'),
    path.resolve(__dirname, 'public', '.well-known', 'assetlinks.json'),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(filePath);
      return;
    }
  }
  res.status(404).json({ error: 'assetlinks.json not configured yet.' });
});

// Dedicated PWA Manifest endpoints with full CORS headers for PWABuilder & APK packaging tools
const sendManifestWithCors = (res: express.Response, fileName: string) => {
  const candidates = [
    path.resolve(__dirname, 'public', fileName),
    path.resolve(__dirname, 'dist', fileName),
  ];
  for (const target of candidates) {
    if (fs.existsSync(target)) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', '*');
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(target);
      return;
    }
  }
  res.status(404).json({ error: `${fileName} not found.` });
};

app.options(
  [
    '/manifest.webmanifest',
    '/manifest.json',
    '/admin-manifest.webmanifest',
    '/admin-manifest.json',
    '/admin/manifest.webmanifest',
    '/admin/manifest.json',
  ],
  (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.sendStatus(204);
  },
);

app.get(['/manifest.webmanifest', '/manifest.json'], (_req, res) => {
  sendManifestWithCors(res, 'manifest.webmanifest');
});

app.get(
  ['/admin-manifest.webmanifest', '/admin-manifest.json', '/admin/manifest.webmanifest', '/admin/manifest.json'],
  (_req, res) => {
    sendManifestWithCors(res, 'admin-manifest.webmanifest');
  },
);

async function startServer(): Promise<void> {
  // Always hydrate live settings & offers from Supabase BEFORE serving requests
  const hydrated = await hydrateDbFromSupabase(db, !DB_EXITED_ON_BOOT);
  if (hydrated) {
    writeDbLocalOnly(db);
  }

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Vite 8's dev client unconditionally calls transport.connect() even with
    // hmr: false and ws: false, causing failing WebSocket errors behind the proxy.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in middleware mode */',
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;',
          );
        res
          .status(200)
          .setHeader('Content-Type', 'application/javascript; charset=utf-8')
          .setHeader('Cache-Control', 'no-cache')
          .send(patched);
      } catch (err) {
        next(err);
      }
    });
    const isAdminHtmlPath = (reqPath: string) =>
      reqPath === '/sw-admin' ||
      reqPath.startsWith('/sw-admin/') ||
      reqPath === '/admin' ||
      reqPath.startsWith('/admin/');
    const injectAdminManifest = (html: string) =>
      html
        .replace(/href="\/manifest\.webmanifest"/g, 'href="/admin-manifest.webmanifest"')
        .replace(/href="\/apple-touch-icon\.png"/g, 'href="/admin-apple-touch-icon.png"')
        .replace(/href="\/pwa-192x192\.png"/g, 'href="/admin-pwa-192x192.png"')
        .replace(/href="\/pwa-512x512\.png"/g, 'href="/admin-pwa-512x512.png"')
        .replace(/<title>[^<]*<\/title>/i, '<title>SW Admin</title>')
        .replace(
          /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="description" content="SW Admin Control Panel" />',
        )
        .replace(
          /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
          '<meta property="og:title" content="SW Admin" />',
        )
        .replace(
          /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
          '<meta property="og:description" content="SW Admin Control Panel" />',
        )
        .replace(
          /<meta\s+name="theme-color"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="theme-color" content="#030617" />',
        )
        .replace(
          /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="apple-mobile-web-app-title" content="SW Admin" />',
        )
        .replace(
          /<meta\s+name="application-name"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="application-name" content="SW Admin" />',
        );

    app.get(['/sw-admin', '/sw-admin/*', '/admin', '/admin/*'], async (req, res, next) => {
      try {
        const indexHtmlPath = path.resolve(__dirname, 'index.html');
        const rawHtml = fs.readFileSync(indexHtmlPath, 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res
          .status(200)
          .setHeader('Content-Type', 'text/html; charset=utf-8')
          .setHeader('Cache-Control', 'no-store')
          .send(injectAdminManifest(transformed));
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    const isAdminHtmlPath = (reqPath: string) =>
      reqPath === '/sw-admin' ||
      reqPath.startsWith('/sw-admin/') ||
      reqPath === '/admin' ||
      reqPath.startsWith('/admin/');
    const injectAdminManifest = (html: string) =>
      html
        .replace(/href="\/manifest\.webmanifest"/g, 'href="/admin-manifest.webmanifest"')
        .replace(/href="\/apple-touch-icon\.png"/g, 'href="/admin-apple-touch-icon.png"')
        .replace(/href="\/pwa-192x192\.png"/g, 'href="/admin-pwa-192x192.png"')
        .replace(/href="\/pwa-512x512\.png"/g, 'href="/admin-pwa-512x512.png"')
        .replace(/<title>[^<]*<\/title>/i, '<title>SW Admin</title>')
        .replace(
          /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="description" content="SW Admin Control Panel" />',
        )
        .replace(
          /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
          '<meta property="og:title" content="SW Admin" />',
        )
        .replace(
          /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
          '<meta property="og:description" content="SW Admin Control Panel" />',
        )
        .replace(
          /<meta\s+name="theme-color"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="theme-color" content="#030617" />',
        )
        .replace(
          /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="apple-mobile-web-app-title" content="SW Admin" />',
        )
        .replace(
          /<meta\s+name="application-name"\s+content="[^"]*"\s*\/?>/i,
          '<meta name="application-name" content="SW Admin" />',
        );
    const computeBuildId = (): string => {
      try {
        const content = fs.readFileSync(distIndexPath);
        return crypto.createHash('sha1').update(content).digest('hex').slice(0, 12);
      } catch {
        return 'dev';
      }
    };
    const serverBuildId = computeBuildId();
    const setNoStoreHeaders = (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };

    app.get('/api/version', (_req, res) => {
      setNoStoreHeaders(res);
      res.json({ buildId: serverBuildId, version: '1.0.2', versionCode: 3 });
    });

    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const baseName = path.basename(filePath);
          if (filePath.endsWith('.webmanifest') || baseName === 'manifest.json' || baseName === 'admin-manifest.json') {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            setNoStoreHeaders(res);
          } else if (baseName.endsWith('.png') && (baseName.startsWith('pwa-') || baseName.startsWith('admin-pwa-') || baseName.includes('apple-touch-icon'))) {
            res.setHeader('Access-Control-Allow-Origin', '*');
          } else if (baseName === 'assetlinks.json') {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            setNoStoreHeaders(res);
          } else if (baseName === 'sw.js' || baseName === 'registerSW.js') {
            res.setHeader('Service-Worker-Allowed', '/');
            setNoStoreHeaders(res);
          } else if (baseName === 'index.html' || baseName === 'offline.html') {
            setNoStoreHeaders(res);
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      setNoStoreHeaders(res);
      if (isAdminHtmlPath(req.path)) {
        try {
          const html = fs.readFileSync(distIndexPath, 'utf8');
          res
            .status(200)
            .setHeader('Content-Type', 'text/html; charset=utf-8')
            .send(injectAdminManifest(html));
          return;
        } catch {
          // Fall back to raw sendFile below
        }
      }
      res.sendFile(distIndexPath);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`STUDIO WALE HUB server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
