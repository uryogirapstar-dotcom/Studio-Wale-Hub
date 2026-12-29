import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { AdminStatusResponse } from '../types';
import { ADMIN_OWNER_EMAIL } from '../lib/supabase';
import { PWAInstallCard } from './PWAInstallButton';

interface AdminAuthScreenProps {
  standalone?: boolean;
  hideClientSwitch?: boolean;
  onBack: () => void;
  status: AdminStatusResponse | null;
  hasBackendSession: boolean;
  hasSupabaseSession?: boolean;
  isPasswordRecovery?: boolean;
  authError: string | null;
  authNotice?: string | null;
  unconfirmedEmail?: string | null;
  authBusy: boolean;
  onClearMessages: () => void;
  onResetAllSessions: () => Promise<void>;
  onSupabaseSignIn: (email: string, password: string) => Promise<boolean>;
  onSupabaseSignUp: (
    email: string,
    password: string,
    confirmPassword: string,
  ) => Promise<'signed_in' | 'confirm' | 'exists' | 'error'>;
  onSupabaseResendConfirmation?: (email: string) => Promise<boolean>;
  onSupabaseForgotPassword: (email: string) => Promise<boolean>;
  onSupabaseUpdatePassword: (newPassword: string, confirmPassword: string) => Promise<boolean>;
  onCancelRecovery?: () => void;
}

type AuthMode = 'signin' | 'setup' | 'forgot' | 'recovery';

