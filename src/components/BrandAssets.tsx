import { useState } from 'react';
import type { PlatformCategory } from '../types';

export const SW_LOGO_SRC = '/src/assets/images/sw_logo_v2_1798227971152.jpg';
export const HERO_BACKDROP_SRC = '/src/assets/images/hero_studio_backdrop_1798225704444.jpg';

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
