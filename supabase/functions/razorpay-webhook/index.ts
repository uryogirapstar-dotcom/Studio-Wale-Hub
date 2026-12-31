// Supabase Edge Function: razorpay-webhook
// Deploy in Supabase Dashboard -> Edge Functions -> Create a new function -> Name: razorpay-webhook
// Add Secret in Supabase -> Project Settings -> Edge Functions -> Secrets:
//   RAZORPAY_WEBHOOK_SECRET = <same secret you enter in Razorpay Dashboard Webhook>
//
// Final public Webhook URL for Razorpay Dashboard:
//   https://kqgumhehevipqdlboqeh.supabase.co/functions/v1/razorpay-webhook
// Enable events in Razorpay: payment.captured, payment_link.paid, qr_code.credited, payment.failed

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function verifyRazorpaySignature(
  rawBody: string,
  signatureHeader: string,
  secret: string,
): Promise<boolean> {
  const cleanSig = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanSig)) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const computed = new Uint8Array(sigBuf);
  const provided = hexToBytes(cleanSig);
  return timingSafeEqualBytes(computed, provided);
}

function cleanRef(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function clampText(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const webhookSecret = (Deno.env.get('RAZORPAY_WEBHOOK_SECRET') || '').trim();
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();

  if (!webhookSecret || !supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'Webhook secret or Supabase environment is not configured.' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const rawBody = await req.text();
  if (!rawBody) {
    return new Response(JSON.stringify({ error: 'Empty payload' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const sigHeader = req.headers.get('x-razorpay-signature') || '';
  const validSig = await verifyRazorpaySignature(rawBody, sigHeader, webhookSecret);
  if (!validSig) {
    return new Response(JSON.stringify({ error: 'Invalid webhook signature' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let body: Record<string, any> = {};
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rawEvent = String(body.event || '').trim().toLowerCase();
  const isSuccess =
    rawEvent === 'payment.captured' ||
    rawEvent === 'payment_link.paid' ||
    rawEvent === 'qr_code.credited';
  const isFailed = rawEvent === 'payment.failed';

  if (!isSuccess && !isFailed) {
    return new Response(JSON.stringify({ ok: true, ignored: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rzpPayment = body.payload?.payment?.entity;
  const rzpPlink = body.payload?.payment_link?.entity;
  const rzpQr = body.payload?.qr_code?.entity;

  const rzpPayId = clampText(rzpPayment?.id, 100);
  const rzpPlinkId = clampText(rzpPlink?.id, 100);
  const rzpRrn = clampText(
    rzpPayment?.acquirer_data?.rrn ||
      rzpPayment?.acquirer_data?.upi_transaction_id ||
      rzpPayment?.acquirer_data?.bank_transaction_id,
    100,
  ).toUpperCase();
  const gatewayTxnId = (rzpPayId || rzpPlinkId || rzpRrn).toUpperCase();
  const paymentIdHint = clampText(
    rzpPlink?.reference_id || rzpPlink?.notes?.paymentId || rzpPayment?.notes?.paymentId,
    80,
  );
  const guestIdHint = clampText(
    rzpPlink?.notes?.guestId || rzpPayment?.notes?.guestId || rzpQr?.notes?.guestId,
    40,
  ).toUpperCase();

  const rawAmountPaise = Number(
    rzpPayment?.amount ?? rzpPlink?.amount_paid ?? rzpPlink?.amount ?? 0,
  );
  const amountInr = Number.isFinite(rawAmountPaise) && rawAmountPaise > 0
    ? roundMoney(rawAmountPaise / 100)
    : 0;

  if (!gatewayTxnId && !paymentIdHint && !rzpRrn) {
    return new Response(JSON.stringify({ error: 'Missing transaction reference' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { data: recentPayments, error: fetchErr } = await supabase
    .from('admin_payments')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(150);

  if (fetchErr) {
    return new Response(JSON.stringify({ error: 'Database lookup failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const normGateway = cleanRef(gatewayTxnId);
  const normRrn = cleanRef(rzpRrn);
  const normPlink = cleanRef(rzpPlinkId);

  const matched = (recentPayments || []).find((p: Record<string, any>) => {
    if (paymentIdHint && p.id === paymentIdHint) return true;
    const pUtr = cleanRef(p.utr_reference);
    const pGw = cleanRef(p.gateway_txn_id);
    if (normPlink && (pGw === normPlink || pUtr === normPlink)) return true;
    if (normGateway && (pGw === normGateway || pUtr === normGateway)) return true;
    if (normRrn && (pUtr === normRrn || pGw === normRrn)) return true;
    return false;
  });

  const nowIso = new Date().toISOString();

  if (matched) {
    if (matched.status === 'approved') {
      return new Response(JSON.stringify({ ok: true, duplicate: true, paymentId: matched.id }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (isFailed) {
      await supabase
        .from('admin_payments')
        .update({
          status: 'rejected',
          source: 'webhook',
          gateway_txn_id: gatewayTxnId || matched.gateway_txn_id || '',
          admin_note:
            clampText(rzpPayment?.error_description, 240) || 'Razorpay reported payment failed.',
          reviewed_at: nowIso,
        })
        .eq('id', matched.id)
        .eq('status', 'pending');

      return new Response(JSON.stringify({ ok: true, status: 'rejected', paymentId: matched.id }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const creditAmount = amountInr > 0 ? amountInr : roundMoney(Number(matched.amount) || 0);
    if (creditAmount <= 0 || creditAmount > 1000000000) {
      return new Response(JSON.stringify({ error: 'Invalid payment amount' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Conditional update prevents double-credit on concurrent webhook retries
    const { data: updatedRows, error: updErr } = await supabase
      .from('admin_payments')
      .update({
        status: 'approved',
        source: 'webhook',
        amount: creditAmount,
        utr_reference:
          rzpRrn && String(matched.utr_reference || '').startsWith('PLINK_')
            ? rzpRrn
            : matched.utr_reference,
        gateway_txn_id: gatewayTxnId || matched.gateway_txn_id || rzpRrn,
        admin_note: 'Auto-verified via Razorpay Webhook.',
        reviewed_at: nowIso,
      })
      .eq('id', matched.id)
      .eq('status', 'pending')
      .select('*');

    if (updErr) {
      return new Response(JSON.stringify({ error: 'Could not update payment status' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!updatedRows || updatedRows.length === 0) {
      return new Response(JSON.stringify({ ok: true, duplicate: true, paymentId: matched.id }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Record consumed receipt so the same UTR/Payment ID cannot be reused later by another submission
    if (normGateway) {
      await supabase.from('razorpay_verified_receipts').upsert(
        {
          gateway_txn_id: normGateway,
          rrn: normRrn,
          amount: creditAmount,
          raw_event: rawEvent,
          consumed: true,
          consumed_by_payment_id: matched.id,
          consumed_at: nowIso,
        },
        { onConflict: 'gateway_txn_id', ignoreDuplicates: true },
      );
      await supabase
        .from('razorpay_verified_receipts')
        .update({
          consumed: true,
          consumed_by_payment_id: matched.id,
          consumed_at: nowIso,
        })
        .eq('gateway_txn_id', normGateway)
        .eq('consumed', false);
    }

    const guestId = String(matched.guest_id || '');
    if (guestId) {
      const { data: userRow } = await supabase
        .from('admin_users')
        .select('wallet_balance,pending_payments')
        .eq('guest_id', guestId)
        .maybeSingle();

      if (userRow) {
        const nextBalance = roundMoney((Number(userRow.wallet_balance) || 0) + creditAmount);
        const nextPending = Math.max(0, (Number(userRow.pending_payments) || 1) - 1);
        await supabase
          .from('admin_users')
          .update({
            wallet_balance: nextBalance,
            pending_payments: nextPending,
            last_active_at: nowIso,
          })
          .eq('guest_id', guestId);
      }

      await supabase.from('order_notifications').upsert({
        id: `ADMIN-PAY-${matched.id}-OK`,
        audience: 'admin',
        guest_id: guestId,
        order_id: matched.id,
        event_type: 'payment_received',
        status: 'approved',
        title: `Payment Received! ₹${creditAmount}`,
        body: `${guestId} · Ref ${rzpRrn || gatewayTxnId || matched.utr_reference} (Auto)`,
        amount: creditAmount,
        refunded_amount: 0,
        service_name: 'Razorpay Auto-Credit',
        created_at: nowIso,
      });
    }

    return new Response(
      JSON.stringify({ ok: true, approved: true, paymentId: matched.id, amount: creditAmount }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Optional: handle direct payment carrying notes.guestId even without pre-created request row
  if (isSuccess && guestIdHint && amountInr > 0 && amountInr <= 1000000000) {
    const { data: userRow } = await supabase
      .from('admin_users')
      .select('guest_id,wallet_balance')
      .eq('guest_id', guestIdHint)
      .maybeSingle();

    if (userRow) {
      const newId = `PAY-RZP-${normGateway.slice(-10) || Date.now().toString(36).toUpperCase()}`;
      const { data: insertedRows, error: insErr } = await supabase
        .from('admin_payments')
        .insert({
          id: newId,
          guest_id: guestIdHint,
          amount: amountInr,
          utr_reference: rzpRrn || gatewayTxnId,
          sender_note: 'Razorpay direct auto payment',
          status: 'approved',
          admin_note: 'Auto-verified via Razorpay Webhook.',
          gateway_txn_id: gatewayTxnId,
          source: 'webhook',
          created_at: nowIso,
          reviewed_at: nowIso,
        })
        .select('*');

      if (!insErr && insertedRows && insertedRows.length > 0) {
        const nextBalance = roundMoney((Number(userRow.wallet_balance) || 0) + amountInr);
        await supabase
          .from('admin_users')
          .update({ wallet_balance: nextBalance, last_active_at: nowIso })
          .eq('guest_id', guestIdHint);

        await supabase.from('order_notifications').upsert({
          id: `ADMIN-PAY-${newId}-OK`,
          audience: 'admin',
          guest_id: guestIdHint,
          order_id: newId,
          event_type: 'payment_received',
          status: 'approved',
          title: `Payment Received! ₹${amountInr}`,
          body: `${guestIdHint} · Ref ${rzpRrn || gatewayTxnId} (Auto)`,
          amount: amountInr,
          refunded_amount: 0,
          service_name: 'Razorpay Auto-Credit',
          created_at: nowIso,
        });

        return new Response(
          JSON.stringify({ ok: true, createdAndApproved: true, paymentId: newId, amount: amountInr }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }
  }

  // Store unmatched verified Razorpay receipt so already-launched Client APKs auto-verify
  // the instant the user submits their UTR / Payment ID (via DB trigger on admin_payments)
  if (isSuccess && normGateway && amountInr > 0 && amountInr <= 1000000000) {
    const { error: receiptErr } = await supabase.from('razorpay_verified_receipts').upsert(
      {
        gateway_txn_id: normGateway,
        rrn: normRrn,
        amount: amountInr,
        raw_event: rawEvent,
        consumed: false,
      },
      { onConflict: 'gateway_txn_id', ignoreDuplicates: true },
    );
    if (!receiptErr) {
      return new Response(
        JSON.stringify({ ok: true, queuedForAutoVerify: true, gatewayTxnId: normGateway, rrn: normRrn }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
  }

  // Acknowledge unmatched events cleanly so Razorpay does not keep retrying forever
  return new Response(JSON.stringify({ ok: true, unmatched: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