export function AdminAuthScreen({
  standalone,
  hideClientSwitch = false,
  onBack,
  status,
  hasBackendSession,
  hasSupabaseSession = false,
  isPasswordRecovery = false,
  authError,
  authNotice,
  unconfirmedEmail,
  authBusy,
  onClearMessages,
  onResetAllSessions,
  onSupabaseSignIn,
  onSupabaseSignUp,
  onSupabaseResendConfirmation,
  onSupabaseForgotPassword,
  onSupabaseUpdatePassword,
  onCancelRecovery,
}: AdminAuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(isPasswordRecovery ? 'recovery' : 'signin');
  const [email, setEmail] = useState(ADMIN_OWNER_EMAIL);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  useEffect(() => {
    if (isPasswordRecovery) {
      setMode('recovery');
    }
  }, [isPasswordRecovery]);

  function switchMode(next: AuthMode) {
    onClearMessages();
    setPassword('');
    setConfirmPassword('');
    setMode(next);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onClearMessages();
    if (mode === 'forgot') {
      await onSupabaseForgotPassword(email.trim());
      return;
    }
    if (mode === 'recovery') {
      const ok = await onSupabaseUpdatePassword(password, confirmPassword);
      if (ok) {
        setPassword('');
        setConfirmPassword('');
        setMode('signin');
      }
      return;
    }
    if (mode === 'setup') {
      const result = await onSupabaseSignUp(email.trim(), password, confirmPassword);
      if (result === 'signed_in') {
        setPassword('');
        setConfirmPassword('');
      } else if (result === 'confirm' || result === 'exists') {
        setConfirmPassword('');
        setMode('signin');
      }
      return;
    }
    const ok = await onSupabaseSignIn(email.trim(), password);
    if (ok) {
      setPassword('');
    }
  }

  const authenticated = hasSupabaseSession || hasBackendSession;

  return (
    <div className="max-w-md mx-auto space-y-5">
      {!hideClientSwitch && (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 rounded-xl border border-emerald-400/35 bg-emerald-500/12 text-sm font-medium text-emerald-200 hover:bg-emerald-500/22 inline-flex items-center gap-2 cursor-pointer"
          >
            <ExternalLink className="w-4 h-4" />
            {standalone ? 'Open Client App' : 'Back to App'}
          </button>
        </div>
      )}

      <div className="glossy-card rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">
              {authenticated && mode !== 'recovery'
                ? 'SW Admin Authenticated'
                : mode === 'forgot'
                  ? 'Reset Password'
                  : mode === 'recovery'
                    ? 'Set New Password'
                    : mode === 'setup'
                      ? 'Create Admin Account'
                      : 'SW Admin Sign In'}
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Direct Supabase Auth · Works on APK &amp; Web
            </p>
          </div>
        </div>

        {/* Live Status */}
        <div className="rounded-2xl border border-violet-300/18 bg-[#0b0f27]/85 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Admin Session</span>
            <span
              className={`inline-flex items-center gap-1 font-semibold ${
                authenticated ? 'text-emerald-300' : 'text-amber-200'
              }`}
            >
              {authenticated ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                </>
              ) : (
                'Sign in required'
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Database Backend</span>
            <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
              <Database className="w-3.5 h-3.5" /> Supabase Cloud
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-violet-300/12">
            <span className="text-slate-400">Owner Email</span>
            <span className="font-mono text-[11px] text-amber-200 truncate">{ADMIN_OWNER_EMAIL}</span>
          </div>
        </div>

        {authError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-sm text-rose-200 leading-relaxed"
          >
            {authError}
          </div>
        )}

        {authNotice && (
          <div
            role="status"
            className="rounded-2xl border border-emerald-400/40 bg-emerald-500/12 p-3 text-sm text-emerald-100 leading-relaxed"
          >
            {authNotice}
          </div>
        )}

        {unconfirmedEmail && onSupabaseResendConfirmation && mode !== 'recovery' && (
          <button
            type="button"
            disabled={authBusy}
            onClick={() => onSupabaseResendConfirmation(unconfirmedEmail)}
            className="w-full min-h-[44px] px-4 rounded-2xl border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-xs sm:text-sm font-semibold text-amber-100 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-4 h-4" />
            {authBusy ? 'Sending...' : 'Resend Confirmation Email'}
          </button>
        )}

        {authenticated && mode !== 'recovery' ? (
          <button
            type="button"
            onClick={onResetAllSessions}
            className="w-full min-h-[44px] rounded-xl border border-rose-400/35 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out Admin Session
          </button>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'forgot' && (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100 leading-relaxed">
                Password bhul gaye? Apna owner email enter karein — Supabase aapko reset link email
                bhejega jisse aap naya password set kar sakte hain.
              </div>
            )}

            {mode === 'setup' && (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100 leading-relaxed">
                Pehli baar SW Admin use kar rahe hain? Owner email aur apna password (8+ chars) set
                karke direct Supabase account bana lein.
              </div>
            )}

            {mode === 'recovery' && (
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-xs text-emerald-100 leading-relaxed">
                Apna naya strong Admin password set karein (kam se kam 8 characters).
              </div>
            )}

            {mode !== 'recovery' && (
              <div>
                <label
                  htmlFor="admin-email"
                  className="block text-sm font-medium text-slate-200 mb-1.5"
                >
                  Admin Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-email"
                    type="email"
                    required
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={ADMIN_OWNER_EMAIL}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="input-dark w-full min-h-[48px] pl-10 pr-4 rounded-2xl text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {mode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="admin-password"
                    className="block text-sm font-medium text-slate-200"
                  >
                    {mode === 'recovery'
                      ? 'New Password (8+ chars)'
                      : mode === 'setup'
                        ? 'Create Password (8+ chars)'
                        : 'Admin Password'}
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-semibold text-amber-300 hover:text-amber-200 underline cursor-pointer"
                    >
                      Forgot Password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'signin' ? 1 : 8}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={
                      mode === 'signin'
                        ? 'Enter your admin password'
                        : 'Enter strong password (8+ chars)'
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="input-dark w-full min-h-[48px] pl-4 pr-12 rounded-2xl text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-9 w-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-amber-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {(mode === 'setup' || mode === 'recovery') && (
              <div>
                <label
                  htmlFor="admin-password-confirm"
                  className="block text-sm font-medium text-slate-200 mb-1.5"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="admin-password-confirm"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="input-dark w-full min-h-[48px] pl-4 pr-12 rounded-2xl text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-9 w-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-amber-200 cursor-pointer"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="gold-button w-full min-h-[50px] rounded-2xl text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {authBusy
                ? 'Please wait...'
                : mode === 'forgot'
                  ? 'Send Password Reset Email'
                  : mode === 'recovery'
                    ? 'Update Password & Continue'
                    : mode === 'setup'
                      ? 'Create Account & Sign In'
                      : 'Sign In to SW Admin'}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
              {mode === 'signin' && (
                <button
                  type="button"
                  onClick={() => switchMode('setup')}
                  className="text-slate-300 hover:text-amber-200 underline cursor-pointer"
                >
                  First time? Create Admin Account
                </button>
              )}
              {(mode === 'setup' || mode === 'forgot') && (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="text-slate-300 hover:text-amber-200 inline-flex items-center gap-1 underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
              )}
              {mode === 'recovery' && onCancelRecovery && (
                <button
                  type="button"
                  onClick={() => {
                    onCancelRecovery();
                    switchMode('signin');
                  }}
                  className="text-slate-300 hover:text-amber-200 underline cursor-pointer"
                >
                  Cancel
                </button>
              )}
              {status && !status.configured && mode === 'signin' && (
                <span className="text-[11px] text-amber-200/90">First-time setup ready</span>
              )}
            </div>
          </form>
        )}
      </div>

      {standalone && <PWAInstallCard variant="admin" />}
    </div>
  );
}
