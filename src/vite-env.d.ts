/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare const __APP_BUILD_MODE__: 'client' | 'admin' | 'all';

interface ImportMetaEnv {
  readonly VITE_APP_MODE?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_FCM_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
