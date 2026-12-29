import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL =
  process.env.SUPABASE_URL || 'https://kqgumhehevipqdlboqeh.supabase.co';
// Service role key used strictly on the server via environment variables — never hardcoded
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

export const isServiceRoleConfigured = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);

export const supabaseServer: SupabaseClient | null = isServiceRoleConfigured
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    })
  : null;

let warnedMissingServiceRole = false;
function warnIfUnconfigured(): boolean {
  if (supabaseServer) return false;
  if (!warnedMissingServiceRole) {
    warnedMissingServiceRole = true;
    console.warn(
      '[Supabase Server]: SUPABASE_SERVICE_ROLE_KEY is not set; using persistent server storage until configured.',
    );
  }
  return true;
}

let syncTimer: NodeJS.Timeout | null = null;

export function queueSupabaseSync(db: any) {
  if (!isServiceRoleConfigured || !supabaseServer) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void syncDbToSupabase(db).catch((err) => {
      console.warn('[Supabase Sync Warning]:', err?.message || err);
    });
  }, 600);
}

function normalizeServerAdSettings(raw: any): Record<string, any> {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const activeAdNetwork =
    obj.activeAdNetwork === 'adsterra' || obj.activeAdNetwork === 'admob' || obj.activeAdNetwork === 'startio'
      ? obj.activeAdNetwork
      : obj.provider === 'adsterra' || obj.provider === 'admob' || obj.provider === 'startio'
        ? obj.provider
        : 'startio';
  return {
    enabled: obj.enabled !== false,
    activeAdNetwork,
    provider: activeAdNetwork,
    appId: typeof obj.appId === 'string' ? obj.appId : '',
    startioAppId:
      typeof obj.startioAppId === 'string'
        ? obj.startioAppId
        : activeAdNetwork === 'startio' && typeof obj.appId === 'string'
          ? obj.appId
          : '',
    startioScriptUrl: typeof obj.startioScriptUrl === 'string' ? obj.startioScriptUrl : '',
    admobAppId:
      typeof obj.admobAppId === 'string'
        ? obj.admobAppId
        : activeAdNetwork === 'admob' && typeof obj.appId === 'string'
          ? obj.appId
          : '',
    admobCustomLink: typeof obj.admobCustomLink === 'string' ? obj.admobCustomLink : '',
    bannerUnitId: typeof obj.bannerUnitId === 'string' ? obj.bannerUnitId : '',
    interstitialUnitId: typeof obj.interstitialUnitId === 'string' ? obj.interstitialUnitId : '',
    rewardedUnitId: typeof obj.rewardedUnitId === 'string' ? obj.rewardedUnitId : '',
    adsterraScriptUrl: typeof obj.adsterraScriptUrl === 'string' ? obj.adsterraScriptUrl : '',
  };
}

export async function syncOffersTable(offersList: any[]): Promise<void> {
  if (warnIfUnconfigured() || !supabaseServer) return;
  if (!Array.isArray(offersList)) return;
  const now = new Date().toISOString();
  const rows = offersList
    .filter((o) => o && typeof o === 'object' && typeof o.id === 'string' && o.id.trim())
    .map((o) => ({
      id: String(o.id).trim(),
      title: String(o.title || '').trim(),
      description: String(o.description || '').trim(),
      badge: String(o.badge || '').trim(),
      active: Boolean(o.active),
      updated_at: now,
    }));

  try {
    // Check if dedicated offers table exists
    const { data: existingRows, error: selErr } = await supabaseServer
      .from('offers')
      .select('id');
    if (selErr) {
      // Offers table not yet created by user SQL — app_settings.offers still saves cleanly
      return;
    }

    if (rows.length > 0) {
      const { error: upsertErr } = await supabaseServer.from('offers').upsert(rows);
      if (upsertErr) {
        console.warn('[Supabase Offers Upsert Warning]:', upsertErr.message);
      }
    }

    const keepIds = new Set(rows.map((r) => r.id));
    const deleteIds = (existingRows || [])
      .map((r: any) => String(r.id))
      .filter((id) => !keepIds.has(id));
    if (deleteIds.length > 0) {
      const { error: delErr } = await supabaseServer
        .from('offers')
        .delete()
        .in('id', deleteIds);
      if (delErr) {
        console.warn('[Supabase Offers Delete Warning]:', delErr.message);
      }
    }
  } catch (err: any) {
    console.warn('[Supabase Offers Sync Warning]:', err?.message || err);
  }
}

