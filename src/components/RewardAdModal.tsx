import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { AdSettings } from '../types';
import { getActiveNetworkMeta, triggerExternalAdLink } from '../lib/adLoader';

interface RewardAdModalProps {
  open: boolean;
  rewardCoins: number;
  title: string;
  adSettings: AdSettings;
  onClaim: () => void;
  onClose: () => void;
}

const AD_PREVIEW_SECONDS = 5;

const NETWORK_CREATIVES = {
  adsterra: {
    sponsor: 'Adsterra Partner Ad',
    headline: 'Sponsored Partner Spotlight',
    subtext: 'Viewing active Adsterra placement. Wait for the countdown to claim your coin reward.',
  },
  startio: {
    sponsor: 'Start.io Verified Ad',
    headline: 'Start.io In-App Reward Placement',
    subtext: 'Clean in-app ad experience — earn Ad Coins safely inside STUDIO WALE HUB.',
  },
  admob: {
    sponsor: 'AdMob / Partner Unit',
    headline: 'Verified Rewarded Ad Placement',
    subtext: 'Fast automated delivery on Instagram, YouTube & Facebook services right inside your wallet.',
  },
} as const;

export function RewardAdModal({
  open,
  rewardCoins,
  title,
  adSettings,
  onClaim,
  onClose,
}: RewardAdModalProps) {
  const [secondsLeft, setSecondsLeft] = useState(AD_PREVIEW_SECONDS);
  const scriptSlotRef = useRef<HTMLDivElement | null>(null);

  const meta = getActiveNetworkMeta(adSettings);
  const hasJsScript = open && meta.isScript && Boolean(meta.primaryUrl);
  const hasDirectLink = open && !meta.isScript && Boolean(meta.primaryUrl);

  useEffect(() => {
    if (!open) return;
    setSecondsLeft(AD_PREVIEW_SECONDS);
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

  useEffect(() => {
    const slot = scriptSlotRef.current;
    if (!slot) return;
    slot.innerHTML = '';
    if (!hasJsScript || !meta.primaryUrl) return;

    const s = document.createElement('script');
    s.src = meta.primaryUrl;
    s.async = true;
    s.setAttribute('data-cfasync', 'false');
    s.setAttribute('data-active-network', meta.network);
    s.referrerPolicy = 'no-referrer-when-downgrade';
    slot.appendChild(s);

    return () => {
      slot.innerHTML = '';
    };
  }, [hasJsScript, meta.network, meta.primaryUrl]);

  if (!open) return null;

  const ready = secondsLeft === 0;
  const providerLabel =
    meta.network === 'admob'
      ? meta.rewardedUnitId
        ? `AdMob · ${meta.rewardedUnitId.slice(0, 26)}`
        : meta.appId
          ? `AdMob · ${meta.appId.slice(0, 26)}`
          : 'AdMob / Partner Network'
      : meta.network === 'adsterra'
        ? 'Adsterra Active Network'
        : `Start.io (${meta.appId || '211427072'})`;

  const creative = NETWORK_CREATIVES[meta.network];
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
                <span className="truncate">{providerLabel}</span>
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

        {/* Active Network Showcase / Script Container */}
        <div
          className="rounded-2xl border border-violet-300/20 bg-gradient-to-br from-[#0e1330] via-[#171238] to-[#0a0f26] p-5 space-y-4"
          data-active-network={meta.network}
          data-startio-app-id={meta.network === 'startio' ? meta.appId : undefined}
          data-admob-rewarded-unit={meta.network === 'admob' ? meta.rewardedUnitId : undefined}
        >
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

          {hasJsScript && (
            <div
              ref={scriptSlotRef}
              className="min-h-[60px] w-full overflow-hidden rounded-xl border border-violet-300/15 bg-[#080b1d] p-2"
            />
          )}

          {hasDirectLink && (
            <button
              type="button"
              onClick={() => triggerExternalAdLink(meta.primaryUrl)}
              className="w-full min-h-[42px] px-4 rounded-xl border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-bold text-amber-200 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open {meta.label} Sponsor Link</span>
            </button>
          )}

          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-[11px] font-medium">
              <span className={ready ? 'text-emerald-300' : 'text-slate-300'}>
                {ready ? 'Ad Complete!' : `Reward unlocks in ${secondsLeft}s...`}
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
            Watching {meta.label} Ad... ({secondsLeft}s)
          </button>
        )}
      </div>
    </div>
  );
}
