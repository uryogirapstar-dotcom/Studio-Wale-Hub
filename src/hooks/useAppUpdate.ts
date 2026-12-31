import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import {
  APP_VERSION_CODE,
  DEFAULT_ADMIN_APK_URL,
  DEFAULT_CLIENT_APK_URL,
  GITHUB_LATEST_RELEASE_API,
} from '../lib/appSettings';
import { resolveApiUrl } from '../lib/api';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

interface ServerVersionInfo {
  buildId: string;
  version: string;
  versionCode: number;
}

export interface ApkUpdateInfo {
  versionCode: number;
  versionName: string;
  downloadUrl: string;
}

function isCapacitorNativeApk(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location?.protocol || '';
  const host = window.location?.hostname || '';
  const port = window.location?.port || '';
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return true;
  return (
    proto === 'capacitor:' ||
    proto === 'file:' ||
    ((host === 'localhost' || host === '127.0.0.1') && port === '')
  );
}

function triggerExternalApkDownload(url: string): void {
  if (typeof document === 'undefined' || !url) return;
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

async function fetchLatestGitHubApkRelease(isAdminApp: boolean): Promise<ApkUpdateInfo | null> {
  try {
    const res = await fetch(`${GITHUB_LATEST_RELEASE_API}?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: unknown;
      body?: unknown;
      assets?: Array<{ name?: unknown; browser_download_url?: unknown }>;
    };
    const bodyText = typeof data.body === 'string' ? data.body : '';
    const titleText = typeof data.name === 'string' ? data.name : '';
    const combined = `${bodyText}\n${titleText}`;
    const tagMatch = combined.match(/\[SWH_VERSION:(\d+):([^\]]+)\]/);
    const titleMatch = combined.match(/v(\d+\.\d+\.\d+)\s*\(v(\d+)\)/i);
    const versionCode = tagMatch
      ? Number(tagMatch[1]) || 0
      : titleMatch
        ? Number(titleMatch[2]) || 0
        : 0;
    const versionName = tagMatch
      ? tagMatch[2].trim()
      : titleMatch
        ? titleMatch[1].trim()
        : versionCode
          ? `v${versionCode}`
          : '';
    if (!versionCode) return null;

    const targetApkName = isAdminApp
      ? 'SW-Admin-Final-Release.apk'
      : 'Studio-Wale-Hub-Final-Release.apk';
    const matchedAsset = Array.isArray(data.assets)
      ? data.assets.find(
          (a) =>
            typeof a.name === 'string' &&
            a.name.trim().toLowerCase() === targetApkName.toLowerCase() &&
            typeof a.browser_download_url === 'string' &&
            a.browser_download_url.startsWith('https://'),
        )
      : undefined;

    const downloadUrl =
      typeof matchedAsset?.browser_download_url === 'string'
        ? matchedAsset.browser_download_url
        : isAdminApp
          ? DEFAULT_ADMIN_APK_URL
          : DEFAULT_CLIENT_APK_URL;

    return { versionCode, versionName, downloadUrl };
  } catch {
    return null;
  }
}

async function fetchServerVersion(): Promise<ServerVersionInfo | null> {
  try {
    const res = await fetch(resolveApiUrl(`/api/version?t=${Date.now()}`), {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const data = (await res.json()) as {
      buildId?: unknown;
      version?: unknown;
      versionCode?: unknown;
    };
    const buildId = typeof data.buildId === 'string' && data.buildId.length > 0 ? data.buildId : '';
    const version = typeof data.version === 'string' ? data.version : '';
    const versionCode = Number(data.versionCode) || 0;
    if (!buildId && !versionCode) return null;
    return { buildId, version, versionCode };
  } catch {
    return null;
  }
}

export function useAppUpdate(isAdminApp = false) {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const initialBuildIdRef = useRef<string | null>(null);
  const reloadingRef = useRef(false);
  const [checking, setChecking] = useState(false);
  const [remoteUpdateReady, setRemoteUpdateReady] = useState(false);
  const [apkUpdateInfo, setApkUpdateInfo] = useState<ApkUpdateInfo | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      registrationRef.current = registration ?? null;
      if (import.meta.env.PROD && registration && !isCapacitorNativeApk()) {
        registration.update().catch(() => undefined);
      }
    },
  });

  const triggerCleanReload = useCallback(async () => {
    if (isCapacitorNativeApk()) {
      const targetUrl =
        apkUpdateInfo?.downloadUrl ||
        (isAdminApp ? DEFAULT_ADMIN_APK_URL : DEFAULT_CLIENT_APK_URL);
      triggerExternalApkDownload(targetUrl);
      setStatusMessage('Downloading latest APK update...');
      return;
    }

    if (reloadingRef.current) return;
    reloadingRef.current = true;
    setStatusMessage('Naya update install ho raha hai...');
    try {
      const reg =
        registrationRef.current ??
        (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
          ? await navigator.serviceWorker.getRegistration()
          : undefined);
      if (reg) {
        await reg.update().catch(() => undefined);
      }
      if (reg?.waiting) {
        await updateServiceWorker(true);
        return;
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // Fallback to direct reload below
    }
    window.location.reload();
  }, [apkUpdateInfo, isAdminApp, updateServiceWorker]);

  // Initial update check on launch (GitHub Releases for APK, /api/version for Web)
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    if (isCapacitorNativeApk()) {
      void fetchLatestGitHubApkRelease(isAdminApp).then((gh) => {
        if (!gh || gh.versionCode <= APP_VERSION_CODE) return;
        setApkUpdateInfo(gh);
        setRemoteUpdateReady(true);
        setStatusMessage(
          `New update v${gh.versionName} (v${gh.versionCode}) ready — tap Update Now.`,
        );
      });
      return;
    }

    void fetchServerVersion().then((info) => {
      if (!info) return;
      if (!initialBuildIdRef.current && info.buildId) {
        initialBuildIdRef.current = info.buildId;
      }
      if (info.versionCode > APP_VERSION_CODE) {
        setRemoteUpdateReady(true);
        setStatusMessage(
          `New update v${info.version || info.versionCode} ready — tap Update Now.`,
        );
      }
    });
  }, [isAdminApp]);

  // Clean up any stale Service Worker in dev preview OR inside standalone Capacitor APKs
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    const isNativeCapWebView = isCapacitorNativeApk();

    if (import.meta.env.PROD && !isNativeCapWebView) {
      return;
    }
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => undefined);
    if (isNativeCapWebView && typeof caches !== 'undefined') {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => undefined);
    }
  }, []);

  // Automatically reload once when a new service worker takes control in production web
  useEffect(() => {
    if (
      !import.meta.env.PROD ||
      isCapacitorNativeApk() ||
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }
    const hadController = Boolean(navigator.serviceWorker.controller);
    const onControllerChange = () => {
      if (!hadController || reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  // Silent background update check on app open, resume, reconnect, and every 5 minutes
  useEffect(() => {
    if (!import.meta.env.PROD) return;

    const checkSilently = async () => {
      if (!navigator.onLine || reloadingRef.current) return;
      if (isCapacitorNativeApk()) {
        const gh = await fetchLatestGitHubApkRelease(isAdminApp);
        if (gh && gh.versionCode > APP_VERSION_CODE) {
          setApkUpdateInfo(gh);
          setRemoteUpdateReady(true);
          setStatusMessage(
            `New update v${gh.versionName} (v${gh.versionCode}) ready — tap Update Now.`,
          );
        }
        return;
      }

      const reg = registrationRef.current;
      if (reg) {
        reg.update().catch(() => undefined);
      }
      const info = await fetchServerVersion();
      if (!info) return;
      const buildChanged =
        Boolean(info.buildId) &&
        Boolean(initialBuildIdRef.current) &&
        info.buildId !== initialBuildIdRef.current;
      const versionBumped = info.versionCode > APP_VERSION_CODE;
      if (buildChanged || versionBumped) {
        if (reg) {
          await reg.update().catch(() => undefined);
        }
        setRemoteUpdateReady(true);
        setStatusMessage(
          `New update v${info.version || info.versionCode} ready — tap Update Now (reinstall ki zarurat nahi).`,
        );
      }
    };

    const intervalId = window.setInterval(() => {
      void checkSilently();
    }, CHECK_INTERVAL_MS);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkSilently();
      }
    };
    const onFocus = () => {
      void checkSilently();
    };
    const onOnline = () => {
      void checkSilently();
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isAdminApp]);

  useEffect(() => {
    if (needRefresh && !isCapacitorNativeApk()) {
      setStatusMessage('New update ready — tap Update Now (reinstall ki zarurat nahi).');
    }
  }, [needRefresh]);

  const checkForUpdate = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMessage('Internet connection is required to check for updates.');
      return;
    }
    setChecking(true);
    setStatusMessage(null);
    try {
      if (isCapacitorNativeApk()) {
        const gh = await fetchLatestGitHubApkRelease(isAdminApp);
        if (gh && gh.versionCode > APP_VERSION_CODE) {
          setApkUpdateInfo(gh);
          setRemoteUpdateReady(true);
          setStatusMessage(
            `New update v${gh.versionName} (v${gh.versionCode}) downloading...`,
          );
          triggerExternalApkDownload(gh.downloadUrl);
          return;
        }
        setStatusMessage(`App is already on the latest version (v${APP_VERSION_CODE}).`);
        return;
      }

      const reg =
        registrationRef.current ??
        (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
          ? await navigator.serviceWorker.getRegistration()
          : undefined);

      if (reg) {
        registrationRef.current = reg;
        await reg.update().catch(() => undefined);
      }

      const info = import.meta.env.PROD ? await fetchServerVersion() : null;
      const buildChanged =
        Boolean(info?.buildId) &&
        Boolean(initialBuildIdRef.current) &&
        info?.buildId !== initialBuildIdRef.current;
      const versionBumped = Boolean(info && info.versionCode > APP_VERSION_CODE);

      if (reg?.installing) {
        await new Promise<void>((resolve) => {
          const worker = reg.installing;
          if (!worker) {
            resolve();
            return;
          }
          const timer = window.setTimeout(resolve, 2500);
          const onStateChange = () => {
            if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
              window.clearTimeout(timer);
              worker.removeEventListener('statechange', onStateChange);
              resolve();
            }
          };
          worker.addEventListener('statechange', onStateChange);
        });
      }

      if (reg?.waiting || buildChanged || versionBumped) {
        await triggerCleanReload();
        return;
      }

      if (info?.buildId && !initialBuildIdRef.current) {
        initialBuildIdRef.current = info.buildId;
      }
      setStatusMessage(`App is already on the latest version (v${APP_VERSION_CODE}).`);
    } catch {
      setStatusMessage('Unable to check for updates right now. Please try again.');
    } finally {
      setChecking(false);
    }
  }, [isAdminApp, triggerCleanReload]);

  const applyUpdate = useCallback(async () => {
    await triggerCleanReload();
  }, [triggerCleanReload]);

  return {
    needRefresh: needRefresh || remoteUpdateReady,
    checking,
    statusMessage,
    apkUpdateInfo,
    checkForUpdate,
    applyUpdate,
  };
}
