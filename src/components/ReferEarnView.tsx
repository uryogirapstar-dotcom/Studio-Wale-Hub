import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Gift,
  PlayCircle,
  RefreshCw,
  Share2,
  Users,
} from 'lucide-react';
import type { AdSettings, ReferralSummaryResponse } from '../types';
import { formatDateTime, formatINR } from '../lib/api';
import {
  DEFAULT_AD_SETTINGS,
  fetchAppSettingsOnce,
  subscribeAppSettings,
} from '../lib/appSettings';
import { getActiveNetworkMeta } from '../lib/adLoader';

interface ReferEarnViewProps {
  summary: ReferralSummaryResponse | null;
  pendingRefFromUrl: string;
  onBack: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onApplyCode: (code: string) => Promise<void>;
  adSettings?: AdSettings;
  adsEnabled?: boolean;
  coinsPerAd?: number;
  adsRemainingToday?: number;
  adCooldownSeconds?: number;
  onWatchAd?: () => void;
}

export function ReferEarnView({
  summary,
  pendingRefFromUrl,
  onBack,
  onRefresh,
  refreshing,
  onApplyCode,
  adSettings,
  adsEnabled = true,
  coinsPerAd = 15,
  adsRemainingToday = 10,
  adCooldownSeconds = 0,
  onWatchAd,
}: ReferEarnViewProps) {
  const [codeInput, setCodeInput] = useState(pendingRefFromUrl);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [applying, setApplying] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [cloudAdSettings, setCloudAdSettings] = useState<AdSettings | null>(null);

  useEffect(() => {
    let active = true;
    const applyCloud = (cloud: Awaited<ReturnType<typeof fetchAppSettingsOnce>>) => {
      if (!active || !cloud?.adSettings) return;
      setCloudAdSettings(cloud.adSettings);
    };
    void fetchAppSettingsOnce().then(applyCloud);
    const unsubscribe = subscribeAppSettings(applyCloud);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const effectiveAdSettings = cloudAdSettings ?? adSettings ?? DEFAULT_AD_SETTINGS;
  const effectiveAdsEnabled = effectiveAdSettings.enabled && adsEnabled;
  const activeAdMeta = getActiveNetworkMeta(effectiveAdSettings);

  const referralCode = summary?.referralCode || '';
  const shareUrl = referralCode
    ? `${window.location.origin}${window.location.pathname}?ref=${encodeURIComponent(referralCode)}`
    : '';

  async function handleCopy(text: string, which: 'code' | 'link') {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'code') {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1800);
      } else {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 1800);
      }
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handleShare() {
    if (!shareUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'STUDIO WALE HUB',
          text: `Join STUDIO WALE HUB using my referral code: ${referralCode}`,
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopy(shareUrl, 'link');
  }

  async function handleApplySubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!codeInput.trim()) return;
    setApplying(true);
    try {
      await onApplyCode(codeInput.trim());
      setCodeInput('');
      setMsg({
        type: 'ok',
        text: 'Referral code linked! Your friend earns a bonus automatically once admin verifies your qualifying deposit.',
      });
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to apply referral code.',
      });
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-violet-300/20 bg-[#111532] flex items-center justify-center text-slate-200 hover:border-violet-300/40 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white">Refer & Earn</h1>
            <p className="text-xs sm:text-sm text-slate-400">
              {summary?.settings.enabled
                ? `Earn ${summary.settings.commissionPercent}% wallet bonus on verified friend deposits of ${formatINR(summary.settings.minDepositForBonus)}+`
                : 'Referral program is currently paused by admin.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="min-h-[44px] px-4 rounded-xl border border-violet-300/22 bg-[#111532] text-sm font-medium text-slate-200 hover:border-violet-300/40 inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Earnings
        </button>
      </div>

      {/* Stats Strip */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="glossy-card-soft rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Friends Invited</span>
            <Users className="w-4 h-4 text-violet-300" />
          </div>
          <p className="font-display text-2xl sm:text-3xl font-bold text-white tabular-nums mt-1.5">
            {summary?.stats.totalInvited ?? 0}
          </p>
        </div>

        <div className="glossy-card-soft rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Bonus Earned</span>
            <Gift className="w-4 h-4 text-amber-300" />
          </div>
          <p className="font-display text-2xl sm:text-3xl font-bold text-amber-300 tabular-nums mt-1.5">
            {formatINR(summary?.stats.totalEarned ?? 0)}
          </p>
        </div>
      </div>

      {/* Watch Ad & Earn Bonus Coins (follows live active_ad_network from Supabase) */}
      {onWatchAd && (
        <section
          aria-label="Watch Ad to Earn Bonus Coins"
          className="rounded-3xl border border-amber-400/35 bg-gradient-to-r from-[#1c1640] via-[#15183c] to-[#26183b] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <Coins className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">
                Watch Ad & Earn +{coinsPerAd} Coins
              </p>
              <p className="text-xs text-slate-300/85 mt-0.5">
                {!effectiveAdsEnabled
                  ? 'Ads paused by admin right now.'
                  : adsRemainingToday <= 0
                    ? 'Daily ad limit reached. Come back tomorrow!'
                    : `Active Network: ${activeAdMeta.label} · ${adsRemainingToday} ads left today`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onWatchAd}
            disabled={!effectiveAdsEnabled || adsRemainingToday <= 0 || adCooldownSeconds > 0}
            className="gold-button min-h-[46px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
          >
            <PlayCircle className="w-4 h-4 shrink-0" />
            <span>
              {adCooldownSeconds > 0
                ? `Wait ${adCooldownSeconds}s...`
                : !effectiveAdsEnabled
                  ? 'Ads Paused'
                  : adsRemainingToday <= 0
                    ? 'Limit Reached'
                    : `Watch ${activeAdMeta.label} Ad`}
            </span>
          </button>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Share Your Referral Code */}
        <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-11 w-11 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
              <Gift className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">Your Referral Code</h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Share this code or link with friends. Commissions credit straight to your wallet only after their deposit is verified by the admin.
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#0a0d22]/90 border border-amber-400/30 p-4 flex items-center justify-between gap-3">
            <span className="font-mono text-lg sm:text-xl font-bold text-amber-200 tracking-wider">
              {referralCode || 'Loading...'}
            </span>
            <button
              type="button"
              disabled={!referralCode}
              onClick={() => handleCopy(referralCode, 'code')}
              className="min-h-[44px] px-4 rounded-xl border border-amber-400/40 bg-amber-500/14 text-xs font-semibold text-amber-200 hover:bg-amber-500/24 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedCode ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
              {copiedCode ? 'Copied' : 'Copy'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={!shareUrl}
              onClick={handleShare}
              className="gold-button min-h-[48px] px-4 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Share2 className="w-4 h-4" />
              Share Link
            </button>
            <button
              type="button"
              disabled={!shareUrl}
              onClick={() => handleCopy(shareUrl, 'link')}
              className="min-h-[48px] px-4 rounded-2xl border border-violet-300/24 bg-[#121633] text-sm font-semibold text-slate-200 hover:border-amber-400/45 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {copiedLink ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
              {copiedLink ? 'Link Copied' : 'Copy Link'}
            </button>
          </div>
        </section>

        {/* Apply Friend's Referral Code */}
        <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
          <h2 className="text-lg font-semibold text-white">Have a Friend&apos;s Referral Code?</h2>

          {summary?.referredByCode ? (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/12 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
              <div className="text-sm text-emerald-100">
                <p className="font-semibold">Referral code applied</p>
                <p className="text-emerald-200/85 font-mono mt-0.5">{summary.referredByCode}</p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleApplySubmit} className="space-y-3">
              <p className="text-xs text-slate-400 leading-relaxed">
                Enter your friend&apos;s code once. No fake instant credits—bonuses are paid strictly on real verified deposits.
              </p>
              {msg && (
                <div
                  role="status"
                  className={`rounded-2xl border p-3 text-xs ${
                    msg.type === 'ok'
                      ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-100'
                      : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
                  }`}
                >
                  {msg.text}
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="REF-XXXXXX"
                  className="input-dark flex-1 min-h-[46px] px-4 rounded-xl text-sm font-mono uppercase"
                />
                <button
                  type="submit"
                  disabled={applying || !summary?.settings.enabled}
                  className="min-h-[46px] px-5 rounded-xl bg-violet-600/90 hover:bg-violet-500 text-sm font-semibold text-white transition whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {applying ? 'Applying...' : 'Apply Code'}
                </button>
              </div>
            </form>
          )}

          {/* Referral List */}
          <div className="pt-4 border-t border-violet-300/12 space-y-2.5">
            <h3 className="text-sm font-semibold text-white">Invited Friends</h3>
            {!summary || summary.referrals.length === 0 ? (
              <p className="text-xs text-slate-400">
                Friends who apply your code will appear here along with verified bonuses earned.
              </p>
            ) : (
              <div className="divide-y divide-violet-300/12">
                {summary.referrals.map((ref) => (
                  <div key={ref.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-mono text-xs sm:text-sm text-white truncate">
                        {ref.referredGuestId}
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        {ref.qualifyingDeposits} verified deposits · {formatDateTime(ref.createdAt)}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-semibold text-amber-300 tabular-nums shrink-0">
                      {formatINR(ref.bonusEarned)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
