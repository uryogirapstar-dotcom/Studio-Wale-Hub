import type { AdProvider, AdSettings } from '../types';

export function isHttpsUrl(raw?: string): boolean {
  if (typeof raw !== 'string') return false;
  return raw.trim().toLowerCase().startsWith('https://');
}

export function isJsScriptUrl(raw?: string): boolean {
  if (!isHttpsUrl(raw)) return false;
  const trimmed = (raw || '').trim().toLowerCase().split('?')[0].split('#')[0];
  return trimmed.endsWith('.js');
}

export interface ActiveAdNetworkMeta {
  network: AdProvider;
  label: string;
  badgeColor: string;
  primaryUrl: string;
  isScript: boolean;
  appId: string;
  bannerUnitId: string;
  interstitialUnitId: string;
  rewardedUnitId: string;
  hasCredential: boolean;
}

export function getActiveNetworkMeta(adSettings?: Partial<AdSettings> | null): ActiveAdNetworkMeta {
  const network: AdProvider =
    adSettings?.activeAdNetwork === 'adsterra' ||
    adSettings?.activeAdNetwork === 'admob' ||
    adSettings?.activeAdNetwork === 'startio'
      ? adSettings.activeAdNetwork
      : adSettings?.provider === 'adsterra' ||
          adSettings?.provider === 'admob' ||
          adSettings?.provider === 'startio'
        ? adSettings.provider
        : 'startio';

  if (network === 'adsterra') {
    const url = (adSettings?.adsterraScriptUrl || '').trim();
    return {
      network: 'adsterra',
      label: 'Adsterra',
      badgeColor: 'amber',
      primaryUrl: isHttpsUrl(url) ? url : '',
      isScript: isJsScriptUrl(url),
      appId: '',
      bannerUnitId: '',
      interstitialUnitId: '',
      rewardedUnitId: '',
      hasCredential: isHttpsUrl(url),
    };
  }

  if (network === 'admob') {
    const appId = (adSettings?.admobAppId || '').trim();
    const bannerUnitId = (adSettings?.bannerUnitId || '').trim();
    const interstitialUnitId = (adSettings?.interstitialUnitId || '').trim();
    const rewardedUnitId = (adSettings?.rewardedUnitId || '').trim();
    const customLink = (adSettings?.admobCustomLink || '').trim();
    return {
      network: 'admob',
      label: 'AdMob / Partner Network',
      badgeColor: 'emerald',
      primaryUrl: isHttpsUrl(customLink) ? customLink : '',
      isScript: isJsScriptUrl(customLink),
      appId,
      bannerUnitId,
      interstitialUnitId,
      rewardedUnitId,
      hasCredential: Boolean(appId || bannerUnitId || interstitialUnitId || rewardedUnitId || isHttpsUrl(customLink)),
    };
  }

  const startioAppId = (adSettings?.startioAppId || adSettings?.appId || '211427072').trim();
  const startioScriptUrl = (adSettings?.startioScriptUrl || '').trim();
  return {
    network: 'startio',
    label: 'Start.io',
    badgeColor: 'indigo',
    primaryUrl: isHttpsUrl(startioScriptUrl) ? startioScriptUrl : '',
    isScript: isJsScriptUrl(startioScriptUrl),
    appId: startioAppId,
    bannerUnitId: '',
    interstitialUnitId: '',
    rewardedUnitId: '',
    hasCredential: Boolean(startioAppId || isHttpsUrl(startioScriptUrl)),
  };
}

/**
 * Dynamically sync ONLY the active_ad_network tags in the document <head>/<body>
 * so inactive networks are unloaded cleanly on live switch.
 */
export function syncActiveAdNetworkToDom(adSettings?: Partial<AdSettings> | null): void {
  if (typeof document === 'undefined') return;

  // Remove previously injected dynamic tags from any network
  document.querySelectorAll('meta[data-swh-ad-meta]').forEach((el) => el.remove());
  document.querySelectorAll('script[data-swh-ad-script]').forEach((el) => el.remove());
  // Also remove legacy static meta tag if still present
  document.querySelectorAll('meta[name="startio-app-id"]').forEach((el) => el.remove());

  if (!adSettings || adSettings.enabled === false) return;

  const meta = getActiveNetworkMeta(adSettings);

  if (meta.network === 'startio') {
    if (meta.appId) {
      const m = document.createElement('meta');
      m.name = 'startio-app-id';
      m.content = meta.appId;
      m.setAttribute('data-swh-ad-meta', 'startio');
      document.head.appendChild(m);
    }
    if (meta.primaryUrl && meta.isScript) {
      const s = document.createElement('script');
      s.src = meta.primaryUrl;
      s.async = true;
      s.setAttribute('data-swh-ad-script', 'startio');
      document.body.appendChild(s);
    }
    return;
  }

  if (meta.network === 'adsterra' && meta.primaryUrl && meta.isScript) {
    const s = document.createElement('script');
    s.src = meta.primaryUrl;
    s.async = true;
    s.setAttribute('data-cfasync', 'false');
    s.setAttribute('data-swh-ad-script', 'adsterra');
    document.body.appendChild(s);
    return;
  }

  if (meta.network === 'admob' && meta.primaryUrl && meta.isScript) {
    const s = document.createElement('script');
    s.src = meta.primaryUrl;
    s.async = true;
    s.setAttribute('data-swh-ad-script', 'admob');
    document.body.appendChild(s);
  }
}

/**
 * Trigger an external Direct Link from a direct user click without calling window.open.
 */
export function triggerExternalAdLink(url: string): void {
  if (typeof document === 'undefined' || !isHttpsUrl(url)) return;
  const anchor = document.createElement('a');
  anchor.href = url.trim();
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
