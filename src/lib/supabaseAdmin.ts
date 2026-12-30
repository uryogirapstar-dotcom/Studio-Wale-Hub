import type {
  AdSettings,
  AdminCustomerRow,
  AdminOverviewResponse,
  AppControlSettings,
  BankDetails,
  BroadcastNotification,
  OfferItem,
  OrderRecord,
  PaymentRequestRecord,
  PaymentRules,
  ReferralRecord,
  ServiceItem,
  SupportSettings,
  SupportTicketRecord,
  WithdrawalRequestRecord,
} from '../types';
import {
  DEFAULT_AD_SETTINGS,
  DEFAULT_APP_CONTROL,
  DEFAULT_BROADCAST_NOTIFICATION,
  DEFAULT_PAYMENT_RULES,
  EMPTY_BANK_DETAILS,
  sanitizeAdSettings,
  sanitizeAppControl,
  sanitizeBankDetails,
  sanitizeBroadcastNotification,
  sanitizeOffers,
  sanitizePaymentRules,
  sanitizeQrImageUrl,
  sanitizeServiceRates,
} from './appSettings';
import { supabase } from './supabase';

export async function fetchSupabaseAdminOverview(): Promise<AdminOverviewResponse> {
  const [
    settingsRes,
    usersRes,
    ordersRes,
    paymentsRes,
    withdrawalsRes,
    ticketsRes,
    referralsRes,
  ] = await Promise.all([
    supabase.from('app_settings').select('*').eq('id', 'main').maybeSingle(),
    supabase.from('admin_users').select('*'),
    supabase.from('admin_orders').select('*').order('created_at', { ascending: false }),
    supabase.from('admin_payments').select('*').order('created_at', { ascending: false }),
    supabase.from('admin_withdrawals').select('*').order('created_at', { ascending: false }),
    supabase.from('admin_tickets').select('*').order('created_at', { ascending: false }),
    supabase.from('admin_referrals').select('*').order('created_at', { ascending: false }),
  ]);

  if (settingsRes.error) {
    throw new Error(`Supabase read failed: ${settingsRes.error.message}`);
  }

  const row = (settingsRes.data || {}) as Record<string, any>;
  const qrUrl = sanitizeQrImageUrl(row.qr_image_url ?? row.qrImageUrl ?? '');
  const bankDetails: BankDetails = sanitizeBankDetails(
    (row.bank_details ?? row.bankDetails ?? EMPTY_BANK_DETAILS) as Partial<BankDetails>,
  );
  const offers: OfferItem[] = sanitizeOffers(Array.isArray(row.offers) ? row.offers : []);
  const services: ServiceItem[] = sanitizeServiceRates(
    Array.isArray(row.service_rates) ? row.service_rates : [],
  );
  const adSettings: AdSettings = sanitizeAdSettings(
    (row.ad_settings ?? row.adSettings ?? DEFAULT_AD_SETTINGS) as Partial<AdSettings>,
    {
      active_ad_network: row.active_ad_network,
      adsterra_url: row.adsterra_url,
      startio_app_id: row.startio_app_id,
      admob_unit_id: row.admob_unit_id,
    },
  );
  const paymentRules: PaymentRules = sanitizePaymentRules(
    (row.payment_rules ?? row.paymentRules ?? DEFAULT_PAYMENT_RULES) as Partial<PaymentRules>,
  );
  const appControl: AppControlSettings = sanitizeAppControl(
    (row.app_control ?? row.appControl ?? DEFAULT_APP_CONTROL) as Partial<AppControlSettings>,
  );
  const broadcastNotification: BroadcastNotification = sanitizeBroadcastNotification(
    (row.broadcast_notification ??
      row.broadcastNotification ??
      DEFAULT_BROADCAST_NOTIFICATION) as Partial<BroadcastNotification>,
  );

  const rawSupport = (row.support_settings ?? row.supportSettings ?? {}) as Record<string, any>;
  const supportSettings: SupportSettings = {
    whatsappNumber: String(rawSupport.whatsappNumber || ''),
    telegramHandle: String(rawSupport.telegramHandle || ''),
    email: String(rawSupport.email || ''),
    hoursText: String(rawSupport.hoursText || '10:00 AM – 10:00 PM IST'),
    welcomeMessage: String(rawSupport.welcomeMessage || ''),
    updatedAt: String(row.updated_at || ''),
  };

  const rawRef = (row.referral_settings ?? row.referralSettings ?? {}) as Record<string, any>;
  const referralSettings = {
    enabled: rawRef.enabled !== false,
    commissionPercent: Number(rawRef.commissionPercent) || 0,
    minDepositForBonus: Number(rawRef.minDepositForBonus) || 50,
    updatedAt: String(row.updated_at || ''),
  };

  const customers: AdminCustomerRow[] = (usersRes.data || [])
    .map((u: any) => {
      const id = String(u.guest_id || '');
      const email = String(u.contact_email || '');
      const phone = String(u.contact_phone || '');
      const hasPass = Boolean(u.has_profile_password);
      const inferredIsGuest =
        u.is_guest !== undefined && u.is_guest !== null
          ? Boolean(u.is_guest)
          : id.startsWith('SWH-') && !email && !phone;
      const authMethod = (u.auth_method ||
        (inferredIsGuest
          ? 'guest'
          : hasPass
            ? 'password'
            : phone
              ? 'phone_otp'
              : 'email_otp')) as AdminCustomerRow['authMethod'];
      return {
        guestId: id,
        displayName: String(u.display_name || ''),
        username: String(u.username || ''),
        contactEmail: email,
        contactPhone: phone,
        hasProfilePassword: hasPass,
        authMethod,
        isVerified: Boolean(u.is_verified),
        isGuest: inferredIsGuest,
        walletBalance: Number(u.wallet_balance) || 0,
        coinBalance: Number(u.coin_balance) || 0,
        blocked: Boolean(u.blocked),
        blockedReason: String(u.blocked_reason || ''),
        orderCount: Number(u.order_count) || 0,
        pendingPayments: Number(u.pending_payments) || 0,
        lastActiveAt: String(u.last_active_at || ''),
        createdAt: String(u.created_at || ''),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const orders: OrderRecord[] = (ordersRes.data || []).map((o: any) => ({
    id: String(o.id),
    guestId: String(o.guest_id || ''),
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
    guestId: String(p.guest_id || ''),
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
    guestId: String(w.guest_id || ''),
    amount: Number(w.amount) || 0,
    upiId: String(w.upi_id || ''),
    accountHolder: String(w.account_holder || ''),
    status: w.status || 'pending',
    adminNote: String(w.admin_note || ''),
    createdAt: String(w.created_at || ''),
    reviewedAt: w.reviewed_at ? String(w.reviewed_at) : null,
  }));

  const tickets: SupportTicketRecord[] = (ticketsRes.data || []).map((t: any) => ({
    id: String(t.id),
    guestId: String(t.guest_id || ''),
    subject: String(t.subject || ''),
    message: String(t.message || ''),
    referenceId: String(t.reference_id || ''),
    status: t.status || 'open',
    adminReply: String(t.admin_reply || ''),
    createdAt: String(t.created_at || ''),
    updatedAt: String(t.updated_at || ''),
  }));

  const referrals: ReferralRecord[] = (referralsRes.data || [])
    .filter((r: any) => !String(r.id || '').startsWith('CRED-'))
    .map((r: any) => ({
      id: String(r.id),
      referrerGuestId: String(r.referrer_guest_id || ''),
      referredGuestId: String(r.referred_guest_id || ''),
      bonusEarned: Number(r.bonus_earned) || 0,
      qualifyingDeposits: Number(r.qualifying_deposits) || 0,
      createdAt: String(r.created_at || ''),
      lastRewardAt: r.last_reward_at ? String(r.last_reward_at) : null,
    }));

  return {
    stats: {
      totalCustomers: customers.length,
      activeCustomers: customers.filter((c) => !c.blocked).length,
      blockedCustomers: customers.filter((c) => Boolean(c.blocked)).length,
      pendingPayments: payments.filter((p) => p.status === 'pending').length,
      pendingWithdrawals: withdrawals.filter((w) => w.status === 'pending').length,
      pendingOrders: orders.filter((o) => o.status === 'pending' || o.status === 'in_progress').length,
      openTickets: tickets.filter((t) => t.status === 'open').length,
      totalWalletLiability: customers.reduce((sum, c) => sum + c.walletBalance, 0),
      approvedDepositsTotal: payments
        .filter((p) => p.status === 'approved')
        .reduce((sum, p) => sum + p.amount, 0),
      totalReferralPayouts: referrals.reduce((sum, r) => sum + r.bonusEarned, 0),
    },
    paymentSettings: {
      qrImageAvailable: Boolean(qrUrl),
      qrImageUrl: qrUrl || null,
      upiId: String(row.upi_id ?? row.upiId ?? ''),
      accountLabel: String(row.account_label ?? row.accountLabel ?? 'STUDIO WALE HUB'),
      instructions: String(row.instructions ?? ''),
      updatedAt: String(row.updated_at ?? ''),
    },
    paymentRules,
    supportSettings,
    referralSettings,
    broadcastNotification,
    services,
    payments,
    withdrawals,
    orders,
    tickets,
    referrals,
    transactions: [],
    customers,
    bankDetails,
    offers,
    adSettings,
    appControl,
  };
}

export async function saveSupabaseDirectAppSettings(payload: {
  upiId: string;
  accountLabel: string;
  qrImageUrl: string;
  instructions: string;
  bankDetails: BankDetails;
  offers: OfferItem[];
  serviceRates: ServiceItem[];
  adSettings: AdSettings;
  paymentRules: PaymentRules;
  appControl: AppControlSettings;
  broadcastNotification: BroadcastNotification;
  supportSettings: Omit<SupportSettings, 'updatedAt'>;
  referralSettings: { enabled: boolean; commissionPercent: number; minDepositForBonus: number };
}): Promise<void> {
  const now = new Date().toISOString();
  const normalizedAds = sanitizeAdSettings(payload.adSettings);
  const fullRow: Record<string, any> = {
    id: 'main',
    upi_id: payload.upiId,
    account_label: payload.accountLabel || 'STUDIO WALE HUB',
    qr_image_url: payload.qrImageUrl || '',
    instructions: payload.instructions || '',
    bank_details: payload.bankDetails,
    offers: payload.offers,
    service_rates: payload.serviceRates,
    ad_settings: normalizedAds,
    active_ad_network: normalizedAds.activeAdNetwork,
    adsterra_url: normalizedAds.adsterraScriptUrl || '',
    startio_app_id: normalizedAds.startioAppId || '',
    admob_unit_id: normalizedAds.rewardedUnitId || normalizedAds.bannerUnitId || normalizedAds.admobAppId || '',
    payment_rules: payload.paymentRules,
    app_control: payload.appControl,
    support_settings: payload.supportSettings,
    referral_settings: payload.referralSettings,
    broadcast_notification: payload.broadcastNotification,
    updated_at: now,
    updated_by: 'admin-apk-supabase',
  };

  let { error } = await supabase.from('app_settings').upsert(fullRow);
  const missingCol =
    error &&
    (error.message?.toLowerCase().includes('column') ||
      error.code === '42703' ||
      error.code === 'PGRST204');
  if (missingCol) {
    const baseRow = { ...fullRow };
    delete baseRow.active_ad_network;
    delete baseRow.adsterra_url;
    delete baseRow.startio_app_id;
    delete baseRow.admob_unit_id;
    const retry = await supabase.from('app_settings').upsert(baseRow);
    error = retry.error;
  }

  if (error) {
    const isRls =
      error.code === '42501' || error.message?.toLowerCase().includes('row-level security');
    throw new Error(
      isRls
        ? 'Supabase RLS blocked save. Run the owner write policy in Supabase SQL Editor (supabase_schema.sql) once, then tap Save again.'
        : `Supabase save failed (${error.message}).`,
    );
  }
}

export async function pushSupabaseOrderNotification(payload: {
  id?: string;
  audience: 'admin' | 'client';
  guestId: string;
  orderId: string;
  eventType: string;
  status: string;
  title: string;
  body: string;
  amount?: number;
  refundedAmount?: number;
  serviceName?: string;
  createdAt?: string;
}): Promise<void> {
  const id =
    payload.id ||
    `NTF-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const createdAt = payload.createdAt || new Date().toISOString();
  try {
    await supabase.from('order_notifications').upsert({
      id,
      audience: payload.audience,
      guest_id: payload.guestId || '',
      order_id: payload.orderId,
      event_type: payload.eventType,
      status: payload.status,
      title: payload.title,
      body: payload.body,
      amount: Number(payload.amount) || 0,
      refunded_amount: Number(payload.refundedAmount) || 0,
      service_name: payload.serviceName || '',
      created_at: createdAt,
    });
  } catch {
    // Non-fatal if order_notifications table isn't created yet; admin_orders still triggers notifications
  }
}

export async function mirrorOrderToSupabaseAndNotifyAdmin(order: OrderRecord): Promise<void> {
  try {
    await supabase.from('admin_orders').upsert({
      id: order.id,
      guest_id: order.guestId,
      service_id: order.serviceId,
      service_name: order.serviceName,
      platform: order.platform || 'instagram',
      service_quality: order.serviceQuality || 'normal',
      target_link: order.targetLink || '',
      quantity: Number(order.quantity) || 1,
      unit_rate_per_1000: Number(order.unitRatePer1000) || 1,
      total_amount: Number(order.totalAmount) || 0,
      status: order.status || 'pending',
      admin_note: order.adminNote || '',
      refunded_amount: Number(order.refundedAmount) || 0,
      created_at: order.createdAt || new Date().toISOString(),
      updated_at: order.updatedAt || new Date().toISOString(),
    });
  } catch {
    // Ignore transient network errors
  }

  await pushSupabaseOrderNotification({
    id: `NTF-NEW-${order.id}`,
    audience: 'admin',
    guestId: order.guestId,
    orderId: order.id,
    eventType: 'new_order',
    status: order.status || 'pending',
    title: `New Order! ₹${Number(order.totalAmount || 0).toFixed(2)}`,
    body: `${order.serviceName} · Qty ${Number(order.quantity || 0).toLocaleString('en-IN')} (${order.guestId})`,
    amount: order.totalAmount,
    refundedAmount: 0,
    serviceName: order.serviceName,
    createdAt: order.createdAt,
  });
}

export async function updateSupabaseDirectOrderStatus(
  order: OrderRecord,
  nextStatus: 'pending' | 'in_progress' | 'completed' | 'cancelled',
  adminNote: string,
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('admin_orders')
    .update({
      status: nextStatus,
      admin_note: adminNote,
      updated_at: now,
    })
    .eq('id', order.id);

  if (error) {
    throw new Error(`Supabase order update failed: ${error.message}`);
  }

  const label =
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

  await pushSupabaseOrderNotification({
    id: `NTF-${order.id}-${nextStatus}-${Date.now()}`,
    audience: 'client',
    guestId: order.guestId,
    orderId: order.id,
    eventType: `status_${nextStatus}`,
    status: nextStatus,
    title: label,
    body,
    amount: order.totalAmount,
    refundedAmount: order.refundedAmount || 0,
    serviceName: order.serviceName,
    createdAt: now,
  });
}

export async function refundSupabaseDirectOrder(
  order: OrderRecord,
  reason: string,
): Promise<void> {
  if (order.status === 'refunded') {
    throw new Error('This order has already been refunded.');
  }
  const now = new Date().toISOString();
  const refundAmt = Math.max(0, Number(order.totalAmount || 0) - Number(order.refundedAmount || 0));
  const { error } = await supabase
    .from('admin_orders')
    .update({
      status: 'refunded',
      refunded_amount: Number(order.totalAmount || refundAmt),
      admin_note: reason,
      updated_at: now,
    })
    .eq('id', order.id);

  if (error) {
    throw new Error(`Supabase refund update failed: ${error.message}`);
  }

  // Credit customer wallet balance in admin_users if record exists
  try {
    const { data: userRow } = await supabase
      .from('admin_users')
      .select('wallet_balance')
      .eq('guest_id', order.guestId)
      .maybeSingle();
    if (userRow) {
      const currentBal = Number(userRow.wallet_balance) || 0;
      await supabase
        .from('admin_users')
        .update({ wallet_balance: Math.round((currentBal + refundAmt) * 100) / 100 })
        .eq('guest_id', order.guestId);
    }
  } catch {
    // Non-fatal wallet row update
  }

  await pushSupabaseOrderNotification({
    id: `NTF-${order.id}-refunded-${Date.now()}`,
    audience: 'client',
    guestId: order.guestId,
    orderId: order.id,
    eventType: 'refunded',
    status: 'refunded',
    title: `Order Refunded · ₹${refundAmt.toFixed(2)}`,
    body: `${order.serviceName} (${order.id}) ka refund ₹${refundAmt.toFixed(2)} aapke wallet me credit ho gaya hai.`,
    amount: order.totalAmount,
    refundedAmount: refundAmt,
    serviceName: order.serviceName,
    createdAt: now,
  });
}

export async function mirrorUserToSupabase(user: {
  guestId: string;
  displayName?: string;
  username?: string;
  contactEmail?: string;
  contactPhone?: string;
  hasProfilePassword?: boolean;
  authMethod?: string;
  isVerified?: boolean;
  isGuest?: boolean;
  walletBalance?: number;
  coinBalance?: number;
  createdAt?: string;
}): Promise<void> {
  if (!user.guestId) return;
  const now = new Date().toISOString();
  const baseRow: Record<string, any> = {
    guest_id: user.guestId,
    display_name: user.displayName || '',
    username: user.username || '',
    contact_email: user.contactEmail || '',
    contact_phone: user.contactPhone || '',
    has_profile_password: Boolean(user.hasProfilePassword),
    wallet_balance: Number(user.walletBalance) || 0,
    coin_balance: Number(user.coinBalance) || 0,
    blocked: false,
    blocked_reason: '',
    last_active_at: now,
    created_at: user.createdAt || now,
  };
  const extendedRow: Record<string, any> = {
    ...baseRow,
    auth_method: user.authMethod || (user.contactPhone ? 'phone_otp' : 'email_otp'),
    is_verified: Boolean(user.isVerified),
    is_guest: user.isGuest === true,
  };
  try {
    const { error } = await supabase.from('admin_users').upsert(extendedRow);
    if (error && error.message?.toLowerCase().includes('column')) {
      await supabase.from('admin_users').upsert(baseRow);
    }
  } catch {
    // Non-fatal; server sync also handles persistence
  }
}

export async function approveSupabaseDirectPayment(
  paymentId: string,
  adminNote: string,
): Promise<void> {
  const { data: payRow, error: payErr } = await supabase
    .from('admin_payments')
    .select('*')
    .eq('id', paymentId)
    .maybeSingle();
  if (payErr || !payRow) throw new Error(payErr?.message || 'Payment request not found.');
  if (payRow.status !== 'pending') throw new Error('This payment has already been reviewed.');

  const amount = Number(payRow.amount) || 0;
  const guestId = String(payRow.guest_id || '');
  const now = new Date().toISOString();

  const { error: updPayErr } = await supabase
    .from('admin_payments')
    .update({
      status: 'approved',
      admin_note: adminNote || 'Verified & approved by Admin',
      reviewed_at: now,
    })
    .eq('id', paymentId);
  if (updPayErr) throw new Error(`Payment approval failed: ${updPayErr.message}`);

  const { data: userRow } = await supabase
    .from('admin_users')
    .select('wallet_balance,pending_payments')
    .eq('guest_id', guestId)
    .maybeSingle();
  if (userRow) {
    const nextBal = Math.round(((Number(userRow.wallet_balance) || 0) + amount) * 100) / 100;
    const nextPending = Math.max(0, (Number(userRow.pending_payments) || 1) - 1);
    await supabase
      .from('admin_users')
      .update({ wallet_balance: nextBal, pending_payments: nextPending, last_active_at: now })
      .eq('guest_id', guestId);
  }
}

export async function rejectSupabaseDirectPayment(
  paymentId: string,
  adminNote: string,
): Promise<void> {
  const { data: payRow, error: payErr } = await supabase
    .from('admin_payments')
    .select('guest_id,status')
    .eq('id', paymentId)
    .maybeSingle();
  if (payErr || !payRow) throw new Error(payErr?.message || 'Payment request not found.');
  if (payRow.status !== 'pending') throw new Error('This payment has already been reviewed.');

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('admin_payments')
    .update({
      status: 'rejected',
      admin_note: adminNote || 'Payment could not be verified.',
      reviewed_at: now,
    })
    .eq('id', paymentId);
  if (error) throw new Error(`Payment rejection failed: ${error.message}`);

  const { data: userRow } = await supabase
    .from('admin_users')
    .select('pending_payments')
    .eq('guest_id', payRow.guest_id)
    .maybeSingle();
  if (userRow) {
    await supabase
      .from('admin_users')
      .update({ pending_payments: Math.max(0, (Number(userRow.pending_payments) || 1) - 1) })
      .eq('guest_id', payRow.guest_id);
  }
}

export async function approveSupabaseDirectWithdrawal(
  withdrawalId: string,
  adminNote: string,
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('admin_withdrawals')
    .update({
      status: 'approved',
      admin_note: adminNote || 'UPI payout completed.',
      reviewed_at: now,
    })
    .eq('id', withdrawalId);
  if (error) throw new Error(`Withdrawal approval failed: ${error.message}`);
}

export async function rejectSupabaseDirectWithdrawal(
  withdrawalId: string,
  adminNote: string,
): Promise<void> {
  const { data: wRow, error: fetchErr } = await supabase
    .from('admin_withdrawals')
    .select('*')
    .eq('id', withdrawalId)
    .maybeSingle();
  if (fetchErr || !wRow) throw new Error(fetchErr?.message || 'Withdrawal request not found.');
  if (wRow.status !== 'pending') throw new Error('Withdrawal already reviewed.');

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('admin_withdrawals')
    .update({
      status: 'rejected',
      admin_note: adminNote || 'Withdrawal rejected and refunded to wallet.',
      reviewed_at: now,
    })
    .eq('id', withdrawalId);
  if (error) throw new Error(`Withdrawal rejection failed: ${error.message}`);

  const { data: userRow } = await supabase
    .from('admin_users')
    .select('wallet_balance')
    .eq('guest_id', wRow.guest_id)
    .maybeSingle();
  if (userRow) {
    const refunded = Math.round(((Number(userRow.wallet_balance) || 0) + (Number(wRow.amount) || 0)) * 100) / 100;
    await supabase
      .from('admin_users')
      .update({ wallet_balance: refunded, last_active_at: now })
      .eq('guest_id', wRow.guest_id);
  }
}

export async function blockSupabaseDirectCustomer(
  guestId: string,
  blocked: boolean,
  blockedReason: string,
): Promise<void> {
  const { error } = await supabase
    .from('admin_users')
    .update({
      blocked,
      blocked_reason: blocked ? blockedReason : '',
    })
    .eq('guest_id', guestId);
  if (error) throw new Error(`Customer block update failed: ${error.message}`);
}

export async function adjustSupabaseDirectCustomer(
  guestId: string,
  payload: {
    target: 'wallet' | 'coins';
    action: 'add' | 'deduct';
    amount: number;
    reason: string;
  },
): Promise<void> {
  const { data: userRow, error: fetchErr } = await supabase
    .from('admin_users')
    .select('wallet_balance,coin_balance')
    .eq('guest_id', guestId)
    .maybeSingle();
  if (fetchErr || !userRow) throw new Error(fetchErr?.message || 'Customer not found.');

  const delta = payload.action === 'add' ? payload.amount : -payload.amount;
  if (payload.target === 'coins') {
    const nextCoins = Math.max(0, Math.floor((Number(userRow.coin_balance) || 0) + delta));
    const { error } = await supabase
      .from('admin_users')
      .update({ coin_balance: nextCoins, last_active_at: new Date().toISOString() })
      .eq('guest_id', guestId);
    if (error) throw new Error(`Coin adjustment failed: ${error.message}`);
  } else {
    const nextBal = Math.max(0, Math.round(((Number(userRow.wallet_balance) || 0) + delta) * 100) / 100);
    const { error } = await supabase
      .from('admin_users')
      .update({ wallet_balance: nextBal, last_active_at: new Date().toISOString() })
      .eq('guest_id', guestId);
    if (error) throw new Error(`Wallet adjustment failed: ${error.message}`);
  }
}

export async function updateSupabaseDirectTicket(
  ticketId: string,
  payload: { status?: 'open' | 'replied' | 'resolved'; adminReply?: string },
): Promise<void> {
  const updates: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };
  if (payload.status) updates.status = payload.status;
  if (payload.adminReply !== undefined) updates.admin_reply = payload.adminReply;

  const { error } = await supabase.from('admin_tickets').update(updates).eq('id', ticketId);
  if (error) throw new Error(`Ticket update failed: ${error.message}`);
}



