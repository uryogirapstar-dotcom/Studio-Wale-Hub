import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Gift,
  Headphones,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AdminOverviewResponse,
  AdminStatusResponse,
  OrderRecord,
  OrderStatus,
  PlatformCategory,
  ServiceItem,
  ServiceQuality,
  TicketStatus,
} from '../types';
import {
  approveAdminPayment,
  changeAdminPassword,
  createAdminService,
  creditCustomerWallet,
  deleteAdminService,
  fetchAdminOverview,
  fetchAdminStatus,
  formatDateTime,
  formatINR,
  loginAdmin,
  logoutAdmin,
  refundAdminOrder,
  rejectAdminPayment,
  saveAdminPaymentSettings,
  saveAdminReferralSettings,
  saveAdminSupportSettings,
  setupAdminPassword,
  updateAdminOrder,
  updateAdminService,
  updateAdminTicket,
} from '../lib/api';
import {
  PLATFORM_META,
  PlatformGlyph,
  QUALITY_META,
  QualityTierIcon,
  SERVICE_QUALITIES,
} from './BrandAssets';
import { PWAInstallCard } from './PWAInstallButton';

interface AdminPanelProps {
  token: string | null;
  onTokenChange: (token: string | null) => void;
  onBack: () => void;
  onPublicDataChanged: () => void;
  standalone?: boolean;
}

type AdminSection = 'payments' | 'orders' | 'services' | 'qr' | 'support' | 'referrals' | 'wallets';

const ADMIN_SECTION_KEY = 'swh_admin_section_v1';
const VALID_ADMIN_SECTIONS: AdminSection[] = [
  'payments',
  'orders',
  'services',
  'qr',
  'support',
  'referrals',
  'wallets',
];

