import { useEffect, useState } from 'react';
import { CheckCircle2, Coins, ExternalLink, PlayCircle, X } from 'lucide-react';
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

function isSafeHttps(url?: string): url is string {
  return typeof url === 'string' && /^https:\/\/[^\s]+$/.test(url.trim());
}

function isJsScriptUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.pathname.toLowerCase().endsWith('.js');
  } catch {
    return false;
  }
}

export function RewardAdModal({
  open,
  rewardCoins,
  title,
  adSettings,
  onClaim,
  onClose,
}: RewardAdModalProps) {
  const rawUrl = adSettings.adsterraScriptUrl?.trim() || '';
  const hasDirectLink =
    adSettings.provider === 'adsterra' && isSafeHttps(rawUrl) && !isJsScriptUrl(rawUrl);

  const [adOpened, setAdOpened] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(AD_PREVIEW_SECONDS);

  useEffect(() => {
    if (!open) return;
    setAdOpened(!hasDirectLink);
    setSecondsLeft(AD_PREVIEW_SECONDS);
  }, [open, hasDirectLink]);

  useEffect(() => {
    if (!open || !adOpened) return;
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
  }, [open, adOpened]);

  if (!open) return null;

  const ready = adOpened && secondsLeft === 0;
  const providerLabel =
    adSettings.provider === 'adsterra'
      ? 'Adsterra'
      : adSettings.provider === 'startio'
        ? 'Start.io'
        : 'Google AdMob';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-md glossy-card rounded-3xl p-6 space-y-5 border-amber-400/35">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-11 w-11 rounded-2xl bg-amber-500/18 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              {ready ? <CheckCircle2 className="w-6 h-6 text-emerald-300" /> : <PlayCircle className="w-6 h-6" />}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-white truncate">{title}</h2>
              <p className="text-xs text-slate-400">
                Network: {providerLabel}
                {hasDirectLink
                  ? ' · Live Direct Link'
                  : adSettings.rewardedUnitId
                    ? ' · Unit configured'
                    : ''}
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

        <div className="rounded-2xl border border-violet-300/18 bg-[#090d22] p-6 text-center space-y-3">
          <div className="inline-flex items-center gap-2 text-amber-300 font-display text-2xl font-bold tabular-nums">
            <Coins className="w-6 h-6" />
            <span>+{rewardCoins} Coins</span>
          </div>
          {!adOpened && hasDirectLink ? (
            <>
              <p className="text-xs text-slate-300 leading-relaxed">
                Tap <strong>Open Sponsor Ad</strong> below to view the ad. Then return here and claim your coins!
              </p>
              <a
                href={rawUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setAdOpened(true)}
                className="gold-button w-full min-h-[46px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                Open Sponsor Ad
                <ExternalLink className="w-4 h-4" />
              </a>
            </>
          ) : (
            <>
              <p className="text-xs text-slate-300 leading-relaxed">
                {ready
                  ? 'Ad completed! Tap Claim below to credit coins to your balance.'
                  : `Please wait ${secondsLeft}s to complete this rewarded ad view...`}
              </p>
              {!ready && (
                <div className="w-full h-2 rounded-full bg-violet-950 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-400 to-yellow-300 transition-all duration-1000"
                    style={{
                      width: `${Math.round(((AD_PREVIEW_SECONDS - secondsLeft) / AD_PREVIEW_SECONDS) * 100)}%`,
                    }}
                  />
                </div>
              )}
              {hasDirectLink && (
                <a
                  href={rawUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-2"
                >
                  Open Ad Again
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </>
          )}
        </div>

        {ready ? (
          <button
            type="button"
            onClick={onClaim}
            className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold cursor-pointer"
          >
            Claim +{rewardCoins} Coins
          </button>
        ) : (
          <button
            type="button"
            disabled
            className="w-full min-h-[48px] rounded-2xl border border-violet-300/20 bg-[#121633] text-sm font-semibold text-slate-400 tabular-nums cursor-not-allowed"
          >
            {!adOpened && hasDirectLink ? 'Open ad above first...' : `Unlocking in ${secondsLeft}s...`}
          </button>
        )}
      </div>
    </div>
  );
}
