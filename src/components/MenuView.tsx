import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Gift,
  Headphones,
  LockKeyhole,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Sparkles,
  UserCircle2,
  Wallet,
} from 'lucide-react';
import type { WalletTransaction } from '../types';
import { formatDateTime, formatINR } from '../lib/api';
import { PWAInstallCard } from './PWAInstallButton';

interface MenuViewProps {
  guestId: string;
  displayName?: string;
  contactEmail?: string;
  contactPhone?: string;
  walletBalance: number;
  referralPercent?: number;
  referralEnabled?: boolean;
  transactions: WalletTransaction[];
  onOpenAddMoney: () => void;
  onOpenProfile: () => void;
  onOpenRefer: () => void;
  onOpenSupport: () => void;
  onOpenAdmin: () => void;
  updateAvailable: boolean;
  checkingUpdate: boolean;
  updateMessage: string | null;
  onCheckUpdate: () => void;
  onApplyUpdate: () => void;
}

export function MenuView({
  guestId,
  displayName,
  contactEmail,
  contactPhone,
  walletBalance,
  referralPercent,
  referralEnabled,
  transactions,
  onOpenAddMoney,
  onOpenProfile,
  onOpenRefer,
  onOpenSupport,
  onOpenAdmin,
  updateAvailable,
  checkingUpdate,
  updateMessage,
  onCheckUpdate,
  onApplyUpdate,
}: MenuViewProps) {
  const [copiedId, setCopiedId] = useState(false);

  async function copyGuestId() {
    try {
      await navigator.clipboard.writeText(guestId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  const profileSubtitle = contactEmail || contactPhone
    ? [contactPhone, contactEmail].filter(Boolean).join(' · ')
    : 'Optional · Save Mobile or Gmail ID to log in anytime';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">Menu</h1>
        <p className="text-sm text-slate-400 mt-1">
          Profile, referral bonus, support, wallet ledger, and protected admin access.
        </p>
      </div>

      {/* Optional Profile (Mobile / Gmail Signup & Login) */}
      <section className="glossy-card rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-amber-400/25">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-violet-500/30 to-amber-500/25 border border-amber-400/35 flex items-center justify-center text-amber-200 shrink-0">
            <UserCircle2 className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-white truncate">
              {displayName || 'Profile'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {profileSubtitle}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenProfile}
          className="gold-button min-h-[46px] px-5 rounded-2xl text-sm font-bold whitespace-nowrap shrink-0 transition cursor-pointer"
        >
          Open Profile
        </button>
      </section>

      {/* Quick Action Cards: Refer & Earn + Support */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={onOpenRefer}
          className="glossy-card rounded-2xl p-5 text-left flex items-center gap-4 hover:border-amber-400/45 transition cursor-pointer"
        >
          <div className="h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
            <Gift className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-white">Refer &amp; Earn</h2>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {referralEnabled && referralPercent
                ? `Earn ${referralPercent}% on verified deposits`
                : 'Share your link & track bonuses'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenSupport}
          className="glossy-card rounded-2xl p-5 text-left flex items-center gap-4 hover:border-violet-300/45 transition cursor-pointer"
        >
          <div className="h-12 w-12 rounded-2xl bg-violet-500/20 border border-violet-400/35 flex items-center justify-center text-violet-200 shrink-0">
            <Headphones className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-white">Support</h2>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              Tickets, WhatsApp, Telegram &amp; email help
            </p>
          </div>
        </button>
      </div>

      {/* Install App / APK */}
      <PWAInstallCard />

      {/* In-App Update (No Reinstall Needed) */}
      <section className="glossy-card-soft rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-violet-300/20">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            className={`h-11 w-11 rounded-2xl border flex items-center justify-center shrink-0 ${
              updateAvailable
                ? 'bg-amber-500/20 border-amber-400/45 text-amber-300'
                : 'bg-violet-500/20 border-violet-400/35 text-violet-200'
            }`}
          >
            {updateAvailable ? (
              <Sparkles className="w-5 h-5" />
            ) : (
              <RefreshCw className={`w-5 h-5 ${checkingUpdate ? 'animate-spin' : ''}`} />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white">App Update</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {updateMessage ||
                (updateAvailable
                  ? 'New update available — dubara install karne ki zarurat nahi.'
                  : 'Direct latest version update karein (reinstall ki zarurat nahi).')}
            </p>
          </div>
        </div>
        {updateAvailable ? (
          <button
            type="button"
            onClick={onApplyUpdate}
            className="gold-button min-h-[46px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Update Now
          </button>
        ) : (
          <button
            type="button"
            onClick={onCheckUpdate}
            disabled={checkingUpdate}
            className="min-h-[46px] px-5 rounded-2xl border border-amber-400/35 bg-amber-500/12 text-sm font-semibold text-amber-200 hover:bg-amber-500/22 disabled:opacity-55 transition inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${checkingUpdate ? 'animate-spin' : ''}`} />
            {checkingUpdate ? 'Checking...' : 'Check Update'}
          </button>
        )}
      </section>

      {/* Wallet & Guest Account Card */}
      <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-400">Available Wallet Balance</p>
            <p className="font-display text-3xl font-bold text-amber-300 tabular-nums mt-1">
              {formatINR(walletBalance)}
            </p>
          </div>
          <div className="h-11 w-11 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
        </div>

        <div className="pt-4 border-t border-violet-300/12 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <p className="text-xs text-slate-400">Unique Guest ID</p>
              <p className="font-mono text-sm sm:text-base font-semibold text-white tabular-nums mt-0.5">
                {guestId}
              </p>
            </div>
            <button
              type="button"
              onClick={copyGuestId}
              className="min-h-[42px] px-3.5 rounded-xl border border-violet-300/20 bg-[#0d1129] text-xs font-medium text-slate-200 hover:border-amber-400/50 transition inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedId ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
              {copiedId ? 'Copied' : 'Copy'}
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenAddMoney}
            className="gold-button min-h-[48px] px-6 rounded-2xl text-sm font-bold transition flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <PlusCircle className="w-4 h-4" />
            Add Money
          </button>
        </div>
      </section>

      {/* Wallet Ledger */}
      <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold text-white">Wallet Activity</h2>
          <span className="text-xs text-slate-400 tabular-nums">{transactions.length} entries</span>
        </div>

        {transactions.length === 0 ? (
          <p className="text-sm text-slate-400 py-4 text-center">
            Verified credits, order debits, and refunds will appear here.
          </p>
        ) : (
          <div className="divide-y divide-violet-300/12">
            {transactions.map((txn) => {
              const isIn = txn.type === 'credit' || txn.type === 'refund';
              return (
                <div key={txn.id} className="py-3.5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
                        txn.type === 'refund'
                          ? 'bg-violet-500/20 text-violet-300'
                          : isIn
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {txn.type === 'refund' ? (
                        <RotateCcw className="w-4 h-4" />
                      ) : isIn ? (
                        <ArrowDownLeft className="w-4 h-4" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{txn.reason}</p>
                      <p className="text-xs text-slate-400 tabular-nums">
                        {formatDateTime(txn.createdAt)}
                        {txn.referenceId ? ` · ${txn.referenceId}` : ''}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums shrink-0 ${
                      isIn ? 'text-emerald-300' : 'text-slate-200'
                    }`}
                  >
                    {isIn ? '+' : '-'}
                    {formatINR(txn.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Protected Admin Access */}
      <section className="glossy-card-soft rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-[#161a3b] border border-violet-300/22 flex items-center justify-center text-amber-300 shrink-0">
            <LockKeyhole className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Admin Panel</h2>
            <p className="text-xs text-slate-400">
              Password-protected controls for QR code, services, payments, orders, and refunds.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenAdmin}
          className="min-h-[48px] px-5 rounded-2xl border border-amber-400/40 bg-amber-500/12 text-sm font-semibold text-amber-200 hover:bg-amber-500/22 transition whitespace-nowrap shrink-0 cursor-pointer"
        >
          Open Admin Login
        </button>
      </section>
    </div>
  );
}