function loadSavedAdminSection(): AdminSection {
  try {
    const raw = window.localStorage.getItem(ADMIN_SECTION_KEY) as AdminSection | null;
    if (raw && VALID_ADMIN_SECTIONS.includes(raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return 'payments';
}

export function AdminPanel({
  token,
  onTokenChange,
  onBack,
  onPublicDataChanged,
  standalone = false,
}: AdminPanelProps) {
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [section, setSectionState] = useState<AdminSection>(() => loadSavedAdminSection());
  const setSection = useCallback((next: AdminSection) => {
    setSectionState(next);
    try {
      window.localStorage.setItem(ADMIN_SECTION_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }, []);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Payment Settings form
  const [upiId, setUpiId] = useState('');
  const [accountLabel, setAccountLabel] = useState('STUDIO WALE HUB');
  const [instructions, setInstructions] = useState('');
  const [pendingQrDataUrl, setPendingQrDataUrl] = useState<string | null>(null);
  const [savingQr, setSavingQr] = useState(false);

  // Service Form
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [srvPlatform, setSrvPlatform] = useState<PlatformCategory>('instagram');
  const [srvQuality, setSrvQuality] = useState<ServiceQuality>('normal');
  const [srvName, setSrvName] = useState('');
  const [srvDesc, setSrvDesc] = useState('');
  const [srvRate, setSrvRate] = useState('100');
  const [srvMin, setSrvMin] = useState('100');
  const [srvMax, setSrvMax] = useState('50000');
  const [srvNote, setSrvNote] = useState('Manual queue · Admin processed');
  const [srvActive, setSrvActive] = useState(true);
  const [savingService, setSavingService] = useState(false);
  const [servicePlatformFilter, setServicePlatformFilter] = useState<'all' | PlatformCategory>('all');
  const [serviceQualityFilter, setServiceQualityFilter] = useState<'all' | ServiceQuality>('all');

  // Order note edits
  const [orderNotes, setOrderNotes] = useState<Record<string, string>>({});
  // Payment note edits
  const [paymentNotes, setPaymentNotes] = useState<Record<string, string>>({});
  // Manual wallet credit
  const [creditTarget, setCreditTarget] = useState<string | null>(null);
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');

  // Change password
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');

  // Support settings & ticket replies
  const [supWhatsapp, setSupWhatsapp] = useState('');
  const [supTelegram, setSupTelegram] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supHours, setSupHours] = useState('');
  const [supWelcome, setSupWelcome] = useState('');
  const [savingSupport, setSavingSupport] = useState(false);
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});

  // Referral settings
  const [refEnabled, setRefEnabled] = useState(true);
  const [refPercent, setRefPercent] = useState('5');
  const [refMinDeposit, setRefMinDeposit] = useState('50');
  const [savingRef, setSavingRef] = useState(false);

  const loadStatus = useCallback(async () => {
    setChecking(true);
    try {
      const next = await fetchAdminStatus(token);
      setStatus(next);
      if (token && !next.authenticated) {
        onTokenChange(null);
      }
    } catch {
      setAuthError('Unable to check admin status.');
    } finally {
      setChecking(false);
    }
  }, [token, onTokenChange]);

  const loadOverview = useCallback(async () => {
    if (!token) return;
    setLoadingOverview(true);
    try {
      const data = await fetchAdminOverview(token);
      setOverview(data);
      setUpiId(data.paymentSettings.upiId);
      setAccountLabel(data.paymentSettings.accountLabel);
      setInstructions(data.paymentSettings.instructions);
      setSupWhatsapp(data.supportSettings.whatsappNumber);
      setSupTelegram(data.supportSettings.telegramHandle);
      setSupEmail(data.supportSettings.email);
      setSupHours(data.supportSettings.hoursText);
      setSupWelcome(data.supportSettings.welcomeMessage);
      setRefEnabled(data.referralSettings.enabled);
      setRefPercent(String(data.referralSettings.commissionPercent));
      setRefMinDeposit(String(data.referralSettings.minDepositForBonus));
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load admin dashboard.',
      });
      if (err instanceof Error && err.message.toLowerCase().includes('authentication')) {
        onTokenChange(null);
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [token, onTokenChange]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (token && status?.authenticated) {
      loadOverview();
    }
  }, [token, status?.authenticated, loadOverview]);

  async function handleSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (password.length < 8) {
      setAuthError('Choose a password with at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await setupAdminPassword(password);
      onTokenChange(res.token);
      setPassword('');
      setConfirmPassword('');
      setStatus({ configured: true, envManaged: false, authenticated: true });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await loginAdmin(password);
      onTokenChange(res.token);
      setPassword('');
      setStatus((prev) => (prev ? { ...prev, authenticated: true } : null));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await logoutAdmin(token);
    onTokenChange(null);
    setOverview(null);
    setStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
  }

  function handleQrFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setBanner({ type: 'err', text: 'Select a PNG, JPG, or WebP image file.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setBanner({ type: 'err', text: 'QR code image must be under 2 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPendingQrDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSavePaymentSettings(e: React.FormEvent, removeQr = false) {
    e.preventDefault();
    if (!token) return;
    setSavingQr(true);
    setBanner(null);
    try {
      await saveAdminPaymentSettings(token, {
        upiId,
        accountLabel,
        instructions,
        qrDataUrl: pendingQrDataUrl || undefined,
        removeQr,
      });
      setPendingQrDataUrl(null);
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: removeQr ? 'QR code removed.' : 'Payment QR settings saved.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save QR settings.' });
    } finally {
      setSavingQr(false);
    }
  }

  function startEditService(srv: ServiceItem) {
    setEditingServiceId(srv.id);
    setSrvPlatform(srv.platform);
    setSrvQuality(srv.quality || 'normal');
    setSrvName(srv.name);
    setSrvDesc(srv.description);
    setSrvRate(String(srv.ratePer1000));
    setSrvMin(String(srv.minQuantity));
    setSrvMax(String(srv.maxQuantity));
    setSrvNote(srv.deliveryNote);
    setSrvActive(srv.active);
  }

  function resetServiceForm() {
    setEditingServiceId(null);
    setSrvPlatform('instagram');
    setSrvQuality('normal');
    setSrvName('');
    setSrvDesc('');
    setSrvRate('100');
    setSrvMin('100');
    setSrvMax('50000');
    setSrvNote('Manual queue · Admin processed');
    setSrvActive(true);
  }

  async function handleServiceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingService(true);
    setBanner(null);
    const payload = {
      platform: srvPlatform,
      quality: srvQuality,
      name: srvName.trim(),
      description: srvDesc.trim(),
      ratePer1000: Number(srvRate),
      minQuantity: Number(srvMin),
      maxQuantity: Number(srvMax),
      deliveryNote: srvNote.trim(),
      active: srvActive,
    };

    try {
      if (editingServiceId) {
        await updateAdminService(token, editingServiceId, payload);
        setBanner({ type: 'ok', text: 'Service updated.' });
      } else {
        await createAdminService(token, payload);
        setBanner({ type: 'ok', text: 'New service added.' });
      }
      resetServiceForm();
      await loadOverview();
      onPublicDataChanged();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save service.' });
    } finally {
      setSavingService(false);
    }
  }

  async function handleDeleteService(id: string) {
    if (!token) return;
    setBanner(null);
    try {
      await deleteAdminService(token, id);
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: 'Service deleted.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  }

  async function handleApprovePayment(id: string) {
    if (!token) return;
    setBanner(null);
    try {
      await approveAdminPayment(token, id, { adminNote: paymentNotes[id] || '' });
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: 'Payment verified and customer wallet credited.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Approval failed.' });
    }
  }

  async function handleRejectPayment(id: string) {
    if (!token) return;
    setBanner(null);
    try {
      await rejectAdminPayment(token, id, paymentNotes[id] || 'Payment could not be verified.');
      await loadOverview();
      setBanner({ type: 'ok', text: 'Payment marked rejected.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Reject failed.' });
    }
  }

  async function handleOrderStatus(order: OrderRecord, nextStatus: Exclude<OrderStatus, 'refunded'>) {
    if (!token) return;
    setBanner(null);
    try {
      await updateAdminOrder(token, order.id, {
        status: nextStatus,
        adminNote: orderNotes[order.id] ?? order.adminNote,
      });
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Order ${order.id} updated to ${nextStatus.replace('_', ' ')}.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Order update failed.' });
    }
  }

  async function handleRefundOrder(order: OrderRecord) {
    if (!token) return;
    setBanner(null);
    try {
      await refundAdminOrder(token, order.id, {
        reason: orderNotes[order.id] || `Refund issued by admin (${order.id})`,
      });
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Refunded ${formatINR(order.totalAmount)} to ${order.guestId}.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Refund failed.' });
    }
  }

  async function handleManualCredit(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !creditTarget) return;
    setBanner(null);
    try {
      await creditCustomerWallet(
        token,
        creditTarget,
        Number(creditAmount),
        creditReason.trim() || 'Manual admin credit',
      );
      setCreditTarget(null);
      setCreditAmount('');
      setCreditReason('');
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Wallet credited for ${creditTarget}.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Credit failed.' });
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setBanner(null);
    try {
      await changeAdminPassword(token, curPass, newPass);
      setCurPass('');
      setNewPass('');
      setBanner({ type: 'ok', text: 'Admin password updated.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Password change failed.' });
    }
  }

  async function handleSaveSupportSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingSupport(true);
    setBanner(null);
    try {
      await saveAdminSupportSettings(token, {
        whatsappNumber: supWhatsapp.trim(),
        telegramHandle: supTelegram.trim(),
        email: supEmail.trim(),
        hoursText: supHours.trim(),
        welcomeMessage: supWelcome.trim(),
      });
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: 'Support settings saved.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save support settings.' });
    } finally {
      setSavingSupport(false);
    }
  }

  async function handleTicketAction(id: string, status: TicketStatus, existingReply: string) {
    if (!token) return;
    setBanner(null);
    try {
      const replyText = ticketReplies[id] !== undefined ? ticketReplies[id].trim() : existingReply;
      await updateAdminTicket(token, id, { status, adminReply: replyText });
      await loadOverview();
      setBanner({ type: 'ok', text: `Ticket ${id} updated.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Ticket update failed.' });
    }
  }

  async function handleSaveReferralSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingRef(true);
    setBanner(null);
    try {
      await saveAdminReferralSettings(token, {
        enabled: refEnabled,
        commissionPercent: Number(refPercent),
        minDepositForBonus: Number(refMinDeposit),
      });
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: 'Referral settings saved.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save referral settings.' });
    } finally {
      setSavingRef(false);
    }
  }

  // Auth gate view
  if (checking) {
    return (
      <div className="glossy-card rounded-3xl p-8 text-center text-slate-300">
        Checking admin access...
      </div>
    );
  }

  if (!token || !status?.authenticated) {
    const needsSetup = status ? !status.configured : false;
    return (
      <div className="max-w-md mx-auto space-y-5">
        {!standalone && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 rounded-xl border border-violet-300/20 bg-[#101430] text-sm font-medium text-slate-200 hover:border-violet-300/40 inline-flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to App
          </button>
        )}

        <div className="glossy-card rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white">
                {needsSetup ? 'Set Up Admin Password' : 'Admin Login'}
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                {needsSetup
                  ? 'First-run setup: create a protected admin password.'
                  : 'Protected access for STUDIO WALE HUB controls.'}
              </p>
            </div>
          </div>

          {authError && (
            <div role="alert" className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-sm text-rose-200">
              {authError}
            </div>
          )}

          <form onSubmit={needsSetup ? handleSetupSubmit : handleLoginSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-password" className="block text-sm font-medium text-slate-200 mb-1.5">
                {needsSetup ? 'New Admin Password (min 8 characters)' : 'Admin Password'}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
              />
            </div>

            {needsSetup && (
              <div>
                <label htmlFor="admin-password-confirm" className="block text-sm font-medium text-slate-200 mb-1.5">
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
              className="gold-button w-full min-h-[50px] rounded-2xl text-base font-bold transition disabled:opacity-50 cursor-pointer"
            >
              {authBusy
                ? 'Verifying...'
                : needsSetup
                  ? 'Save Password & Enter Admin'
                  : 'Sign In to Admin Panel'}
            </button>
          </form>
        </div>

        {standalone && <PWAInstallCard variant="admin" />}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          {!standalone && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to customer app"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-violet-300/20 bg-[#111532] flex items-center justify-center text-slate-200 hover:border-violet-300/40 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div>
            <h1 className="text-2xl font-bold text-white">
              {standalone ? 'SW Admin' : 'Admin Panel'}
            </h1>
            <p className="text-xs text-slate-400">
              Manage payment QR, services, verifications, orders, and refunds.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadOverview}
            disabled={loadingOverview}
            className="min-h-[44px] px-4 rounded-xl border border-violet-300/22 bg-[#111532] text-sm font-medium text-slate-200 hover:border-violet-300/40 inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingOverview ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[44px] px-4 rounded-xl border border-rose-400/30 bg-rose-500/12 text-sm font-medium text-rose-200 hover:bg-rose-500/22 inline-flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>

      {standalone && <PWAInstallCard variant="admin" />}

      {/* KPI Summary Strip */}
      {overview && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="glossy-card-soft rounded-2xl p-4">
            <p className="text-xs text-slate-400">Pending Payments</p>
            <p className="font-display text-2xl font-bold text-amber-300 tabular-nums mt-1">
              {overview.stats.pendingPayments}
            </p>
          </div>
          <div className="glossy-card-soft rounded-2xl p-4">
            <p className="text-xs text-slate-400">Active Orders</p>
            <p className="font-display text-2xl font-bold text-sky-300 tabular-nums mt-1">
              {overview.stats.pendingOrders}
            </p>
          </div>
          <div className="glossy-card-soft rounded-2xl p-4">
            <p className="text-xs text-slate-400">Wallet Balances</p>
            <p className="font-display text-2xl font-bold text-white tabular-nums mt-1">
              {formatINR(overview.stats.totalWalletLiability)}
            </p>
          </div>
          <div className="glossy-card-soft rounded-2xl p-4">
            <p className="text-xs text-slate-400">Verified Deposits</p>
            <p className="font-display text-2xl font-bold text-emerald-300 tabular-nums mt-1">
              {formatINR(overview.stats.approvedDepositsTotal)}
            </p>
          </div>
        </div>
      )}

      {banner && (
        <div
          role="status"
          className={`rounded-2xl border p-3.5 text-sm flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-100'
              : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Admin Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'payments', label: 'Payments', icon: CreditCard },
            { id: 'orders', label: 'Orders & Refunds', icon: RotateCcw },
            { id: 'services', label: 'Services & Prices', icon: Plus },
            { id: 'qr', label: 'Payment QR', icon: QrCode },
            { id: 'support', label: 'Support', icon: Headphones },
            { id: 'referrals', label: 'Refer & Earn', icon: Gift },
            { id: 'wallets', label: 'Customers', icon: Users },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`min-h-[44px] px-4 rounded-xl border text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition cursor-pointer ${
                active
                  ? 'border-amber-400/60 bg-amber-500/18 text-amber-200'
                  : 'border-violet-300/16 bg-[#0f132e]/80 text-slate-300 hover:border-violet-300/35'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Section: Payments Verification */}
      {section === 'payments' && overview && (
        <section className="space-y-3">
          {overview.payments.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              No payment requests submitted yet.
            </div>
          ) : (
            overview.payments.map((pay) => (
              <div key={pay.id} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div>
                    <p className="font-display text-xl font-bold text-amber-300 tabular-nums">
                      {formatINR(pay.amount)}
                    </p>
                    <p className="text-xs text-slate-300 font-mono tabular-nums mt-0.5">
                      Guest: {pay.guestId} · UTR: {pay.utrReference} · {formatDateTime(pay.createdAt)}
                    </p>
                    {pay.senderNote && (
                      <p className="text-xs text-slate-400 mt-1">Customer note: {pay.senderNote}</p>
                    )}
                  </div>
                  <span
                    className={`text-sm font-semibold capitalize ${
                      pay.status === 'approved'
                        ? 'text-emerald-300'
                        : pay.status === 'rejected'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                    }`}
                  >
                    {pay.status === 'pending' ? 'Pending Verification' : pay.status}
                  </span>
                </div>

                {pay.status === 'pending' ? (
                  <div className="pt-3 border-t border-violet-300/12 flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      placeholder="Optional admin verification note"
                      value={paymentNotes[pay.id] || ''}
                      onChange={(e) =>
                        setPaymentNotes((prev) => ({ ...prev, [pay.id]: e.target.value }))
                      }
                      className="input-dark flex-1 min-h-[44px] px-3.5 rounded-xl text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleApprovePayment(pay.id)}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Verify & Credit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRejectPayment(pay.id)}
                      className="min-h-[44px] px-4 rounded-xl border border-rose-400/35 bg-rose-500/12 hover:bg-rose-500/22 text-sm font-semibold text-rose-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      Reject
                    </button>
                  </div>
                ) : (
                  pay.adminNote && (
                    <p className="text-xs text-slate-400 pt-2 border-t border-violet-300/10">
                      Admin note: {pay.adminNote}
                    </p>
                  )
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Section: Orders & Refunds */}
      {section === 'orders' && overview && (
        <section className="space-y-3">
          {overview.orders.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              No customer orders yet.
            </div>
          ) : (
            overview.orders.map((order) => (
              <div key={order.id} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <PlatformGlyph
                        platform={order.platform}
                        className={`w-4 h-4 shrink-0 ${PLATFORM_META[order.platform].accentClass}`}
                      />
                      <span className="font-mono">{order.id}</span>
                      <span>·</span>
                      <span className="font-mono">{order.guestId}</span>
                      <span>·</span>
                      <span>{formatDateTime(order.createdAt)}</span>
                    </div>
                    <h3 className="font-display text-lg font-semibold text-white mt-0.5">
                      {order.serviceName}
                    </h3>
                    <p className="text-xs text-sky-300 break-all mt-0.5">{order.targetLink}</p>
                  </div>
                  <div className="text-left sm:text-right shrink-0">
                    <p className="font-mono text-lg font-bold text-amber-300 tabular-nums">
                      {formatINR(order.totalAmount)}
                    </p>
                    <p className="text-xs text-slate-300 font-mono tabular-nums">
                      Qty {order.quantity.toLocaleString('en-IN')} · {order.status.replace('_', ' ')}
                    </p>
                  </div>
                </div>

                {order.status === 'refunded' ? (
                  <p className="text-xs text-violet-300 pt-2 border-t border-violet-300/12">
                    Refunded {formatINR(order.refundedAmount)} to customer wallet.
                    {order.adminNote ? ` · ${order.adminNote}` : ''}
                  </p>
                ) : (
                  <div className="pt-3 border-t border-violet-300/12 space-y-2.5">
                    <input
                      type="text"
                      placeholder="Admin note or refund reason"
                      value={orderNotes[order.id] ?? order.adminNote}
                      onChange={(e) =>
                        setOrderNotes((prev) => ({ ...prev, [order.id]: e.target.value }))
                      }
                      className="input-dark w-full min-h-[42px] px-3.5 rounded-xl text-sm"
                    />
                    <div className="flex flex-wrap gap-2">
                      {(['pending', 'in_progress', 'completed', 'cancelled'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleOrderStatus(order, st)}
                          className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold capitalize transition cursor-pointer ${
                            order.status === st
                              ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                              : 'border-violet-300/18 bg-[#0e122b] text-slate-300 hover:border-violet-300/40'
                          }`}
                        >
                          {st.replace('_', ' ')}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => handleRefundOrder(order)}
                        className="min-h-[40px] px-4 rounded-xl border border-violet-400/45 bg-violet-600/25 hover:bg-violet-600/40 text-xs font-semibold text-violet-100 inline-flex items-center gap-1.5 cursor-pointer ml-auto"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Refund {formatINR(order.totalAmount)}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Section: Services & Prices */}
      {section === 'services' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleServiceSubmit} className="lg:col-span-5 glossy-card rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">
                {editingServiceId ? 'Edit Service' : 'Add Service'}
              </h2>
              {editingServiceId && (
                <button
                  type="button"
                  onClick={resetServiceForm}
                  className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="srv-platform" className="block text-xs font-medium text-slate-300 mb-1">
                  Category
                </label>
                <select
                  id="srv-platform"
                  value={srvPlatform}
                  onChange={(e) => setSrvPlatform(e.target.value as PlatformCategory)}
                  className="input-dark w-full min-h-[46px] px-3 rounded-xl text-sm"
                >
                  <option value="instagram">Instagram</option>
                  <option value="facebook">Facebook</option>
                  <option value="youtube">YouTube</option>
                </select>
              </div>
              <div>
                <label htmlFor="srv-quality" className="block text-xs font-medium text-slate-300 mb-1">
                  Quality Tier
                </label>
                <select
                  id="srv-quality"
                  value={srvQuality}
                  onChange={(e) => setSrvQuality(e.target.value as ServiceQuality)}
                  className="input-dark w-full min-h-[46px] px-3 rounded-xl text-sm"
                >
                  <option value="normal">Basic / Silver</option>
                  <option value="best">Pro / Gold</option>
                  <option value="premium">Premium / VIP</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="srv-name" className="block text-xs font-medium text-slate-300 mb-1">
                Service Name
              </label>
              <input
                id="srv-name"
                type="text"
                required
                value={srvName}
                onChange={(e) => setSrvName(e.target.value)}
                placeholder="e.g., Instagram Reel Likes"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
              />
            </div>

            <div>
              <label htmlFor="srv-desc" className="block text-xs font-medium text-slate-300 mb-1">
                Description
              </label>
              <input
                id="srv-desc"
                type="text"
                value={srvDesc}
                onChange={(e) => setSrvDesc(e.target.value)}
                placeholder="Short description shown to customers"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="srv-rate" className="block text-xs font-medium text-slate-300 mb-1">
                  Rate / 1K (₹)
                </label>
                <input
                  id="srv-rate"
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={srvRate}
                  onChange={(e) => setSrvRate(e.target.value)}
                  className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="srv-min" className="block text-xs font-medium text-slate-300 mb-1">
                  Min Qty
                </label>
                <input
                  id="srv-min"
                  type="number"
                  min={1}
                  required
                  value={srvMin}
                  onChange={(e) => setSrvMin(e.target.value)}
                  className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="srv-max" className="block text-xs font-medium text-slate-300 mb-1">
                  Max Qty
                </label>
                <input
                  id="srv-max"
                  type="number"
                  min={1}
                  required
                  value={srvMax}
                  onChange={(e) => setSrvMax(e.target.value)}
                  className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="srv-note" className="block text-xs font-medium text-slate-300 mb-1">
                Queue / Delivery Note
              </label>
              <input
                id="srv-note"
                type="text"
                value={srvNote}
                onChange={(e) => setSrvNote(e.target.value)}
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm"
              />
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={srvActive}
                onChange={(e) => setSrvActive(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
              Visible to customers
            </label>

            <button
              type="submit"
              disabled={savingService}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingService ? 'Saving...' : editingServiceId ? 'Update Service' : 'Add Service'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {/* Platform & Quality filters */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(['all', 'instagram', 'facebook', 'youtube'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setServicePlatformFilter(p)}
                    className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                      servicePlatformFilter === p
                        ? 'border-violet-400/65 bg-violet-500/20 text-white'
                        : 'border-violet-300/15 bg-[#0e122b]/70 text-slate-300 hover:border-violet-300/35'
                    }`}
                  >
                    {p === 'all' ? 'All Apps' : PLATFORM_META[p].label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(['all', ...SERVICE_QUALITIES] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setServiceQualityFilter(q)}
                    className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                      serviceQualityFilter === q
                        ? q === 'all'
                          ? 'border-amber-400/60 bg-amber-500/18 text-amber-200'
                          : QUALITY_META[q].activeClass
                        : 'border-violet-300/15 bg-[#0e122b]/70 text-slate-300 hover:border-violet-300/35'
                    }`}
                  >
                    {q !== 'all' && <QualityTierIcon quality={q} className="w-3.5 h-3.5" />}
                    <span>{q === 'all' ? 'All Tiers' : QUALITY_META[q].label}</span>
                  </button>
                ))}
              </div>
            </div>

            {overview.services
              .filter(
                (srv) =>
                  (servicePlatformFilter === 'all' || srv.platform === servicePlatformFilter) &&
                  (serviceQualityFilter === 'all' || (srv.quality || 'normal') === serviceQualityFilter),
              )
              .map((srv) => {
                const q = srv.quality || 'normal';
                const qMeta = QUALITY_META[q];
                return (
                  <div
                    key={srv.id}
                    className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${qMeta.cardClass}`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <PlatformGlyph
                          platform={srv.platform}
                          className={`w-4 h-4 ${PLATFORM_META[srv.platform].accentClass}`}
                        />
                        <span>{PLATFORM_META[srv.platform].label}</span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${qMeta.badgeClass}`}
                        >
                          <QualityTierIcon quality={q} className="w-3 h-3" />
                          <span>{qMeta.label}</span>
                        </span>
                        <span>·</span>
                        <span>{srv.active ? 'Active' : 'Paused'}</span>
                      </div>
                      <p className="font-display font-semibold text-base text-white mt-0.5 truncate">
                        {srv.name}
                      </p>
                      <p className="text-xs text-slate-400 tabular-nums">
                        {formatINR(srv.ratePer1000)} / 1,000 · Min {srv.minQuantity.toLocaleString('en-IN')} · Max{' '}
                        {srv.maxQuantity.toLocaleString('en-IN')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditService(srv)}
                        className="min-h-[40px] px-3.5 rounded-xl border border-violet-300/22 bg-[#121633] text-xs font-semibold text-slate-200 hover:border-amber-400/50 cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteService(srv.id)}
                        aria-label={`Delete ${srv.name}`}
                        className="min-h-[40px] min-w-[40px] rounded-xl border border-rose-400/25 bg-rose-500/10 flex items-center justify-center text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Section: Payment QR Upload */}
      {section === 'qr' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <form onSubmit={(e) => handleSavePaymentSettings(e, false)} className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Upload or Replace Payment QR</h2>

            <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-[#0a0d22]/85 border border-violet-300/18">
              {pendingQrDataUrl || (overview.paymentSettings.qrImageAvailable && overview.paymentSettings.qrImageUrl) ? (
                <div className="p-2 bg-white rounded-2xl">
                  <img
                    src={pendingQrDataUrl || overview.paymentSettings.qrImageUrl || ''}
                    alt="Current payment QR preview"
                    className="h-48 w-48 object-contain"
                  />
                </div>
              ) : (
                <div className="h-40 w-40 rounded-2xl border border-dashed border-violet-300/35 flex flex-col items-center justify-center gap-2 text-slate-400">
                  <QrCode className="w-8 h-8" />
                  <span className="text-xs">No QR uploaded</span>
                </div>
              )}

              <label className="min-h-[44px] px-4 rounded-xl border border-amber-400/45 bg-amber-500/14 text-xs font-semibold text-amber-200 hover:bg-amber-500/24 inline-flex items-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4" />
                Choose PNG / JPG / WebP
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleQrFileChange}
                  className="hidden"
                />
              </label>
            </div>

            <div>
              <label htmlFor="qr-label" className="block text-xs font-medium text-slate-300 mb-1">
                Account Label
              </label>
              <input
                id="qr-label"
                type="text"
                value={accountLabel}
                onChange={(e) => setAccountLabel(e.target.value)}
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
              />
            </div>

            <div>
              <label htmlFor="qr-upi" className="block text-xs font-medium text-slate-300 mb-1">
                UPI ID (shown under QR)
              </label>
              <input
                id="qr-upi"
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="yourname@upi"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>

            <div>
              <label htmlFor="qr-instructions" className="block text-xs font-medium text-slate-300 mb-1">
                Customer Instructions
              </label>
              <textarea
                id="qr-instructions"
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                className="input-dark w-full p-3.5 rounded-xl text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="submit"
                disabled={savingQr}
                className="gold-button flex-1 min-h-[48px] px-5 rounded-2xl text-sm font-bold cursor-pointer disabled:opacity-50"
              >
                {savingQr ? 'Saving...' : 'Save Payment QR'}
              </button>
              {overview.paymentSettings.qrImageAvailable && (
                <button
                  type="button"
                  disabled={savingQr}
                  onClick={(e) => handleSavePaymentSettings(e, true)}
                  className="min-h-[48px] px-4 rounded-2xl border border-rose-400/35 bg-rose-500/12 text-sm font-semibold text-rose-200 cursor-pointer"
                >
                  Remove QR
                </button>
              )}
            </div>
          </form>

          {!status?.envManaged && (
            <form onSubmit={handlePasswordChange} className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
              <h2 className="text-lg font-semibold text-white">Change Admin Password</h2>
              <div>
                <label htmlFor="adm-cur-pass" className="block text-xs font-medium text-slate-300 mb-1">
                  Current Password
                </label>
                <input
                  id="adm-cur-pass"
                  type="password"
                  required
                  value={curPass}
                  onChange={(e) => setCurPass(e.target.value)}
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
                />
              </div>
              <div>
                <label htmlFor="adm-new-pass" className="block text-xs font-medium text-slate-300 mb-1">
                  New Password (min 8 characters)
                </label>
                <input
                  id="adm-new-pass"
                  type="password"
                  required
                  minLength={8}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
                />
              </div>
              <button
                type="submit"
                className="min-h-[48px] w-full rounded-2xl bg-violet-600/85 hover:bg-violet-500 text-sm font-semibold text-white cursor-pointer"
              >
                Update Password
              </button>
            </form>
          )}
        </div>
      )}

      {/* Section: Support Management */}
      {section === 'support' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveSupportSettings} className="lg:col-span-5 glossy-card rounded-3xl p-5 space-y-3.5">
            <h2 className="text-lg font-semibold text-white">Support Contact Details</h2>
            <div>
              <label htmlFor="sup-wa" className="block text-xs font-medium text-slate-300 mb-1">
                WhatsApp Number (with country code, e.g. 919876543210)
              </label>
              <input
                id="sup-wa"
                type="text"
                value={supWhatsapp}
                onChange={(e) => setSupWhatsapp(e.target.value)}
                placeholder="919876543210"
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="sup-tg" className="block text-xs font-medium text-slate-300 mb-1">
                Telegram Username (without @)
              </label>
              <input
                id="sup-tg"
                type="text"
                value={supTelegram}
                onChange={(e) => setSupTelegram(e.target.value)}
                placeholder="studiowalehub"
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="sup-email" className="block text-xs font-medium text-slate-300 mb-1">
                Support Email
              </label>
              <input
                id="sup-email"
                type="email"
                value={supEmail}
                onChange={(e) => setSupEmail(e.target.value)}
                placeholder="support@example.com"
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm"
              />
            </div>
            <div>
              <label htmlFor="sup-hours" className="block text-xs font-medium text-slate-300 mb-1">
                Support Hours
              </label>
              <input
                id="sup-hours"
                type="text"
                value={supHours}
                onChange={(e) => setSupHours(e.target.value)}
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm"
              />
            </div>
            <div>
              <label htmlFor="sup-welcome" className="block text-xs font-medium text-slate-300 mb-1">
                Help Desk Message
              </label>
              <textarea
                id="sup-welcome"
                rows={3}
                value={supWelcome}
                onChange={(e) => setSupWelcome(e.target.value)}
                className="input-dark w-full p-3.5 rounded-xl text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={savingSupport}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold cursor-pointer disabled:opacity-50"
            >
              {savingSupport ? 'Saving...' : 'Save Support Settings'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {overview.tickets.length === 0 ? (
              <div className="glossy-card-soft rounded-3xl p-8 text-center text-slate-400">
                No customer support tickets yet.
              </div>
            ) : (
              overview.tickets.map((tkt) => (
                <div key={tkt.id} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div>
                      <p className="text-xs text-slate-400 font-mono tabular-nums">
                        {tkt.id} · {tkt.guestId} · {formatDateTime(tkt.createdAt)}
                        {tkt.referenceId ? ` · Ref: ${tkt.referenceId}` : ''}
                      </p>
                      <h3 className="font-display text-base font-semibold text-white mt-0.5">
                        {tkt.subject}
                      </h3>
                    </div>
                    <span className="text-xs font-semibold capitalize text-amber-300 shrink-0">
                      {tkt.status}
                    </span>
                  </div>
                  <p className="text-sm text-slate-300 whitespace-pre-wrap">{tkt.message}</p>
                  <div className="pt-3 border-t border-violet-300/12 space-y-2">
                    <textarea
                      rows={2}
                      placeholder="Write admin reply..."
                      value={ticketReplies[tkt.id] ?? tkt.adminReply}
                      onChange={(e) =>
                        setTicketReplies((prev) => ({ ...prev, [tkt.id]: e.target.value }))
                      }
                      className="input-dark w-full p-3 rounded-xl text-sm"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleTicketAction(tkt.id, 'replied', tkt.adminReply)}
                        className="min-h-[40px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white cursor-pointer"
                      >
                        Send Reply
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTicketAction(tkt.id, 'resolved', tkt.adminReply)}
                        className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                      >
                        Mark Resolved
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Section: Refer & Earn Settings & Log */}
      {section === 'referrals' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveReferralSettings} className="lg:col-span-5 glossy-card rounded-3xl p-5 space-y-4">
            <h2 className="text-lg font-semibold text-white">Refer &amp; Earn Settings</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Commissions are credited automatically only after you manually verify and approve a referred friend&apos;s deposit.
            </p>
            <label className="flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={refEnabled}
                onChange={(e) => setRefEnabled(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
              Enable Refer &amp; Earn program
            </label>
            <div>
              <label htmlFor="ref-pct" className="block text-xs font-medium text-slate-300 mb-1">
                Bonus Percent on Verified Deposit (%)
              </label>
              <input
                id="ref-pct"
                type="number"
                min={0}
                max={50}
                step="0.5"
                required
                value={refPercent}
                onChange={(e) => setRefPercent(e.target.value)}
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="ref-min" className="block text-xs font-medium text-slate-300 mb-1">
                Minimum Verified Deposit for Bonus (₹)
              </label>
              <input
                id="ref-min"
                type="number"
                min={1}
                step="1"
                required
                value={refMinDeposit}
                onChange={(e) => setRefMinDeposit(e.target.value)}
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={savingRef}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold cursor-pointer disabled:opacity-50"
            >
              {savingRef ? 'Saving...' : 'Save Referral Rules'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-baseline justify-between px-1">
              <h2 className="text-lg font-semibold text-white">Referral Activity</h2>
              <span className="text-xs text-amber-300 font-mono tabular-nums">
                Total paid: {formatINR(overview.stats.totalReferralPayouts)}
              </span>
            </div>
            {overview.referrals.length === 0 ? (
              <div className="glossy-card-soft rounded-3xl p-8 text-center text-slate-400">
                No referrals recorded yet.
              </div>
            ) : (
              overview.referrals.map((r) => (
                <div key={r.id} className="glossy-card-soft rounded-2xl p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-mono text-white truncate">
                      {r.referrerGuestId} → {r.referredGuestId}
                    </p>
                    <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                      {r.qualifyingDeposits} qualifying deposits · {formatDateTime(r.createdAt)}
                    </p>
                  </div>
                  <span className="font-mono text-sm font-bold text-amber-300 tabular-nums shrink-0">
                    {formatINR(r.bonusEarned)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Section: Customers & Manual Wallet Credit */}
      {section === 'wallets' && overview && (
        <section className="space-y-4">
          {creditTarget && (
            <form onSubmit={handleManualCredit} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3 border-amber-400/40">
              <p className="text-sm font-semibold text-white">
                Manual Wallet Credit · <span className="font-mono text-amber-300">{creditTarget}</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  required
                  placeholder="Amount (₹)"
                  value={creditAmount}
                  onChange={(e) => setCreditAmount(e.target.value)}
                  className="input-dark min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
                <input
                  type="text"
                  placeholder="Reason / reference"
                  value={creditReason}
                  onChange={(e) => setCreditReason(e.target.value)}
                  className="input-dark min-h-[44px] px-3.5 rounded-xl text-sm"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="gold-button flex-1 min-h-[44px] rounded-xl text-sm font-bold cursor-pointer"
                  >
                    Credit
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreditTarget(null)}
                    className="min-h-[44px] px-3 rounded-xl border border-violet-300/20 text-xs text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </form>
          )}

          {overview.customers.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              No guest accounts yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {overview.customers.map((customer) => (
                <div key={customer.guestId} className="glossy-card-soft rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-sm font-semibold text-white">
                      {customer.guestId}
                      {customer.displayName ? (
                        <span className="font-sans font-medium text-slate-300 ml-2">
                          {customer.displayName}
                        </span>
                      ) : null}
                      {customer.username ? (
                        <span className="text-amber-300 ml-2">@{customer.username}</span>
                      ) : null}
                    </p>
                    <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                      {customer.contactPhone ? `${customer.contactPhone} · ` : ''}
                      {customer.contactEmail ? `${customer.contactEmail} · ` : ''}
                      {customer.orderCount} orders · {customer.pendingPayments} pending deposits · Joined{' '}
                      {formatDateTime(customer.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-base font-bold text-amber-300 tabular-nums">
                      {formatINR(customer.walletBalance)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCreditTarget(customer.guestId)}
                      className="min-h-[40px] px-3.5 rounded-xl border border-amber-400/35 bg-amber-500/14 text-xs font-semibold text-amber-200 hover:bg-amber-500/24 cursor-pointer"
                    >
                      Credit Wallet
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
