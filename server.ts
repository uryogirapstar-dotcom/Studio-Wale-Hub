import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';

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
  displayName?: string;
  username?: string;
  contactEmail?: string;
  contactPhone?: string;
  contactHint?: string;
  profilePasswordHash?: string | null;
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
  return {
    guestId: guest.guestId,
    walletBalance: roundMoney(guest.walletBalance),
    createdAt: guest.createdAt,
    displayName: guest.displayName || '',
    username: guest.username || '',
    contactEmail: guest.contactEmail || '',
    contactPhone: guest.contactPhone || '',
    contactHint: guest.contactHint || '',
    hasProfilePassword: Boolean(guest.profilePasswordHash),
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

interface DatabaseSchema {
  version: number;
  recoveryPepper: string;
  admin: {
    passwordHash: string | null;
    updatedAt: string | null;
  };
  paymentSettings: StoredPaymentSettings;
  supportSettings: SupportSettings;
  referralSettings: ReferralSettings;
  services: ServiceItem[];
  guests: GuestRecord[];
  orders: OrderRecord[];
  payments: PaymentRequestRecord[];
  transactions: WalletTransaction[];
  tickets: SupportTicketRecord[];
  referrals: ReferralRecord[];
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
      qrVersion: 0,
      upiId: envText('DEFAULT_UPI_ID', 100),
      accountLabel: envText('DEFAULT_ACCOUNT_LABEL', 80) || 'STUDIO WALE HUB',
      instructions:
        envText('DEFAULT_UPI_INSTRUCTIONS', 400) ||
        'Scan the QR code in any UPI app, pay the exact amount, and submit your 12-digit UTR / transaction reference below. Your wallet is credited only after manual admin verification.',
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
    services: createDefaultServices(),
    guests: [],
    orders: [],
    payments: [],
    transactions: [],
    tickets: [],
    referrals: [],
    adminSessions: [],
  };
}

function loadDb(): DatabaseSchema {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    const initial = createInitialDb();
    saveDb(initial);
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

  const supportSettings: SupportSettings =
    parsed.supportSettings && typeof parsed.supportSettings === 'object'
      ? parsed.supportSettings
      : fallback.supportSettings;

  const referralSettings: ReferralSettings =
    parsed.referralSettings && typeof parsed.referralSettings === 'object'
      ? parsed.referralSettings
      : fallback.referralSettings;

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
    supportSettings,
    referralSettings,
    services,
    guests,
    orders: rawOrders,
    payments: Array.isArray(parsed.payments) ? parsed.payments : [],
    transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
    tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
    referrals: Array.isArray(parsed.referrals) ? parsed.referrals : [],
    adminSessions: validAdminSessions,
  };

  if (changed) {
    saveDb(loaded);
  }
  return loaded;
}

function saveDb(data: DatabaseSchema): void {
  ensureDirs();
  const tempPath = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_FILE);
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

function requireGuest(req: Request, res: Response, next: NextFunction): void {
  const guest = authenticateGuest(req);
  if (!guest) {
    res.status(401).json({ error: 'Valid guest session required.' });
    return;
  }
  (req as Request & { guest: GuestRecord }).guest = guest;
  next();
}

