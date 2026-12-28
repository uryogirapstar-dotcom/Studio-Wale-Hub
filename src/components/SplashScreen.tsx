import { useEffect } from 'react';
import { BrandLogo } from './BrandAssets';

interface SplashScreenProps {
  onFinish: () => void;
}

export function SplashScreen({ onFinish }: SplashScreenProps) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      onFinish();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [onFinish]);

  return (
    <div
      role="status"
      aria-label="Loading STUDIO WALE HUB"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#080b1d] px-6 text-center"
    >
      <div className="splash-logo-animate">
        <BrandLogo size="lg" />
      </div>
      <h1 className="splash-title-animate font-display text-2xl sm:text-3xl font-bold tracking-wide gold-text mt-5">
        STUDIO WALE HUB
      </h1>
      <p className="splash-tagline-animate text-xs sm:text-sm text-slate-400 mt-2">
        Fast Growth · Instant Coin Rewards
      </p>
    </div>
  );
}
