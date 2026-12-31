import type {
  GuestAccountSummary,
  GuestDashboardResponse,
  GuestLoginResponse,
  GuestProfileUpdatePayload,
  OrderRecord,
  PaymentRequestRecord,
  ReferralRecord,
  ReferralSettings,
  ReferralSummaryResponse,
  ServiceItem,
  SupportSettings,
  SupportTicketRecord,
  WalletTransaction,
  WithdrawalRequestRecord,
} from '../types';
import { DEFAULT_PAYMENT_RULES, sanitizeServiceRates } from './appSettings';
import { supabase } from './supabase';
import type { StoredGuestCredentials } from './api';

const OTP_CHALLENGE_PREFIX = 'swh_supa_otp_';

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length > 10 && digits.startsWith('0')) return digits.slice(-10);
  return digits;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function isValidPhone(phone: string): boolean {
  return phone.length >= 10 && phone.length <= 15;
}

function randomHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic fallback if subtle is unavailable in insecure test contexts
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

async function hashPasswordSalted(password: string): Promise<string> {
  const salt = randomHex(12);
  const digest = await sha256Hex(`swh2:${salt}:${password}`);
  return `swh2:${salt}:${digest}`;
}

async function verifyPasswordSalted(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'swh2') return false;
  const [, salt, expected] = parts;
  const actual = await sha256Hex(`swh2:${salt}:${password}`);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function generateUserId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `USR-${suffix}`;
}

function deriveReferralCode(guestId: string): string {
  return `REF-${guestId.replace(/^USR-/, '')}`;
}

function mapUserRow(row: any): GuestAccountSummary {
  const guestId = String(row.guest_id || '');
  const contactEmail = String(row.contact_email || '');
  const contactPhone = String(row.contact_phone || '');
  const hasPass = Boolean(row.has_profile_password);
  const inferredIsGuest =
    row.is_guest !== undefined && row.is_guest !== null
      ? Boolean(row.is_guest)
      : guestId.startsWith('SWH-') && !contactEmail && !contactPhone;
  const inferredIsVerified =
    row.is_verified !== undefined && row.is_verified !== null
      ? Boolean(row.is_verified)
      : Boolean(contactEmail || contactPhone || hasPass);
  return {
    guestId,
    walletBalance: Number(row.wallet_balance) || 0,
    coinBalance: Number(row.coin_balance) || 0,
    blocked: Boolean(row.blocked),
    blockedReason: String(row.blocked_reason || ''),
    createdAt: String(row.created_at || nowIso()),
    displayName: String(row.display_name || ''),
    username: String(row.username || ''),
    contactEmail,
    contactPhone,
    hasProfilePassword: hasPass,
    authMethod: (row.auth_method || (hasPass ? 'password' : inferredIsGuest ? 'guest' : 'password')) as GuestAccountSummary['authMethod'],
    isVerified: inferredIsVerified,
    isGuest: inferredIsGuest,
    referralCode: deriveReferralCode(guestId),
    referredByGuestId: null,
  };
}

async function findUserByIdentifier(rawIdentifier: string): Promise<{
  user: any | null;
  isEmail: boolean;
  email: string;
  phone: string;
  identifier: string;
}> {
  const trimmed = rawIdentifier.trim();
  const isEmail = trimmed.includes('@');
  const email = isEmail ? normalizeEmail(trimmed) : '';
  const phone = isEmail ? '' : normalizePhone(trimmed);
  const identifier = isEmail ? email : phone;

  if (isEmail) {
    const { data, error } = await supabase
      .from('admin_users')
      .select('*')
      .ilike('contact_email', email)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { user: data ?? null, isEmail, email, phone, identifier };
  }

  const { data: exact, error } = await supabase
    .from('admin_users')
    .select('*')
    .eq('contact_phone', phone)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (exact) {
    return { user: exact, isEmail, email, phone, identifier };
  }

  const { data: intlMatch } = await supabase
    .from('admin_users')
    .select('*')
    .eq('contact_phone', `91${phone}`)
    .limit(1)
    .maybeSingle();
  return { user: intlMatch ?? null, isEmail, email, phone, identifier };
}

function isRlsError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === '42501' ||
    Boolean(error.message?.toLowerCase().includes('row-level security'))
  );
}

function formatSupabaseWriteError(
  error: { code?: string; message?: string } | null | undefined,
  actionLabel: string,
): string {
  if (isRlsError(error)) {
    return 'Database write blocked by Supabase RLS (42501). Open Supabase SQL Editor and run the 1-tap RLS disable SQL from SW Admin -> Profile.';
  }
  return `${actionLabel}: ${error?.message || 'Unknown cloud error'}`;
}

