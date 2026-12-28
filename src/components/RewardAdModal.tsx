import { useEffect, useState } from 'react';
import { CheckCircle2, Coins, PlayCircle, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { AdSettings } from '../types';

interface RewardAdModalProps {
  open: boolean;
  rewardCoins: number;
  title: string;
  adSettings: AdSettings;
  onClaim: () => void;
  onClose: () => void;
}

const AD_PREVIEW_SECONDS = 5;

const SAFE_IN_APP_CREATIVES = [
  {
    sponsor: 'Studio Wale Creator Tools',
    headline: 'Grow Fast with Verified High-Retention Packs',
    subtext: 'Fast automated delivery on Instagram, YouTube & Facebook services right inside your wallet.',
  },
  {
    sponsor: 'Start.io Family-Safe Partner',
    headline: '100% Clean In-App Ad Experience',
    subtext: 'No external popups, no browser redirects — earn Ad Coins safely inside STUDIO WALE HUB.',
  },
];

export function RewardAdModal({
  open,
  rewardCoins,
  title,
  adSettings,
  onClaim,
  onClose,
}: RewardAdModalProps) {
  const [secondsLeft, setSecondsLeft] = useState(AD_PREVIEW_SECONDS);
  const [creativeIndex, setCreativeIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    setSecondsLeft(AD_PREVIEW_SECONDS);
    setCreativeIndex((prev) => (prev + 1) % SAFE_IN_APP_CREATIVES.length);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [open]);

  if (!open) return null;

  const ready = secondsLeft === 0;
  const providerLabel =
    adSettings.provider === 'admob'
      ? 'Google AdMob'
      : adSettings.provider === 'adsterra'
        ? 'Sponsored In-App'
        : `Start.io (${adSettings.appId || '211427072'})`;
  const creative = SAFE_IN_APP_CREATIVES[creativeIndex];
  const progressPercent = Math.min(
    100,
    Math.round(((AD_PREVIEW_SECONDS - secondsLeft) / AD_PREVIEW_SECONDS) * 100),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-md glossy-card rounded-3xl p-5 sm:p-6 space-y-5 border-amber-400/35">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-11 w-11 rounded-2xl bg-amber-500/18 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              {ready ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-300" />
              ) : (
                <PlayCircle className="w-6 h-6 animate-pulse" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-white truncate">{title}</h2>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span className="truncate">{providerLabel} · In-App Safe</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ad"
            className="h-9 w-9 rounded-xl border border-violet-300/20 bg-[#121633] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Clean Family-Safe In-App Ad Showcase */}
        <div className="rounded-2xl border border-violet-300/20 bg-gradient-to-br from-[#0e1330] via-[#171238] to-[#0a0f26] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/35 text-[10px] font-bold uppercase tracking-wider text-amber-200">
              <Sparkles className="w-3 h-3" />
              {creative.sponsor}
            </span>
            <span className="font-mono text-xs font-bold text-amber-300 tabular-nums inline-flex items-center gap-1">
              <Coins className="w-3.5 h-3.5" />
              +{rewardCoins}
            </span>
          </div>

          <div className="space-y-1.5 text-left">
            <p className="font-display text-base sm:text-lg font-bold text-white leading-snug">
              {creative.headline}
            </p>
            <p className="text-xs text-slate-300 leading-relaxed">
              {creative.subtext}
            </p>
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-[11px] font-medium">
              <span className={ready ? 'text-emerald-300' : 'text-slate-300'}>
                {ready ? 'In-App Ad Complete!' : `Reward unlocks in ${secondsLeft}s...`}
              </span>
              <span className="font-mono text-amber-300 tabular-nums">{progressPercent}%</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#070a1c] overflow-hidden border border-violet-300/15">
              <div
                className="h-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 transition-all duration-1000"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </div>

        {ready ? (
          <button
            type="button"
            onClick={onClaim}
            className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Coins className="w-4 h-4" />
            <span>Add +{rewardCoins} Coins to Coin Wallet</span>
          </button>
        ) : (
          <button
            type="button"
            disabled
            className="w-full min-h-[48px] rounded-2xl border border-violet-300/20 bg-[#121633] text-sm font-semibold text-slate-400 tabular-nums cursor-not-allowed"
          >
            Watching In-App Ad... ({secondsLeft}s)
          </button>
        )}
      </div>
    </div>
  );
}
