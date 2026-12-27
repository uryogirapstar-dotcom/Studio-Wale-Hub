import { useState } from 'react';
import { Check, Copy, Download, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallCard({ variant = 'customer' }: { variant?: 'customer' | 'admin' } = {}) {
  const { canPrompt, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  const isAdmin = variant === 'admin';
  const appUrl =
    typeof window !== 'undefined'
      ? isAdmin
        ? `${window.location.origin}/sw-admin`
        : window.location.origin
      : '';

  async function handleClick() {
    if (canPrompt) {
      const outcome = await install();
      if (outcome === 'unavailable') {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  }

  async function handleCopyUrl() {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  return (
    <>
      <section className="glossy-card rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-amber-400/20">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-11 w-11 rounded-2xl bg-violet-500/20 border border-violet-400/35 flex items-center justify-center text-amber-300 shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white">
              {isAdmin ? 'Install Admin App' : 'Install App'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {isAdmin
                ? '1-click separate SW Admin app install karein ya PWABuilder se SW Admin APK banayein.'
                : 'Android & iPhone home screen par install karein (direct .apk file nahi hoti).'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleClick}
          className="gold-button min-h-[46px] px-5 rounded-2xl text-sm font-bold transition inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          {isAdmin ? 'Install Admin App' : 'Install App'}
        </button>
      </section>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-app-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="glossy-card w-full max-w-md rounded-3xl p-6 space-y-5 border-amber-400/30 max-h-[90dvh] overflow-y-auto"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h3 id="install-app-title" className="font-display text-lg font-bold text-white">
                {isAdmin ? 'Install SW Admin' : 'Install STUDIO WALE HUB'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="h-10 w-10 rounded-xl bg-[#131735] border border-violet-300/20 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#0d1129] border border-violet-300/18 p-3.5 space-y-2.5">
              <p className="text-xs font-semibold text-amber-200">
                1. Phone browser me kholne ke liye link copy karein
              </p>
              <div className="flex items-center gap-2">
                <span className="flex-1 min-w-0 font-mono text-xs text-slate-300 truncate">
                  {appUrl}
                </span>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="min-h-[40px] px-3 rounded-xl border border-amber-400/40 bg-amber-500/15 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {isIOS ? (
              <ol className="space-y-3 text-sm text-slate-200">
                <li className="flex items-start gap-3">
                  <span className="h-6 w-6 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>Copied link ko Safari browser me open karein.</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="h-6 w-6 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span className="inline-flex items-center gap-1 flex-wrap">
                    <Share className="w-4 h-4 text-amber-300 inline" /> Share button dabakar{' '}
                    <strong>Add to Home Screen</strong> chunein.
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-3 text-sm text-slate-200">
                <li className="flex items-start gap-3">
                  <span className="h-6 w-6 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>Copied link ko direct Android Chrome me open karein.</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="h-6 w-6 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span className="inline-flex items-center gap-1 flex-wrap">
                    <MoreVertical className="w-4 h-4 text-amber-300 inline" /> menu dabakar{' '}
                    <strong>Install app</strong> ya <strong>Add to Home screen</strong> tap karein.
                  </span>
                </li>
              </ol>
            )}

            <div className="rounded-2xl bg-violet-500/10 border border-violet-300/20 p-3.5 text-xs text-slate-300 leading-relaxed">
              <strong className="text-white">
                {isAdmin ? 'Alag Admin .apk file kaise download karein?' : 'Real .apk file kaise download karein?'}
              </strong>{' '}
              Is web app se direct `.apk` download nahi hota. Upar wala{' '}
              <strong className="text-amber-200">{isAdmin ? '/sw-admin' : 'live'}</strong> URL copy
              karke <strong className="text-amber-200">PWABuilder.com</strong> par paste karein aur
              {isAdmin ? ' alag Admin' : ''} Android package (`.apk` / `.aab`) download karein.
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="gold-button w-full min-h-[46px] rounded-2xl text-sm font-bold cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
