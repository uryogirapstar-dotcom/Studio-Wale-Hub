// Supabase Edge Function: verify-razorpay-link
// Deploy in Supabase Dashboard -> Edge Functions -> Create a new function -> Name: verify-razorpay-link
// Turn OFF "Verify JWT with legacy secret" (so Client APK can invoke it cleanly).
// Uses the same RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET from Supabase Secrets.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
    },
  });
}

function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

function cleanRef(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function mapPaymentRow(row: Record<string, any>) {
  return {
    id: String(row.id || ''),
    guestId: String(row.guest_id || ''),
    amount: Number(row.amount) || 0,
    utrReference: String(row.utr_reference || ''),
    senderNote: String(row.sender_note || ''),
    status: String(row.status || 'pending'),
    adminNote: String(row.admin_note || ''),
    gatewayTxnId: String(row.gateway_txn_id || ''),
    source: String(row.source || 'razorpay_link'),
    createdAt: String(row.created_at || ''),
    reviewedAt: String(row.reviewed_at || ''),
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const keyId = (Deno.env.get('RAZORPAY_KEY_ID') || '').trim();
  const keySecret = (Deno.env.get('RAZORPAY_KEY_SECRET') || '').trim();
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();

  if (!keyId || !keySecret || !supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Razorpay or Supabase environment is not configured.' }, 503);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const guestId = String(body.guestId || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const rawPaymentId = String(body.paymentId || '').trim();
  const rawPlinkId = String(body.paymentLinkId || '').trim();

  if (!guestId || (!rawPaymentId && !rawPlinkId)) {
    return jsonResponse({ error: 'guestId and paymentId or paymentLinkId are required.' }, 400);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  // Lookup scoped strictly to caller's guest_id
  let paymentRow: Record<string, any> | null = null;
  if (rawPaymentId) {
    const { data } = await supabase
      .from('admin_payments')
      .select('*')
      .eq('id', rawPaymentId)
      .eq('guest_id', guestId)
      .maybeSingle();
    paymentRow = data;
  }
  if (!paymentRow && rawPlinkId) {
    const { data } = await supabase
      .from('admin_payments')
      .select('*')
      .eq('gateway_txn_id', rawPlinkId)
      .eq('guest_id', guestId)
      .maybeSingle();
    paymentRow = data;
  }

  if (!paymentRow) {
    return jsonResponse({ error: 'Payment request not found for this account.' }, 404);
  }

  const { data: userRow } = await supabase
    .from('admin_users')
    .select('wallet_balance,pending_payments')
    .eq('guest_id', guestId)
    .maybeSingle();

  const currentBalance = roundMoney(Number(userRow?.wallet_balance) || 0);

  if (paymentRow.status === 'approved') {
    return jsonResponse({
      ok: true,
      paid: true,
      alreadyCredited: true,
      status: 'approved',
      payment: mapPaymentRow(paymentRow),
      walletBalance: currentBalance,
    });
  }

  const plinkId = String(rawPlinkId || paymentRow.gateway_txn_id || '').trim();
  if (!/^plink_[A-Za-z0-9]{6,40}$/.test(plinkId)) {
    return jsonResponse({ error: 'Invalid Razorpay payment link reference.' }, 400);
  }

  const authHeader = `Basic ${btoa(`${keyId}:${keySecret}`)}`;
  let rzpRes: Response;
  let plinkData: Record<string, any> = {};
  try {
    rzpRes = await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(plinkId)}`, {
      method: 'GET',
      headers: { Authorization: authHeader },
    });
    plinkData = (await rzpRes.json().catch(() => ({}))) as Record<string, any>;
  } catch {
    return jsonResponse({ error: 'Could not verify payment with Razorpay.' }, 502);
  }

  if (!rzpRes.ok) {
    return jsonResponse(
      { error: String(plinkData?.error?.description || 'Razorpay status lookup failed.') },
      502,
    );
  }

  const noteGuestId = String(plinkData?.notes?.guestId || '').trim().toUpperCase();
  if (noteGuestId && noteGuestId !== guestId) {
    return jsonResponse({ error: 'Payment link does not belong to this account.' }, 403);
  }

  const rzpStatus = String(plinkData?.status || '').toLowerCase();
  if (rzpStatus !== 'paid') {
    return jsonResponse({
      ok: true,
      paid: false,
      status: rzpStatus || 'pending',
      payment: mapPaymentRow(paymentRow),
      walletBalance: currentBalance,
    });
  }

  const paidPaise = Number(plinkData?.amount_paid ?? plinkData?.amount ?? 0);
  const creditAmount =
    Number.isFinite(paidPaise) && paidPaise > 0
      ? roundMoney(paidPaise / 100)
      : roundMoney(Number(paymentRow.amount) || 0);

  if (creditAmount <= 0 || creditAmount > 1000000000) {
    return jsonResponse({ error: 'Invalid verified payment amount.' }, 400);
  }

  const latestPayObj = Array.isArray(plinkData?.payments) && plinkData.payments.length > 0
    ? plinkData.payments[plinkData.payments.length - 1]
    : null;
  const rzpPayId = String(latestPayObj?.payment_id || '').trim().toUpperCase();
  const gatewayTxnId = (rzpPayId || plinkId).toUpperCase();
  const nowIso = new Date().toISOString();

  // Atomic pending -> approved transition prevents double-credit with concurrent webhook
  const { data: updatedRows, error: updErr } = await supabase
    .from('admin_payments')
    .update({
      status: 'approved',
      source: 'razorpay_link',
      amount: creditAmount,
      utr_reference: rzpPayId || paymentRow.utr_reference,
      gateway_txn_id: gatewayTxnId,
      admin_note: 'Auto-verified via Razorpay Checkout.',
      reviewed_at: nowIso,
    })
    .eq('id', paymentRow.id)
    .eq('status', 'pending')
    .select('*');

  if (updErr) {
    return jsonResponse({ error: 'Could not finalize wallet credit.' }, 500);
  }

  if (!updatedRows || updatedRows.length === 0) {
    const { data: freshPay } = await supabase
      .from('admin_payments')
      .select('*')
      .eq('id', paymentRow.id)
      .maybeSingle();
    const { data: freshUser } = await supabase
      .from('admin_users')
      .select('wallet_balance')
      .eq('guest_id', guestId)
      .maybeSingle();
    return jsonResponse({
      ok: true,
      paid: true,
      alreadyCredited: true,
      status: 'approved',
      payment: mapPaymentRow(freshPay || paymentRow),
      walletBalance: roundMoney(Number(freshUser?.wallet_balance) || currentBalance),
    });
  }

  const updatedPayment = updatedRows[0];
  const nextBalance = roundMoney(currentBalance + creditAmount);
  const nextPending = Math.max(0, (Number(userRow?.pending_payments) || 1) - 1);

  await supabase
    .from('admin_users')
    .update({
      wallet_balance: nextBalance,
      pending_payments: nextPending,
      last_active_at: nowIso,
    })
    .eq('guest_id', guestId);

  const normGateway = cleanRef(gatewayTxnId);
  if (normGateway) {
    await supabase.from('razorpay_verified_receipts').upsert(
      {
        gateway_txn_id: normGateway,
        rrn: '',
        amount: creditAmount,
        raw_event: 'verify_payment_link',
        consumed: true,
        consumed_by_payment_id: paymentRow.id,
        consumed_at: nowIso,
      },
      { onConflict: 'gateway_txn_id', ignoreDuplicates: true },
    );
    await supabase
      .from('razorpay_verified_receipts')
      .update({
        consumed: true,
        consumed_by_payment_id: paymentRow.id,
        consumed_at: nowIso,
      })
      .eq('gateway_txn_id', normGateway)
      .eq('consumed', false);
  }

  await supabase.from('order_notifications').upsert({
    id: `ADMIN-PAY-${paymentRow.id}-OK`,
    audience: 'admin',
    guest_id: guestId,
    order_id: paymentRow.id,
    event_type: 'payment_received',
    status: 'approved',
    title: `Payment Received! ₹${creditAmount}`,
    body: `${guestId} · Ref ${rzpPayId || plinkId} (Auto)`,
    amount: creditAmount,
    refunded_amount: 0,
    service_name: 'Razorpay Auto-Credit',
    created_at: nowIso,
  });

  return jsonResponse({
    ok: true,
    paid: true,
    alreadyCredited: false,
    status: 'approved',
    payment: mapPaymentRow(updatedPayment),
    walletBalance: nextBalance,
  });
});
