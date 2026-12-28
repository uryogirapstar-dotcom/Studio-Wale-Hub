import { useEffect, useRef, useState } from 'react';
import { Coins, Megaphone, PlayCircle, Sparkles } from 'lucide-react';
import type { AdSettings } from '../types';
import { isBlockedExternalAdUrl } from '../lib/appSettings';

interface AdBannerProps {
  adSettings: AdSettings;
  coinsPerAd?: number;
  canWatchAd?: boolean;
  onWatchAd?: () => void;
}

const FAMILY_SAFE_BANNERS = [
  {
    badge: 'Start.io In-App',
    title: 'Boost Reels, Shorts & Subscribers Safely',
    subtitle: 'Instant wallet orders · 24/7 automated queue',
  },
  {
    badge: 'Reward Banner',
    title: 'Watch Short In-App Ads & Fill Your Coin Wallet',
    subtitle: '100% family-safe ads inside the APK — no external links',
  },
  {
    badge: 'Creator Studio',
    title: 'Premium Quality Packs Starting Under ₹20',
    subtitle: 'Choose Normal, Best, or VIP Quality directly below',
  },
];

function isSafeHttpsUrl(raw?: string): raw is string {
  return typeof raw === 'string' && /^https:\/\/[^\s]+$/.test(raw.trim());
}

function isJsScriptUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.pathname.toLowerCase().endsWith('.js');
  } catch {
    return false;
  }
}

export function AdBanner({
  adSettings,
  coinsPerAd = 15,
  canWatchAd = false,
  onWatchAd,
}: AdBannerProps) {
  const scriptContainerRef = useRef<HTMLDivElement | null>(null);
  const [slideIndex, setSlideIndex] = useState(0);

  const rawUrl = adSettings.adsterraScriptUrl?.trim() || '';
  const hasSafeJsScript =
    adSettings.enabled &&
    adSettings.provider === 'adsterra' &&
    isSafeHttpsUrl(rawUrl) &&
    isJsScriptUrl(rawUrl) &&
    !isBlockedExternalAdUrl(rawUrl);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % FAMILY_SAFE_BANNERS.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const container = scriptContainerRef.current;
    if (!container || !hasSafeJsScript) return;

    container.innerHTML = '';
    const script = document.createElement('script');
    script.src = rawUrl;
    script.async = true;
    script.referrerPolicy = 'no-referrer-when-downgrade';
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [hasSafeJsScript, rawUrl]);

  if (!adSettings.enabled) {
    return null;
  }

  const activeSlide = FAMILY_SAFE_BANNERS[slideIndex];
  const networkTag =
    adSettings.provider === 'admob'
      ? 'AdMob'
      : adSettings.provider === 'adsterra'
        ? 'Sponsored'
        : `Start.io · ${adSettings.appId || '211427072'}`;

  return (
    <aside
      aria-label="In-app banner advertisement"
      className="mb-4 rounded-2xl border border-amber-400/30 bg-gradient-to-r from-[#121638]/95 via-[#18143b]/95 to-[#121638]/95 px-3.5 py-2.5 shadow-[0_12px_28px_-16px_rgba(245,158,11,0.35)]"
      data-ad-provider={adSettings.provider}
      data-startio-app-id={adSettings.appId || '211427072'}
      data-banner-unit={adSettings.bannerUnitId || 'swh_banner_main'}
    >
      {hasSafeJsScript ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Sponsored Banner
            </span>
            <span className="text-[10px] text-emerald-300 font-medium">In-App Safe</span>
          </div>
          <div ref={scriptContainerRef} className="min-h-[52px] w-full overflow-hidden rounded-xl" />
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-amber-500/18 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
              {slideIndex % 2 === 0 ? (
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
                  {networkTag} · {activeSlide.badge}
                </span>
              </div>
              <p className="text-xs sm:text-sm font-semibold text-white truncate mt-0.5">
                {activeSlide.title}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                {activeSlide.subtitle}
              </p>
            </div>
          </div>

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
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/30 text-[11px] font-semibold text-amber-200 shrink-0">
              <Coins className="w-3.5 h-3.5" />
              In-App
            </span>
          )}
        </div>
      )}
    </aside>
  );
}
