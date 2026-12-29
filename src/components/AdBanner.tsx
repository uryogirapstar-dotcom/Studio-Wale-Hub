import { useEffect, useRef, useState } from 'react';
import { Coins, ExternalLink, Megaphone, PlayCircle, Sparkles } from 'lucide-react';
import type { AdSettings } from '../types';
import { getActiveNetworkMeta, triggerExternalAdLink } from '../lib/adLoader';

interface AdBannerProps {
  adSettings: AdSettings;
  coinsPerAd?: number;
  canWatchAd?: boolean;
  onWatchAd?: () => void;
}

const BANNER_COPY_BY_NETWORK = {
  adsterra: {
    badge: 'Adsterra Partner',
    title: 'Sponsored Adsterra Spotlight',
    subtitle: 'Tap to explore featured partner offer or earn reward coins',
  },
  startio: {
    badge: 'Start.io In-App',
    title: 'Boost Reels, Shorts & Subscribers Safely',
    subtitle: 'Instant wallet orders · 24/7 automated queue',
  },
  admob: {
    badge: 'AdMob Network',
    title: 'Creator Studio Verified Packs',
    subtitle: 'Choose Normal, Best, or VIP Quality directly below',
  },
} as const;

export function AdBanner({
  adSettings,
  coinsPerAd = 15,
  canWatchAd = false,
  onWatchAd,
}: AdBannerProps) {
  const scriptContainerRef = useRef<HTMLDivElement | null>(null);
  const [pulseTick, setPulseTick] = useState(0);

  const meta = getActiveNetworkMeta(adSettings);
  const hasJsScript = adSettings.enabled && meta.isScript && Boolean(meta.primaryUrl);
  const hasDirectLink = adSettings.enabled && !meta.isScript && Boolean(meta.primaryUrl);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPulseTick((prev) => (prev + 1) % 2);
    }, 6000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const container = scriptContainerRef.current;
    if (!container) return;
    container.innerHTML = '';
    if (!hasJsScript || !meta.primaryUrl) return;

    const script = document.createElement('script');
    script.src = meta.primaryUrl;
    script.async = true;
    script.setAttribute('data-cfasync', 'false');
    script.setAttribute('data-active-network', meta.network);
    script.referrerPolicy = 'no-referrer-when-downgrade';
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [hasJsScript, meta.network, meta.primaryUrl]);

  if (!adSettings.enabled) {
    return null;
  }

  const copy = BANNER_COPY_BY_NETWORK[meta.network];
  const networkTag =
    meta.network === 'admob'
      ? meta.bannerUnitId
        ? `AdMob · ${meta.bannerUnitId.slice(0, 22)}`
        : meta.appId
          ? `AdMob · ${meta.appId.slice(0, 22)}`
          : 'AdMob'
      : meta.network === 'adsterra'
        ? 'Adsterra'
        : `Start.io · ${meta.appId || '211427072'}`;

  return (
    <aside
      aria-label="In-app banner advertisement"
      className="mb-4 rounded-2xl border border-amber-400/30 bg-gradient-to-r from-[#121638]/95 via-[#18143b]/95 to-[#121638]/95 px-3.5 py-2.5 shadow-[0_12px_28px_-16px_rgba(245,158,11,0.35)]"
      data-ad-provider={meta.network}
      data-startio-app-id={meta.network === 'startio' ? meta.appId : undefined}
      data-admob-app-id={meta.network === 'admob' ? meta.appId : undefined}
      data-banner-unit={meta.network === 'admob' ? meta.bannerUnitId : undefined}
    >
      {hasJsScript ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              {meta.label} Banner
            </span>
            <span className="text-[10px] text-emerald-300 font-medium">Active Network</span>
          </div>
          <div ref={scriptContainerRef} className="min-h-[52px] w-full overflow-hidden rounded-xl" />
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-amber-500/18 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
              {pulseTick % 2 === 0 ? (
                <Megaphone className="w-4 h-4" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/20 text-[9px] font-bold uppercase tracking-wider text-amber-200">
                  AD
                </span>
                <span className="text-[10px] text-slate-400 font-medium truncate">
                  {networkTag} · {copy.badge}
                </span>
              </div>
              <p className="text-xs sm:text-sm font-semibold text-white truncate mt-0.5">
                {copy.title}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                {copy.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasDirectLink && !onWatchAd && (
              <button
                type="button"
                onClick={() => triggerExternalAdLink(meta.primaryUrl)}
                className="min-h-[38px] px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#090c1a] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>Visit</span>
              </button>
            )}
            {onWatchAd ? (
              <button
                type="button"
                onClick={onWatchAd}
                disabled={!canWatchAd}
                className="min-h-[38px] px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-[#1a1f45] disabled:text-slate-400 text-[#090c1a] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer disabled:cursor-not-allowed"
              >
                <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                <span>+{coinsPerAd}</span>
              </button>
            ) : !hasDirectLink ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/30 text-[11px] font-semibold text-amber-200 shrink-0">
                <Coins className="w-3.5 h-3.5" />
                {meta.label}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </aside>
  );
}