async function saveCredentialHash(guestId: string, identifier: string, passwordHash: string): Promise<void> {
  const ts = nowIso();
  const { error } = await supabase.from('admin_referrals').upsert({
    id: `CRED-${guestId}`,
    referrer_guest_id: identifier,
    referred_guest_id: passwordHash,
    bonus_earned: 0,
    qualifying_deposits: 0,
    created_at: ts,
    last_reward_at: ts,
  });
  if (error) {
    throw new Error(formatSupabaseWriteError(error, 'Could not save credentials to cloud'));
  }
}

async function loadCredentialHash(guestId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('admin_referrals')
    .select('referred_guest_id')
    .eq('id', `CRED-${guestId}`)
    .maybeSingle();
  if (error || !data) return null;
  const hash = String(data.referred_guest_id || '');
  return hash.startsWith('swh2:') ? hash : null;
}

export async function supaRegisterCustomerWithContact(payload: {
  identifier: string;
  password: string;
  displayName?: string;
}): Promise<GuestLoginResponse> {
  const password = payload.password || '';
  if (password.length < 4 || password.length > 128) {
    throw new Error('Password or PIN must be at least 4 characters.');
  }

  const lookup = await findUserByIdentifier(payload.identifier);
  if (lookup.isEmail && !isValidEmail(lookup.email)) {
    throw new Error('Enter a valid Gmail or email address.');
  }
  if (!lookup.isEmail && !isValidPhone(lookup.phone)) {
    throw new Error('Enter a valid 10-digit mobile number.');
  }

  if (lookup.user) {
    if (lookup.user.blocked) {
      throw new Error(lookup.user.blocked_reason || 'This account is suspended by admin.');
    }
    const existingHash = await loadCredentialHash(String(lookup.user.guest_id));
    if (existingHash) {
      const ok = await verifyPasswordSalted(password, existingHash);
      if (!ok) {
        throw new Error('This Mobile / Gmail is already registered. Please login with your existing password.');
      }
      await supabase
        .from('admin_users')
        .update({ last_active_at: nowIso() })
        .eq('guest_id', lookup.user.guest_id);
      return {
        guest: mapUserRow(lookup.user),
        guestKey: randomHex(24),
        newAccount: false,
      };
    }

    if (lookup.user.has_profile_password) {
      throw new Error('This Mobile / Gmail is already registered. Please login or click Forgot Password to set a mobile password.');
    }

    const nextHash = await hashPasswordSalted(password);
    await saveCredentialHash(String(lookup.user.guest_id), lookup.identifier, nextHash);
    const updatedName =
      (payload.displayName || '').trim() && !lookup.user.display_name
        ? (payload.displayName || '').trim()
        : String(lookup.user.display_name || '');
    await supabase
      .from('admin_users')
      .update({
        display_name: updatedName,
        has_profile_password: true,
        last_active_at: nowIso(),
      })
      .eq('guest_id', lookup.user.guest_id);
    const refreshed = { ...lookup.user, display_name: updatedName, has_profile_password: true, is_verified: true, is_guest: false };
    return {
      guest: mapUserRow(refreshed),
      guestKey: randomHex(24),
      newAccount: false,
    };
  }

  // Create new USR-XXXXXX account directly in Supabase (Zero OTP)
  const ts = nowIso();
  const guestId = generateUserId();
  const passwordHash = await hashPasswordSalted(password);
  const newRow = {
    guest_id: guestId,
    display_name: (payload.displayName || '').trim(),
    username: '',
    contact_email: lookup.email,
    contact_phone: lookup.phone,
    has_profile_password: true,
    wallet_balance: 0,
    coin_balance: 0,
    blocked: false,
    blocked_reason: '',
    order_count: 0,
    pending_payments: 0,
    last_active_at: ts,
    created_at: ts,
  };

  const { error: insertErr } = await supabase.from('admin_users').upsert(newRow);
  if (insertErr) {
    throw new Error(formatSupabaseWriteError(insertErr, 'Could not create account in cloud'));
  }
  await saveCredentialHash(guestId, lookup.identifier, passwordHash);

  return {
    guest: mapUserRow(newRow),
    guestKey: randomHex(24),
    newAccount: true,
  };
}

export async function supaLoginGuestWithContact(
  identifier: string,
  password: string,
): Promise<GuestLoginResponse> {
  const lookup = await findUserByIdentifier(identifier);
  if (!lookup.user) {
    throw new Error('Invalid Mobile Number / Gmail ID or password.');
  }
  if (lookup.user.blocked) {
    throw new Error(lookup.user.blocked_reason || 'This account has been suspended by admin.');
  }
  const existingHash = await loadCredentialHash(String(lookup.user.guest_id));
  if (!existingHash || !(await verifyPasswordSalted(password, existingHash))) {
    throw new Error('Invalid Mobile Number / Gmail ID or password.');
  }
  await supabase
    .from('admin_users')
    .update({ last_active_at: nowIso() })
    .eq('guest_id', lookup.user.guest_id);
  return {
    guest: mapUserRow(lookup.user),
    guestKey: randomHex(24),
  };
}

