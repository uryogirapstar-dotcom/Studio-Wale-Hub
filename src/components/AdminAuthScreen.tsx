import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  ExternalLink,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import type { AdminStatusResponse } from '../types';
import {
  ADMIN_OWNER_EMAIL,
  ADMIN_OWNER_UID,
  FIREBASE_AUTH_HANDLER_URL,
  isInsideIframe,
  type AdminCloudAccessStatus,
} from '../lib/firebase';
import { PWAInstallCard } from './PWAInstallButton';

interface AdminAuthScreenProps {
  standalone?: boolean;
  onBack: () => void;
  status: AdminStatusResponse | null;
  hasBackendSession: boolean;
  cloudAccess: AdminCloudAccessStatus | null;
  activeCloudEmail: string;
  authError: string | null;
  resetMessage: string | null;
  cloudAuthBusy: boolean;
  authBusy: boolean;
  resetBusy: boolean;
  onClearMessages: () => void;
  onGoogleLogin: () => Promise<void>;
  onResetAllSessions: () => Promise<void>;
  onPasswordSetup: (password: string, confirmPassword: string) => Promise<boolean>;
  onPasswordLogin: (password: string) => Promise<boolean>;
  onForgotPasswordReset: (newPass: string, confirmPass: string) => Promise<boolean>;
}

