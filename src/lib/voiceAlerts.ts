import { Capacitor } from '@capacitor/core';

export type VoiceAlertLang = 'hi-IN' | 'en-IN';

export interface VoiceAlertPrefs {
  enabled: boolean;
  language: VoiceAlertLang;
}

export interface VoiceSpeakResult {
  ok: boolean;
  error?: string;
}

const VOICE_PREFS_KEY = 'swh_admin_voice_alert_v1';

const DEFAULT_PREFS: VoiceAlertPrefs = {
  enabled: true,
  language: 'hi-IN',
};

export function loadVoiceAlertPrefs(): VoiceAlertPrefs {
  try {
    const raw = window.localStorage.getItem(VOICE_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<VoiceAlertPrefs>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      language: parsed.language === 'en-IN' ? 'en-IN' : 'hi-IN',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveVoiceAlertPrefs(prefs: VoiceAlertPrefs): void {
  try {
    window.localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
  try {
    const plugin = getNativeTtsPlugin();
    if (plugin?.setVoicePrefs) {
      void plugin.setVoicePrefs({ enabled: prefs.enabled, lang: prefs.language }).catch(() => undefined);
    }
  } catch {
    // Ignore native bridge sync errors
  }
}

function getNativeTtsPlugin(): {
  speak?: (opts: { text: string; lang: string }) => Promise<{ ok?: boolean; reason?: string }>;
  setVoicePrefs?: (opts: { enabled: boolean; lang: string }) => Promise<void>;
} | null {
  try {
    if (!Capacitor.isNativePlatform()) return null;
    const plugins = (Capacitor as unknown as { Plugins?: Record<string, any> }).Plugins;
    return plugins?.SwhOrderMonitor || null;
  } catch {
    return null;
  }
}

function playSoundboxChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const tones = [
      { freq: 659.25, start: 0, dur: 0.14 }, // E5
      { freq: 880.0, start: 0.14, dur: 0.22 }, // A5
    ];

    for (const tone of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(tone.freq, now + tone.start);
      gain.gain.setValueAtTime(0.001, now + tone.start);
      gain.gain.exponentialRampToValueAtTime(0.18, now + tone.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + tone.start + tone.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + tone.start);
      osc.stop(now + tone.start + tone.dur + 0.02);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 600);
  } catch {
    // Ignore Web Audio failures
  }
}

function formatSpokenAmount(amount: number): string {
  const rounded = Math.round((Number(amount) || 0) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

function buildPaymentSpeechText(amount: number, lang: VoiceAlertLang, status?: string): string {
  const amtText = formatSpokenAmount(amount);
  const isPending = String(status || '').toLowerCase() === 'pending';
  if (lang === 'en-IN') {
    return isPending
      ? `New payment request of ${amtText} rupees received on Studio Wale Hub.`
      : `Received ${amtText} rupees on Studio Wale Hub.`;
  }
  return isPending
    ? `Studio Wale Hub par ${amtText} rupaye ki nayi payment aayi hai.`
    : `Studio Wale Hub par ${amtText} rupaye prapt hue.`;
}

function pickPreferredVoice(synth: SpeechSynthesis, lang: VoiceAlertLang): SpeechSynthesisVoice | null {
  const voices = synth.getVoices();
  if (!voices.length) return null;
  const exact = voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase());
  if (exact) return exact;
  const prefix = lang.split('-')[0].toLowerCase();
  const byPrefix = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
  if (byPrefix) return byPrefix;
  const indianEnglish = voices.find((v) => v.lang.toLowerCase() === 'en-in');
  return indianEnglish || null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function isSpeechSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Capacitor.isNativePlatform() || 'speechSynthesis' in window;
}

function speakViaWebSpeech(text: string, lang: VoiceAlertLang): VoiceSpeakResult {
  if (!('speechSynthesis' in window)) {
    return {
      ok: false,
      error: 'Voice playback is not supported on this device browser.',
    };
  }

  try {
    const synth = window.speechSynthesis;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = 0.96;
    utter.pitch = 1.02;
    utter.volume = 1;

    const voice = pickPreferredVoice(synth, lang);
    if (voice) utter.voice = voice;

    synth.cancel();
    synth.speak(utter);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Voice playback failed on this device browser.',
    };
  }
}

export async function speakPaymentAlertAsync(
  amount: number,
  options?: { status?: string; language?: VoiceAlertLang; force?: boolean },
): Promise<VoiceSpeakResult> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Window unavailable.' };
  }
  const prefs = loadVoiceAlertPrefs();
  if (!options?.force && !prefs.enabled) {
    return { ok: false };
  }

  const lang = options?.language || prefs.language;
  const text = buildPaymentSpeechText(amount, lang, options?.status);

  playSoundboxChime();
  await delay(320);

  // 1. Native Android APK Text-To-Speech (bypasses Android WebView speechSynthesis limitation)
  if (Capacitor.isNativePlatform()) {
    const nativePlugin = getNativeTtsPlugin();
    if (nativePlugin?.speak) {
      try {
        const res = await nativePlugin.speak({ text, lang });
        if (res?.ok) {
          return { ok: true };
        }
        const webFallback = speakViaWebSpeech(text, lang);
        if (webFallback.ok) return webFallback;
        return {
          ok: false,
          error:
            res?.reason ||
            'Phone Settings me Google Speech Services (Text-to-Speech) check karein.',
        };
      } catch (err) {
        const message = String((err as Error)?.message || err || '');
        const webFallback = speakViaWebSpeech(text, lang);
        if (webFallback.ok) return webFallback;
        if (/not implemented|unimplemented/i.test(message)) {
          return {
            ok: false,
            error:
              'Naya SW Admin APK (v1.0.6) install karein — native Android voice engine usme joda gaya hai.',
          };
        }
        return {
          ok: false,
          error:
            message || 'Phone Settings me Google Speech Services (Text-to-Speech) check karein.',
        };
      }
    }
    const webFallback = speakViaWebSpeech(text, lang);
    if (webFallback.ok) return webFallback;
    return {
      ok: false,
      error:
        'Naya SW Admin APK (v1.0.6) install karein — native Android voice engine usme joda gaya hai.',
    };
  }

  // 2. Normal web browser / PWA Web Speech API
  return speakViaWebSpeech(text, lang);
}

