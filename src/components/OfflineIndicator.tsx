import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => setIsOffline(false);

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  if (!isOffline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-16 z-20 bg-amber-500/18 border-b border-amber-400/35 backdrop-blur-md px-4 py-2 text-center"
    >
      <p className="inline-flex items-center gap-2 text-xs font-semibold text-amber-100">
        <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
        You are offline. Browse features freely — internet is needed only for payments &amp; orders.
      </p>
    </div>
  );
}
