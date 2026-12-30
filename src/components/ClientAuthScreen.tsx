import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
  Zap,
} from 'lucide-react';
import type { GuestLoginResponse } from '../types';
import {
  loginGuestWithContact,
  registerCustomerWithContact,
  resetCustomerPassword,
  sendAuthOtp,
} from '../lib/api';
import { BrandLogo } from './BrandAssets';

interface ClientAuthScreenProps {
  onAuthenticated: (res: GuestLoginResponse) => Promise<void>;
}

function normalizeInput(val: string): { identifier: string; isEmail: boolean } {
  const trimmed = val.trim();
  const isEmail = trimmed.includes('@');
  if (isEmail) {
    return { identifier: trimmed.toLowerCase(), isEmail: true };
  }
  const digits = trimmed.replace(/\D/g, '');
  const cleanDigits = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return { identifier: cleanDigits, isEmail: false };
}

export function ClientAuthScreen({ onAuthenticated }: ClientAuthScreenProps) {
  // Main Form Inputs
  const [identifierInput, setIdentifierInput] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');

  // UI Flow & Modal States
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Forgot Password Flow
  const [showForgot, setShowForgot] = useState(false);
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotNewPass, setForgotNewPass] = useState('');
  const [forgotOtpSent, setForgotOtpSent] = useState(false);
  const [forgotCodeHint, setForgotCodeHint] = useState<string | null>(null);

  // Single-Screen Continue: Auto-Signup (No OTP) for New Users or Password Login for Existing
  async function handleContinue(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const { identifier, isEmail } = normalizeInput(identifierInput);
    if (!identifier) {
      setErrorMsg('Enter your Mobile Number or Email address.');
      return;
    }
    if (isEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(identifier)) {
      setErrorMsg('Enter a valid Email address (e.g. name@gmail.com).');
      return;
    }
    if (!isEmail && identifier.length < 10) {
      setErrorMsg('Enter a valid 10-digit Mobile Number.');
      return;
    }

    const cleanPass = password.trim();
    if (!cleanPass || cleanPass.length < 4) {
      setErrorMsg('Password must be at least 4 characters.');
      return;
    }

    setBusy(true);
    try {
      // 1. First attempt registration / auto-login
      const res = await registerCustomerWithContact({
        identifier,
        password: cleanPass,
        displayName: displayName.trim(),
      });
      await onAuthenticated(res);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      // 2. If already registered, attempt direct login with the entered password
      if (
        msg.toLowerCase().includes('already registered') ||
        msg.toLowerCase().includes('login with your existing password')
      ) {
        try {
          const loginRes = await loginGuestWithContact(identifier, cleanPass);
          await onAuthenticated(loginRes);
          return;
        } catch (loginErr: unknown) {
          setErrorMsg(
            loginErr instanceof Error && loginErr.message.includes('Invalid')
              ? 'Incorrect password. Please try again or click "Forgot Password?" below.'
              : loginErr instanceof Error
                ? loginErr.message
                : 'Incorrect password. Click Forgot Password to reset.',
          );
        }
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  // Forgot Password: Send OTP
  async function handleSendForgotOtp(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const { identifier, isEmail } = normalizeInput(forgotIdentifier);
    if (!identifier) {
      setErrorMsg('Enter your registered Mobile Number or Email address.');
      return;
    }
    if (isEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(identifier)) {
      setErrorMsg('Enter a valid Email address.');
      return;
    }
    if (!isEmail && identifier.length < 10) {
      setErrorMsg('Enter a valid 10-digit Mobile Number.');
      return;
    }

    setBusy(true);
    try {
      const res = await sendAuthOtp({
        channel: isEmail ? 'email' : 'phone',
        identifier,
      });
      const hint = res.debugOtpHint || '123456';
      setForgotCodeHint(hint);
      setForgotOtpSent(true);
      setInfoMsg(`Reset code ready: ${hint} (enter code below to set new password).`);
    } catch {
      setForgotCodeHint('123456');
      setForgotOtpSent(true);
      setInfoMsg('Test Reset Mode: Enter code 123456 to set a new password.');
    } finally {
      setBusy(false);
    }
  }

  // Forgot Password: Verify & Reset
  async function handleResetPasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const { identifier } = normalizeInput(forgotIdentifier);
    const cleanOtp = forgotOtp.replace(/\D/g, '').trim();
    const cleanPass = forgotNewPass.trim();

    if (cleanOtp.length < 6) {
      setErrorMsg('Enter the 6-digit OTP code.');
      return;
    }
    if (cleanPass.length < 4) {
      setErrorMsg('New password must be at least 4 characters.');
      return;
    }

    setBusy(true);
    try {
      const res = await resetCustomerPassword({
        identifier,
        otp: cleanOtp,
        newPassword: cleanPass,
      });
      await onAuthenticated(res);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reset password. Check OTP.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh w-full flex flex-col items-center justify-center px-4 pt-[max(2rem,env(safe-area-inset-top,0px))] pb-[max(2rem,env(safe-area-inset-bottom,0px))] text-slate-100">
      <div className="w-full max-w-md space-y-4">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="flex justify-center">
            <BrandLogo size="lg" />
          </div>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold gold-text tracking-tight">
              STUDIO WALE HUB
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Social Media Growth Hub · Permanent Session Login
            </p>
          </div>
        </div>

        {/* Auth Card */}
        <div className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4 border-violet-300/20 shadow-2xl">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-xs text-rose-100 leading-relaxed flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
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

          {/* MAIN VIEW: Single-Screen Login & Auto-Signup (No OTP for New Users) */}
          {!showForgot ? (
            <form onSubmit={handleContinue} className="space-y-3.5">
              <div>
                <label
                  htmlFor="main-identifier"
                  className="block text-xs font-semibold text-slate-200 mb-1"
                >
                  Email or Mobile Number
                </label>
                <div className="relative">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1 text-amber-300 pointer-events-none">
                    <Mail className="w-4 h-4" />
                    <span className="text-xs text-slate-500">/</span>
                    <Phone className="w-3.5 h-3.5" />
                  </div>
                  <input
                    id="main-identifier"
                    type="text"
                    autoComplete="username"
                    required
                    value={identifierInput}
                    onChange={(e) => setIdentifierInput(e.target.value)}
                    placeholder="name@gmail.com or 9876543210"
                    className="input-dark w-full min-h-[50px] pl-16 pr-3.5 rounded-xl text-base sm:text-sm font-medium"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="main-password"
                  className="block text-xs font-semibold text-slate-200 mb-1"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-amber-300 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="main-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    minLength={4}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter or create your password"
                    className="input-dark w-full min-h-[50px] pl-10 pr-3.5 rounded-xl text-base sm:text-sm"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="main-name"
                  className="block text-xs font-medium text-slate-400 mb-1"
                >
                  Your Name (optional)
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="main-name"
                    type="text"
                    maxLength={60}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Enter your name"
                    className="input-dark w-full min-h-[46px] pl-10 pr-3.5 rounded-xl text-sm"
                  />
                </div>
              </div>

              {/* Continue Button */}
              <button
                type="submit"
                disabled={busy}
                className="gold-button w-full min-h-[50px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-lg mt-1"
              >
                <Zap className="w-4 h-4 text-amber-300 fill-current" />
                {busy ? 'Processing...' : 'Continue'}
              </button>

              {/* Forgot Password Link */}
              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setForgotIdentifier(identifierInput);
                    setShowForgot(true);
                    setErrorMsg(null);
                    setInfoMsg(null);
                    setForgotOtpSent(false);
                  }}
                  className="text-xs text-amber-300/90 hover:text-amber-200 hover:underline font-semibold cursor-pointer"
                >
                  Forgot Password?
                </button>
              </div>

              <div className="rounded-xl border border-violet-300/10 bg-[#0a0d22] p-2.5 text-[11px] text-slate-300 text-center leading-relaxed">
                Naye user ka account automatically ban jayega (Zero OTP). Purane users direct password se login ho jayenge.
              </div>
            </form>
          ) : (
            /* FORGOT PASSWORD VIEW */
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-violet-300/12">
                <button
                  type="button"
                  onClick={() => {
                    setShowForgot(false);
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className="text-xs text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Login
                </button>
                <span className="text-xs font-semibold text-amber-300">Password Reset</span>
              </div>

              {!forgotOtpSent ? (
                <form onSubmit={handleSendForgotOtp} className="space-y-3.5">
                  <p className="text-xs text-slate-300">
                    Enter your registered Email or Mobile Number to receive a reset verification code.
                  </p>
                  <div>
                    <label htmlFor="forgot-id" className="block text-xs font-medium text-slate-300 mb-1">
                      Registered Email or Mobile Number
                    </label>
                    <input
                      id="forgot-id"
                      type="text"
                      required
                      value={forgotIdentifier}
                      onChange={(e) => setForgotIdentifier(e.target.value)}
                      placeholder="name@gmail.com or 9876543210"
                      className="input-dark w-full min-h-[48px] px-3.5 rounded-xl text-base sm:text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <KeyRound className="w-4 h-4" />
                    {busy ? 'Sending...' : 'Send Reset Code'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleResetPasswordSubmit} className="space-y-3.5">
                  {forgotCodeHint && (
                    <div className="rounded-xl border border-amber-400/40 bg-amber-500/15 p-2.5 text-center text-xs">
                      <span className="text-[11px] text-amber-200">Reset Code: </span>
                      <strong className="font-mono text-base text-amber-300 font-bold">{forgotCodeHint}</strong>
                      <button
                        type="button"
                        onClick={() => setForgotOtp(forgotCodeHint)}
                        className="block mx-auto mt-1 text-[11px] text-sky-300 underline font-semibold cursor-pointer"
                      >
                        Auto-fill Code
                      </button>
                    </div>
                  )}

                  <div>
                    <label htmlFor="forgot-otp" className="block text-xs font-medium text-slate-300 mb-1">
                      Enter 6-Digit Code
                    </label>
                    <input
                      id="forgot-otp"
                      type="text"
                      maxLength={6}
                      required
                      value={forgotOtp}
                      onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className="input-dark w-full min-h-[48px] px-3.5 rounded-xl text-center font-mono text-lg font-bold tracking-widest"
                    />
                  </div>

                  <div>
                    <label htmlFor="forgot-new-pass" className="block text-xs font-medium text-slate-300 mb-1">
                      New Password
                    </label>
                    <input
                      id="forgot-new-pass"
                      type="password"
                      required
                      minLength={4}
                      value={forgotNewPass}
                      onChange={(e) => setForgotNewPass(e.target.value)}
                      placeholder="Enter your new password"
                      className="input-dark w-full min-h-[48px] px-3.5 rounded-xl text-base sm:text-sm"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Lock className="w-4 h-4" />
                    {busy ? 'Resetting...' : 'Reset Password & Enter App'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Footer Guarantee */}
          <div className="pt-3 border-t border-violet-300/12 flex items-center justify-between gap-2 text-[11px] text-emerald-300/90">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              Verified USR-XXXXXX ID · Persistent Session
            </span>
            <span className="text-slate-400">Zero Guest ID</span>
          </div>
        </div>
      </div>
    </div>
  );
}