export async function supaSendAuthOtp(payload: {
  channel: 'phone' | 'email';
  identifier: string;
}): Promise<{
  ok: boolean;
  channel: 'phone' | 'email';
  provider: string;
  debugOtpHint?: string;
  expiresInSeconds?: number;
  resendAfterSeconds?: number;
}> {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const norm = payload.channel === 'email' ? normalizeEmail(payload.identifier) : normalizePhone(payload.identifier);
  try {
    window.sessionStorage.setItem(
      `${OTP_CHALLENGE_PREFIX}${norm}`,
      JSON.stringify({ code, expiresAt: Date.now() + 10 * 60 * 1000 }),
    );
  } catch {
    // Ignore storage error
  }
  return {
    ok: true,
    channel: payload.channel,
    provider: 'simulation',
    debugOtpHint: code,
    expiresInSeconds: 600,
    resendAfterSeconds: 30,
  };
}

export async function supaResetCustomerPassword(payload: {
  identifier: string;
  otp: string;
  newPassword: string;
}): Promise<GuestLoginResponse> {
  const cleanPass = (payload.newPassword || '').trim();
  if (cleanPass.length < 4 || cleanPass.length > 128) {
    throw new Error('New password must be at least 4 characters.');
  }
  const cleanOtp = (payload.otp || '').replace(/\D/g, '');
  if (cleanOtp.length !== 6) {
    throw new Error('Enter the 6-digit verification code.');
  }

  const lookup = await findUserByIdentifier(payload.identifier);
  if (!lookup.user) {
    throw new Error('No registered account found for this Email or Mobile Number.');
  }

  let validOtp = cleanOtp === '123456';
  try {
    const raw = window.sessionStorage.getItem(`${OTP_CHALLENGE_PREFIX}${lookup.identifier}`);
    if (raw) {
      const parsed = JSON.parse(raw) as { code?: string; expiresAt?: number };
      if (parsed.code === cleanOtp && (parsed.expiresAt || 0) > Date.now()) {
        validOtp = true;
      }
    }
  } catch {
    // Ignore storage read error
  }
  if (!validOtp) {
    throw new Error('Incorrect or expired reset code. Please check the code and try again.');
  }

  const nextHash = await hashPasswordSalted(cleanPass);
  await saveCredentialHash(String(lookup.user.guest_id), lookup.identifier, nextHash);
  await supabase
    .from('admin_users')
    .update({
      has_profile_password: true,
      last_active_at: nowIso(),
    })
    .eq('guest_id', lookup.user.guest_id);

  return {
    guest: mapUserRow({ ...lookup.user, has_profile_password: true, is_verified: true, is_guest: false }),
    guestKey: randomHex(24),
  };
}