function publicPaymentSettings() {
  const hasUploadedQr = Boolean(
    db.paymentSettings.qrFileName &&
      fs.existsSync(resolveQrPath(db.paymentSettings.qrFileName)),
  );
  const externalQrUrl =
    typeof db.paymentSettings.qrImageUrl === 'string' &&
    db.paymentSettings.qrImageUrl.startsWith('https://')
      ? db.paymentSettings.qrImageUrl
      : null;
  const resolvedQrUrl = hasUploadedQr
    ? `/api/payment-qr/image?v=${db.paymentSettings.qrVersion}`
    : externalQrUrl;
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
app.use(express.json({ limit: '4mb' }));

// Baseline security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Public catalog, payment QR info, support info & referral info
app.get('/api/bootstrap', (_req, res) => {
  const activeServices = db.services.filter((s) => s.active);
  res.json({
    services: activeServices,
    paymentSettings: publicPaymentSettings(),
    supportSettings: db.supportSettings,
    referralSettings: db.referralSettings,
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
    displayName: '',
    username: '',
    contactHint: '',
    profilePasswordHash: null,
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

  // Rotate device key on recovery so reinstalled device gets a fresh key
  const newGuestKey = crypto.randomBytes(32).toString('hex');
  guest.keyHash = sha256Hex(newGuestKey);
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

  const newGuestKey = crypto.randomBytes(32).toString('hex');
  guest.keyHash = sha256Hex(newGuestKey);
  guest.updatedAt = nowIso();
  saveDb(db);

  res.json({
    guest: publicGuestSummary(guest),
    guestKey: newGuestKey,
  });
});

// Guest dashboard (strictly scoped to authenticated guestId)
app.get('/api/guest/me', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const orders = db.orders
    .filter((o) => o.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const payments = db.payments
    .filter((p) => p.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const transactions = db.transactions
    .filter((t) => t.guestId === guest.guestId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  res.json({
    guest: publicGuestSummary(guest),
    orders,
    payments,
    transactions,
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

// Customer Add Money request (NO automatic credit!)
app.post('/api/payments', requireGuest, (req, res) => {
  const guest = (req as Request & { guest: GuestRecord }).guest;
  const amountNum = Number(req.body?.amount);
  const utrReference = sanitizeText(req.body?.utrReference, 80).toUpperCase();
  const senderNote = sanitizeText(req.body?.senderNote, 240);

  if (!Number.isFinite(amountNum) || amountNum < 1 || amountNum > 1000000000) {
    res.status(400).json({ error: 'Enter an amount between ₹1 and ₹1,000,000,000.' });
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
      p.utrReference.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedUtr &&
      (p.status === 'pending' || p.status === 'approved'),
  );
  if (duplicate) {
    res.status(409).json({
      error: 'This UTR / transaction reference has already been submitted.',
    });
    return;
  }

  const record: PaymentRequestRecord = {
    id: generateEntityId('PAY'),
    guestId: guest.guestId,
    amount,
    utrReference,
    senderNote,
    status: 'pending',
    adminNote: '',
    createdAt: nowIso(),
    reviewedAt: null,
  };

  db.payments.push(record);
  saveDb(db);

  res.status(201).json({
    payment: record,
    walletBalance: roundMoney(guest.walletBalance),
  });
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

  res.status(201).json({
    order,
    walletBalance: guest.walletBalance,
  });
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

// Shared helper: verify Firebase Google ID token server-side via Google Identity Toolkit
async function verifyOwnerGoogleIdToken(
  idToken: string,
): Promise<{ ok: true; email: string; uid: string } | { ok: false; status: number; error: string }> {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const configRaw = fs.readFileSync(configPath, 'utf8');
  const firebaseCfg = JSON.parse(configRaw) as { apiKey?: string };
  if (!firebaseCfg.apiKey) {
    return { ok: false, status: 500, error: 'Firebase configuration is unavailable on the server.' };
  }

  const verifyRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseCfg.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!verifyRes.ok) {
    return { ok: false, status: 401, error: 'Could not verify your Google account. Please sign in again.' };
  }

  const verifyData = (await verifyRes.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const account = verifyData.users?.[0];
  const ownerEmail = (process.env.ADMIN_OWNER_EMAIL || 'uryogirapstar@gmail.com').toLowerCase();
  if (!account || !account.emailVerified || (account.email || '').toLowerCase() !== ownerEmail) {
    return {
      ok: false,
      status: 403,
      error: `Access denied. Only the verified owner account (${ownerEmail}) is allowed.`,
    };
  }

  return {
    ok: true,
    email: account.email || ownerEmail,
    uid: account.localId || '',
  };
}

// Primary Owner Google Sign-In for SW Admin Panel
app.post('/api/admin/google-login', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`admin-google:${ip}`)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.' });
    return;
  }

  const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
  if (!idToken) {
    res.status(400).json({ error: 'Google verification token is required.' });
    return;
  }

  try {
    const check = await verifyOwnerGoogleIdToken(idToken);
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }

    clearExpiredSessions();
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + SESSION_TTL_MS;
    adminSessions.set(hashSessionToken(token), expiresAt);
    persistAdminSessions();

    res.json({ token, expiresAt, email: check.email });
  } catch {
    res.status(500).json({ error: 'Unable to verify Google login right now. Please try again.' });
  }
});

// Secure Forgot Password reset: verifies owner Google Firebase ID token server-side
app.post('/api/admin/reset-password', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`admin-reset:${ip}`)) {
    res.status(429).json({ error: 'Too many reset attempts. Please wait a few minutes.' });
    return;
  }
  if (getEnvAdminPassword().length > 0) {
    res.status(409).json({ error: 'Password is managed by the server ADMIN_PASSWORD environment variable.' });
    return;
  }

  const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!idToken) {
    res.status(400).json({ error: 'Google owner verification token is required.' });
    return;
  }
  const hasStrongMix = /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword) && /[0-9]/.test(newPassword);
  if (newPassword.length < 10 || newPassword.length > 128 || !hasStrongMix) {
    res.status(400).json({
      error: 'Choose a strong password (min 10 chars with uppercase, lowercase, and a number).',
    });
    return;
  }

  try {
    const check = await verifyOwnerGoogleIdToken(idToken);
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }

    db.admin.passwordHash = hashSecretScrypt(newPassword);
    db.admin.updatedAt = nowIso();
    saveDb(db);

    // Revoke previous sessions and issue a fresh one
    adminSessions.clear();
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + SESSION_TTL_MS;
    adminSessions.set(hashSessionToken(token), expiresAt);
    persistAdminSessions();

    res.json({ token, expiresAt });
  } catch {
    res.status(500).json({ error: 'Unable to reset password right now. Please try again.' });
  }
});

// Restore missing records & display settings from Firestore after server restart (admin-only, non-destructive merge)
app.post('/api/admin/restore-from-cloud', requireAdmin, (req, res) => {
  const body = (req.body || {}) as {
    paymentSettings?: Partial<StoredPaymentSettings>;
    supportSettings?: Partial<SupportSettings>;
    referralSettings?: Partial<ReferralSettings>;
    orders?: unknown[];
    payments?: unknown[];
    tickets?: unknown[];
    referrals?: unknown[];
  };

  let restored = 0;

  if (body.paymentSettings && typeof body.paymentSettings === 'object') {
    const ps = body.paymentSettings;
    if (typeof ps.upiId === 'string' && (!db.paymentSettings.upiId || ps.upiId.trim())) {
      db.paymentSettings.upiId = sanitizeText(ps.upiId, 120);
    }
    if (typeof ps.accountLabel === 'string' && ps.accountLabel.trim()) {
      db.paymentSettings.accountLabel = sanitizeText(ps.accountLabel, 80);
    }
    if (typeof ps.instructions === 'string' && ps.instructions.trim()) {
      db.paymentSettings.instructions = sanitizeText(ps.instructions, 500);
    }
    if (typeof ps.qrImageUrl === 'string' && ps.qrImageUrl.startsWith('https://')) {
      db.paymentSettings.qrImageUrl = sanitizeText(ps.qrImageUrl, 2000);
    }
    db.paymentSettings.updatedAt = nowIso();
  }

  if (body.supportSettings && typeof body.supportSettings === 'object') {
    const ss = body.supportSettings;
    db.supportSettings = {
      whatsappNumber: sanitizeText(ss.whatsappNumber, 40),
      telegramHandle: sanitizeText(ss.telegramHandle, 60),
      email: sanitizeText(ss.email, 120),
      hoursText: sanitizeText(ss.hoursText, 80),
      welcomeMessage: sanitizeText(ss.welcomeMessage, 400),
      updatedAt: nowIso(),
    };
  }

  if (body.referralSettings && typeof body.referralSettings === 'object') {
    const rs = body.referralSettings;
    const pct = roundMoney(Number(rs.commissionPercent));
    const minDep = roundMoney(Number(rs.minDepositForBonus));
    if (Number.isFinite(pct) && pct >= 0 && pct <= 50 && Number.isFinite(minDep) && minDep >= 1) {
      db.referralSettings = {
        enabled: Boolean(rs.enabled),
        commissionPercent: pct,
        minDepositForBonus: minDep,
        updatedAt: nowIso(),
      };
    }
  }

  const orderIds = new Set(db.orders.map((o) => o.id));
  if (Array.isArray(body.orders)) {
    for (const raw of body.orders.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const o = raw as Partial<OrderRecord>;
      const id = sanitizeText(o.id, 80);
      const guestId = sanitizeText(o.guestId, 40);
      if (!id || !guestId || orderIds.has(id)) continue;
      if (!isPlatform(o.platform)) continue;
      const allowed: OrderStatus[] = ['pending', 'in_progress', 'completed', 'cancelled', 'refunded'];
      const status = allowed.includes(o.status as OrderStatus) ? (o.status as OrderStatus) : 'pending';
      db.orders.push({
        id,
        guestId,
        serviceId: sanitizeText(o.serviceId, 80),
        serviceName: sanitizeText(o.serviceName, 120),
        platform: o.platform,
        serviceQuality: isServiceQuality(o.serviceQuality) ? o.serviceQuality : 'normal',
        targetLink: sanitizeText(o.targetLink, 600),
        quantity: Math.max(1, Math.round(Number(o.quantity) || 1)),
        unitRatePer1000: roundMoney(Math.max(0.01, Number(o.unitRatePer1000) || 1)),
        totalAmount: roundMoney(Math.max(0, Number(o.totalAmount) || 0)),
        status,
        adminNote: sanitizeText(o.adminNote, 400),
        refundedAmount: roundMoney(Math.max(0, Number(o.refundedAmount) || 0)),
        createdAt: sanitizeText(o.createdAt, 40) || nowIso(),
        updatedAt: sanitizeText(o.updatedAt, 40) || nowIso(),
      });
      orderIds.add(id);
      restored += 1;
    }
  }

  const payIds = new Set(db.payments.map((p) => p.id));
  if (Array.isArray(body.payments)) {
    for (const raw of body.payments.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const p = raw as Partial<PaymentRequestRecord>;
      const id = sanitizeText(p.id, 80);
      const guestId = sanitizeText(p.guestId, 40);
      const amount = roundMoney(Number(p.amount));
      if (!id || !guestId || payIds.has(id) || !Number.isFinite(amount) || amount <= 0) continue;
      const status: PaymentStatus =
        p.status === 'approved' || p.status === 'rejected' ? p.status : 'pending';
      db.payments.push({
        id,
        guestId,
        amount,
        utrReference: sanitizeText(p.utrReference, 100),
        senderNote: sanitizeText(p.senderNote, 300),
        status,
        adminNote: sanitizeText(p.adminNote, 400),
        createdAt: sanitizeText(p.createdAt, 40) || nowIso(),
        reviewedAt: p.reviewedAt ? sanitizeText(p.reviewedAt, 40) : null,
      });
      payIds.add(id);
      restored += 1;
    }
  }

  const tktIds = new Set(db.tickets.map((t) => t.id));
  if (Array.isArray(body.tickets)) {
    for (const raw of body.tickets.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const t = raw as Partial<SupportTicketRecord>;
      const id = sanitizeText(t.id, 80);
      const guestId = sanitizeText(t.guestId, 40);
      if (!id || !guestId || tktIds.has(id)) continue;
      const status: TicketStatus =
        t.status === 'replied' || t.status === 'resolved' ? t.status : 'open';
      db.tickets.push({
        id,
        guestId,
        subject: sanitizeText(t.subject, 160),
        message: sanitizeText(t.message, 1600),
        referenceId: sanitizeText(t.referenceId, 80),
        status,
        adminReply: sanitizeText(t.adminReply, 1600),
        createdAt: sanitizeText(t.createdAt, 40) || nowIso(),
        updatedAt: sanitizeText(t.updatedAt, 40) || nowIso(),
      });
      tktIds.add(id);
      restored += 1;
    }
  }

  const refIds = new Set(db.referrals.map((r) => r.id));
  if (Array.isArray(body.referrals)) {
    for (const raw of body.referrals.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Partial<ReferralRecord>;
      const id = sanitizeText(r.id, 80);
      const referrerGuestId = sanitizeText(r.referrerGuestId, 40);
      const referredGuestId = sanitizeText(r.referredGuestId, 40);
      if (!id || !referrerGuestId || !referredGuestId || refIds.has(id)) continue;
      db.referrals.push({
        id,
        referrerGuestId,
        referredGuestId,
        bonusEarned: roundMoney(Math.max(0, Number(r.bonusEarned) || 0)),
        qualifyingDeposits: Math.max(0, Math.round(Number(r.qualifyingDeposits) || 0)),
        createdAt: sanitizeText(r.createdAt, 40) || nowIso(),
        lastRewardAt: r.lastRewardAt ? sanitizeText(r.lastRewardAt, 40) : null,
      });
      refIds.add(id);
      restored += 1;
    }
  }

  saveDb(db);
  res.json({ ok: true, restored });
});

// ========================
// PROTECTED ADMIN ROUTES
// ========================

app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const pendingPayments = db.payments.filter((p) => p.status === 'pending').length;
  const pendingOrders = db.orders.filter(
    (o) => o.status === 'pending' || o.status === 'in_progress',
  ).length;
  const openTickets = db.tickets.filter((t) => t.status === 'open').length;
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
    .map((g) => ({
      guestId: g.guestId,
      displayName: g.displayName || '',
      username: g.username || '',
      contactEmail: g.contactEmail || '',
      contactPhone: g.contactPhone || '',
      hasProfilePassword: Boolean(g.profilePasswordHash),
      walletBalance: roundMoney(g.walletBalance),
      orderCount: db.orders.filter((o) => o.guestId === g.guestId).length,
      pendingPayments: db.payments.filter(
        (p) => p.guestId === g.guestId && p.status === 'pending',
      ).length,
      createdAt: g.createdAt,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  res.json({
    stats: {
      totalCustomers: db.guests.length,
      pendingPayments,
      pendingOrders,
      openTickets,
      totalWalletLiability,
      approvedDepositsTotal,
      totalReferralPayouts,
    },
    paymentSettings: publicPaymentSettings(),
    supportSettings: db.supportSettings,
    referralSettings: db.referralSettings,
    services: [...db.services].sort((a, b) => a.platform.localeCompare(b.platform) || a.name.localeCompare(b.name)),
    payments: [...db.payments].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    orders: [...db.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    tickets: [...db.tickets].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    referrals: [...db.referrals].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    customers,
  });
});

// Admin Support Settings & Ticket Replies
app.put('/api/admin/support-settings', requireAdmin, (req, res) => {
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
  saveDb(db);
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
app.put('/api/admin/referral-settings', requireAdmin, (req, res) => {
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
  saveDb(db);
  res.json({ referralSettings: db.referralSettings });
});

// Upload / replace payment QR code & details
app.put('/api/admin/payment-settings', requireAdmin, (req, res) => {
  const upiId = sanitizeText(req.body?.upiId, 120);
  const accountLabel = sanitizeText(req.body?.accountLabel, 80) || 'STUDIO WALE HUB';
  const instructions = sanitizeText(req.body?.instructions, 500);
  const removeQr = Boolean(req.body?.removeQr);
  const qrDataUrl = typeof req.body?.qrDataUrl === 'string' ? req.body.qrDataUrl.trim() : '';

  if (removeQr && db.paymentSettings.qrFileName) {
    try {
      const oldPath = resolveQrPath(db.paymentSettings.qrFileName);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // Ignore missing file
    }
    db.paymentSettings.qrFileName = null;
    db.paymentSettings.qrMimeType = null;
    db.paymentSettings.qrVersion += 1;
  }

  if (qrDataUrl) {
    const match = qrDataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Upload a valid PNG, JPG, or WebP QR code image.' });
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

    // Remove previous QR file if extension changed
    if (db.paymentSettings.qrFileName) {
      try {
        const oldPath = resolveQrPath(db.paymentSettings.qrFileName);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // Ignore cleanup errors
      }
    }

    const fileName = `payment-qr.${detected.ext}`;
    const targetPath = resolveQrPath(fileName);
    fs.writeFileSync(targetPath, buffer);
    db.paymentSettings.qrFileName = fileName;
    db.paymentSettings.qrMimeType = detected.mime;
    db.paymentSettings.qrVersion += 1;
  }

  const externalQrUrl =
    typeof req.body?.qrImageUrl === 'string' ? req.body.qrImageUrl.trim().slice(0, 2000) : undefined;
  if (externalQrUrl !== undefined) {
    if (externalQrUrl && !externalQrUrl.startsWith('https://') && !externalQrUrl.startsWith('/api/')) {
      res.status(400).json({ error: 'QR Code URL must start with https://' });
      return;
    }
    db.paymentSettings.qrImageUrl = externalQrUrl.startsWith('https://') ? externalQrUrl : '';
  }

  db.paymentSettings.upiId = upiId;
  db.paymentSettings.accountLabel = accountLabel;
  db.paymentSettings.instructions = instructions;
  db.paymentSettings.updatedAt = nowIso();
  saveDb(db);

  res.json({ paymentSettings: publicPaymentSettings() });
});

// Sync live Firestore service rates into server.ts so server-calculated order totals always match
app.post('/api/admin/services/sync', requireAdmin, (req, res) => {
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
    saveDb(db);
  }
  res.json({ ok: true, count: db.services.length, services: db.services });
});

// Create service
app.post('/api/admin/services', requireAdmin, (req, res) => {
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
  saveDb(db);
  res.status(201).json({ service });
});

// Update service
app.put('/api/admin/services/:id', requireAdmin, (req, res) => {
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
  saveDb(db);

  res.json({ service });
});

// Delete service
app.delete('/api/admin/services/:id', requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const idx = db.services.findIndex((s) => s.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }
  db.services.splice(idx, 1);
  saveDb(db);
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
  if (
    db.referralSettings.enabled &&
    db.referralSettings.commissionPercent > 0 &&
    creditAmount >= db.referralSettings.minDepositForBonus &&
    guest.referredByGuestId
  ) {
    const referrer = db.guests.find((g) => g.guestId === guest.referredByGuestId);
    if (referrer && referrer.guestId !== guest.guestId) {
      const bonus = roundMoney((creditAmount * db.referralSettings.commissionPercent) / 100);
      if (bonus > 0) {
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
          referenceId: payment.id,
          createdAt: ts,
        });
      }
    }
  }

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
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(filePath);
      return;
    }
  }
  res.status(404).json({ error: 'assetlinks.json not configured yet.' });
});

async function startServer(): Promise<void> {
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
      res.json({ buildId: serverBuildId, version: '1.2.0', versionCode: 3 });
    });

    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const baseName = path.basename(filePath);
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            setNoStoreHeaders(res);
          } else if (baseName === 'assetlinks.json') {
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
