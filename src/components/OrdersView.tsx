import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type { OrderRecord, OrderStatus, PaymentRequestRecord, PaymentStatus } from '../types';
import { formatDateTime, formatINR } from '../lib/api';
import { PLATFORM_META, PlatformGlyph, QUALITY_META, QualityTierIcon } from './BrandAssets';

interface OrdersViewProps {
  orders: OrderRecord[];
  payments: PaymentRequestRecord[];
  onRefresh: () => void;
  refreshing: boolean;
  onGoCreateOrder: () => void;
  onOpenAddMoney: () => void;
}

const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; className: string; icon: typeof Clock }
> = {
  pending: { label: 'Pending Review', className: 'text-amber-300', icon: Clock },
  in_progress: { label: 'In Progress', className: 'text-sky-300', icon: RefreshCw },
  completed: { label: 'Completed', className: 'text-emerald-300', icon: CheckCircle2 },
  cancelled: { label: 'Cancelled', className: 'text-slate-300', icon: XCircle },
  refunded: { label: 'Refunded', className: 'text-violet-300', icon: RotateCcw },
};

const PAYMENT_STATUS_META: Record<
  PaymentStatus,
  { label: string; className: string; icon: typeof Clock }
> = {
  pending: { label: 'Payment Pending', className: 'text-amber-300', icon: Clock },
  approved: { label: 'Payment Successful', className: 'text-emerald-300', icon: CheckCircle2 },
  rejected: { label: 'Payment Failed', className: 'text-rose-300', icon: XCircle },
};

