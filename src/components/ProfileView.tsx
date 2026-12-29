import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  LogIn,
  LogOut,
  Mail,
  Phone,
  Save,
  ShieldCheck,
  UserCircle2,
} from 'lucide-react';
import type { GuestAccountSummary, GuestProfileUpdatePayload } from '../types';
import { formatINR } from '../lib/api';

interface ProfileViewProps {
  guest: GuestAccountSummary;
  onBack: () => void;
  onSaveProfile: (payload: GuestProfileUpdatePayload) => Promise<void>;
  onLogin: (identifier: string, password: string) => Promise<void>;
  onStartNewGuest: () => Promise<void>;
}

function detectContactType(value: string): 'email' | 'phone' | 'unknown' {
  const trimmed = value.trim();
  if (!trimmed) return 'unknown';
  if (trimmed.includes('@')) return 'email';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 6) return 'phone';
  return 'unknown';
}

export function ProfileView({
  guest,
  onBack,
  onSaveProfile,
  onLogin,
  onStartNewGuest,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(guest.displayName || '');
  const [contactInput, setContactInput] = useState(
    guest.contactPhone || guest.contactEmail || '',
  );
  const [password, setPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginMsg, setLoginMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [copiedId, setCopiedId] = useState(false);
  const [confirmNewGuest, setConfirmNewGuest] = useState(false);
  const [creatingNewGuest, setCreatingNewGuest] = useState(false);

  useEffect(() => {
    setDisplayName(guest.displayName || '');
    setContactInput(guest.contactPhone || guest.contactEmail || '');
  }, [guest.guestId, guest.displayName, guest.contactEmail, guest.contactPhone]);

  const isRegistered = Boolean(
    guest.hasProfilePassword && (guest.contactEmail || guest.contactPhone),
  );
  const contactKind = detectContactType(contactInput);

  async function handleCopyId() {
    try {
      await navigator.clipboard.writeText(guest.guestId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handleSaveSignup(e: React.FormEvent) {
    e.preventDefault();
    setProfileMsg(null);

    const trimmedContact = contactInput.trim();
    if (!trimmedContact) {
      setProfileMsg({
        type: 'err',
        text: 'Enter your Mobile Number or Gmail / Email ID.',
      });
      return;
    }

    const isEmail = trimmedContact.includes('@');
    if (isEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedContact)) {
        setProfileMsg({
          type: 'err',
          text: 'Enter a valid Gmail or email address (e.g. yourname@gmail.com).',
        });
        return;
      }
    } else {
      const digits = trimmedContact.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        setProfileMsg({
          type: 'err',
          text: 'Enter a valid 10-digit Mobile Number or Gmail ID.',
        });
        return;
      }
    }

    if (!guest.hasProfilePassword && password.length < 6) {
      setProfileMsg({
        type: 'err',
        text: 'Create a password (at least 6 characters) so you can log in again.',
      });
      return;
    }

    if (password.length > 0 && password.length < 6) {
      setProfileMsg({
        type: 'err',
        text: 'Password must be at least 6 characters.',
      });
      return;
    }

    setSavingProfile(true);
    try {
      await onSaveProfile({
        displayName: displayName.trim(),
        email: isEmail ? trimmedContact : '',
        phone: isEmail ? '' : trimmedContact,
        password: password.length >= 6 ? password : undefined,
      });
      setPassword('');
      setProfileMsg({
        type: 'ok',
        text: isRegistered
          ? 'Profile updated successfully.'
          : 'Account linked! You can now log back in anytime using this Mobile No. or Gmail ID and password.',
      });
    } catch (err) {
      setProfileMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoginMsg(null);
    setLoggingIn(true);
    try {
      await onLogin(loginIdentifier.trim(), loginPassword);
      setLoginIdentifier('');
      setLoginPassword('');
      setLoginMsg({
        type: 'ok',
        text: 'Logged in! Your wallet balance and orders are now loaded.',
      });
    } catch (err) {
      setLoginMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not log in.',
      });
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleConfirmNewGuest() {
    setCreatingNewGuest(true);
    setProfileMsg(null);
    try {
      await onStartNewGuest();
      setConfirmNewGuest(false);
    } catch (err) {
      setProfileMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to start a fresh Guest ID.',
      });
    } finally {
      setCreatingNewGuest(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="min-h-[44px] min-w-[44px] rounded-xl border border-violet-300/20 bg-[#111532] flex items-center justify-center text-slate-200 hover:border-violet-300/40 cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">Profile</h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Ek hi box me Mobile No. ya Gmail ID save karein — kabhi bhi wallet recover karne ke liye.
          </p>
        </div>
      </div>

      {/* Current Account Summary */}
      <section className="glossy-card rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-violet-500/30 to-amber-500/25 border border-amber-400/35 flex items-center justify-center text-amber-200 shrink-0">
            <UserCircle2 className="w-7 h-7" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-display text-lg font-bold text-white truncate">
                {guest.displayName || (guest.isGuest === false ? 'Verified User' : 'Guest Customer')}
              </p>
              {guest.isVerified && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                  <ShieldCheck className="w-3 h-3" />
                  {guest.authMethod === 'phone_otp'
                    ? 'Mobile OTP Verified'
                    : guest.authMethod === 'email_otp'
                      ? 'Gmail OTP Verified'
                      : 'Verified'}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
              <span className="font-mono tabular-nums text-amber-200">{guest.guestId}</span>
              {guest.contactPhone && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-amber-200 inline-flex items-center gap-1">
                    <Phone className="w-3 h-3" />
                    {guest.contactPhone}
                  </span>
                </>
              )}
              {guest.contactEmail && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-200 inline-flex items-center gap-1 truncate max-w-full">
                    <Mail className="w-3 h-3 shrink-0" />
                    {guest.contactEmail}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-left sm:text-right">
            <p className="text-[11px] text-slate-400">Wallet Balance</p>
            <p className="font-mono text-lg font-bold text-amber-300 tabular-nums">
              {formatINR(guest.walletBalance)}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyId}
            className="min-h-[44px] px-3.5 rounded-xl border border-violet-300/22 bg-[#101430] text-xs font-semibold text-slate-200 hover:border-amber-400/50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedId ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
            {copiedId ? 'Copied' : 'Copy ID'}
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Card 1: Unified Mobile Number OR Gmail Signup */}
        <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              {isRegistered ? 'Update Mobile No. / Gmail' : 'Save Mobile No. or Gmail'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              {isRegistered
                ? 'Your wallet and orders stay linked to this Mobile Number or Gmail ID.'
                : 'Optional: enter either your Mobile Number or Gmail ID in one box and set a password.'}
            </p>
          </div>

          {profileMsg && (
            <div
              role="status"
              className={`rounded-2xl border p-3 text-xs flex items-start gap-2 ${
                profileMsg.type === 'ok'
                  ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-100'
                  : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
              }`}
            >
              {profileMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300 mt-0.5" />}
              <span>{profileMsg.text}</span>
            </div>
          )}

          <form onSubmit={handleSaveSignup} className="space-y-3.5">
            <div>
              <label htmlFor="profile-name" className="block text-xs font-medium text-slate-300 mb-1">
                Full Name (optional)
              </label>
              <input
                id="profile-name"
                type="text"
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-base sm:text-sm"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="profile-contact" className="block text-xs font-medium text-slate-300">
                  Mobile Number or Gmail ID
                </label>
                {contactKind !== 'unknown' && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300">
                    {contactKind === 'email' ? (
                      <>
                        <Mail className="w-3 h-3" />
                        Gmail / Email
                      </>
                    ) : (
                      <>
                        <Phone className="w-3 h-3" />
                        Mobile Number
                      </>
                    )}
                  </span>
                )}
              </div>
              <input
                id="profile-contact"
                type="text"
                inputMode="email"
                autoComplete="username"
                maxLength={120}
                value={contactInput}
                onChange={(e) => setContactInput(e.target.value)}
                placeholder="9876543210 or yourname@gmail.com"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-base sm:text-sm"
              />
            </div>

            <div>
              <label htmlFor="profile-password" className="block text-xs font-medium text-slate-300 mb-1">
                {guest.hasProfilePassword
                  ? 'New Password (leave blank to keep current)'
                  : 'Create Password (min 6 characters)'}
              </label>
              <input
                id="profile-password"
                type="password"
                required={!guest.hasProfilePassword}
                minLength={6}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={guest.hasProfilePassword ? '••••••••' : 'Create a password'}
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-base sm:text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingProfile
                ? 'Saving...'
                : isRegistered
                  ? 'Save Changes'
                  : 'Save Mobile / Gmail ID'}
            </button>
          </form>
        </section>

        {/* Card 2: Login with Mobile or Gmail */}
        <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-11 w-11 rounded-2xl bg-violet-500/20 border border-violet-400/30 flex items-center justify-center text-violet-200 shrink-0">
              <LogIn className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">Login with Mobile or Gmail</h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Already saved your Mobile Number or Gmail ID? Sign in here to restore your wallet and orders.
              </p>
            </div>
          </div>

          {loginMsg && (
            <div
              role="status"
              className={`rounded-2xl border p-3 text-xs flex items-start gap-2 ${
                loginMsg.type === 'ok'
                  ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-100'
                  : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
              }`}
            >
              {loginMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300 mt-0.5" />}
              <span>{loginMsg.text}</span>
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-3.5">
            <div>
              <label htmlFor="login-identifier" className="block text-xs font-medium text-slate-300 mb-1">
                Mobile Number or Gmail ID
              </label>
              <input
                id="login-identifier"
                type="text"
                autoComplete="username"
                required
                value={loginIdentifier}
                onChange={(e) => setLoginIdentifier(e.target.value)}
                placeholder="9876543210 or yourname@gmail.com"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-base sm:text-sm"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-slate-300 mb-1">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter your password"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-base sm:text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={loggingIn}
              className="min-h-[48px] w-full rounded-2xl bg-violet-600/90 hover:bg-violet-500 text-sm font-bold text-white transition disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              {loggingIn ? 'Logging in...' : 'Login to My Account'}
            </button>
          </form>

          {/* Logout / Switch Account (returns to OTP Login — no guest ID created) */}
          <div className="pt-4 border-t border-violet-300/12">
            {!confirmNewGuest ? (
              <button
                type="button"
                onClick={() => setConfirmNewGuest(true)}
                className="min-h-[44px] w-full rounded-xl border border-rose-400/25 bg-rose-500/10 text-xs font-semibold text-rose-200 hover:bg-rose-500/18 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Logout / Switch Account
              </button>
            ) : (
              <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 space-y-2.5">
                <p className="text-xs text-amber-100 leading-relaxed">
                  {guest.isVerified || isRegistered
                    ? 'Logout hone ke baad aap apni Mobile No. ya Gmail OTP se wapas login kar sakte hain.'
                    : 'Ye purani guest ID hai. Logout karne se pehle apna Mobile No. ya Gmail save kar lein.'}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={creatingNewGuest}
                    onClick={handleConfirmNewGuest}
                    className="flex-1 min-h-[40px] rounded-xl bg-rose-500 hover:bg-rose-400 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    {creatingNewGuest ? 'Logging out...' : 'Confirm Logout'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmNewGuest(false)}
                    className="min-h-[40px] px-4 rounded-xl border border-violet-300/20 text-xs text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
