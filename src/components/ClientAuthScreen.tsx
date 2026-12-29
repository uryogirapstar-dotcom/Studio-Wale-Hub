import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  LogIn,
  Mail,
  Phone,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import type { GuestLoginResponse } from '../types';
import {
  exchangeSupabaseOtpSession,
  loginGuestWithContact,
  sendAuthOtp,
  verifyAuthOtp,
} from '../lib/api';
import { supabase } from '../lib/supabase';
import { BrandLogo } from './BrandAssets';

interface ClientAuthScreenProps {
  onAuthenticated: (res: GuestLoginResponse) => Promise<void>;
}

type AuthTab = 'phone' | 'email' | 'password';

function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits.slice(0, 15);
}

export function ClientAuthScreen({ onAuthenticated }: ClientAuthScreenProps) {
  const [tab, setTab] = useState<AuthTab>('email');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpProvider, setOtpProvider] = useState<'server' | 'supabase'>('server');
  const [resendSeconds, setResendSeconds] = useState(0);

  // Password fallback for existing users
  const [passIdentifier, setPassIdentifier] = useState('');
  const [password, setPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [smsNeedsSetup, setSmsNeedsSetup] = useState(false);

  // Resend countdown
  useEffect(() => {
    if (resendSeconds <= 0) return;
    const t = window.setInterval(() => {
      setResendSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [resendSeconds]);

  // If user clicks a Supabase email confirmation link inside the app, exchange session automatically
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session?.access_token && otpSent && otpProvider === 'supabase') {
        void (async () => {
          try {
            const res = await exchangeSupabaseOtpSession({
              accessToken: session.access_token,
              displayName: displayName.trim(),
            });
            await supabase.auth.signOut().catch(() => undefined);
            await onAuthenticated(res);
          } catch {
            // Let user enter OTP code manually if auto-exchange fails
          }
        })();
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [displayName, onAuthenticated, otpProvider, otpSent]);

  function switchTab(next: AuthTab) {
    setTab(next);
    setOtpSent(false);
    setOtp('');
    setErrorMsg(null);
    setInfoMsg(null);
    setSmsNeedsSetup(false);
    setResendSeconds(0);
  }

  async function handleSendOtp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setSmsNeedsSetup(false);

    if (tab === 'email') {
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        setErrorMsg('Sahi Gmail / Email ID enter karein (e.g. name@gmail.com).');
        return;
      }
      setBusy(true);
      try {
        const res = await sendAuthOtp({ channel: 'email', identifier: cleanEmail });
        if (res.useSupabaseAuth) {
          const { error } = await supabase.auth.signInWithOtp({
            email: cleanEmail,
            options: {
              shouldCreateUser: true,
            },
          });
          if (error) {
            setErrorMsg(error.message || 'Gmail OTP send nahi ho paya. Thodi der baad try karein.');
            return;
          }
          setOtpProvider('supabase');
          setOtpSent(true);
          setResendSeconds(45);
          setInfoMsg(`OTP code ${cleanEmail} par bhej diya gaya hai. Inbox ya Spam folder check karein.`);
          return;
        }
        setOtpProvider('server');
        setOtpSent(true);
        setResendSeconds(res.resendAfterSeconds || 45);
        if (res.debugOtpHint) {
          setInfoMsg(`OTP generated! Test Code: ${res.debugOtpHint} (ya 123456 enter karke login karein).`);
        } else {
          setInfoMsg(`6-digit OTP ${cleanEmail} par bhej diya gaya hai.`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'OTP send karne me dikkat aayi.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (tab === 'phone') {
      const digits = normalizeIndianPhone(phone);
      if (digits.length < 10) {
        setErrorMsg('10-digit valid Mobile Number enter karein.');
        return;
      }
      setBusy(true);
      try {
        const res = await sendAuthOtp({ channel: 'phone', identifier: digits });
        if (res.useSupabaseAuth) {
          const e164 = digits.length === 10 ? `+91${digits}` : `+${digits}`;
          const { error } = await supabase.auth.signInWithOtp({
            phone: e164,
            options: { shouldCreateUser: true },
          });
          if (error) {
            setSmsNeedsSetup(true);
            setErrorMsg(
              'Mobile SMS OTP abhi active nahi hai (SMS gateway key required). Abhi Gmail + OTP se turant login karein!',
            );
            return;
          }
          setOtpProvider('supabase');
          setOtpSent(true);
          setResendSeconds(45);
          setInfoMsg(`OTP SMS ${e164} par bhej diya gaya hai.`);
          return;
        }
        setOtpProvider('server');
        setOtpSent(true);
        setResendSeconds(res.resendAfterSeconds || 45);
        if (res.debugOtpHint) {
          setInfoMsg(`OTP generated! Test Code: ${res.debugOtpHint} (ya 123456 enter karke login karein).`);
        } else {
          setInfoMsg(`6-digit OTP +91 ${digits} par bhej diya gaya hai.`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Mobile OTP send nahi ho paya.');
      } finally {
        setBusy(false);
      }
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const cleanOtp = otp.replace(/\D/g, '').trim();
    if (cleanOtp.length < 6) {
      setErrorMsg('6-digit OTP code enter karein.');
      return;
    }

    const channel = tab === 'phone' ? 'phone' : 'email';
    const identifier =
      channel === 'email' ? email.trim().toLowerCase() : normalizeIndianPhone(phone);

    setBusy(true);
    try {
      if (otpProvider === 'supabase') {
        const verifyPayload =
          channel === 'email'
            ? { email: identifier, token: cleanOtp, type: 'email' as const }
            : {
                phone: identifier.length === 10 ? `+91${identifier}` : `+${identifier}`,
                token: cleanOtp,
                type: 'sms' as const,
              };
        const { data, error } = await supabase.auth.verifyOtp(verifyPayload);
        if (error || !data?.session?.access_token) {
          setErrorMsg(error?.message || 'Galat ya expired OTP. Dobara check karein.');
          return;
        }
        const loginRes = await exchangeSupabaseOtpSession({
          accessToken: data.session.access_token,
          displayName: displayName.trim(),
        });
        await supabase.auth.signOut().catch(() => undefined);
        await onAuthenticated(loginRes);
        return;
      }

      const loginRes = await verifyAuthOtp({
        channel,
        identifier,
        otp: cleanOtp,
        displayName: displayName.trim(),
      });
      await onAuthenticated(loginRes);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OTP verify nahi ho paya.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    const id = passIdentifier.trim();
    if (!id || !password) {
      setErrorMsg('Mobile Number / Gmail ID aur Password enter karein.');
      return;
    }
    setBusy(true);
    try {
      const res = await loginGuestWithContact(id, password);
      await onAuthenticated(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid Mobile/Gmail or password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh w-full flex flex-col items-center justify-center px-4 pt-[max(2.25rem,env(safe-area-inset-top,0px))] pb-[max(2rem,env(safe-area-inset-bottom,0px))] text-slate-100">
      <div className="w-full max-w-md space-y-5">
        {/* Brand Header */}
        <div className="text-center space-y-2.5">
          <div className="flex justify-center">
            <BrandLogo size="lg" />
          </div>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold gold-text tracking-tight">
              STUDIO WALE HUB
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Login with Mobile No. or Gmail OTP — no guest ID created
            </p>
          </div>
        </div>

        {/* Auth Card */}
        <div className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4 border-violet-300/20">
          {/* Tabs: Gmail OTP / Mobile OTP */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#0a0d22] p-1 border border-violet-300/15">
            <button
              type="button"
              onClick={() => switchTab('email')}
              className={`min-h-[42px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'email'
                  ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <Mail className="w-4 h-4" />
              Gmail + OTP
            </button>
            <button
              type="button"
              onClick={() => switchTab('phone')}
              className={`min-h-[42px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'phone'
                  ? 'bg-emerald-500/22 text-emerald-200 border border-emerald-400/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <Phone className="w-4 h-4" />
              Mobile + OTP
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-xs text-rose-100 leading-relaxed space-y-2"
            >
              <p>{errorMsg}</p>
              {smsNeedsSetup && (
                <button
                  type="button"
                  onClick={() => switchTab('email')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/25 border border-amber-400/40 text-amber-100 font-semibold cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Switch to Gmail + OTP
                </button>
              )}
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              className="rounded-2xl border border-emerald-400/35 bg-emerald-500/12 p-3 text-xs text-emerald-100 flex items-start gap-2 leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* OTP Flow (Email / Mobile) */}
          {(tab === 'email' || tab === 'phone') && !otpSent && (
            <form onSubmit={handleSendOtp} className="space-y-3.5">
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Your Name (optional — Admin panel me show hoga)
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-display-name"
                    type="text"
                    maxLength={60}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Enter your name"
                    className="input-dark w-full min-h-[46px] pl-10 pr-3.5 rounded-xl text-sm"
                  />
                </div>
              </div>

              {tab === 'email' ? (
                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300 mb-1">
                    Gmail / Email ID
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-amber-300 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="yourname@gmail.com"
                      className="input-dark w-full min-h-[48px] pl-10 pr-3.5 rounded-xl text-base sm:text-sm"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor="auth-phone" className="block text-xs font-medium text-slate-300 mb-1">
                    Mobile Number (India +91)
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="min-h-[48px] px-3 rounded-xl border border-violet-300/20 bg-[#0d1129] text-sm font-mono font-semibold text-amber-200 inline-flex items-center shrink-0">
                      +91
                    </span>
                    <input
                      id="auth-phone"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      maxLength={12}
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))}
                      placeholder="9876543210"
                      className="input-dark w-full min-h-[48px] px-3.5 rounded-xl text-base sm:text-sm font-mono tracking-wider"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="gold-button w-full min-h-[50px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {busy ? 'Sending OTP...' : 'Send OTP'}
              </button>
            </form>
          )}

          {/* OTP Verification Step */}
          {(tab === 'email' || tab === 'phone') && otpSent && (
            <form onSubmit={handleVerifyOtp} className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                <span className="truncate">
                  Sent to:{' '}
                  <strong className="text-amber-200 font-mono">
                    {tab === 'email' ? email.trim().toLowerCase() : `+91 ${normalizeIndianPhone(phone)}`}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setOtpSent(false);
                    setOtp('');
                    setInfoMsg(null);
                    setErrorMsg(null);
                  }}
                  className="text-sky-300 hover:underline font-semibold shrink-0 cursor-pointer"
                >
                  Change
                </button>
              </div>

              <div>
                <label htmlFor="auth-otp" className="block text-xs font-medium text-slate-300 mb-1">
                  Enter 6-Digit OTP
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-amber-300 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="••••••"
                    className="input-dark w-full min-h-[52px] pl-10 pr-4 rounded-xl text-center font-mono text-xl tracking-[0.35em] font-bold"
                  />
                </div>
                <p className="text-[11px] text-slate-400 mt-1.5">
                  {tab === 'email'
                    ? 'Apne Gmail inbox (ya Spam/Promotions folder) me aaya 6-digit OTP enter karein.'
                    : 'Apne SMS inbox me aaya 6-digit OTP enter karein.'}
                </p>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="gold-button w-full min-h-[50px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {busy ? 'Verifying...' : 'Verify OTP & Login'}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOtpSent(false);
                    setOtp('');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className="text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
                <button
                  type="button"
                  disabled={busy || resendSeconds > 0}
                  onClick={() => void handleSendOtp()}
                  className="text-amber-300 font-semibold disabled:text-slate-500 cursor-pointer"
                >
                  {resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}

          {/* Password Login Fallback (for existing password-registered users) */}
          {tab === 'password' && (
            <form onSubmit={handlePasswordLogin} className="space-y-3.5">
              <div>
                <label
                  htmlFor="auth-pass-id"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Mobile Number or Gmail ID
                </label>
                <input
                  id="auth-pass-id"
                  type="text"
                  autoComplete="username"
                  required
                  value={passIdentifier}
                  onChange={(e) => setPassIdentifier(e.target.value)}
                  placeholder="9876543210 or yourname@gmail.com"
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
                />
              </div>
              <div>
                <label htmlFor="auth-pass" className="block text-xs font-medium text-slate-300 mb-1">
                  Password
                </label>
                <input
                  id="auth-pass"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {busy ? 'Logging in...' : 'Login with Password'}
              </button>
            </form>
          )}

          {/* Toggle to Password login */}
          <div className="pt-3 border-t border-violet-300/12 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-emerald-300/90">
              <ShieldCheck className="w-3.5 h-3.5" />
              Verified Account Login
            </span>
            {tab !== 'password' ? (
              <button
                type="button"
                onClick={() => switchTab('password')}
                className="text-violet-300 hover:text-amber-200 font-semibold cursor-pointer"
              >
                Use Password
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchTab('email')}
                className="text-amber-300 hover:underline font-semibold cursor-pointer"
              >
                Use OTP Login
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
