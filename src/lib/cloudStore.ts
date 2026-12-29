import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import type {
  AdminCustomerRow,
  AdminOverviewResponse,
  CloudAdminMeta,
  CloudAdminSnapshotData,
  OrderRecord,
  OrderStatus,
  PaymentRequestRecord,
  PaymentStatus,
  PlatformCategory,
  ReferralRecord,
  ServiceQuality,
  SupportTicketRecord,
  TicketStatus,
  WithdrawalRequestRecord,
  WithdrawalStatus,
} from '../types';
import {
  OperationType,
  db,
  ensureFreshOwnerToken,
  handleFirestoreError,
  isPermissionDeniedError,
} from './firebase';

const ADMIN_USERS_COL = 'admin_users';
const ADMIN_ORDERS_COL = 'admin_orders';
const ADMIN_PAYMENTS_COL = 'admin_payments';
const ADMIN_WITHDRAWALS_COL = 'admin_withdrawals';
const ADMIN_TICKETS_COL = 'admin_tickets';
const ADMIN_REFERRALS_COL = 'admin_referrals';
const ADMIN_META_COL = 'admin_meta';
const ADMIN_META_DOC = 'snapshot';

const ID_CLEAN_REGEX = /[^a-zA-Z0-9_-]/g;
const MAX_BATCH_OPS = 400;
const READ_LIMIT = 500;

function clampStr(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function cleanId(val: unknown, maxLen: number): string {
  return clampStr(val, maxLen).replace(ID_CLEAN_REGEX, '');
}

function clampNum(val: unknown, min: number, max: number, fallback = min): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round((n + Number.EPSILON) * 100) / 100));
}

async function requireVerifiedOwnerUid(forceRefresh = false): Promise<string> {
  const user = await ensureFreshOwnerToken(forceRefresh);
  return user.uid;
}

function toPlatform(val: unknown): PlatformCategory {
  return val === 'facebook' || val === 'youtube' ? val : 'instagram';
}

function toQuality(val: unknown): ServiceQuality {
  return val === 'best' || val === 'premium' ? val : 'normal';
}

function toOrderStatus(val: unknown): OrderStatus {
  if (
    val === 'pending' ||
    val === 'in_progress' ||
    val === 'completed' ||
    val === 'cancelled' ||
    val === 'refunded'
  ) {
    return val;
  }
  return 'pending';
}

function toPaymentStatus(val: unknown): PaymentStatus {
  return val === 'approved' || val === 'rejected' ? val : 'pending';
}

function toWithdrawalStatus(val: unknown): WithdrawalStatus {
  return val === 'approved' || val === 'rejected' ? val : 'pending';
}

function toTicketStatus(val: unknown): TicketStatus {
  return val === 'replied' || val === 'resolved' ? val : 'open';
}

async function commitInChunks(
  ops: Array<{ ref: DocumentReference; data: Record<string, unknown> }>,
): Promise<void> {
  if (ops.length === 0) return;
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + MAX_BATCH_OPS);
    for (const op of slice) {
      batch.set(op.ref, op.data, { merge: false });
    }
    await batch.commit();
  }
}

