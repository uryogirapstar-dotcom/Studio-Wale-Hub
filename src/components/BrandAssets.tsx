import { useState } from 'react';
import { Crown, Shield, Star } from 'lucide-react';
import type { PlatformCategory, ServiceQuality } from '../types';
import swLogoUrl from '../assets/images/sw_logo_v2_1798227971152.jpg';
import swAdminLogoUrl from '../assets/images/sw_admin_logo_1798384179652.jpg';
import heroBackdropUrl from '../assets/images/hero_studio_backdrop_1798225704444.jpg';

export const SW_LOGO_SRC = swLogoUrl;
export const SW_ADMIN_LOGO_SRC = swAdminLogoUrl;
export const HERO_BACKDROP_SRC = heroBackdropUrl;

export function BrandLogo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const [imgFailed, setImgFailed] = useState(false);
  const sizeClass =
    size === 'sm'
      ? 'h-9 w-9 rounded-xl'
      : size === 'lg'
        ? 'h-16 w-16 rounded-2xl'
        : 'h-11 w-11 rounded-2xl';

  if (imgFailed) {
    return (
      <div
        className={`${sizeClass} shrink-0 flex items-center justify-center bg-gradient-to-br from-[#211b48] to-[#0b0e24] border border-amber-400/40 shadow-lg shadow-amber-500/15`}
        aria-label="SW logo"
      >
        <span className="font-display font-bold gold-text text-lg tracking-tight">SW</span>
      </div>
    );
  }

  return (
    <img
      src={SW_LOGO_SRC}
      alt="STUDIO WALE HUB gold 3D SW logo"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${sizeClass} shrink-0 object-cover border border-amber-300/35 shadow-[0_10px_28px_-10px_rgba(234,179,8,0.5)]`}
    />
  );
}

export function AdminBrandLogo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const [imgFailed, setImgFailed] = useState(false);
  const sizeClass =
    size === 'sm'
      ? 'h-9 w-9 rounded-xl'
      : size === 'lg'
        ? 'h-16 w-16 rounded-2xl'
        : 'h-11 w-11 rounded-2xl';

  if (imgFailed) {
    return (
      <div
        className={`${sizeClass} shrink-0 flex items-center justify-center bg-gradient-to-br from-purple-900 to-[#050614] border border-purple-400/50 shadow-lg shadow-purple-500/25`}
        aria-label="SW Admin logo"
      >
        <Crown className="w-5 h-5 text-amber-300" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={SW_ADMIN_LOGO_SRC}
      alt="SW Admin crown gold SW logo"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${sizeClass} shrink-0 object-cover border border-purple-300/45 shadow-[0_10px_28px_-10px_rgba(168,85,247,0.55)]`}
    />
  );
}

export const PLATFORM_META: Record<
  PlatformCategory,
  {
    label: string;
    shortLabel: string;
    tagline: string;
    accentClass: string;
    activeClass: string;
  }
> = {
  instagram: {
    label: 'Instagram',
    shortLabel: 'Instagram',
    tagline: 'Followers, likes & reel views',
    accentClass: 'text-pink-300',
    activeClass:
      'bg-gradient-to-br from-fuchsia-600/35 via-pink-600/25 to-amber-500/20 border-pink-400/50 text-white shadow-[0_12px_28px_-12px_rgba(236,72,153,0.45)]',
  },
  facebook: {
    label: 'Facebook',
    shortLabel: 'Facebook',
    tagline: 'Page followers, likes & views',
    accentClass: 'text-sky-300',
    activeClass:
      'bg-gradient-to-br from-blue-600/35 via-indigo-600/25 to-sky-500/20 border-sky-400/50 text-white shadow-[0_12px_28px_-12px_rgba(59,130,246,0.45)]',
  },
  youtube: {
    label: 'YouTube',
    shortLabel: 'YouTube',
    tagline: 'Subscribers, views & likes',
    accentClass: 'text-rose-300',
    activeClass:
      'bg-gradient-to-br from-rose-600/35 via-red-600/25 to-amber-500/15 border-rose-400/50 text-white shadow-[0_12px_28px_-12px_rgba(244,63,94,0.45)]',
  },
};

export const SERVICE_QUALITIES: ServiceQuality[] = ['normal', 'best', 'premium'];

export const QUALITY_META: Record<
  ServiceQuality,
  {
    label: string;
    shortLabel: string;
    shortTag: string;
    hint: string;
    accentClass: string;
    badgeClass: string;
    cardClass: string;
    activeClass: string;
  }
> = {
  normal: {
    label: 'Basic / Silver',
    shortLabel: 'Silver',
    shortTag: 'Basic / Silver',
    hint: 'Standard · Everyday',
    accentClass: 'text-sky-200',
    badgeClass: 'border-slate-300/35 bg-gradient-to-r from-slate-400/18 to-sky-400/16 text-sky-100',
    cardClass:
      'bg-gradient-to-br from-slate-800/45 via-[#11192f]/80 to-sky-950/35 border-slate-300/22 hover:border-sky-300/45',
    activeClass:
      'bg-gradient-to-br from-slate-400/26 via-sky-500/20 to-slate-700/30 border-sky-300/70 text-sky-50 shadow-[0_12px_26px_-12px_rgba(125,211,252,0.48)]',
  },
  best: {
    label: 'Pro / Gold',
    shortLabel: 'Gold',
    shortTag: 'Pro / Gold',
    hint: 'High quality · Popular',
    accentClass: 'text-amber-300',
    badgeClass: 'border-amber-300/55 bg-gradient-to-r from-yellow-500/22 to-amber-500/20 text-amber-200',
    cardClass:
      'bg-gradient-to-br from-amber-950/30 via-[#19162e]/85 to-yellow-950/28 border-amber-400/28 hover:border-amber-300/55',
    activeClass:
      'bg-gradient-to-br from-yellow-500/30 via-amber-500/24 to-yellow-700/20 border-amber-300/80 text-amber-50 shadow-[0_12px_28px_-12px_rgba(250,204,21,0.58)]',
  },
  premium: {
    label: 'Premium / VIP',
    shortLabel: 'VIP',
    shortTag: 'Premium / VIP',
    hint: 'Royal · Priority',
    accentClass: 'text-amber-300',
    badgeClass:
      'border-purple-400/55 bg-gradient-to-r from-purple-900/65 via-[#160f22]/90 to-amber-500/25 text-purple-100 shadow-[0_0_12px_-4px_rgba(192,132,252,0.65)]',
    cardClass:
      'bg-gradient-to-br from-purple-950/55 via-[#0f0b18]/92 to-amber-950/32 border-purple-400/32 hover:border-amber-300/55',
    activeClass:
      'bg-gradient-to-br from-purple-700/48 via-[#120b1d]/92 to-amber-500/30 border-purple-300/75 text-amber-100 shadow-[0_14px_32px_-12px_rgba(168,85,247,0.65)]',
  },
};

export function QualityTierIcon({
  quality,
  className = 'w-3.5 h-3.5',
}: {
  quality: ServiceQuality;
  className?: string;
}) {
  if (quality === 'normal') {
    return <Shield className={`${className} text-sky-200/95 shrink-0`} aria-hidden="true" />;
  }
  if (quality === 'best') {
    return (
      <Star
        className={`${className} text-amber-300 fill-amber-300 shrink-0 drop-shadow-[0_0_6px_rgba(252,211,77,0.55)]`}
        aria-hidden="true"
      />
    );
  }
  return (
    <Crown
      className={`${className} text-amber-300 fill-purple-300/80 shrink-0 drop-shadow-[0_0_6px_rgba(192,132,252,0.65)]`}
      aria-hidden="true"
    />
  );
}

export function PlatformGlyph({
  platform,
  className = 'w-5 h-5',
}: {
  platform: PlatformCategory;
  className?: string;
}) {
  if (platform === 'instagram') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="1.9" />
        <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.9" />
        <circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" />
      </svg>
    );
  }
  if (platform === 'facebook') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M14 8h3V4h-3c-2.8 0-5 2.2-5 5v2H6v4h3v5h4v-5h3.2l.8-4H13V9c0-.6.4-1 1-1Z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="5" width="19" height="14" rx="4" stroke="currentColor" strokeWidth="1.9" />
      <path d="M10 9.5L15.5 12L10 14.5V9.5Z" fill="currentColor" />
    </svg>
  );
}
