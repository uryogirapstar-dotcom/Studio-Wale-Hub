import React, { useState } from 'react';
import {
  CheckCircle2,
  Database,
  ExternalLink,
  KeyRound,
  LogOut,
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
  authError: string | null;
  authBusy: boolean;
  onClearMessages: () => void;
  onResetAllSessions: () => Promise<void>;
  onPasswordSetup: (password: string, confirmPassword: string) => Promise<boolean>;
  onPasswordLogin: (password: string) => Promise<boolean>;
}

export function AdminAuthScreen({
  standalone,
  hideClientSwitch = false,
  onBack,
  status,
  hasBackendSession,
  authError,
  authBusy,
  onClearMessages,
  onResetAllSessions,
  onPasswordSetup,
  onPasswordLogin,
}: AdminAuthScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const needsSetup = status ? !status.configured : false;

  async function handleSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    onClearMessages();
    const ok = await onPasswordSetup(password, confirmPassword);
    if (ok) {
      setPassword('');
      setConfirmPassword('');
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    onClearMessages();
    const ok = await onPasswordLogin(password);
    if (ok) {
      setPassword('');
    }
  }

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
              {hasBackendSession
                ? 'SW Admin Authenticated'
                : needsSetup
                  ? 'SW Admin Setup'
                  : 'SW Admin Sign In'}
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Permanent Supabase PostgreSQL Storage ({ADMIN_OWNER_EMAIL})
            </p>
          </div>
        </div>

        {/* Live Status */}
        <div className="rounded-2xl border border-violet-300/18 bg-[#0b0f27]/85 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Admin API Session</span>
            <span
              className={`inline-flex items-center gap-1 font-semibold ${
                hasBackendSession ? 'text-emerald-300' : 'text-amber-200'
              }`}
            >
              {hasBackendSession ? (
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
              <Database className="w-3.5 h-3.5" /> Supabase PostgreSQL
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-violet-300/12">
            <span className="text-slate-400">Tables Synced</span>
            <span className="font-mono text-[11px] text-slate-200">app_settings · offers</span>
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

        {hasBackendSession ? (
          <button
            type="button"
            onClick={onResetAllSessions}
            className="w-full min-h-[44px] rounded-xl border border-rose-400/35 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out Admin Session
          </button>
        ) : (
          <form
            onSubmit={needsSetup ? handleSetupSubmit : handleLoginSubmit}
            className="space-y-4"
          >
            {needsSetup && (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100 leading-relaxed">
                Create your SW Admin password below once to unlock full control of Ads, UPI/QR,
                Bank Details, Offers, and Service Rates in Supabase.
              </div>
            )}

            <div>
              <label
                htmlFor="admin-password"
                className="block text-sm font-medium text-slate-200 mb-1.5"
              >
                {needsSetup
                  ? 'Create Admin Password (10+ chars, A-Z, a-z, 0-9)'
                  : 'Admin Password'}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                minLength={needsSetup ? 10 : 1}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                placeholder={needsSetup ? 'e.g. StudioHub@2026' : 'Enter your admin password'}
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
                  Confirm Admin Password
                </label>
                <input
                  id="admin-password-confirm"
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="gold-button w-full min-h-[50px] rounded-2xl text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {authBusy
                ? 'Verifying...'
                : needsSetup
                  ? 'Create Password & Open Admin Panel'
                  : 'Sign In to SW Admin'}
            </button>
          </form>
        )}
      </div>

      {standalone && <PWAInstallCard variant="admin" />}
    </div>
  );
}