export async function syncAdminOverviewToFirestore(
  overview: AdminOverviewResponse,
  serviceCount?: number,
): Promise<CloudAdminMeta> {
  const uid = await requireVerifiedOwnerUid(false);
  const ops: Array<{ ref: DocumentReference; data: Record<string, unknown> }> = [];

  for (const c of overview.customers) {
    const guestId = cleanId(c.guestId, 40);
    if (!guestId) continue;
    ops.push({
      ref: doc(db, ADMIN_USERS_COL, guestId),
      data: {
        guestId,
        displayName: clampStr(c.displayName, 80),
        username: clampStr(c.username, 60),
        contactEmail: clampStr(c.contactEmail, 120),
        contactPhone: clampStr(c.contactPhone, 24),
        hasProfilePassword: Boolean(c.hasProfilePassword),
        walletBalance: clampNum(c.walletBalance, 0, 1000000000, 0),
        coinBalance: Math.round(clampNum(c.coinBalance ?? 0, 0, 1000000000, 0)),
        blocked: Boolean(c.blocked),
        blockedReason: clampStr(c.blockedReason || '', 200),
        orderCount: Math.round(clampNum(c.orderCount, 0, 1000000, 0)),
        pendingPayments: Math.round(clampNum(c.pendingPayments, 0, 1000000, 0)),
        lastActiveAt: clampStr(c.lastActiveAt || c.createdAt || '', 40),
        createdAt: clampStr(c.createdAt, 40),
        syncedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  for (const o of overview.orders) {
    const id = cleanId(o.id, 80);
    const guestId = cleanId(o.guestId, 40);
    const serviceId = cleanId(o.serviceId, 80);
    const serviceName = clampStr(o.serviceName, 120);
    if (!id || !guestId || !serviceId || !serviceName) continue;
    ops.push({
      ref: doc(db, ADMIN_ORDERS_COL, id),
      data: {
        id,
        guestId,
        serviceId,
        serviceName,
        platform: toPlatform(o.platform),
        serviceQuality: toQuality(o.serviceQuality),
        targetLink: clampStr(o.targetLink, 600),
        quantity: Math.max(1, Math.round(clampNum(o.quantity, 1, 10000000, 1))),
        unitRatePer1000: clampNum(o.unitRatePer1000, 0.01, 100000, 1),
        totalAmount: clampNum(o.totalAmount, 0, 1000000000, 0),
        status: toOrderStatus(o.status),
        adminNote: clampStr(o.adminNote, 400),
        refundedAmount: clampNum(o.refundedAmount, 0, 1000000000, 0),
        createdAt: clampStr(o.createdAt, 40),
        updatedAt: clampStr(o.updatedAt, 40),
        syncedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  for (const p of overview.payments) {
    const id = cleanId(p.id, 80);
    const guestId = cleanId(p.guestId, 40);
    if (!id || !guestId) continue;
    const amount = clampNum(p.amount, 0.01, 1000000000, 0.01);
    ops.push({
      ref: doc(db, ADMIN_PAYMENTS_COL, id),
      data: {
        id,
        guestId,
        amount,
        utrReference: clampStr(p.utrReference, 100),
        senderNote: clampStr(p.senderNote, 300),
        status: toPaymentStatus(p.status),
        adminNote: clampStr(p.adminNote, 400),
        ...(p.gatewayTxnId ? { gatewayTxnId: clampStr(p.gatewayTxnId, 100) } : {}),
        ...(p.source ? { source: p.source === 'webhook' ? 'webhook' : 'manual' } : {}),
        createdAt: clampStr(p.createdAt, 40),
        reviewedAt: clampStr(p.reviewedAt || '', 40),
        syncedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  for (const w of overview.withdrawals || []) {
    const id = cleanId(w.id, 80);
    const guestId = cleanId(w.guestId, 40);
    if (!id || !guestId) continue;
    const amount = clampNum(w.amount, 0.01, 1000000000, 0.01);
    ops.push({
      ref: doc(db, ADMIN_WITHDRAWALS_COL, id),
      data: {
        id,
        guestId,
        amount,
        upiId: clampStr(w.upiId, 120),
        accountHolder: clampStr(w.accountHolder, 100),
        status: toWithdrawalStatus(w.status),
        adminNote: clampStr(w.adminNote, 400),
        createdAt: clampStr(w.createdAt, 40),
        reviewedAt: clampStr(w.reviewedAt || '', 40),
        syncedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  for (const t of overview.tickets) {
    const id = cleanId(t.id, 80);
    const guestId = cleanId(t.guestId, 40);
    if (!id || !guestId) continue;
    ops.push({
      ref: doc(db, ADMIN_TICKETS_COL, id),
      data: {
        id,
        guestId,
        subject: clampStr(t.subject, 160),
        message: clampStr(t.message, 1600),
        referenceId: clampStr(t.referenceId, 80),
        status: toTicketStatus(t.status),
        adminReply: clampStr(t.adminReply, 1600),
        createdAt: clampStr(t.createdAt, 40),
        updatedAt: clampStr(t.updatedAt, 40),
        syncedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  for (const r of overview.referrals) {
    const id = cleanId(r.id, 80);
    const referrerGuestId = cleanId(r.referrerGuestId, 40);
    const referredGuestId = cleanId(r.referredGuestId, 40);
    if (!id || !referrerGuestId || !referredGuestId) continue;
    ops.push({
      ref: doc(db, ADMIN_REFERRALS_COL, id),
      data: {
        id,
        referrerGuestId,
        referredGuestId,
        bonusEarned: clampNum(r.bonusEarned, 0, 1000000000, 0),
        qualifyingDeposits: Math.round(clampNum(r.qualifyingDeposits, 0, 1000000, 0)),
        createdAt: clampStr(r.createdAt, 40),
        lastRewardAt: clampStr(r.lastRewardAt || '', 40),
        syncedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  const meta: CloudAdminMeta = {
    totalUsers: overview.customers.length,
    totalOrders: overview.orders.length,
    totalPayments: overview.payments.length,
    totalServices: serviceCount ?? overview.services.length,
    totalTickets: overview.tickets.length,
    totalReferrals: overview.referrals.length,
    lastSyncedAt: new Date().toISOString(),
    updatedBy: uid,
  };

  ops.push({
    ref: doc(db, ADMIN_META_COL, ADMIN_META_DOC),
    data: {
      totalUsers: meta.totalUsers,
      totalOrders: meta.totalOrders,
      totalPayments: meta.totalPayments,
      totalServices: meta.totalServices,
      totalTickets: meta.totalTickets,
      totalReferrals: meta.totalReferrals,
      lastSyncedAt: serverTimestamp(),
      updatedBy: uid,
    },
  });

  try {
    try {
      await commitInChunks(ops);
    } catch (firstError) {
      if (!isPermissionDeniedError(firstError)) {
        throw firstError;
      }
      const refreshedUid = await requireVerifiedOwnerUid(true);
      const retryOps = ops.map((op) => ({
        ref: op.ref,
        data: { ...op.data, updatedBy: refreshedUid },
      }));
      meta.updatedBy = refreshedUid;
      await commitInChunks(retryOps);
    }
    return meta;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ADMIN_META_COL);
  }
}

export async function loadAdminSnapshotFromFirestore(): Promise<CloudAdminSnapshotData> {
  await requireVerifiedOwnerUid(false);
  try {
    const runReads = () =>
      Promise.all([
        getDocs(query(collection(db, ADMIN_USERS_COL), limit(READ_LIMIT))),
        getDocs(query(collection(db, ADMIN_ORDERS_COL), limit(READ_LIMIT))),
        getDocs(query(collection(db, ADMIN_PAYMENTS_COL), limit(READ_LIMIT))),
        getDocs(query(collection(db, ADMIN_WITHDRAWALS_COL), limit(READ_LIMIT))),
        getDocs(query(collection(db, ADMIN_TICKETS_COL), limit(READ_LIMIT))),
        getDocs(query(collection(db, ADMIN_REFERRALS_COL), limit(READ_LIMIT))),
        getDoc(doc(db, ADMIN_META_COL, ADMIN_META_DOC)),
      ]);

    let snaps;
    try {
      snaps = await runReads();
    } catch (firstError) {
      if (!isPermissionDeniedError(firstError)) {
        throw firstError;
      }
      await requireVerifiedOwnerUid(true);
      snaps = await runReads();
    }

    const [
      usersSnap,
      ordersSnap,
      paymentsSnap,
      withdrawalsSnap,
      ticketsSnap,
      referralsSnap,
      metaSnap,
    ] = snaps;

    const users: AdminCustomerRow[] = usersSnap.docs.map((d) => {
      const data = d.data();
      return {
        guestId: String(data.guestId || d.id),
        displayName: String(data.displayName || ''),
        username: String(data.username || ''),
        contactEmail: String(data.contactEmail || ''),
        contactPhone: String(data.contactPhone || ''),
        hasProfilePassword: Boolean(data.hasProfilePassword),
        walletBalance: Number(data.walletBalance) || 0,
        coinBalance: typeof data.coinBalance === 'number' ? data.coinBalance : undefined,
        blocked: typeof data.blocked === 'boolean' ? data.blocked : undefined,
        blockedReason: typeof data.blockedReason === 'string' ? data.blockedReason : undefined,
        orderCount: Number(data.orderCount) || 0,
        pendingPayments: Number(data.pendingPayments) || 0,
        lastActiveAt: typeof data.lastActiveAt === 'string' ? data.lastActiveAt : undefined,
        createdAt: String(data.createdAt || ''),
      };
    });

    const orders: OrderRecord[] = ordersSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        guestId: String(data.guestId || ''),
        serviceId: String(data.serviceId || ''),
        serviceName: String(data.serviceName || ''),
        platform: toPlatform(data.platform),
        serviceQuality: toQuality(data.serviceQuality),
        targetLink: String(data.targetLink || ''),
        quantity: Number(data.quantity) || 1,
        unitRatePer1000: Number(data.unitRatePer1000) || 1,
        totalAmount: Number(data.totalAmount) || 0,
        status: toOrderStatus(data.status),
        adminNote: String(data.adminNote || ''),
        refundedAmount: Number(data.refundedAmount) || 0,
        createdAt: String(data.createdAt || ''),
        updatedAt: String(data.updatedAt || ''),
      };
    });

    const payments: PaymentRequestRecord[] = paymentsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        guestId: String(data.guestId || ''),
        amount: Number(data.amount) || 0,
        utrReference: String(data.utrReference || ''),
        senderNote: String(data.senderNote || ''),
        status: toPaymentStatus(data.status),
        adminNote: String(data.adminNote || ''),
        ...(typeof data.gatewayTxnId === 'string' && data.gatewayTxnId
          ? { gatewayTxnId: data.gatewayTxnId }
          : {}),
        ...(data.source === 'webhook' || data.source === 'manual' ? { source: data.source } : {}),
        createdAt: String(data.createdAt || ''),
        reviewedAt: data.reviewedAt ? String(data.reviewedAt) : null,
      };
    });

    const withdrawals: WithdrawalRequestRecord[] = withdrawalsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        guestId: String(data.guestId || ''),
        amount: Number(data.amount) || 0,
        upiId: String(data.upiId || ''),
        accountHolder: String(data.accountHolder || ''),
        status: toWithdrawalStatus(data.status),
        adminNote: String(data.adminNote || ''),
        createdAt: String(data.createdAt || ''),
        reviewedAt: data.reviewedAt ? String(data.reviewedAt) : null,
      };
    });

    const tickets: SupportTicketRecord[] = ticketsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        guestId: String(data.guestId || ''),
        subject: String(data.subject || ''),
        message: String(data.message || ''),
        referenceId: String(data.referenceId || ''),
        status: toTicketStatus(data.status),
        adminReply: String(data.adminReply || ''),
        createdAt: String(data.createdAt || ''),
        updatedAt: String(data.updatedAt || ''),
      };
    });

    const referrals: ReferralRecord[] = referralsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        referrerGuestId: String(data.referrerGuestId || ''),
        referredGuestId: String(data.referredGuestId || ''),
        bonusEarned: Number(data.bonusEarned) || 0,
        qualifyingDeposits: Number(data.qualifyingDeposits) || 0,
        createdAt: String(data.createdAt || ''),
        lastRewardAt: data.lastRewardAt ? String(data.lastRewardAt) : null,
      };
    });

    const meta = metaSnap.exists() ? (metaSnap.data() as CloudAdminMeta) : null;

    return { users, orders, payments, withdrawals, tickets, referrals, meta };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, ADMIN_META_COL);
  }
}