export function speakPaymentAlert(
  amount: number,
  options?: { status?: string; language?: VoiceAlertLang; force?: boolean },
): boolean {
  if (typeof window === 'undefined') return false;
  const prefs = loadVoiceAlertPrefs();
  if (!options?.force && !prefs.enabled) return false;
  void speakPaymentAlertAsync(amount, options);
  return isSpeechSupported();
}

export async function speakOrderAlertAsync(
  amount: number,
  options?: { language?: VoiceAlertLang; force?: boolean },
): Promise<VoiceSpeakResult> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Window unavailable.' };
  }
  const prefs = loadVoiceAlertPrefs();
  if (!options?.force && !prefs.enabled) {
    return { ok: false };
  }

  const lang = options?.language || prefs.language;
  const amtText = formatSpokenAmount(amount);
  const text =
    lang === 'en-IN'
      ? `New order of ${amtText} rupees received on Studio Wale Hub.`
      : `Studio Wale Hub par ${amtText} rupaye ka naya order aaya hai.`;

  playSoundboxChime();
  await delay(320);

  if (Capacitor.isNativePlatform()) {
    const nativePlugin = getNativeTtsPlugin();
    if (nativePlugin?.speak) {
      try {
        const res = await nativePlugin.speak({ text, lang });
        if (res?.ok) return { ok: true };
      } catch {
        // Fallback to web speech below
      }
    }
  }
  return speakViaWebSpeech(text, lang);
}

export function speakOrderAlert(
  amount: number,
  options?: { language?: VoiceAlertLang; force?: boolean },
): boolean {
  if (typeof window === 'undefined') return false;
  const prefs = loadVoiceAlertPrefs();
  if (!options?.force && !prefs.enabled) return false;
  void speakOrderAlertAsync(amount, options);
  return isSpeechSupported();
}

export async function speakTestVoiceAlertAsync(
  language?: VoiceAlertLang,
): Promise<VoiceSpeakResult> {
  return speakPaymentAlertAsync(100, {
    status: 'approved',
    language: language || loadVoiceAlertPrefs().language,
    force: true,
  });
}

export function speakTestVoiceAlert(language?: VoiceAlertLang): boolean {
  return speakPaymentAlert(100, {
    status: 'approved',
    language: language || loadVoiceAlertPrefs().language,
    force: true,
  });
}