export async function syncDbToSupabase(
  db: any,
): Promise<{ synced: boolean; skipped?: boolean; reason?: string }> {
  if (!db) return { synced: false, skipped: true, reason: 'Empty database object.' };
  if (warnIfUnconfigured() || !supabaseServer) {
    return {
      synced: false,
      skipped: true,
      reason: 'SUPABASE_SERVICE_ROLE_KEY is not configured in server environment.',
    };
  }

  const normalizedAds = normalizeServerAdSettings(db.adSettings);
  const now = new Date().toISOString();

  // 1. app_settings (include both full JSON and explicit columns if present in schema)
  const fullAppSettings: Record<string, any> = {
    id: 'main',
    upi_id: db.paymentSettings?.upiId || '',
    account_label: db.paymentSettings?.accountLabel || 'STUDIO WALE HUB',
    qr_image_url: db.paymentSettings?.qrImageUrl || '',
    instructions: db.paymentSettings?.instructions || '',
    bank_details: db.bankDetails || {},
    offers: Array.isArray(db.offers) ? db.offers : [],
    service_rates: Array.isArray(db.services) ? db.services : [],
    ad_settings: normalizedAds,
    active_ad_network: normalizedAds.activeAdNetwork,
    adsterra_url: normalizedAds.adsterraScriptUrl || '',
    startio_app_id: normalizedAds.startioAppId || '',
    admob_unit_id: normalizedAds.rewardedUnitId || normalizedAds.bannerUnitId || normalizedAds.admobAppId || '',
    payment_rules: db.paymentRules || {},
    app_control: db.appControl || {},
    support_settings: db.supportSettings || {},
    referral_settings: db.referralSettings || {},
    broadcast_notification: db.broadcastNotification || {},
    updated_at: now,
    updated_by: 'admin-supabase-sync',
  };

  let { error: settingsError } = await supabaseServer.from('app_settings').upsert(fullAppSettings);
  if (settingsError && settingsError.message?.toLowerCase().includes('column')) {
    // Fallback if user hasn't executed the ALTER TABLE migration for the 4 flat columns yet
    const basePayload = { ...fullAppSettings };
    delete basePayload.active_ad_network;
    delete basePayload.adsterra_url;
    delete basePayload.startio_app_id;
    delete basePayload.admob_unit_id;
    const retry = await supabaseServer.from('app_settings').upsert(basePayload);
    settingsError = retry.error;
  }

  if (settingsError) {
    throw new Error(`Supabase app_settings save failed: ${settingsError.message}`);
  }

  // Sync dedicated offers table
  await syncOffersTable(Array.isArray(db.offers) ? db.offers : []);

  // 2. admin_users
  if (Array.isArray(db.guests) && db.guests.length > 0) {
    const baseUserRows = db.guests.map((g: any) => ({
      guest_id: g.guestId,
      display_name: g.displayName || '',
      username: g.username || '',
      contact_email: g.contactEmail || '',
      contact_phone: g.contactPhone || '',
      has_profile_password: Boolean(g.profilePasswordHash),
      wallet_balance: Number(g.walletBalance) || 0,
      coin_balance: Number(g.coinBalance) || 0,
      blocked: Boolean(g.blocked),
      blocked_reason: g.blockedReason || '',
      order_count: Array.isArray(db.orders)
        ? db.orders.filter((o: any) => o.guestId === g.guestId).length
        : Number(g.orderCount) || 0,
      pending_payments: Array.isArray(db.payments)
        ? db.payments.filter((p: any) => p.guestId === g.guestId && p.status === 'pending').length
        : Number(g.pendingPayments) || 0,
      last_active_at: g.lastActiveAt || '',
      created_at: g.createdAt || '',
    }));
    const extendedUserRows = baseUserRows.map((row: any, idx: number) => {
      const g = db.guests[idx];
      const inferredIsGuest = g.isGuest !== undefined ? Boolean(g.isGuest) : String(g.guestId || '').startsWith('SWH-') && !g.contactEmail && !g.contactPhone;
      return {
        ...row,
        auth_method: g.authMethod || (inferredIsGuest ? 'guest' : g.profilePasswordHash ? 'password' : 'email_otp'),
        is_verified: Boolean(g.isVerified),
        is_guest: inferredIsGuest,
      };
    });
    const { error: uErr } = await supabaseServer.from('admin_users').upsert(extendedUserRows);
    if (uErr && uErr.message?.toLowerCase().includes('column')) {
      await supabaseServer.from('admin_users').upsert(baseUserRows);
    }
  }

  // 3. admin_orders
  if (Array.isArray(db.orders) && db.orders.length > 0) {
    const orderRows = db.orders.map((o: any) => ({
      id: o.id,
      guest_id: o.guestId,
      service_id: o.serviceId,
      service_name: o.serviceName,
      platform: o.platform || 'instagram',
      service_quality: o.serviceQuality || 'normal',
      target_link: o.targetLink || '',
      quantity: Number(o.quantity) || 1,
      unit_rate_per_1000: Number(o.unitRatePer1000) || 1,
      total_amount: Number(o.totalAmount) || 0,
      status: o.status || 'pending',
      admin_note: o.adminNote || '',
      refunded_amount: Number(o.refundedAmount) || 0,
      created_at: o.createdAt || '',
      updated_at: o.updatedAt || '',
    }));
    await supabaseServer.from('admin_orders').upsert(orderRows);
  }

  // 4. admin_payments
  if (Array.isArray(db.payments) && db.payments.length > 0) {
    const payRows = db.payments.map((p: any) => ({
      id: p.id,
      guest_id: p.guestId,
      amount: Number(p.amount) || 0,
      utr_reference: p.utrReference || '',
      sender_note: p.senderNote || '',
      status: p.status || 'pending',
      admin_note: p.adminNote || '',
      gateway_txn_id: p.gatewayTxnId || '',
      source: p.source || 'manual',
      created_at: p.createdAt || '',
      reviewed_at: p.reviewedAt || '',
    }));
    await supabaseServer.from('admin_payments').upsert(payRows);
  }

  // 5. admin_withdrawals
  if (Array.isArray(db.withdrawals) && db.withdrawals.length > 0) {
    const withRows = db.withdrawals.map((w: any) => ({
      id: w.id,
      guest_id: w.guestId,
      amount: Number(w.amount) || 0,
      upi_id: w.upiId || '',
      account_holder: w.accountHolder || '',
      status: w.status || 'pending',
      admin_note: w.adminNote || '',
      created_at: w.createdAt || '',
      reviewed_at: w.reviewedAt || '',
    }));
    await supabaseServer.from('admin_withdrawals').upsert(withRows);
  }

  // 6. admin_tickets
  if (Array.isArray(db.tickets) && db.tickets.length > 0) {
    const ticketRows = db.tickets.map((t: any) => ({
      id: t.id,
      guest_id: t.guestId,
      subject: t.subject || '',
      message: t.message || '',
      reference_id: t.referenceId || '',
      status: t.status || 'open',
      admin_reply: t.adminReply || '',
      created_at: t.createdAt || '',
      updated_at: t.updatedAt || '',
    }));
    await supabaseServer.from('admin_tickets').upsert(ticketRows);
  }

  // 7. admin_referrals
  if (Array.isArray(db.referrals) && db.referrals.length > 0) {
    const refRows = db.referrals.map((r: any) => ({
      id: r.id,
      referrer_guest_id: r.referrerGuestId,
      referred_guest_id: r.referredGuestId,
      bonus_earned: Number(r.bonusEarned) || 0,
      qualifying_deposits: Number(r.qualifyingDeposits) || 0,
      created_at: r.createdAt || '',
      last_reward_at: r.lastRewardAt || '',
    }));
    await supabaseServer.from('admin_referrals').upsert(refRows);
  }
  return { synced: true };
}

