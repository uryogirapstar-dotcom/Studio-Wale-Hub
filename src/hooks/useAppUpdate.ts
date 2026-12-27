import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

async function fetchServerBuildId(): Promise<string | null> {
  try {
    const res = await fetch(`/api/version?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { buildId?: unknown };
    return typeof data.buildId === 'string' && data.buildId.length > 0 ? data.buildId : null;
  } catch {
    return null;
  }
}

export function useAppUpdate() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const initialBuildIdRef = useRef<string | null>(null);
  const reloadingRef = useRef(false);
  const [checking, setChecking] = useState(false);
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
      const reg = registrationRef.current;
      if (reg?.waiting) {
        await updateServiceWorker(true);
        return;
      }
    } catch {
      // Fallback to direct reload below
    }
    window.location.reload();
  }, [updateServiceWorker]);

  // Capture initial production build fingerprint once on boot
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    fetchServerBuildId().then((id) => {
      if (id && !initialBuildIdRef.current) {
        initialBuildIdRef.current = id;
      }
    });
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
      if (initialBuildIdRef.current) {
        const latestBuildId = await fetchServerBuildId();
        if (latestBuildId && latestBuildId !== initialBuildIdRef.current) {
          if (reg) {
            await reg.update().catch(() => undefined);
          }
          setStatusMessage('New update ready — tap Update Now (reinstall ki zarurat nahi).');
        }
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

      const latestBuildId = import.meta.env.PROD ? await fetchServerBuildId() : null;
      const buildChanged =
        Boolean(latestBuildId) &&
        Boolean(initialBuildIdRef.current) &&
        latestBuildId !== initialBuildIdRef.current;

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

      if (reg?.waiting || buildChanged) {
        await triggerCleanReload();
        return;
      }

      if (latestBuildId && !initialBuildIdRef.current) {
        initialBuildIdRef.current = latestBuildId;
      }
      setStatusMessage('App is already on the latest version.');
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
    needRefresh,
    checking,
    statusMessage,
    checkForUpdate,
    applyUpdate,
  };
}
