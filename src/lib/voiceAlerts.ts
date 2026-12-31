export type VoiceAlertLang = 'hi-IN' | 'en-IN';

export interface VoiceAlertPrefs {
  enabled: boolean;
  language: VoiceAlertLang;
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
}

function playSoundboxChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function speakPaymentAlert(
  amount: number,
  options?: { status?: string; language?: VoiceAlertLang; force?: boolean },
): boolean {
  if (typeof window === 'undefined') return false;
  const prefs = loadVoiceAlertPrefs();
  if (!options?.force && !prefs.enabled) return false;

  const lang = options?.language || prefs.language;
  playSoundboxChime();

  if (!('speechSynthesis' in window)) return false;

  try {
    const synth = window.speechSynthesis;
    const text = buildPaymentSpeechText(amount, lang, options?.status);
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = 0.96;
    utter.pitch = 1.02;
    utter.volume = 1;

    const voice = pickPreferredVoice(synth, lang);
    if (voice) utter.voice = voice;

    // Slight delay so the 2-tone chime finishes cleanly before speaking
    window.setTimeout(() => {
      try {
        synth.cancel();
        synth.speak(utter);
      } catch {
        // Ignore speech synthesis errors on restricted WebViews
      }
    }, 320);
    return true;
  } catch {
    return false;
  }
}

export function speakTestVoiceAlert(language?: VoiceAlertLang): boolean {
  return speakPaymentAlert(100, {
    status: 'approved',
    language: language || loadVoiceAlertPrefs().language,
    force: true,
  });
}