let lastHydrateCheckMs = 0;

export async function hydrateDbFromSupabase(
  db: any,
  isFreshLocalDb = false,
  minIntervalMs = 0,
): Promise<boolean> {
  if (warnIfUnconfigured() || !supabaseServer) return false;
  const nowMs = Date.now();
  if (minIntervalMs > 0 && nowMs - lastHydrateCheckMs < minIntervalMs) {
    return false;
  }
  lastHydrateCheckMs = nowMs;

  try {
    const [{ data: settingsRow, error }, { data: offersRows, error: offersErr }] =
      await Promise.all([
        supabaseServer.from('app_settings').select('*').eq('id', 'main').maybeSingle(),
        supabaseServer.from('offers').select('*').order('created_at', { ascending: true }),
      ]);

    if (error || !settingsRow) return false;

    const remoteTs = settingsRow.updated_at ? new Date(settingsRow.updated_at).getTime() : 0;
    const localTs = db.paymentSettings?.updatedAt
      ? new Date(db.paymentSettings.updatedAt).getTime()
      : 0;
    const localMissing = !localTs;

    if (isFreshLocalDb || remoteTs > localTs || localMissing) {
      if (typeof settingsRow.upi_id === 'string') db.paymentSettings.upiId = settingsRow.upi_id;
      if (typeof settingsRow.account_label === 'string' && settingsRow.account_label) {
        db.paymentSettings.accountLabel = settingsRow.account_label;
      }
      if (typeof settingsRow.qr_image_url === 'string') {
        db.paymentSettings.qrImageUrl = settingsRow.qr_image_url;
      }
      if (typeof settingsRow.instructions === 'string' && settingsRow.instructions) {
        db.paymentSettings.instructions = settingsRow.instructions;
      }
      if (settingsRow.bank_details && typeof settingsRow.bank_details === 'object') {
        db.bankDetails = settingsRow.bank_details;
      }

      if (!offersErr && Array.isArray(offersRows)) {
        db.offers = offersRows.map((row: any) => ({
          id: String(row.id),
          title: String(row.title || ''),
          description: String(row.description || ''),
          badge: String(row.badge || ''),
          active: Boolean(row.active),
        }));
      } else if (Array.isArray(settingsRow.offers)) {
        db.offers = settingsRow.offers;
      }

      if (Array.isArray(settingsRow.service_rates) && settingsRow.service_rates.length > 0) {
        db.services = settingsRow.service_rates;
      }

      const mergedAds = {
        ...(settingsRow.ad_settings && typeof settingsRow.ad_settings === 'object'
          ? settingsRow.ad_settings
          : {}),
        ...(typeof settingsRow.active_ad_network === 'string' && settingsRow.active_ad_network
          ? {
              activeAdNetwork: settingsRow.active_ad_network,
              provider: settingsRow.active_ad_network,
            }
          : {}),
        ...(typeof settingsRow.adsterra_url === 'string' && settingsRow.adsterra_url
          ? { adsterraScriptUrl: settingsRow.adsterra_url }
          : {}),
        ...(typeof settingsRow.startio_app_id === 'string' && settingsRow.startio_app_id
          ? { startioAppId: settingsRow.startio_app_id }
          : {}),
      };
      if (Object.keys(mergedAds).length > 0) {
        db.adSettings = normalizeServerAdSettings(mergedAds);
      }

      if (settingsRow.payment_rules && typeof settingsRow.payment_rules === 'object') {
        db.paymentRules = { ...db.paymentRules, ...settingsRow.payment_rules };
      }
      if (settingsRow.app_control && typeof settingsRow.app_control === 'object') {
        db.appControl = settingsRow.app_control;
      }
      if (settingsRow.support_settings && typeof settingsRow.support_settings === 'object') {
        db.supportSettings = { ...db.supportSettings, ...settingsRow.support_settings };
      }
      if (settingsRow.referral_settings && typeof settingsRow.referral_settings === 'object') {
        db.referralSettings = { ...db.referralSettings, ...settingsRow.referral_settings };
      }
      if (
        settingsRow.broadcast_notification &&
        typeof settingsRow.broadcast_notification === 'object'
      ) {
        db.broadcastNotification = {
          ...db.broadcastNotification,
          ...settingsRow.broadcast_notification,
        };
      }
      if (settingsRow.updated_at) {
        db.paymentSettings.updatedAt = new Date(settingsRow.updated_at).toISOString();
      }
      return true;
    }
    return false;
  } catch (err: any) {
    console.warn('[Supabase Boot Hydrate Warning]:', err?.message || err);
    return false;
  }
}