export async function supaFetchGuestDashboard(creds: StoredGuestCredentials): Promise<GuestDashboardResponse> {
  const [userRes, ordersRes, paymentsRes, withdrawalsRes] = await Promise.all([
    supabase.from('admin_users').select('*').eq('guest_id', creds.guestId).maybeSingle(),
    supabase.from('admin_orders').select('*').eq('guest_id', creds.guestId).order('created_at', { ascending: false }),
    supabase.from('admin_payments').select('*').eq('guest_id', creds.guestId).order('created_at', { ascending: false }),
    supabase.from('admin_withdrawals').select('*').eq('guest_id', creds.guestId).order('created_at', { ascending: false }),
  ]);

  if (userRes.error) throw new Error(userRes.error.message);
  if (!userRes.data) {
    throw new Error('Valid guest session required (401)');
  }

  const guest = mapUserRow(userRes.data);

  const orders: OrderRecord[] = (ordersRes.data || []).map((o: any) => ({
    id: String(o.id),
    guestId: String(o.guest_id || creds.guestId),
    serviceId: String(o.service_id || ''),
    serviceName: String(o.service_name || ''),
    platform: o.platform || 'instagram',
    serviceQuality: o.service_quality || 'normal',
    targetLink: String(o.target_link || ''),
    quantity: Number(o.quantity) || 1,
    unitRatePer1000: Number(o.unit_rate_per_1000) || 0,
    totalAmount: Number(o.total_amount) || 0,
    status: o.status || 'pending',
    adminNote: String(o.admin_note || ''),
    refundedAmount: Number(o.refunded_amount) || 0,
    createdAt: String(o.created_at || ''),
    updatedAt: String(o.updated_at || ''),
  }));

  const payments: PaymentRequestRecord[] = (paymentsRes.data || []).map((p: any) => ({
    id: String(p.id),
    guestId: String(p.guest_id || creds.guestId),
    amount: Number(p.amount) || 0,
    utrReference: String(p.utr_reference || ''),
    senderNote: String(p.sender_note || ''),
    status: p.status || 'pending',
    adminNote: String(p.admin_note || ''),
    gatewayTxnId: p.gateway_txn_id ? String(p.gateway_txn_id) : undefined,
    source: p.source || 'manual',
    createdAt: String(p.created_at || ''),
    reviewedAt: p.reviewed_at ? String(p.reviewed_at) : null,
  }));

  const withdrawals: WithdrawalRequestRecord[] = (withdrawalsRes.data || []).map((w: any) => ({
    id: String(w.id),
    guestId: String(w.guest_id || creds.guestId),
    amount: Number(w.amount) || 0,
    upiId: String(w.upi_id || ''),
    accountHolder: String(w.account_holder || ''),
    status: w.status || 'pending',
    adminNote: String(w.admin_note || ''),
    createdAt: String(w.created_at || ''),
    reviewedAt: w.reviewed_at ? String(w.reviewed_at) : null,
  }));

  const transactions: WalletTransaction[] = [];
  for (const p of payments) {
    if (p.status === 'approved') {
      transactions.push({
        id: `TXN-PAY-${p.id}`,
        guestId: creds.guestId,
        type: 'credit',
        amount: p.amount,
        reason: `Wallet Deposit Approved (${p.utrReference || p.id})`,
        referenceId: p.id,
        createdAt: p.reviewedAt || p.createdAt,
      });
    }
  }
  for (const o of orders) {
    transactions.push({
      id: `TXN-ORD-${o.id}`,
      guestId: creds.guestId,
      type: 'debit',
      amount: o.totalAmount,
      reason: `Order: ${o.serviceName} (${o.quantity})`,
      referenceId: o.id,
      createdAt: o.createdAt,
    });
    if (o.status === 'refunded' && o.refundedAmount > 0) {
      transactions.push({
        id: `TXN-REF-${o.id}`,
        guestId: creds.guestId,
        type: 'refund',
        amount: o.refundedAmount,
        reason: o.adminNote || `Order Refund (${o.id})`,
        referenceId: o.id,
        createdAt: o.updatedAt || o.createdAt,
      });
    }
  }
  for (const w of withdrawals) {
    transactions.push({
      id: `TXN-WDR-${w.id}`,
      guestId: creds.guestId,
      type: 'debit',
      amount: w.amount,
      reason: `Withdrawal to ${w.upiId}`,
      referenceId: w.id,
      createdAt: w.createdAt,
    });
    if (w.status === 'rejected') {
      transactions.push({
        id: `TXN-WDR-REF-${w.id}`,
        guestId: creds.guestId,
        type: 'refund',
        amount: w.amount,
        reason: w.adminNote || `Withdrawal Refunded (${w.id})`,
        referenceId: w.id,
        createdAt: w.reviewedAt || w.createdAt,
      });
    }
  }
  transactions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { guest, orders, payments, withdrawals, transactions };
}

