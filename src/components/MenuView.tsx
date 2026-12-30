import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BellRing,
  CalendarCheck2,
  Check,
  Coins,
  Copy,
  ExternalLink,
  Gift,
  Headphones,
  MessageCircle,
  PlayCircle,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trophy,
  UserCircle2,
  Wallet,
} from 'lucide-react';
import type { WalletTransaction, WithdrawalRequestRecord } from '../types';
import { formatDateTime, formatINR } from '../lib/api';
import type { CoinLedgerEntry } from '../lib/rewards';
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
  updateAvailable: boolean;
  checkingUpdate: boolean;
  updateMessage: string | null;
  onCheckUpdate: () => void;
  onApplyUpdate: () => void;
  privacyPolicyUrl?: string;
  supportLink?: string;
  appVersionLabel?: string;
  coinBalance?: number;
  totalAdsWatched?: number;
  totalAdCoinsEarned?: number;
  coinHistory?: CoinLedgerEntry[];
  dailyLoginCoins?: number;
  canClaimDaily?: boolean;
  dailyHoursLeft?: number;
  onClaimDaily?: () => void;
  coinsPerAd?: number;
  adsEnabled?: boolean;
  adsWatchedToday?: number;
  dailyAdLimit?: number;
  adCooldownSeconds?: number;
  onWatchAd?: () => void;
  milestoneProgress?: number;
  milestoneRemaining?: number;
  milestoneReady?: boolean;
  milestoneBonusCoins?: number;
  onClaimMilestone?: () => void;
  minWithdrawal?: number;
  withdrawals?: WithdrawalRequestRecord[];
  onRequestWithdrawal?: (payload: {
    amount: number;
    upiId: string;
    accountHolder: string;
  }) => Promise<void>;
  coinsPerInr?: number;
  minCoinsToConvert?: number;
  onConvertCoins?: (coinsToConvert: number) => Promise<{
    coinBalance: number;
    walletBalance: number;
    creditedInr: number;
  }>;
  unreadNotificationsCount?: number;
  backgroundMonitorEnabled?: boolean;
  onOpenNotifications?: () => void;
  onToggleBackgroundMonitor?: (enabled: boolean) => void;
}

