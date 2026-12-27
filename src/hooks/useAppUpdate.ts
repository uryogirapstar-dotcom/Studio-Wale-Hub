import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

const CHECK_INTERVAL_MS = 30 * 60 * 1000;

export function useAppUpdate() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const [checking, setChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      registrationRef.current = registration ?? null;
    },
  });

  useEffect(() => {
    const checkSilently = () => {
      if (navigator.onLine && registrationRef.current) {
        registrationRef.current.update().catch(() => undefined);
      }
    };

    const intervalId = window.setInterval(checkSilently, CHECK_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkSilently();
      }
    };

    window.addEventListener('focus', checkSilently);
    window.addEventListener('online', checkSilently);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', checkSilently);
      window.removeEventListener('online', checkSilently);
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
      if (!reg) {
        setStatusMessage('You are already on the latest version.');
        return;
      }
      registrationRef.current = reg;
      await reg.update();
      // Give the browser a moment to detect an installing/waiting worker
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      if (reg.waiting || reg.installing) {
        setStatusMessage('New update downloaded — tap Update Now.');
      } else {
        setStatusMessage('App is up to date.');
      }
    } catch {
      setStatusMessage('Unable to check for updates right now. Please try again.');
    } finally {
      setChecking(false);
    }
  }, []);

  const applyUpdate = useCallback(async () => {
    setStatusMessage('Updating app...');
    await updateServiceWorker(true);
  }, [updateServiceWorker]);

  return {
    needRefresh,
    checking,
    statusMessage,
    checkForUpdate,
    applyUpdate,
  };
}