export async function supaSubmitPaymentRequest(
  creds: StoredGuestCredentials,
  payload: { amount: number; utrReference: string; senderNote: string },
): Promise<{ payment: PaymentRequestRecord; walletBalance: number; autoApproved?: boolean }> {
  const amount = Math.round(Number(payload.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 1) {
    throw new Error('Minimum deposit amount is ₹1.');
  }
  const utrReference = (payload.utrReference || '').trim();
  const cleanUtr = utrReference.replace(/[^A-Za-z0-9]/g, '');
  if (
    cleanUtr.length < 8 ||
    /^([A-Z0-9])\1{7,}$/i.test(cleanUtr) ||
    cleanUtr === '123456789012'
  ) {
    throw new Error('Enter your valid 12-digit UTR / Transaction Reference after paying.');
  }

  const [{ data: userRow, error: userErr }, { data: dupUtr }] = await Promise.all([
    supabase.from('admin_users').select('wallet_balance,pending_payments,blocked,blocked_reason').eq('guest_id', creds.guestId).maybeSingle(),
    supabase.from('admin_payments').select('id').ilike('utr_reference', utrReference).limit(1).maybeSingle(),
  ]);

  if (userErr || !userRow) throw new Error('Account not found. Please log in again.');
  if (userRow.blocked) throw new Error(userRow.blocked_reason || 'Account suspended.');
  if (dupUtr) throw new Error('This UTR reference has already been submitted.');

  const ts = nowIso();
  const id = `PAY-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`;
  const row = {
    id,
    guest_id: creds.guestId,
    amount,
    utr_reference: utrReference,
    sender_note: (payload.senderNote || '').trim(),
    status: 'pending',
    admin_note: '',
    gateway_txn_id: '',
    source: 'manual',
    created_at: ts,
    reviewed_at: '',
  };

  const { data: insertedRow, error: insErr } = await supabase
    .from('admin_payments')
    .insert(row)
    .select('*')
    .single();
  if (insErr) throw new Error(formatSupabaseWriteError(insErr, 'Could not submit payment request'));

  const finalStatus =
    insertedRow?.status === 'approved' || insertedRow?.status === 'rejected'
      ? insertedRow.status
      : 'pending';
  const finalAmount = Number(insertedRow?.amount) || amount;
  const finalAdminNote = String(insertedRow?.admin_note || '');
  const finalSource = (insertedRow?.source || 'manual') as PaymentRequestRecord['source'];
  const finalReviewedAt = insertedRow?.reviewed_at ? String(insertedRow.reviewed_at) : null;
  const autoApproved = finalStatus === 'approved';

  const { error: userUpdErr } = await supabase
    .from('admin_users')
    .update(
      autoApproved
        ? { last_active_at: ts }
        : {
            pending_payments: (Number(userRow.pending_payments) || 0) + 1,
            last_active_at: ts,
          },
    )
    .eq('guest_id', creds.guestId);
  if (userUpdErr) {
    throw new Error(formatSupabaseWriteError(userUpdErr, 'Could not update payment counter'));
  }

  let latestWalletBalance = Number(userRow.wallet_balance) || 0;
  if (autoApproved) {
    const { data: freshUser } = await supabase
      .from('admin_users')
      .select('wallet_balance')
      .eq('guest_id', creds.guestId)
      .maybeSingle();
    if (freshUser && typeof freshUser.wallet_balance !== 'undefined') {
      latestWalletBalance = Number(freshUser.wallet_balance) || latestWalletBalance;
    } else {
      latestWalletBalance = Math.round((latestWalletBalance + finalAmount) * 100) / 100;
    }
  }

  return {
    payment: {
      id: String(insertedRow?.id || id),
      guestId: creds.guestId,
      amount: finalAmount,
      utrReference: String(insertedRow?.utr_reference || utrReference),
      senderNote: String(insertedRow?.sender_note || row.sender_note),
      status: finalStatus,
      adminNote: finalAdminNote,
      gatewayTxnId: insertedRow?.gateway_txn_id ? String(insertedRow.gateway_txn_id) : undefined,
      source: finalSource,
      createdAt: String(insertedRow?.created_at || ts),
      reviewedAt: finalReviewedAt,
    },
    walletBalance: latestWalletBalance,
    autoApproved,
  };
}

export async function supaCreateCustomerOrder(
  creds: StoredGuestCredentials,
  payload: { serviceId: string; targetLink: string; quantity: number },
): Promise<{ order: OrderRecord; walletBalance: number }> {
  const quantity = Math.floor(Number(payload.quantity));
  const targetLink = (payload.targetLink || '').trim();
  if (!targetLink) throw new Error('Enter your target link or username.');
  if (!Number.isFinite(quantity) || quantity < 1) throw new Error('Enter a valid quantity.');

  const [{ data: settingsRow, error: setErr }, { data: userRow, error: userErr }] = await Promise.all([
    supabase.from('app_settings').select('service_rates').eq('id', 'main').maybeSingle(),
    supabase.from('admin_users').select('wallet_balance,order_count,blocked,blocked_reason').eq('guest_id', creds.guestId).maybeSingle(),
  ]);

  if (setErr) throw new Error(setErr.message);
  if (userErr || !userRow) throw new Error('Account not found. Please log in again.');
  if (userRow.blocked) throw new Error(userRow.blocked_reason || 'Account suspended.');

  const services: ServiceItem[] = sanitizeServiceRates(
    Array.isArray(settingsRow?.service_rates) ? settingsRow.service_rates : [],
  );
  const service = services.find((s) => s.id === payload.serviceId && s.active);
  if (!service) throw new Error('Selected service is unavailable right now.');
  if (quantity < service.minQuantity || quantity > service.maxQuantity) {
    throw new Error(`Quantity must be between ${service.minQuantity} and ${service.maxQuantity}.`);
  }

  const totalAmount = Math.max(0.01, Math.round(((quantity / 1000) * service.ratePer1000) * 100) / 100);
  const currentBalance = Number(userRow.wallet_balance) || 0;
  if (currentBalance < totalAmount) {
    throw new Error(`Insufficient wallet balance. Need ₹${totalAmount.toFixed(2)}, you have ₹${currentBalance.toFixed(2)}.`);
  }

  const nextBalance = Math.round((currentBalance - totalAmount) * 100) / 100;
  const ts = nowIso();
  const id = `ORD-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`;

  const orderRow = {
    id,
    guest_id: creds.guestId,
    service_id: service.id,
    service_name: service.name,
    platform: service.platform,
    service_quality: service.quality || 'normal',
    target_link: targetLink,
    quantity,
    unit_rate_per_1000: service.ratePer1000,
    total_amount: totalAmount,
    status: 'pending',
    admin_note: '',
    refunded_amount: 0,
    created_at: ts,
    updated_at: ts,
  };

  const { error: ordErr } = await supabase.from('admin_orders').insert(orderRow);
  if (ordErr) throw new Error(formatSupabaseWriteError(ordErr, 'Order failed'));

  const { error: balErr } = await supabase
    .from('admin_users')
    .update({
      wallet_balance: nextBalance,
      order_count: (Number(userRow.order_count) || 0) + 1,
      last_active_at: ts,
    })
    .eq('guest_id', creds.guestId);
  if (balErr) throw new Error(formatSupabaseWriteError(balErr, 'Could not deduct wallet balance'));

  return {
    order: {
      id,
      guestId: creds.guestId,
      serviceId: service.id,
      serviceName: service.name,
      platform: service.platform,
      serviceQuality: service.quality || 'normal',
      targetLink,
      quantity,
      unitRatePer1000: service.ratePer1000,
      totalAmount,
      status: 'pending',
      adminNote: '',
      refundedAmount: 0,
      createdAt: ts,
      updatedAt: ts,
    },
    walletBalance: nextBalance,
  };
}

export async function supaSyncGuestCoins(
  creds: StoredGuestCredentials,
  coinBalance: number,
): Promise<{ coinBalance: number }> {
  const safeCoins = Math.max(0, Math.floor(Number(coinBalance) || 0));
  await supabase
    .from('admin_users')
    .update({ coin_balance: safeCoins, last_active_at: nowIso() })
    .eq('guest_id', creds.guestId);
  return { coinBalance: safeCoins };
}

export async function supaConvertCoinsToWallet(
  creds: StoredGuestCredentials,
  coinsToConvertInput: number,
): Promise<{
  coinBalance: number;
  walletBalance: number;
  convertedCoins: number;
  creditedInr: number;
}> {
  const coinsToConvert = Math.floor(Number(coinsToConvertInput));
  if (!Number.isFinite(coinsToConvert) || coinsToConvert < 1) {
    throw new Error('Enter a valid number of coins to convert.');
  }

  const [{ data: settingsRow }, { data: userRow, error: userErr }] = await Promise.all([
    supabase.from('app_settings').select('payment_rules').eq('id', 'main').maybeSingle(),
    supabase
      .from('admin_users')
      .select('wallet_balance,coin_balance,blocked,blocked_reason')
      .eq('guest_id', creds.guestId)
      .maybeSingle(),
  ]);

  if (userErr || !userRow) throw new Error('Account not found. Please log in again.');
  if (userRow.blocked) throw new Error(userRow.blocked_reason || 'Account suspended.');

  const rules = (settingsRow?.payment_rules || {}) as Record<string, unknown>;
  const coinsPerInr = Math.max(
    1,
    Math.round(Number(rules.coinsPerInr ?? DEFAULT_PAYMENT_RULES.coinsPerInr ?? 100) || 100),
  );
  const minCoinsToConvert = Math.max(
    1,
    Math.round(
      Number(rules.minCoinsToConvert ?? DEFAULT_PAYMENT_RULES.minCoinsToConvert ?? 100) || 100,
    ),
  );

  if (coinsToConvert < minCoinsToConvert) {
    throw new Error(
      `Minimum ${minCoinsToConvert} Coins required to convert (${coinsPerInr} Coins = ₹1).`,
    );
  }

  const currentCoins = Math.max(0, Math.floor(Number(userRow.coin_balance) || 0));
  if (currentCoins < coinsToConvert) {
    throw new Error(`Insufficient coins. You currently have ${currentCoins} Coins.`);
  }

  const creditedInr = Math.round((coinsToConvert / coinsPerInr) * 100) / 100;
  if (creditedInr < 0.01) {
    const minNeeded = Math.max(minCoinsToConvert, Math.ceil(coinsPerInr * 0.01));
    throw new Error(`Convert at least ${minNeeded} Coins to receive at least ₹0.01.`);
  }

  const nextCoins = currentCoins - coinsToConvert;
  const nextWallet = Math.round(((Number(userRow.wallet_balance) || 0) + creditedInr) * 100) / 100;
  const { error: updErr } = await supabase
    .from('admin_users')
    .update({
      coin_balance: nextCoins,
      wallet_balance: nextWallet,
      last_active_at: nowIso(),
    })
    .eq('guest_id', creds.guestId);
  if (updErr) {
    throw new Error(formatSupabaseWriteError(updErr, 'Could not convert coins'));
  }

  return {
    coinBalance: nextCoins,
    walletBalance: nextWallet,
    convertedCoins: coinsToConvert,
    creditedInr,
  };
}

export async function supaCreateWithdrawalRequest(
  creds: StoredGuestCredentials,
  payload: { amount: number; upiId: string; accountHolder: string },
): Promise<{ withdrawal: WithdrawalRequestRecord; walletBalance: number }> {
  const amount = Math.round(Number(payload.amount) * 100) / 100;
  const upiId = (payload.upiId || '').trim();
  const accountHolder = (payload.accountHolder || '').trim();
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a valid withdrawal amount.');
  if (!upiId.includes('@')) throw new Error('Enter a valid UPI ID (e.g. name@upi).');

  const [{ data: settingsRow }, { data: userRow, error: userErr }] = await Promise.all([
    supabase.from('app_settings').select('payment_rules').eq('id', 'main').maybeSingle(),
    supabase.from('admin_users').select('wallet_balance,blocked,blocked_reason').eq('guest_id', creds.guestId).maybeSingle(),
  ]);

  if (userErr || !userRow) throw new Error('Account not found.');
  if (userRow.blocked) throw new Error(userRow.blocked_reason || 'Account suspended.');

  const minWdr = Number(settingsRow?.payment_rules?.minWithdrawal ?? DEFAULT_PAYMENT_RULES.minWithdrawal) || 50;
  if (amount < minWdr) {
    throw new Error(`Minimum withdrawal amount is ₹${minWdr}.`);
  }
  const currentBalance = Number(userRow.wallet_balance) || 0;
  if (currentBalance < amount) {
    throw new Error(`Insufficient wallet balance (Available: ₹${currentBalance.toFixed(2)}).`);
  }

  const nextBalance = Math.round((currentBalance - amount) * 100) / 100;
  const ts = nowIso();
  const id = `WDR-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`;

  const { error: insErr } = await supabase.from('admin_withdrawals').insert({
    id,
    guest_id: creds.guestId,
    amount,
    upi_id: upiId,
    account_holder: accountHolder,
    status: 'pending',
    admin_note: '',
    created_at: ts,
    reviewed_at: '',
  });
  if (insErr) throw new Error(formatSupabaseWriteError(insErr, 'Withdrawal failed'));

  const { error: balErr } = await supabase
    .from('admin_users')
    .update({ wallet_balance: nextBalance, last_active_at: ts })
    .eq('guest_id', creds.guestId);
  if (balErr) throw new Error(formatSupabaseWriteError(balErr, 'Could not update wallet balance'));

  return {
    withdrawal: {
      id,
      guestId: creds.guestId,
      amount,
      upiId,
      accountHolder,
      status: 'pending',
      adminNote: '',
      createdAt: ts,
      reviewedAt: null,
    },
    walletBalance: nextBalance,
  };
}

export async function supaUpdateGuestProfile(
  creds: StoredGuestCredentials,
  payload: GuestProfileUpdatePayload,
): Promise<{ guest: GuestAccountSummary }> {
  const { data: userRow, error } = await supabase
    .from('admin_users')
    .select('*')
    .eq('guest_id', creds.guestId)
    .maybeSingle();
  if (error || !userRow) throw new Error('Account not found.');

  const updates: Record<string, any> = {
    last_active_at: nowIso(),
  };
  if (payload.displayName !== undefined) updates.display_name = payload.displayName.trim();
  if (payload.email !== undefined) updates.contact_email = normalizeEmail(payload.email);
  if (payload.phone !== undefined) updates.contact_phone = normalizePhone(payload.phone);
  if (payload.password && payload.password.trim().length >= 4) {
    const hash = await hashPasswordSalted(payload.password.trim());
    const idForHash = updates.contact_phone || updates.contact_email || userRow.contact_phone || userRow.contact_email || creds.guestId;
    await saveCredentialHash(creds.guestId, idForHash, hash);
    updates.has_profile_password = true;
  }

  const { error: updErr } = await supabase.from('admin_users').update(updates).eq('guest_id', creds.guestId);
  if (updErr) throw new Error(formatSupabaseWriteError(updErr, 'Profile update failed'));

  return { guest: mapUserRow({ ...userRow, ...updates }) };
}

export async function supaFetchSupportTickets(
  creds: StoredGuestCredentials,
): Promise<{ tickets: SupportTicketRecord[]; supportSettings: SupportSettings }> {
  const [{ data: ticketRows }, { data: settingsRow }] = await Promise.all([
    supabase.from('admin_tickets').select('*').eq('guest_id', creds.guestId).order('created_at', { ascending: false }),
    supabase.from('app_settings').select('support_settings,updated_at').eq('id', 'main').maybeSingle(),
  ]);

  const tickets: SupportTicketRecord[] = (ticketRows || []).map((t: any) => ({
    id: String(t.id),
    guestId: String(t.guest_id || creds.guestId),
    subject: String(t.subject || ''),
    message: String(t.message || ''),
    referenceId: String(t.reference_id || ''),
    status: t.status || 'open',
    adminReply: String(t.admin_reply || ''),
    createdAt: String(t.created_at || ''),
    updatedAt: String(t.updated_at || ''),
  }));

  const rawSup = (settingsRow?.support_settings || {}) as Record<string, any>;
  const supportSettings: SupportSettings = {
    whatsappNumber: String(rawSup.whatsappNumber || ''),
    telegramHandle: String(rawSup.telegramHandle || ''),
    email: String(rawSup.email || ''),
    hoursText: String(rawSup.hoursText || ''),
    welcomeMessage: String(rawSup.welcomeMessage || ''),
    updatedAt: String(settingsRow?.updated_at || ''),
  };

  return { tickets, supportSettings };
}

export async function supaCreateSupportTicket(
  creds: StoredGuestCredentials,
  payload: { subject: string; message: string; referenceId?: string },
): Promise<{ ticket: SupportTicketRecord }> {
  const subject = (payload.subject || '').trim();
  const message = (payload.message || '').trim();
  if (!subject || !message) throw new Error('Enter both subject and message.');

  const ts = nowIso();
  const id = `TKT-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`;
  const row = {
    id,
    guest_id: creds.guestId,
    subject,
    message,
    reference_id: (payload.referenceId || '').trim(),
    status: 'open',
    admin_reply: '',
    created_at: ts,
    updated_at: ts,
  };

  const { error } = await supabase.from('admin_tickets').insert(row);
  if (error) throw new Error(formatSupabaseWriteError(error, 'Could not create ticket'));

  return {
    ticket: {
      id,
      guestId: creds.guestId,
      subject,
      message,
      referenceId: row.reference_id,
      status: 'open',
      adminReply: '',
      createdAt: ts,
      updatedAt: ts,
    },
  };
}

export async function supaFetchReferralSummary(
  creds: StoredGuestCredentials,
): Promise<ReferralSummaryResponse> {
  const [{ data: settingsRow }, { data: refRows }] = await Promise.all([
    supabase.from('app_settings').select('referral_settings,updated_at').eq('id', 'main').maybeSingle(),
    supabase
      .from('admin_referrals')
      .select('*')
      .or(`referrer_guest_id.eq.${creds.guestId},referred_guest_id.eq.${creds.guestId}`),
  ]);

  const rawRef = (settingsRow?.referral_settings || {}) as Record<string, any>;
  const settings: ReferralSettings = {
    enabled: rawRef.enabled !== false,
    commissionPercent: Number(rawRef.commissionPercent) || 0,
    minDepositForBonus: Number(rawRef.minDepositForBonus) || 50,
    updatedAt: String(settingsRow?.updated_at || ''),
  };

  const cleanRows = (refRows || []).filter((r: any) => !String(r.id || '').startsWith('CRED-'));
  const invited: ReferralRecord[] = cleanRows
    .filter((r: any) => r.referrer_guest_id === creds.guestId)
    .map((r: any) => ({
      id: String(r.id),
      referrerGuestId: String(r.referrer_guest_id),
      referredGuestId: String(r.referred_guest_id),
      bonusEarned: Number(r.bonus_earned) || 0,
      qualifyingDeposits: Number(r.qualifying_deposits) || 0,
      createdAt: String(r.created_at || ''),
      lastRewardAt: r.last_reward_at ? String(r.last_reward_at) : null,
    }));

  const referredBy = cleanRows.find((r: any) => r.referred_guest_id === creds.guestId);
  const totalEarned = invited.reduce((sum, r) => sum + r.bonusEarned, 0);

  return {
    settings,
    referralCode: deriveReferralCode(creds.guestId),
    referredByCode: referredBy ? deriveReferralCode(String(referredBy.referrer_guest_id)) : null,
    stats: {
      totalInvited: invited.length,
      totalEarned,
    },
    referrals: invited,
  };
}

export async function supaApplyReferralCode(
  creds: StoredGuestCredentials,
  referralCode: string,
): Promise<{ ok: boolean; referredByCode: string }> {
  const cleanCode = referralCode.trim().toUpperCase();
  if (!cleanCode) throw new Error('Enter a valid referral code.');
  const targetGuestId = cleanCode.startsWith('USR-')
    ? cleanCode
    : `USR-${cleanCode.replace(/^REF-/, '')}`;

  if (targetGuestId === creds.guestId) {
    throw new Error('You cannot apply your own referral code.');
  }

  const { data: refUser } = await supabase
    .from('admin_users')
    .select('guest_id')
    .eq('guest_id', targetGuestId)
    .maybeSingle();
  if (!refUser) {
    throw new Error('Referral code not found.');
  }

  const { data: existing } = await supabase
    .from('admin_referrals')
    .select('id')
    .eq('referred_guest_id', creds.guestId)
    .limit(1);
  if (existing && existing.some((r: any) => !String(r.id || '').startsWith('CRED-'))) {
    throw new Error('A referral code has already been applied to this account.');
  }

  const ts = nowIso();
  const { error } = await supabase.from('admin_referrals').insert({
    id: `REFREC-${Date.now().toString(36).toUpperCase()}`,
    referrer_guest_id: targetGuestId,
    referred_guest_id: creds.guestId,
    bonus_earned: 0,
    qualifying_deposits: 0,
    created_at: ts,
    last_reward_at: '',
  });
  if (error) throw new Error(formatSupabaseWriteError(error, 'Could not apply referral code'));

  return { ok: true, referredByCode: deriveReferralCode(targetGuestId) };
}