export function OrdersView({
  orders,
  payments,
  onRefresh,
  refreshing,
  onGoCreateOrder,
  onOpenAddMoney,
}: OrdersViewProps) {
  const [viewMode, setViewMode] = useState<'orders' | 'deposits'>('orders');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');

  const filteredOrders = useMemo(() => {
    if (statusFilter === 'all') return orders;
    return orders.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const pendingPaymentsCount = payments.filter((p) => p.status === 'pending').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">My Orders</h1>
          <p className="text-sm text-slate-400 mt-1">
            Track manual order progress and wallet deposit verifications.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="min-h-[46px] px-4 rounded-2xl border border-violet-300/25 bg-[#121633]/85 text-sm font-medium text-slate-100 hover:bg-[#1b204a] transition flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </div>

      {/* Mode Switch */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl glossy-card-soft w-fit">
        <button
          type="button"
          onClick={() => setViewMode('orders')}
          className={`min-h-[44px] px-5 rounded-xl text-sm font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
            viewMode === 'orders'
              ? 'bg-gradient-to-r from-violet-600/80 to-indigo-600/80 text-white shadow-md'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Orders ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setViewMode('deposits')}
          className={`min-h-[44px] px-5 rounded-xl text-sm font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
            viewMode === 'deposits'
              ? 'bg-gradient-to-r from-violet-600/80 to-indigo-600/80 text-white shadow-md'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Add Money Requests ({payments.length}
          {pendingPaymentsCount > 0 ? ` · ${pendingPaymentsCount} pending` : ''})
        </button>
      </div>

      {viewMode === 'orders' ? (
        <div className="space-y-4">
          {/* Status Filter Buttons */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {(['all', 'pending', 'in_progress', 'completed', 'refunded'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`min-h-[40px] px-4 rounded-xl border text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === status
                    ? 'border-amber-400/60 bg-amber-500/18 text-amber-200'
                    : 'border-violet-300/15 bg-[#0e122b]/70 text-slate-300 hover:border-violet-300/35'
                }`}
              >
                {status === 'all' ? 'All Orders' : ORDER_STATUS_META[status].label}
              </button>
            ))}
          </div>

          {filteredOrders.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 sm:p-10 text-center space-y-4">
              <p className="text-lg font-semibold text-white">No orders found yet</p>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                Your orders appear here immediately after you place one. Only this guest account can see them.
              </p>
              <button
                type="button"
                onClick={onGoCreateOrder}
                className="gold-button min-h-[48px] px-6 rounded-2xl text-sm font-bold transition cursor-pointer"
              >
                Create Your First Order
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredOrders.map((order) => {
                const statusInfo = ORDER_STATUS_META[order.status];
                const StatusIcon = statusInfo.icon;
                return (
                  <article key={order.id} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <PlatformGlyph
                            platform={order.platform}
                            className={`w-4 h-4 shrink-0 ${PLATFORM_META[order.platform].accentClass}`}
                          />
                          <span>{PLATFORM_META[order.platform].label}</span>
                          {order.serviceQuality && (
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded-md border whitespace-nowrap ${QUALITY_META[order.serviceQuality].badgeClass}`}
                            >
                              <QualityTierIcon quality={order.serviceQuality} className="w-3 h-3" />
                              <span>{QUALITY_META[order.serviceQuality].label}</span>
                            </span>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{order.id}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatDateTime(order.createdAt)}</span>
                        </div>
                        <h3 className="font-display font-semibold text-base sm:text-lg text-white">
                          {order.serviceName}
                        </h3>
                      </div>
                      <div className={`flex items-center gap-1.5 text-sm font-semibold shrink-0 ${statusInfo.className}`}>
                        <StatusIcon className="w-4 h-4" />
                        <span>{statusInfo.label}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-violet-300/12 text-sm">
                      <div>
                        <p className="text-xs text-slate-400">Quantity</p>
                        <p className="font-mono tabular-nums text-white mt-0.5">
                          {order.quantity.toLocaleString('en-IN')}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Total Charged</p>
                        <p className="font-mono tabular-nums text-amber-300 font-semibold mt-0.5">
                          {formatINR(order.totalAmount)}
                        </p>
                      </div>
                      {order.refundedAmount > 0 && (
                        <div>
                          <p className="text-xs text-slate-400">Refunded</p>
                          <p className="font-mono tabular-nums text-violet-300 font-semibold mt-0.5">
                            {formatINR(order.refundedAmount)}
                          </p>
                        </div>
                      )}
                      <div className="col-span-2 sm:col-span-1 min-w-0">
                        <p className="text-xs text-slate-400">Target Link</p>
                        <a
                          href={order.targetLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 max-w-full mt-0.5"
                        >
                          <span className="truncate">{order.targetLink.replace(/^https?:\/\//, '')}</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      </div>
                    </div>

                    {order.adminNote && (
                      <p className="text-xs text-slate-300 pt-2 border-t border-violet-300/10">
                        Note: {order.adminNote}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {payments.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 sm:p-10 text-center space-y-4">
              <p className="text-lg font-semibold text-white">No deposit requests yet</p>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                Pay via the QR code in Add Money and submit your UTR reference to request a manual wallet credit.
              </p>
              <button
                type="button"
                onClick={onOpenAddMoney}
                className="gold-button min-h-[48px] px-6 rounded-2xl text-sm font-bold transition cursor-pointer"
              >
                Add Money
              </button>
            </div>
          ) : (
            payments.map((payment) => {
              const statusInfo = PAYMENT_STATUS_META[payment.status];
              const StatusIcon = statusInfo.icon;
              return (
                <article key={payment.id} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <p className="font-display font-bold text-xl text-amber-300 tabular-nums">
                        {formatINR(payment.amount)}
                      </p>
                      <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                        UTR: {payment.utrReference} · {formatDateTime(payment.createdAt)}
                      </p>
                    </div>
                    <div className={`flex items-center gap-1.5 text-sm font-semibold ${statusInfo.className}`}>
                      <StatusIcon className="w-4 h-4" />
                      <span>{statusInfo.label}</span>
                    </div>
                  </div>
                  {(payment.senderNote || payment.adminNote) && (
                    <div className="text-xs text-slate-300 pt-2 border-t border-violet-300/12 space-y-1">
                      {payment.senderNote && <p>Your note: {payment.senderNote}</p>}
                      {payment.adminNote && <p className="text-amber-200/90">Admin note: {payment.adminNote}</p>}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
