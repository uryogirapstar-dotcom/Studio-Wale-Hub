// Supabase Edge Function: create-razorpay-link
// Deploy in Supabase Dashboard -> Edge Functions -> Create a new function -> Name: create-razorpay-link
// Turn OFF "Verify JWT with legacy secret" (so Client APK can invoke it cleanly).
// Required Secrets (Edge Functions -> Secrets):
//   RAZORPAY_KEY_ID     = rzp_live_... (or rzp_test_...)
//   RAZORPAY_KEY_SECRET = <your Razorpay API Key Secret>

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

function randomHex(bytes = 3): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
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

  if (!keyId || !keySecret) {
    return jsonResponse(
      { error: 'Razorpay API keys (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured in Supabase Secrets.' },
      503,
    );
  }
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Supabase server environment is not configured.' }, 503);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const guestId = String(body.guestId || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const amount = roundMoney(Number(body.amount));

  if (!guestId || guestId.length < 4 || guestId.length > 48) {
    return jsonResponse({ error: 'Valid account ID is required.' }, 400);
  }
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
    return jsonResponse({ error: 'Amount must be between ₹1 and ₹1,00,000.' }, 400);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { data: userRow, error: userErr } = await supabase
    .from('admin_users')
    .select('guest_id,display_name,contact_email,contact_phone,blocked,blocked_reason,pending_payments')
    .eq('guest_id', guestId)
    .maybeSingle();

  if (userErr || !userRow) {
    return jsonResponse({ error: 'Account not found. Please reopen the app and try again.' }, 404);
  }
  if (userRow.blocked) {
    return jsonResponse({ error: userRow.blocked_reason || 'Account suspended.' }, 403);
  }

  const nowIso = new Date().toISOString();
  const paymentId = `PAY-RZP-${Date.now().toString(36).toUpperCase()}-${randomHex(2)}`;
  const tempRef = `PLINK_INIT_${randomHex(4)}`;

  const { error: insertErr } = await supabase.from('admin_payments').insert({
    id: paymentId,
    guest_id: guestId,
    amount,
    utr_reference: tempRef,
    sender_note: 'Instant Auto-Pay (Razorpay Link)',
    status: 'pending',
    admin_note: 'Waiting for Razorpay payment completion.',
    gateway_txn_id: '',
    source: 'razorpay_link',
    created_at: nowIso,
    reviewed_at: '',
  });

  if (insertErr) {
    return jsonResponse({ error: 'Could not initialize payment request.' }, 500);
  }

  const customer: Record<string, string> = {};
  const displayName = String(userRow.display_name || '').trim().slice(0, 80);
  if (displayName) customer.name = displayName;
  const email = String(userRow.contact_email || '').trim();
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) customer.email = email;
  const phoneDigits = String(userRow.contact_phone || '').replace(/\D/g, '');
  if (phoneDigits.length === 10) customer.contact = `+91${phoneDigits}`;
  else if (phoneDigits.length === 12 && phoneDigits.startsWith('91')) customer.contact = `+${phoneDigits}`;

  const authHeader = `Basic ${btoa(`${keyId}:${keySecret}`)}`;
  const rzpPayload: Record<string, unknown> = {
    amount: Math.round(amount * 100),
    currency: 'INR',
    accept_partial: false,
    reference_id: paymentId,
    description: `Studio Wale Hub Wallet Top-up (${guestId})`,
    notes: {
      guestId,
      paymentId,
    },
    notify: {
      sms: false,
      email: false,
    },
    reminder_enable: false,
  };
  if (Object.keys(customer).length > 0) {
    rzpPayload.customer = customer;
  }

  let rzpRes: Response;
  let rzpData: Record<string, any> = {};
  try {
    rzpRes = await fetch('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(rzpPayload),
    });
    rzpData = (await rzpRes.json().catch(() => ({}))) as Record<string, any>;
  } catch {
    await supabase.from('admin_payments').delete().eq('id', paymentId).eq('status', 'pending');
    return jsonResponse({ error: 'Could not reach Razorpay. Please try again.' }, 502);
  }

  if (!rzpRes.ok || !rzpData?.id || !rzpData?.short_url) {
    await supabase.from('admin_payments').delete().eq('id', paymentId).eq('status', 'pending');
    const errMsg = String(rzpData?.error?.description || 'Razorpay could not create payment link.');
    return jsonResponse({ error: errMsg }, 502);
  }

  const plinkId = String(rzpData.id).trim();
  const shortUrl = String(rzpData.short_url).trim();
  const utrPlaceholder = `PLINK_${plinkId}`.slice(0, 80);

  await supabase
    .from('admin_payments')
    .update({
      utr_reference: utrPlaceholder,
      gateway_txn_id: plinkId,
    })
    .eq('id', paymentId);

  await supabase
    .from('admin_users')
    .update({
      pending_payments: (Number(userRow.pending_payments) || 0) + 1,
      last_active_at: nowIso,
    })
    .eq('guest_id', guestId);

  return jsonResponse({
    payment: {
      id: paymentId,
      guestId,
      amount,
      utrReference: utrPlaceholder,
      senderNote: 'Instant Auto-Pay (Razorpay Link)',
      status: 'pending',
      adminNote: 'Waiting for Razorpay payment completion.',
      gatewayTxnId: plinkId,
      source: 'razorpay_link',
      createdAt: nowIso,
      reviewedAt: '',
    },
    paymentLinkId: plinkId,
    shortUrl,
  });
});