function isSafeHttpsUrl(url?: string): url is string {
  return typeof url === 'string' && /^https:\/\/[^\s]+$/.test(url.trim());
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
  updateAvailable,
  checkingUpdate,
  updateMessage,
  onCheckUpdate,
  onApplyUpdate,
  privacyPolicyUrl,
  supportLink,
  appVersionLabel = '1.0.2 (v3)',
  coinBalance = 0,
  totalAdsWatched = 0,
  totalAdCoinsEarned = 0,
  coinHistory = [],
  dailyLoginCoins = 20,
  canClaimDaily = true,
  dailyHoursLeft = 0,
  onClaimDaily,
  coinsPerAd = 15,
  adsEnabled = true,
  adsWatchedToday = 0,
  dailyAdLimit = 10,
  adCooldownSeconds = 0,
  onWatchAd,
  milestoneProgress = 0,
  milestoneRemaining = 10,
  milestoneReady = false,
  milestoneBonusCoins = 100,
  onClaimMilestone,
  minWithdrawal = 50,
  withdrawals = [],
  onRequestWithdrawal,
  coinsPerInr = 100,
  minCoinsToConvert = 100,
  onConvertCoins,
  unreadNotificationsCount = 0,
  backgroundMonitorEnabled = true,
  onOpenNotifications,
  onToggleBackgroundMonitor,
}: MenuViewProps) {
  const [copiedId, setCopiedId] = useState(false);
  const [wdAmount, setWdAmount] = useState('');
  const [wdUpiId, setWdUpiId] = useState('');
  const [wdHolder, setWdHolder] = useState('');
  const [wdBusy, setWdBusy] = useState(false);
  const [wdStatus, setWdStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [convertInput, setConvertInput] = useState('');
  const [convertBusy, setConvertBusy] = useState(false);
  const [convertStatus, setConvertStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const safeCoinsPerInr = Math.max(1, Math.round(coinsPerInr));
  const safeMinConvert = Math.max(1, Math.round(minCoinsToConvert));
  const parsedConvertCoins = Math.floor(Number(convertInput) || 0);
  const previewInr =
    parsedConvertCoins > 0 ? Math.round((parsedConvertCoins / safeCoinsPerInr) * 100) / 100 : 0;

  async function handleConvertSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onConvertCoins) return;
    setConvertStatus(null);
    const amountCoins = Math.floor(Number(convertInput));
    if (!Number.isFinite(amountCoins) || amountCoins < 1) {
      setConvertStatus({ type: 'err', text: 'Enter the number of coins to convert.' });
      return;
    }
    if (amountCoins < safeMinConvert) {
      setConvertStatus({
        type: 'err',
        text: `Minimum ${safeMinConvert.toLocaleString('en-IN')} Coins required to convert.`,
      });
      return;
    }
    if (amountCoins > coinBalance) {
      setConvertStatus({
        type: 'err',
        text: `Insufficient coins. Available: ${coinBalance.toLocaleString('en-IN')} Coins.`,
      });
      return;
    }
    const expectedInr = Math.round((amountCoins / safeCoinsPerInr) * 100) / 100;
    if (expectedInr < 0.01) {
      const minNeeded = Math.max(safeMinConvert, Math.ceil(safeCoinsPerInr * 0.01));
      setConvertStatus({
        type: 'err',
        text: `Enter at least ${minNeeded.toLocaleString('en-IN')} Coins (minimum ₹0.01).`,
      });
      return;
    }
    setConvertBusy(true);
    try {
      const res = await onConvertCoins(amountCoins);
      setConvertInput('');
      setConvertStatus({
        type: 'ok',
        text: `Converted ${amountCoins.toLocaleString('en-IN')} Coins → ${formatINR(res.creditedInr)} added to INR Wallet!`,
      });
    } catch (err) {
      setConvertStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Coin conversion failed. Please try again.',
      });
    } finally {
      setConvertBusy(false);
    }
  }

  async function handleWithdrawSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onRequestWithdrawal) return;
    setWdStatus(null);
    const parsedAmount = Number(wdAmount);
    const cleanUpi = wdUpiId.trim();
    const cleanHolder = wdHolder.trim();
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setWdStatus({ type: 'err', text: 'Enter a valid withdrawal amount.' });
      return;
    }
    if (parsedAmount < minWithdrawal) {
      setWdStatus({
        type: 'err',
        text: `Minimum withdrawal is ${formatINR(minWithdrawal)}.`,
      });
      return;
    }
    if (parsedAmount > walletBalance) {
      setWdStatus({ type: 'err', text: 'Withdrawal amount exceeds available wallet balance.' });
      return;
    }
    if (!/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/.test(cleanUpi)) {
      setWdStatus({ type: 'err', text: 'Enter a valid UPI ID (e.g. yourname@ybl).' });
      return;
    }
    setWdBusy(true);
    try {
      await onRequestWithdrawal({
        amount: Math.round(parsedAmount * 100) / 100,
        upiId: cleanUpi,
        accountHolder: cleanHolder,
      });
      setWdAmount('');
      setWdUpiId('');
      setWdHolder('');
      setWdStatus({
        type: 'ok',
        text: 'Withdrawal request submitted. Admin will process your UPI payout shortly.',
      });
    } catch (err) {
      setWdStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to submit withdrawal request.',
      });
    } finally {
      setWdBusy(false);
    }
  }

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
          Profile, referral bonus, support, app updates, and wallet ledger.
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

      {/* Order Status Notifications (Pending / Completed / Refunded — Even When APK Closed) */}
      {onOpenNotifications && (
        <section className="glossy-card-soft rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-amber-400/30">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-2xl bg-amber-500/18 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-white">Order Alerts &amp; Notifications</h2>
                {unreadNotificationsCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold tabular-nums">
                    {unreadNotificationsCount} new
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Pending, Completed aur Refund alerts ({backgroundMonitorEnabled ? '24/7 ON' : 'Paused'}).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onToggleBackgroundMonitor && (
              <button
                type="button"
                onClick={() => onToggleBackgroundMonitor(!backgroundMonitorEnabled)}
                className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-bold whitespace-nowrap cursor-pointer ${
                  backgroundMonitorEnabled
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                    : 'border-slate-500/35 bg-slate-800/60 text-slate-300'
                }`}
              >
                {backgroundMonitorEnabled ? '24/7 ON' : '24/7 OFF'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenNotifications}
              className="min-h-[42px] px-4 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-bold text-amber-200 whitespace-nowrap cursor-pointer"
            >
              Open Alerts
            </button>
          </div>
        </section>
      )}

      {/* Order Status Notifications (Pending / Completed / Refunded — Even When APK Closed) */}
      {onOpenNotifications && (
        <section className="glossy-card-soft rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-amber-400/30">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-2xl bg-amber-500/18 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-white">Order Alerts &amp; Notifications</h2>
                {unreadNotificationsCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold tabular-nums">
                    {unreadNotificationsCount} new
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Pending, Completed aur Refund alerts ({backgroundMonitorEnabled ? '24/7 ON' : 'Paused'}).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onToggleBackgroundMonitor && (
              <button
                type="button"
                onClick={() => onToggleBackgroundMonitor(!backgroundMonitorEnabled)}
                className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-bold whitespace-nowrap cursor-pointer ${
                  backgroundMonitorEnabled
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                    : 'border-slate-500/35 bg-slate-800/60 text-slate-300'
                }`}
              >
                {backgroundMonitorEnabled ? '24/7 ON' : '24/7 OFF'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenNotifications}
              className="min-h-[42px] px-4 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-bold text-amber-200 whitespace-nowrap cursor-pointer"
            >
              Open Alerts
            </button>
          </div>
        </section>
      )}

      {/* Dedicated Coin Wallet (Ad Coins & Earnings Ledger) */}
      <section
        id="coin-wallet-section"
        aria-label="Coin Wallet"
        className="rounded-3xl border border-amber-400/40 bg-gradient-to-br from-[#231942] via-[#15183b] to-[#1a1333] p-5 sm:p-6 space-y-4 shadow-[0_18px_40px_-20px_rgba(245,158,11,0.45)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-200/90">
              Coin Wallet (Ad Coins)
            </p>
            <p className="font-display text-3xl sm:text-4xl font-bold text-amber-300 tabular-nums mt-1">
              {coinBalance.toLocaleString('en-IN')} <span className="text-lg font-semibold">Coins</span>
            </p>
            <p className="text-xs text-emerald-300/90 font-semibold mt-0.5 tabular-nums">
              Wallet Value: ≈ {formatINR(Math.round((coinBalance / safeCoinsPerInr) * 100) / 100)}{' '}
              <span className="text-slate-400 font-normal">
                ({safeCoinsPerInr.toLocaleString('en-IN')} Coins = ₹1)
              </span>
            </p>
          </div>
          <div className="h-12 w-12 rounded-2xl bg-amber-500/20 border border-amber-400/45 flex items-center justify-center text-amber-300 shrink-0">
            <Coins className="w-6 h-6" />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-2xl border border-violet-300/18 bg-[#0c1028]/85 p-3">
            <p className="text-[10px] uppercase tracking-wider text-slate-400">Today Ads</p>
            <p className="font-mono text-sm sm:text-base font-bold text-white tabular-nums mt-0.5">
              {adsWatchedToday}/{dailyAdLimit}
            </p>
          </div>
          <div className="rounded-2xl border border-violet-300/18 bg-[#0c1028]/85 p-3">
            <p className="text-[10px] uppercase tracking-wider text-slate-400">Total Ads</p>
            <p className="font-mono text-sm sm:text-base font-bold text-white tabular-nums mt-0.5">
              {totalAdsWatched.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-2xl border border-violet-300/18 bg-[#0c1028]/85 p-3">
            <p className="text-[10px] uppercase tracking-wider text-slate-400">From Ads</p>
            <p className="font-mono text-sm sm:text-base font-bold text-amber-300 tabular-nums mt-0.5">
              +{totalAdCoinsEarned.toLocaleString('en-IN')}
            </p>
          </div>
        </div>

        {onConvertCoins && (
          <form
            onSubmit={handleConvertSubmit}
            className="rounded-2xl border border-emerald-400/30 bg-[#0c112b]/90 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-sm font-bold text-white">Convert Coins → ₹ INR Wallet</h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Rate: {safeCoinsPerInr.toLocaleString('en-IN')} Coins = ₹1 · Min:{' '}
                  {safeMinConvert.toLocaleString('en-IN')} Coins
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConvertInput(String(safeMinConvert))}
                  disabled={coinBalance < safeMinConvert}
                  className="px-2.5 py-1 rounded-lg border border-violet-300/22 bg-[#161b40] text-[11px] font-semibold text-slate-200 hover:border-amber-400/50 cursor-pointer disabled:opacity-40"
                >
                  Min
                </button>
                <button
                  type="button"
                  onClick={() => setConvertInput(String(Math.floor(coinBalance / 2)))}
                  disabled={Math.floor(coinBalance / 2) < safeMinConvert}
                  className="px-2.5 py-1 rounded-lg border border-violet-300/22 bg-[#161b40] text-[11px] font-semibold text-slate-200 hover:border-amber-400/50 cursor-pointer disabled:opacity-40"
                >
                  50%
                </button>
                <button
                  type="button"
                  onClick={() => setConvertInput(String(coinBalance))}
                  disabled={coinBalance < 1}
                  className="px-2.5 py-1 rounded-lg border border-amber-400/40 bg-amber-500/15 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer disabled:opacity-40"
                >
                  Max
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="flex-1">
                <input
                  type="number"
                  min={safeMinConvert}
                  max={Math.max(safeMinConvert, coinBalance)}
                  step="1"
                  value={convertInput}
                  onChange={(e) => setConvertInput(e.target.value)}
                  placeholder={`Enter coins (min ${safeMinConvert})`}
                  aria-label="Coins to convert to INR"
                  className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={convertBusy || coinBalance < safeMinConvert || parsedConvertCoins < safeMinConvert}
                className="gold-button min-h-[44px] px-5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${convertBusy ? 'animate-spin' : ''}`} />
                <span>
                  {convertBusy
                    ? 'Converting...'
                    : previewInr > 0
                      ? `Convert → ${formatINR(previewInr)}`
                      : 'Convert to INR'}
                </span>
              </button>
            </div>

            {convertStatus && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium ${
                  convertStatus.type === 'ok'
                    ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-200'
                    : 'bg-rose-500/15 border border-rose-400/35 text-rose-200'
                }`}
              >
                {convertStatus.text}
              </div>
            )}
          </form>
        )}

        {coinHistory.length > 0 ? (
          <div className="rounded-2xl border border-violet-300/14 bg-[#0a0e24]/80 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-200">Recent Coin Wallet Activity</p>
              <span className="text-[11px] text-slate-400 tabular-nums">{coinHistory.length} entries</span>
            </div>
            <div className="divide-y divide-violet-300/10 max-h-48 overflow-y-auto pr-1">
              {coinHistory.slice(0, 8).map((entry) => (
                <div key={entry.id} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{entry.label}</p>
                    <p className="text-[10px] text-slate-400 tabular-nums">
                      {formatDateTime(entry.createdAt)}
                    </p>
                  </div>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                      entry.source === 'convert' ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {entry.source === 'convert' ? `-${entry.coins} Coins` : `+${entry.coins} Coins`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-violet-300/14 bg-[#0a0e24]/70 p-3 text-xs text-slate-300 text-center">
            Watch an in-app ad or claim your daily bonus below to credit coins to your Coin Wallet!
          </div>
        )}
      </section>

      {/* Rewards Center Section */}
      {(onClaimDaily || onWatchAd || onClaimMilestone) && (
        <section aria-label="Rewards Center" className="space-y-3">
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 className="text-lg font-semibold text-white">Earn More Coins</h2>
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-amber-300 tabular-nums">
              <Coins className="w-4 h-4" />
              {coinBalance.toLocaleString('en-IN')} Coins
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 1. Daily Login Reward */}
            {onClaimDaily && (
              <div className="glossy-card rounded-2xl p-4 space-y-3 border-emerald-400/25 flex flex-col justify-between">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0">
                    <CalendarCheck2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-white">Daily Login Reward</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {canClaimDaily
                        ? `Claim +${dailyLoginCoins} free coins today (once every 24h)`
                        : `Already claimed · Next reward in ~${dailyHoursLeft}h`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClaimDaily}
                  disabled={!canClaimDaily}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#071110] text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {canClaimDaily ? `Claim +${dailyLoginCoins} Daily Coins` : `Come back in ~${dailyHoursLeft}h`}
                </button>
              </div>
            )}

            {/* 2. Watch Video Ads (30s cooldown + daily limit) */}
            {onWatchAd && (
              <div className="glossy-card rounded-2xl p-4 space-y-3 border-amber-400/25 flex flex-col justify-between">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
                    <PlayCircle className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-white">Watch Video Ads</h3>
                    <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      Today: {adsWatchedToday}/{dailyAdLimit} watched · +{coinsPerAd} coins/ad
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onWatchAd}
                  disabled={!adsEnabled || adsWatchedToday >= dailyAdLimit || adCooldownSeconds > 0}
                  className="gold-button w-full min-h-[44px] px-4 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {!adsEnabled
                    ? 'Ads Paused by Admin'
                    : adsWatchedToday >= dailyAdLimit
                      ? 'Daily Limit Reached'
                      : adCooldownSeconds > 0
                        ? `Wait ${adCooldownSeconds}s...`
                        : `Watch Ad & Earn +${coinsPerAd} Coins`}
                </button>
              </div>
            )}
          </div>

          {/* 3. 10-Order Milestone Bonus */}
          {onClaimMilestone && (
            <div className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3 border-violet-400/35">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="h-10 w-10 rounded-xl bg-violet-500/20 border border-violet-400/40 flex items-center justify-center text-violet-200 shrink-0">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm sm:text-base font-semibold text-white">
                      10-Order Milestone Bonus
                    </h3>
                    <p className="text-xs text-slate-300 mt-0.5 tabular-nums">
                      {milestoneProgress}/10 Orders Completed
                      {milestoneReady ? ' · Mega Bonus Ready!' : ` · ${milestoneRemaining} more to unlock`}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-mono font-bold text-amber-300 whitespace-nowrap shrink-0">
                  +{milestoneBonusCoins} Coins
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#090d22] overflow-hidden border border-violet-300/15">
                <div
                  className="h-full bg-gradient-to-r from-violet-400 via-amber-400 to-yellow-300 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.round((milestoneProgress / 10) * 100))}%` }}
                />
              </div>
              <button
                type="button"
                onClick={onClaimMilestone}
                disabled={!milestoneReady || !adsEnabled}
                className="w-full min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {milestoneReady
                  ? !adsEnabled
                    ? 'Ads Paused — Bonus Saved'
                    : `Watch Ad to Claim +${milestoneBonusCoins} Mega Bonus`
                  : `Complete ${milestoneRemaining} more orders to unlock`}
              </button>
            </div>
          )}
        </section>
      )}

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

      {/* Live Remote Links: Official Support Channel & Privacy Policy */}
      {(isSafeHttpsUrl(supportLink) || isSafeHttpsUrl(privacyPolicyUrl)) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {isSafeHttpsUrl(supportLink) && (
            <a
              href={supportLink.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="glossy-card-soft rounded-2xl p-4 flex items-center justify-between gap-3 border-emerald-400/25 hover:border-emerald-400/55 transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">Official Support</p>
                  <p className="text-xs text-slate-400 truncate">Telegram / WhatsApp Channel</p>
                </div>
              </div>
              <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
            </a>
          )}
          {isSafeHttpsUrl(privacyPolicyUrl) && (
            <a
              href={privacyPolicyUrl.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="glossy-card-soft rounded-2xl p-4 flex items-center justify-between gap-3 border-violet-300/20 hover:border-violet-300/45 transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 rounded-xl bg-violet-500/20 border border-violet-400/35 flex items-center justify-center text-violet-200 shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">Privacy Policy</p>
                  <p className="text-xs text-slate-400 truncate">Terms, data &amp; compliance</p>
                </div>
              </div>
              <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
            </a>
          )}
        </div>
      )}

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

      {/* Withdraw Funds Card */}
      {onRequestWithdrawal && (
        <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4 border-emerald-400/20">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Withdraw Funds (UPI Payout)</h2>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                Available: {formatINR(walletBalance)} · Minimum Withdrawal: {formatINR(minWithdrawal)}
              </p>
            </div>
            <div className="h-10 w-10 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0">
              <Banknote className="w-5 h-5" />
            </div>
          </div>

          {wdStatus && (
            <div
              role={wdStatus.type === 'err' ? 'alert' : 'status'}
              className={`rounded-2xl border p-3 text-xs sm:text-sm ${
                wdStatus.type === 'ok'
                  ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-100'
                  : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
              }`}
            >
              {wdStatus.text}
            </div>
          )}

          <form onSubmit={handleWithdrawSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="wd-amount" className="block text-xs font-medium text-slate-300 mb-1">
                  Amount (₹)
                </label>
                <input
                  id="wd-amount"
                  type="number"
                  min={Math.max(1, minWithdrawal)}
                  step="0.01"
                  required
                  value={wdAmount}
                  onChange={(e) => setWdAmount(e.target.value)}
                  placeholder={`Min ₹${minWithdrawal}`}
                  className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="wd-upi" className="block text-xs font-medium text-slate-300 mb-1">
                  Your UPI ID
                </label>
                <input
                  id="wd-upi"
                  type="text"
                  required
                  value={wdUpiId}
                  onChange={(e) => setWdUpiId(e.target.value)}
                  placeholder="name@ybl"
                  className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="wd-holder" className="block text-xs font-medium text-slate-300 mb-1">
                  Account Holder Name
                </label>
                <input
                  id="wd-holder"
                  type="text"
                  maxLength={80}
                  value={wdHolder}
                  onChange={(e) => setWdHolder(e.target.value)}
                  placeholder="Full Name"
                  className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={wdBusy || walletBalance < Math.max(1, minWithdrawal)}
              className="w-full min-h-[46px] rounded-2xl border border-emerald-400/45 bg-emerald-600/25 hover:bg-emerald-600/38 text-sm font-bold text-emerald-100 inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-4 h-4" />
              {wdBusy
                ? 'Submitting...'
                : walletBalance < Math.max(1, minWithdrawal)
                  ? `Need at least ${formatINR(minWithdrawal)} to withdraw`
                  : 'Request UPI Withdrawal'}
            </button>
          </form>

          {withdrawals.length > 0 && (
            <div className="pt-3 border-t border-violet-300/14 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-200">Recent Withdrawals</p>
                <span className="text-[11px] text-slate-400 tabular-nums">{withdrawals.length} requests</span>
              </div>
              <div className="divide-y divide-violet-300/10 max-h-56 overflow-y-auto pr-1">
                {withdrawals.slice(0, 10).map((wd) => (
                  <div key={wd.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-medium text-white font-mono truncate">
                        {wd.upiId} {wd.accountHolder ? `· ${wd.accountHolder}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        {wd.id} · {formatDateTime(wd.createdAt)}
                      </p>
                      {wd.adminNote && (
                        <p className="text-[11px] text-slate-300 mt-0.5">{wd.adminNote}</p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-sm font-bold text-white tabular-nums">
                        {formatINR(wd.amount)}
                      </p>
                      <span
                        className={`text-[11px] font-semibold capitalize ${
                          wd.status === 'approved'
                            ? 'text-emerald-300'
                            : wd.status === 'rejected'
                              ? 'text-rose-300'
                              : 'text-amber-300'
                        }`}
                      >
                        {wd.status === 'approved'
                          ? 'Paid'
                          : wd.status === 'rejected'
                            ? 'Rejected & Refunded'
                            : 'Pending'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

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

      <p className="text-center text-xs text-slate-500 pt-1">
        STUDIO WALE HUB · App Version {appVersionLabel}
      </p>
    </div>
  );
}