export async function syncSingleOrderToSupabase(order: {
  id: string;
  guestId: string;
  serviceId: string;
  serviceName: string;
  platform: string;
  serviceQuality?: string;
  targetLink: string;
  quantity: number;
  unitRatePer1000: number;
  totalAmount: number;
  status: string;
  adminNote?: string;
  refundedAmount?: number;
  createdAt: string;
  updatedAt: string;
}): Promise<void> {
  if (!isServiceRoleConfigured || !supabaseServer) return;
  try {
    await supabaseServer.from('admin_orders').upsert({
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
      created_at: order.createdAt || '',
      updated_at: order.updatedAt || '',
    });
  } catch (err: any) {
    console.warn('[Supabase Order Sync Warning]:', err?.message || err);
  }
}

export async function pushOrderNotificationToSupabase(notif: {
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
}): Promise<void> {
  if (!isServiceRoleConfigured || !supabaseServer) return;
  try {
    await supabaseServer.from('order_notifications').upsert({
      id: notif.id,
      audience: notif.audience,
      guest_id: notif.guestId || '',
      order_id: notif.orderId,
      event_type: notif.eventType,
      status: notif.status,
      title: notif.title,
      body: notif.body,
      amount: Number(notif.amount) || 0,
      refunded_amount: Number(notif.refundedAmount) || 0,
      service_name: notif.serviceName || '',
      created_at: notif.createdAt,
    });
  } catch (err: any) {
    console.warn('[Supabase Notification Sync Warning]:', err?.message || err);
  }
}