export function AdminAuthScreen({
  standalone,
  onBack,
  status,
  hasBackendSession,
  cloudAccess,
  activeCloudEmail,
  authError,
  resetMessage,
  cloudAuthBusy,
  authBusy,
  resetBusy,
  onClearMessages,
  onGoogleLogin,
  onResetAllSessions,
  onPasswordSetup,
  onPasswordLogin,
  onForgotPasswordReset,
}: AdminAuthScreenProps) {
  const [showPasswordLogin, setShowPasswordLogin] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [forgotMode, setForgotMode] = useState(false);
  const [resetNewPass, setResetNewPass] = useState('');
  const [resetConfirmPass, setResetConfirmPass] = useState('');

  const needsSetup = status ? !status.configured : false;
  const inIframe = isInsideIframe();
  const wrongGoogleAccount =
    Boolean(cloudAccess?.signedIn) && !Boolean(cloudAccess?.isAuthorized);

  async function handleSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await onPasswordSetup(password, confirmPassword);
    if (ok) {
      setPassword('');
      setConfirmPassword('');
      setShowPasswordLogin(false);
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await onPasswordLogin(password);
    if (ok) {
      setPassword('');
      setShowPasswordLogin(false);
    }
  }

  async function handleForgotSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await onForgotPasswordReset(resetNewPass, resetConfirmPass);
    if (ok) {
      setResetNewPass('');
      setResetConfirmPass('');
      setForgotMode(false);
    }
  }

  return (
    <div className="max-w-md mx-auto space-y-5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-4 rounded-xl border border-emerald-400/35 bg-emerald-500/12 text-sm font-medium text-emerald-200 hover:bg-emerald-500/22 inline-flex items-center gap-2 cursor-pointer"
        >
          <ExternalLink className="w-4 h-4" />
          {standalone ? 'Open Client App' : 'Back to App'}
        </button>

        {inIframe && (
          <a
            href="/sw-admin"
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-3.5 rounded-xl border border-amber-400/40 bg-amber-500/15 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open Full Tab
          </a>
        )}
      </div>

      <div className="glossy-card rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">
              {hasBackendSession
                ? 'Connect Owner Google Sync'
                : needsSetup
                  ? 'SW Admin Setup & Login'
                  : 'SW Admin Sign In'}
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Unified Google Auth + Firestore Sync ({ADMIN_OWNER_EMAIL})
            </p>
          </div>
        </div>

        {/* Live 2-Channel Auth Diagnostic */}
        <div className="rounded-2xl border border-violet-300/18 bg-[#0b0f27]/85 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Admin API Session</span>
            <span
              className={`inline-flex items-center gap-1 font-semibold ${
                hasBackendSession ? 'text-emerald-300' : 'text-slate-300'
              }`}
            >
              {hasBackendSession ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                </>
              ) : (
                'Not signed in'
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Firebase Owner Auth</span>
            <span
              className={`inline-flex items-center gap-1 font-semibold ${
                cloudAccess?.isAuthorized
                  ? 'text-emerald-300'
                  : wrongGoogleAccount
                    ? 'text-rose-300'
                    : 'text-amber-300'
              }`}
            >
              {cloudAccess?.isAuthorized ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                </>
              ) : wrongGoogleAccount ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" /> Wrong Account ({activeCloudEmail})
                </>
              ) : (
                'Required for Firestore'
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-violet-300/12">
            <span className="text-slate-400">Authorized Owner UID</span>
            <span className="font-mono text-[11px] text-amber-200">{ADMIN_OWNER_UID}</span>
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

        {resetMessage && (
          <div
            role="status"
            className="rounded-2xl border border-emerald-400/35 bg-emerald-500/12 p-3 text-sm text-emerald-100 leading-relaxed"
          >
            {resetMessage}
          </div>
        )}

        {forgotMode && !needsSetup ? (
          <form onSubmit={handleForgotSubmit} className="space-y-4">
            <p className="text-xs text-slate-300 leading-relaxed">
              Verify your Owner Google account (
              <span className="text-amber-300 font-semibold">{ADMIN_OWNER_EMAIL}</span>) to set a
              new backup Admin password.
            </p>
            <div>
              <label
                htmlFor="reset-new-password"
                className="block text-sm font-medium text-slate-200 mb-1.5"
              >
                New Strong Password (10+ chars, A-Z, a-z, 0-9)
              </label>
              <input
                id="reset-new-password"
                type="password"
                required
                minLength={10}
                autoComplete="new-password"
                value={resetNewPass}
                onChange={(e) => setResetNewPass(e.target.value)}
                className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="reset-confirm-password"
                className="block text-sm font-medium text-slate-200 mb-1.5"
              >
                Confirm New Password
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                required
                autoComplete="new-password"
                value={resetConfirmPass}
                onChange={(e) => setResetConfirmPass(e.target.value)}
                className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={resetBusy}
              className="gold-button w-full min-h-[50px] rounded-2xl text-sm font-bold transition disabled:opacity-50 cursor-pointer"
            >
              {resetBusy ? 'Verifying Google Owner...' : 'Verify with Google & Reset Password'}
            </button>
            <button
              type="button"
              onClick={() => {
                setForgotMode(false);
                onClearMessages();
              }}
              className="w-full min-h-[42px] text-xs font-semibold text-slate-300 hover:text-white underline cursor-pointer"
            >
              Back to Admin Login
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={onGoogleLogin}
                disabled={cloudAuthBusy}
                className="gold-button w-full min-h-[52px] rounded-2xl text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2.5 transition disabled:opacity-50 cursor-pointer"
              >
                <Cloud className="w-5 h-5" />
                <span>
                  {cloudAuthBusy
                    ? 'Connecting Google Account...'
                    : hasBackendSession
                      ? 'Connect Owner Google Account Now'
                      : 'Sign In with Owner Google Account'}
                </span>
              </button>

              <p className="text-[11px] text-slate-400 text-center leading-relaxed">
                Owner Gmail:{' '}
                <span className="text-amber-300 font-semibold">{ADMIN_OWNER_EMAIL}</span>
                <br />
                Signs in to both SW Admin &amp; Firebase Firestore (<code>app_settings/main</code>)
                together.
              </p>

              {(hasBackendSession || cloudAccess?.signedIn) && (
                <button
                  type="button"
                  onClick={onResetAllSessions}
                  disabled={cloudAuthBusy}
                  className="w-full min-h-[42px] rounded-xl border border-rose-400/35 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out &amp; Reset Cached Session
                </button>
              )}
            </div>

            {!hasBackendSession && (
              <>
                <div className="pt-2 border-t border-violet-300/15">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPasswordLogin((prev) => !prev);
                      onClearMessages();
                    }}
                    className="w-full min-h-[38px] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                  >
                    {showPasswordLogin
                      ? 'Hide backup password option'
                      : needsSetup
                        ? 'Or set up a backup admin password'
                        : 'Or verify backup admin password first'}
                  </button>
                </div>

                {showPasswordLogin && (
                  <form
                    onSubmit={needsSetup ? handleSetupSubmit : handleLoginSubmit}
                    className="space-y-4 pt-1"
                  >
                    <div>
                      <label
                        htmlFor="admin-password"
                        className="block text-sm font-medium text-slate-200 mb-1.5"
                      >
                        {needsSetup
                          ? 'Strong Admin Password (10+ chars, A-Z, a-z, 0-9)'
                          : 'Admin Password'}
                      </label>
                      <input
                        id="admin-password"
                        type="password"
                        required
                        minLength={needsSetup ? 10 : 1}
                        autoComplete={needsSetup ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
                      />
                    </div>

                    {needsSetup && (
                      <div>
                        <label
                          htmlFor="admin-password-confirm"
                          className="block text-sm font-medium text-slate-200 mb-1.5"
                        >
                          Confirm Password
                        </label>
                        <input
                          id="admin-password-confirm"
                          type="password"
                          required
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={authBusy}
                      className="w-full min-h-[48px] rounded-2xl border border-violet-300/25 bg-[#121633] hover:border-amber-400/50 text-sm font-semibold text-white transition disabled:opacity-50 cursor-pointer"
                    >
                      {authBusy
                        ? 'Verifying...'
                        : needsSetup
                          ? 'Save Backup Password'
                          : 'Verify Password'}
                    </button>

                    {!needsSetup && !status?.envManaged && (
                      <button
                        type="button"
                        onClick={() => {
                          setForgotMode(true);
                          onClearMessages();
                        }}
                        className="w-full min-h-[38px] text-xs font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    )}
                  </form>
                )}
              </>
            )}

            <p className="text-[10px] text-slate-500 text-center break-all">
              OAuth handler: {FIREBASE_AUTH_HANDLER_URL}
            </p>
          </div>
        )}
      </div>

      {standalone && <PWAInstallCard variant="admin" />}
    </div>
  );
}
