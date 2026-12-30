import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { APP_VERSION_CODE } from '../lib/appSettings';
import { resolveApiUrl } from '../lib/api';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

interface ServerVersionInfo {
  buildId: string;
  version: string;
  versionCode: number;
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

export function useAppUpdate() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const initialBuildIdRef = useRef<string | null>(null);
  const reloadingRef = useRef(false);
  const [checking, setChecking] = useState(false);
  const [remoteUpdateReady, setRemoteUpdateReady] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      registrationRef.current = registration ?? null;
      if (import.meta.env.PROD && registration) {
        registration.update().catch(() => undefined);
      }
    },
  });

  const triggerCleanReload = useCallback(async () => {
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
  }, [updateServiceWorker]);

  // Capture initial production build fingerprint and check if newer versionCode is already live
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    fetchServerVersion().then((info) => {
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
  }, []);

  // Clean up any stale Service Worker in dev preview OR inside standalone Capacitor APKs
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    const isNativeCapWebView =
      typeof window !== 'undefined' &&
      (window.location?.protocol === 'capacitor:' ||
        window.location?.protocol === 'file:' ||
        ((window.location?.hostname === 'localhost' || window.location?.hostname === '127.0.0.1') &&
          window.location?.port === '') ||
        Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()));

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

  // Automatically reload once when a new service worker takes control in production
  useEffect(() => {
    if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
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
  }, []);

  useEffect(() => {
    if (needRefresh) {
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

      // Give an installing service worker a moment to finish downloading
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
  }, [triggerCleanReload]);

  const applyUpdate = useCallback(async () => {
    await triggerCleanReload();
  }, [triggerCleanReload]);

  return {
    needRefresh: needRefresh || remoteUpdateReady,
    checking,
    statusMessage,
    checkForUpdate,
    applyUpdate,
  };
}