export async function syncSingleUserToSupabase(user: {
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
  blocked?: boolean;
  blockedReason?: string;
  orderCount?: number;
  pendingPayments?: number;
  lastActiveAt?: string;
  createdAt?: string;
}): Promise<void> {
  if (!isServiceRoleConfigured || !supabaseServer) return;
  const baseRow: Record<string, any> = {
    guest_id: user.guestId,
    display_name: user.displayName || '',
    username: user.username || '',
    contact_email: user.contactEmail || '',
    contact_phone: user.contactPhone || '',
    has_profile_password: Boolean(user.hasProfilePassword),
    wallet_balance: Number(user.walletBalance) || 0,
    coin_balance: Number(user.coinBalance) || 0,
    blocked: Boolean(user.blocked),
    blocked_reason: user.blockedReason || '',
    order_count: Number(user.orderCount) || 0,
    pending_payments: Number(user.pendingPayments) || 0,
    last_active_at: user.lastActiveAt || new Date().toISOString(),
    created_at: user.createdAt || new Date().toISOString(),
  };
  const extendedRow: Record<string, any> = {
    ...baseRow,
    auth_method: user.authMethod || (user.isGuest === false ? 'email_otp' : 'guest'),
    is_verified: Boolean(user.isVerified),
    is_guest: user.isGuest !== false,
  };
  try {
    let { error } = await supabaseServer.from('admin_users').upsert(extendedRow);
    if (error && error.message?.toLowerCase().includes('column')) {
      const retry = await supabaseServer.from('admin_users').upsert(baseRow);
      error = retry.error;
    }
    if (error) {
      console.warn('[Supabase User Sync Warning]:', error.message);
    }
  } catch (err: any) {
    console.warn('[Supabase User Sync Warning]:', err?.message || err);
  }
}

export async function savePushTokenToSupabase(payload: {
  token: string;
  audience: 'admin' | 'client';
  guestId?: string;
  platform?: string;
}): Promise<void> {
  if (!isServiceRoleConfigured || !supabaseServer) return;
  try {
    await supabaseServer.from('push_tokens').upsert({
      token: payload.token,
      audience: payload.audience,
      guest_id: payload.guestId || '',
      platform: payload.platform || 'android',
      updated_at: new Date().toISOString(),
    });
  } catch (err: any) {
    console.warn('[Supabase Push Token Save Warning]:', err?.message || err);
  }
}


