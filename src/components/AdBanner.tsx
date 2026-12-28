import { useEffect, useRef } from 'react';
import { ExternalLink, Megaphone } from 'lucide-react';
import type { AdSettings } from '../types';

interface AdBannerProps {
  adSettings: AdSettings;
}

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

export function AdBanner({ adSettings }: AdBannerProps) {
  const scriptContainerRef = useRef<HTMLDivElement | null>(null);
  const rawUrl = adSettings.adsterraScriptUrl?.trim() || '';
  const hasHttpsUrl = isSafeHttpsUrl(rawUrl);
  const isAdsterraScript =
    adSettings.enabled && adSettings.provider === 'adsterra' && hasHttpsUrl && isJsScriptUrl(rawUrl);
  const isAdsterraDirectLink =
    adSettings.enabled && adSettings.provider === 'adsterra' && hasHttpsUrl && !isJsScriptUrl(rawUrl);

  useEffect(() => {
    const container = scriptContainerRef.current;
    if (!container || !isAdsterraScript) return;

    container.innerHTML = '';
    const script = document.createElement('script');
    script.src = rawUrl;
    script.async = true;
    script.referrerPolicy = 'no-referrer-when-downgrade';
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [isAdsterraScript, rawUrl]);

  if (!adSettings.enabled || (!isAdsterraScript && !isAdsterraDirectLink)) {
    return null;
  }

  return (
    <div
      aria-label="Sponsored advertisement"
      className="mt-6 rounded-2xl border border-violet-300/18 bg-[#0c1026]/85 p-3.5"
    >
      {isAdsterraScript ? (
        <div className="space-y-1.5">
          <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
            Sponsored
          </p>
          <div ref={scriptContainerRef} className="min-h-[50px] w-full overflow-hidden rounded-xl" />
        </div>
      ) : (
        <a
          href={rawUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-3 group"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
              <Megaphone className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Sponsored
              </p>
              <p className="text-xs sm:text-sm font-semibold text-white truncate group-hover:text-amber-300 transition">
                Check out today&apos;s featured offer
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 shrink-0">
            Open
            <ExternalLink className="w-3.5 h-3.5" />
          </span>
        </a>
      )}
    </div>
  );
}
