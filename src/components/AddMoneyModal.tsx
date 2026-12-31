import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  History,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type { AppSettingsDoc, BankDetails, PaymentRequestRecord, PaymentSettings } from '../types';
import { formatDateTime, formatINR } from '../lib/api';
import {
  DEFAULT_MERCHANT_EXTERNAL_QR_URL,
  DEFAULT_MERCHANT_UPI_ID,
  fetchAppSettingsOnce,
  hasBankDetails,
  subscribeAppSettings,
} from '../lib/appSettings';

interface AddMoneyModalProps {
  open: boolean;
  initialAmount?: number;
  guestId: string;
  paymentSettings: PaymentSettings;
  bankDetails?: BankDetails;
  payments: PaymentRequestRecord[];
  refreshing: boolean;
  razorpayAutoPayEnabled?: boolean;
  onRefreshStatus: () => void;
  onClose: () => void;
  onSubmitPayment: (payload: {
    amount: number;
    utrReference: string;
    senderNote: string;
  }) => Promise<PaymentRequestRecord>;
  onCreateRazorpayLink?: (amount: number) => Promise<{
    payment: PaymentRequestRecord;
    paymentLinkId: string;
    shortUrl: string;
  }>;
  onVerifyRazorpayPayment?: (payload: {
    paymentLinkId?: string;
    paymentId?: string;
  }) => Promise<{
    ok: boolean;
    paid: boolean;
    alreadyCredited?: boolean;
    status?: string;
    payment: PaymentRequestRecord;
    walletBalance: number;
  }>;
}

type PaymentMethodId = 'all_upi' | 'qr' | 'bank';
type ModalStep = 'pay' | 'auto_pay' | 'verify' | 'status' | 'history';

const PRESET_AMOUNTS = [1, 10, 50, 100];
const MIN_DEPOSIT_INR = 1;

function isValidUpiId(upiId: string): boolean {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/.test(upiId.trim());
}

function generateUniqueTxnRef(): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `SWH${ts}${rand}`;
}

function isMerchantUpiId(upiId: string): boolean {
  const clean = upiId.trim().toLowerCase();
  return (
    clean.includes('.rzp@') ||
    clean.startsWith('paytmqr') ||
    clean.startsWith('bharatpe') ||
    clean.startsWith('q') && clean.includes('@ybl')
  );
}

function buildSafeUpiQuery(
  upiId: string,
  accountLabel: string,
  amount: number,
): string {
  const cleanUpi = upiId.trim();
  const rounded = Number(amount.toFixed(2));
  const cleanAmount = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  const cleanName =
    (accountLabel || 'Studio Wale')
      .replace(/[^a-zA-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40) || 'Studio Wale';

  const params = [
    `pa=${encodeURIComponent(cleanUpi)}`,
    `pn=${encodeURIComponent(cleanName)}`,
  ];
  if (cleanUpi.toLowerCase() === DEFAULT_MERCHANT_UPI_ID) {
    params.push('mc=5942', 'mode=19', 'tr=UIMhWrO96AKpKVqrv2');
  } else if (isMerchantUpiId(cleanUpi)) {
    params.push('mc=5942');
  }
  params.push(`am=${encodeURIComponent(cleanAmount)}`, 'cu=INR');
  return params.join('&');
}

export function AddMoneyModal({
  open,
  initialAmount,
  guestId,
  paymentSettings,
  bankDetails,
  payments,
  refreshing,
  razorpayAutoPayEnabled = false,
  onRefreshStatus,
  onClose,
  onSubmitPayment,
  onCreateRazorpayLink,
  onVerifyRazorpayPayment,
}: AddMoneyModalProps) {
  const [step, setStep] = useState<ModalStep>('pay');
  const [amount, setAmount] = useState<string>(
    initialAmount && initialAmount >= MIN_DEPOSIT_INR
      ? String(initialAmount)
      : initialAmount
        ? String(MIN_DEPOSIT_INR)
        : '100',
  );
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodId>('all_upi');
  const [txnRef, setTxnRef] = useState<string>(() => generateUniqueTxnRef());
  const [utrReference, setUtrReference] = useState('');
  const [senderNote, setSenderNote] = useState('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [preferDynamicQr, setPreferDynamicQr] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [autoPayLink, setAutoPayLink] = useState<{
    paymentLinkId: string;
    shortUrl: string;
    paymentId: string;
    amount: number;
  } | null>(null);
  const [autoPayCreating, setAutoPayCreating] = useState(false);
  const [autoPayVerifying, setAutoPayVerifying] = useState(false);
  const [autoPayInfo, setAutoPayInfo] = useState<string | null>(null);
  const [trackedPaymentId, setTrackedPaymentId] = useState<string | null>(null);
  const [trackedFallback, setTrackedFallback] = useState<PaymentRequestRecord | null>(null);
  const [livePaymentOverride, setLivePaymentOverride] = useState<PaymentSettings | null>(null);
  const [liveBankOverride, setLiveBankOverride] = useState<BankDetails | null>(null);
  const [showManualUtr, setShowManualUtr] = useState(false);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => setIsOffline(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Live Supabase fetch + realtime subscription (app_settings) whenever modal opens
  useEffect(() => {
    if (!open) return;
    let active = true;
    const applyCloud = (cloud: AppSettingsDoc | null) => {
      if (!active || !cloud) return;
      setLivePaymentOverride({
        qrImageAvailable: Boolean(cloud.qrImageUrl),
        qrImageUrl: cloud.qrImageUrl || null,
        upiId: cloud.upiId,
        accountLabel: cloud.accountLabel || 'STUDIO WALE HUB',
        instructions: cloud.instructions,
        updatedAt: typeof cloud.updatedAt === 'string' ? cloud.updatedAt : '',
      });
      setLiveBankOverride(cloud.bankDetails);
      setQrFailed(false);
    };

    void fetchAppSettingsOnce().then(applyCloud);
    const unsubscribe = subscribeAppSettings(applyCloud);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [open]);

  // Auto-verify Razorpay link cleanly when user returns to the app after paying
  useEffect(() => {
    if (!open || step !== 'auto_pay' || !autoPayLink || !onVerifyRazorpayPayment) return;
    const checkOnReturn = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      if (autoPayVerifying) return;
      setAutoPayVerifying(true);
      void onVerifyRazorpayPayment({
        paymentLinkId: autoPayLink.paymentLinkId,
        paymentId: autoPayLink.paymentId,
      })
        .then((res) => {
          if (res.paid) {
            setTrackedPaymentId(res.payment.id);
            setTrackedFallback(res.payment);
            setAutoPayInfo(null);
            setStep('status');
          }
        })
        .catch(() => undefined)
        .finally(() => {
          setAutoPayVerifying(false);
        });
    };
    const timer = window.setInterval(checkOnReturn, 4000);
    window.addEventListener('focus', checkOnReturn);
    document.addEventListener('visibilitychange', checkOnReturn);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', checkOnReturn);
      document.removeEventListener('visibilitychange', checkOnReturn);
    };
  }, [open, step, autoPayLink, onVerifyRazorpayPayment, autoPayVerifying]);

  const trackedApproved = Boolean(
    trackedPaymentId && payments.some((p) => p.id === trackedPaymentId && p.status === 'approved'),
  );
  useEffect(() => {
    if (open && step === 'auto_pay' && trackedApproved) {
      setAutoPayInfo(null);
      setStep('status');
    }
  }, [open, step, trackedApproved]);

  if (!open) return null;

  const effectivePayment = livePaymentOverride ?? paymentSettings;
  const effectiveBank = liveBankOverride ?? bankDetails;
  const showBankTransfer = hasBankDetails(effectiveBank);

  const parsedAmount = Number(amount);
  const isValidAmount =
    Number.isFinite(parsedAmount) && parsedAmount >= MIN_DEPOSIT_INR && parsedAmount <= 1000000000;
  const trimmedUpiId = effectivePayment.upiId.trim();
  const hasUpiId = isValidUpiId(trimmedUpiId);
  const hasVerifiedMerchantUpi = isMerchantUpiId(trimmedUpiId);
  const resolvedQrImageUrl =
    effectivePayment.qrImageUrl ||
    (trimmedUpiId.toLowerCase() === DEFAULT_MERCHANT_UPI_ID
      ? DEFAULT_MERCHANT_EXTERNAL_QR_URL
      : '');
  const hasResolvedQr = Boolean(resolvedQrImageUrl);
  const canPayOnline = !isOffline && isValidAmount;
  const upiQuery =
    hasUpiId && isValidAmount
      ? buildSafeUpiQuery(trimmedUpiId, effectivePayment.accountLabel, parsedAmount)
      : '';
  const universalUpiUri = upiQuery ? `upi://pay?${upiQuery}` : '';
  const dynamicQrUrl = universalUpiUri
    ? `https://quickchart.io/qr?text=${encodeURIComponent(universalUpiUri)}&size=240&margin=2`
    : '';

  const liveTrackedPayment = trackedPaymentId
    ? payments.find((p) => p.id === trackedPaymentId) ?? trackedFallback
    : trackedFallback;

  async function handleCopyUpi() {
    if (!trimmedUpiId) return;
    try {
      await navigator.clipboard.writeText(trimmedUpiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handleCopyText(field: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handleDownloadQrImage(src: string, fileLabel: string) {
    if (!src) return;
    const isData = src.startsWith('data:');
    const ext = isData && src.includes('image/png') ? 'png' : isData && src.includes('image/webp') ? 'webp' : 'jpg';
    const fileName = `${fileLabel}.${ext}`;
    try {
      let href = src;
      let shouldRevoke = false;
      if (!isData) {
        const res = await fetch(src);
        if (!res.ok) throw new Error('Fetch failed');
        const blob = await res.blob();
        href = URL.createObjectURL(blob);
        shouldRevoke = true;
      }
      const link = document.createElement('a');
      link.href = href;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      if (shouldRevoke) URL.revokeObjectURL(href);
    } catch {
      window.open(src, '_blank', 'noopener,noreferrer');
    }
  }

  function handleGenerateQrOrPay(method: PaymentMethodId) {
    setErrorMsg(null);
    if (!isValidAmount) {
      setErrorMsg(`Minimum amount is ₹${MIN_DEPOSIT_INR}.`);
      return;
    }
    const freshRef = generateUniqueTxnRef();
    setTxnRef(freshRef);
    setQrFailed(false);
    setSelectedMethod(method);
    setSenderNote(
      method === 'bank'
        ? `Bank Transfer · Ref ${freshRef}`
        : `All UPI Apps · Ref ${freshRef}`,
    );
    setStep('verify');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (isOffline) {
      setErrorMsg('Internet connection is required to submit payment verification.');
      return;
    }
    if (!isValidAmount) {
      setErrorMsg(`Minimum deposit amount is ₹${MIN_DEPOSIT_INR}.`);
      return;
    }
    const cleanUtr = utrReference.trim().replace(/[^A-Za-z0-9]/g, '');
    if (cleanUtr.length < 6) {
      setErrorMsg('Enter your valid UTR / transaction reference (at least 6 letters or digits).');
      return;
    }

    setSubmitting(true);
    try {
      const noteWithRef = senderNote.trim()
        ? `${senderNote.trim()} (${txnRef})`
        : `UPI Ref ${txnRef}`;
      const created = await onSubmitPayment({
        amount: parsedAmount,
        utrReference: utrReference.trim().toUpperCase(),
        senderNote: noteWithRef.slice(0, 240),
      });
      setTrackedPaymentId(created.id);
      setTrackedFallback(created);
      setUtrReference('');
      setStep('status');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit payment request.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartAutoPay() {
    setErrorMsg(null);
    setAutoPayInfo(null);
    if (isOffline) {
      setErrorMsg('Internet connection is required for automatic payment.');
      return;
    }
    if (!isValidAmount) {
      setErrorMsg(`Minimum amount is ₹${MIN_DEPOSIT_INR}.`);
      return;
    }
    if (!onCreateRazorpayLink) {
      setErrorMsg('Automatic payment is not available right now.');
      return;
    }
    setAutoPayCreating(true);
    try {
      const res = await onCreateRazorpayLink(parsedAmount);
      setAutoPayLink({
        paymentLinkId: res.paymentLinkId,
        shortUrl: res.shortUrl,
        paymentId: res.payment.id,
        amount: parsedAmount,
      });
      setTrackedPaymentId(res.payment.id);
      setTrackedFallback(res.payment);
      setStep('auto_pay');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start automatic payment link.');
    } finally {
      setAutoPayCreating(false);
    }
  }

  async function handleVerifyAutoPay() {
    if (!autoPayLink || !onVerifyRazorpayPayment) return;
    setErrorMsg(null);
    setAutoPayInfo(null);
    setAutoPayVerifying(true);
    try {
      const res = await onVerifyRazorpayPayment({
        paymentLinkId: autoPayLink.paymentLinkId,
        paymentId: autoPayLink.paymentId,
      });
      if (res.paid) {
        setTrackedPaymentId(res.payment.id);
        setTrackedFallback(res.payment);
        setStep('status');
      } else {
        setAutoPayInfo(
          `Payment status is "${res.status || 'created'}". Complete payment first, then tap Verify again (wallet credits automatically once paid).`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not verify payment status.');
    } finally {
      setAutoPayVerifying(false);
    }
  }

  function handleCloseReset() {
    setStep('pay');
    setSelectedMethod('all_upi');
    setErrorMsg(null);
    setAutoPayLink(null);
    setAutoPayInfo(null);
    setTrackedPaymentId(null);
    setTrackedFallback(null);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm px-0 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-money-title"
    >
      <div className="glossy-card w-full sm:max-w-lg max-h-[calc(100dvh-max(1.25rem,env(safe-area-inset-top,0px)))] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="add-money-title" className="text-xl sm:text-2xl font-bold text-white">
              {step === 'history'
                ? 'Payment History'
                : step === 'pay'
                  ? 'Add Funds'
                  : step === 'auto_pay'
                    ? 'Instant Auto-Pay'
                    : step === 'verify'
                      ? selectedMethod === 'bank'
                        ? 'Bank Transfer & Verify'
                        : 'Scan & Pay via UPI'
                      : 'Payment Status'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {guestId ? `Account ${guestId}` : 'Offline mode'}
              {step === 'verify' && isValidAmount ? ` · ${formatINR(parsedAmount)} · ${txnRef}` : ''}
              {step === 'auto_pay' && autoPayLink
                ? ` · ${formatINR(autoPayLink.amount)} · ${autoPayLink.paymentLinkId}`
                : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setStep((prev) => (prev === 'history' ? 'pay' : 'history'))}
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                step === 'history'
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                  : 'border-violet-300/20 bg-[#0d1027]/80 text-slate-200 hover:border-amber-400/45'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>{step === 'history' ? 'Add Funds' : `History (${payments.length})`}</span>
            </button>
            <button
              type="button"
              onClick={handleCloseReset}
              aria-label="Close Add Funds dialog"
              className="min-h-[40px] min-w-[40px] rounded-xl border border-violet-300/20 bg-[#0d1027]/80 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {isOffline && (
          <div className="rounded-2xl border border-amber-400/35 bg-amber-500/12 p-3 flex items-start gap-2.5 text-xs text-amber-100">
            <WifiOff className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Internet required for payment.</strong> Offline me baki features dekh sakte hain; payment ke liye internet on karein.
            </p>
          </div>
        )}

        {errorMsg && (step === 'history' || step === 'status') && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-sm text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        {/* PAYMENT HISTORY VIEW (Pending / Success / Failed) */}
        {step === 'history' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-400">
                All deposits are tracked below (Pending / Success / Failed).
              </p>
              <button
                type="button"
                onClick={onRefreshStatus}
                disabled={refreshing || isOffline}
                className="min-h-[36px] px-3 rounded-xl border border-violet-300/20 bg-[#121636] text-xs font-semibold text-slate-200 hover:border-amber-400/50 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {payments.length === 0 ? (
              <div className="rounded-2xl border border-violet-300/15 bg-[#0a0d22]/85 p-6 text-center text-sm text-slate-400">
                No deposits submitted yet. Choose an amount to generate a UPI QR code.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[55dvh] overflow-y-auto pr-1">
                {payments.map((pay) => {
                  const statusMeta =
                    pay.status === 'approved'
                      ? {
                          label: 'Success',
                          badge: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
                        }
                      : pay.status === 'rejected'
                        ? {
                            label: 'Failed',
                            badge: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
                          }
                        : {
                            label: 'Pending',
                            badge: 'border-amber-400/40 bg-amber-500/15 text-amber-300',
                          };
                  return (
                    <div
                      key={pay.id}
                      className="rounded-2xl border border-violet-300/16 bg-[#0a0d22]/90 p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-base font-bold text-white tabular-nums">
                          {formatINR(pay.amount)}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-lg border ${statusMeta.badge}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-400 font-mono">
                        <span className="truncate">UTR: {pay.utrReference}</span>
                        <span className="shrink-0">{formatDateTime(pay.createdAt)}</span>
                      </div>
                      {pay.adminNote && (
                        <p className="text-xs text-slate-300 pt-0.5">{pay.adminNote}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => setStep('pay')}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold cursor-pointer"
            >
              Add Money Now
            </button>
          </div>
        )}

        {/* STEP 1: Amount Input + Quick Presets + Unified All UPI Apps + Generate QR Code */}
        {step === 'pay' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-violet-300/20 bg-[#0b0e24]/85 p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-11 w-11 rounded-2xl bg-gradient-to-br from-amber-500/25 to-violet-500/30 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
                  <Smartphone className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">All UPI Apps Supported</p>
                  <p className="text-xs text-slate-400 truncate">
                    PhonePe · Google Pay · Paytm · BHIM · Any UPI
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 text-emerald-300 shrink-0">
                Active
              </span>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="deposit-amount" className="text-sm font-semibold text-white">
                  Enter Custom Amount (₹)
                </label>
                <span className="text-xs font-medium text-amber-300/90 tabular-nums">
                  Minimum ₹{MIN_DEPOSIT_INR}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {PRESET_AMOUNTS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setAmount(String(preset));
                    }}
                    className={`min-h-[44px] rounded-xl border text-xs font-mono tabular-nums font-semibold transition cursor-pointer ${
                      Number(amount) === preset
                        ? 'border-amber-400/65 bg-amber-500/22 text-amber-200'
                        : 'border-violet-300/18 bg-[#0b0e24]/70 text-slate-300 hover:border-violet-300/35'
                    }`}
                  >
                    {formatINR(preset)}
                  </button>
                ))}
              </div>

              <input
                id="deposit-amount"
                type="number"
                min={MIN_DEPOSIT_INR}
                max={1000000000}
                step="0.01"
                required
                value={amount}
                onChange={(e) => {
                  setErrorMsg(null);
                  setAmount(e.target.value);
                }}
                placeholder="Enter amount (₹1 or more)"
                className="input-dark w-full min-h-[52px] px-4 rounded-2xl text-lg font-mono tabular-nums"
              />
            </div>

            {!hasUpiId && !effectivePayment.qrImageAvailable && !showBankTransfer && !isOffline && (
              <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100 leading-relaxed">
                Payment details are not configured yet. Please check back shortly or contact support.
              </div>
            )}

            {/* Quick Live Payment Preview (QR / UPI ID / Bank Copy) */}
            {(hasResolvedQr || hasUpiId || showBankTransfer) && (
              <div className="rounded-2xl border border-violet-300/18 bg-[#0a0d22]/85 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Direct Payment Details</span>
                  {resolvedQrImageUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownloadQrImage(resolvedQrImageUrl, 'studio-wale-merchant-qr')
                      }
                      className="text-[11px] font-semibold text-amber-200 hover:text-amber-100 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download QR
                    </button>
                  )}
                </div>

                {hasUpiId && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-300/14 bg-[#121636]/75 px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wide text-slate-400">UPI ID</p>
                      <p className="text-xs font-mono font-semibold text-amber-200 truncate">
                        {trimmedUpiId}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText('pay-upi', trimmedUpiId)}
                      className="min-h-[32px] px-2.5 rounded-lg border border-violet-300/20 bg-[#181e46] text-[11px] font-semibold text-amber-200 hover:border-amber-400/50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedField === 'pay-upi' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-300" />
                          <span className="text-emerald-300">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {showBankTransfer && effectiveBank && (
                  <div className="space-y-1.5">
                    {(
                      [
                        { key: 'pay-holder', label: 'Account Holder', value: effectiveBank.accountHolderName, copy: false },
                        { key: 'pay-bank', label: 'Bank Name', value: effectiveBank.bankName, copy: false },
                        { key: 'pay-account', label: 'Account Number', value: effectiveBank.accountNumber, copy: true },
                        { key: 'pay-ifsc', label: 'IFSC Code', value: effectiveBank.ifscCode, copy: true },
                      ] as const
                    )
                      .filter((r) => r.value)
                      .map((row) => (
                        <div
                          key={row.key}
                          className="flex items-center justify-between gap-2 rounded-xl border border-violet-300/12 bg-[#121636]/60 px-3 py-1.5"
                        >
                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-wide text-slate-400">{row.label}</p>
                            <p className="text-xs font-mono font-semibold text-white truncate">
                              {row.value}
                            </p>
                          </div>
                          {row.copy && (
                            <button
                              type="button"
                              onClick={() => void handleCopyText(row.key, row.value)}
                              className="min-h-[30px] px-2.5 rounded-lg border border-violet-300/20 bg-[#181e46] text-[11px] font-semibold text-amber-200 hover:border-amber-400/50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              {copiedField === row.key ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-300" />
                                  <span className="text-emerald-300">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-sm text-rose-200"
                >
                  {errorMsg}
                </div>
              )}

              {razorpayAutoPayEnabled && onCreateRazorpayLink && (
                <button
                  type="button"
                  onClick={() => void handleStartAutoPay()}
                  disabled={!canPayOnline || autoPayCreating}
                  className="gold-button w-full min-h-[54px] px-5 rounded-2xl text-base font-bold transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2.5 cursor-pointer"
                >
                  <Zap className="w-5 h-5" />
                  <span>
                    {autoPayCreating
                      ? 'Creating Instant Pay Link...'
                      : isValidAmount
                        ? `Instant Auto-Pay (${formatINR(parsedAmount)})`
                        : 'Enter ₹1+ for Instant Auto-Pay'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleGenerateQrOrPay('qr')}
                disabled={!canPayOnline || (!hasUpiId && !hasResolvedQr)}
                className={`${
                  razorpayAutoPayEnabled && onCreateRazorpayLink
                    ? 'w-full min-h-[48px] px-4 rounded-2xl border border-amber-400/35 bg-amber-500/12 hover:bg-amber-500/20 text-sm font-semibold text-amber-100'
                    : 'gold-button w-full min-h-[54px] px-5 rounded-2xl text-base font-bold'
                } transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2.5 cursor-pointer`}
              >
                <QrCode className="w-5 h-5" />
                <span>
                  {isValidAmount
                    ? `Generate QR Code (${formatINR(parsedAmount)})`
                    : 'Enter ₹1+ to Generate QR'}
                </span>
              </button>

              {hasUpiId && canPayOnline && (
                <button
                  type="button"
                  onClick={() => handleGenerateQrOrPay('all_upi')}
                  className="w-full min-h-[48px] px-4 rounded-2xl border border-violet-300/25 bg-[#121636]/90 hover:bg-[#191f49] text-sm font-semibold text-white transition flex items-center justify-between gap-3 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <ExternalLink className="w-4 h-4 text-amber-300" />
                    <span>Pay via UPI ID / QR (PhonePe · GPay · Paytm)</span>
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-300" />
                </button>
              )}

              {showBankTransfer && (
                <button
                  type="button"
                  onClick={() => handleGenerateQrOrPay('bank')}
                  disabled={isOffline || !isValidAmount}
                  className="w-full min-h-[48px] px-4 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 hover:bg-emerald-500/18 disabled:opacity-55 disabled:cursor-not-allowed transition flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Building2 className="w-4 h-4 text-emerald-300 shrink-0" />
                    <span className="text-sm font-semibold text-white truncate">
                      Bank Transfer ({effectiveBank?.bankName || 'IMPS / NEFT'})
                    </span>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-200 shrink-0" />
                </button>
              )}
            </div>

            <div className="rounded-2xl bg-[#0a0d22]/85 border border-violet-300/14 p-3 flex items-start gap-2.5 text-xs text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                {razorpayAutoPayEnabled
                  ? 'Instant Auto-Pay and verified Razorpay UTR deposits credit your wallet automatically within seconds — no manual admin approval needed.'
                  : 'Wallet balance is credited after server-side payment verification or instant gateway confirmation.'}
              </p>
            </div>
          </div>
        )}

        {/* STEP 2A: RAZORPAY INSTANT AUTO-PAY (NO UTR NEEDED) */}
        {step === 'auto_pay' && autoPayLink && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-4 space-y-2.5 text-center">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                <Zap className="w-3.5 h-3.5" />
                Zero-UTR Automatic Credit
              </div>
              <p className="font-display text-3xl font-bold text-white tabular-nums">
                {formatINR(autoPayLink.amount)}
              </p>
              <p className="text-xs text-slate-200 leading-relaxed">
                Niche button dabakar <strong>PhonePe / GPay / Paytm / UPI</strong> se seedha pay karein.
                <br />
                UTR daalne ki zaroorat nahi — payment hote hi wallet <strong>automatically approve</strong> ho jayega.
              </p>
            </div>

            {autoPayInfo && (
              <div className="rounded-2xl border border-amber-400/35 bg-amber-500/12 p-3 text-xs text-amber-100 leading-relaxed">
                {autoPayInfo}
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-sm text-rose-200"
              >
                {errorMsg}
              </div>
            )}

            <div className="space-y-2.5">
              <a
                href={autoPayLink.shortUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="gold-button w-full min-h-[54px] px-5 rounded-2xl text-base font-bold inline-flex items-center justify-center gap-2"
              >
                <ExternalLink className="w-5 h-5" />
                <span>Pay {formatINR(autoPayLink.amount)} Now</span>
              </a>

              <div className="rounded-2xl border border-emerald-400/25 bg-[#0a0d22]/85 px-4 py-3 flex items-center justify-center gap-2.5 text-xs font-medium text-emerald-200">
                <RefreshCw className={`w-4 h-4 text-emerald-300 ${autoPayVerifying ? 'animate-spin' : ''}`} />
                <span>
                  {autoPayVerifying
                    ? 'Payment status check ho raha hai...'
                    : 'Auto-verify active — payment complete hote hi wallet credit ho jayega'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleVerifyAutoPay()}
                disabled={autoPayVerifying || isOffline}
                className="w-full min-h-[44px] px-4 rounded-2xl border border-emerald-400/35 bg-emerald-500/12 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-200 disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Payment Ho Gaya? Check Now</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAutoPayInfo(null);
                  setStep('pay');
                }}
                className="w-full min-h-[42px] rounded-2xl border border-violet-300/18 bg-[#0b0e24] text-sm font-medium text-slate-300 hover:text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Change Amount
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Dynamic UPI QR Code with Unique Txn ID + UPI Intent + UTR Submit */}
        {step === 'verify' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3 flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-100 leading-relaxed">
                <p className="font-semibold text-amber-200">
                  Amount: {formatINR(parsedAmount)} · Ref: <span className="font-mono">{txnRef}</span>
                </p>
                <p>
                  Scan QR or pay via any UPI app, then enter your real 12-digit UTR below for server verification.
                </p>
              </div>
            </div>

            {selectedMethod === 'bank' && effectiveBank ? (
              <div className="rounded-2xl bg-[#0a0d22]/90 border border-emerald-400/25 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                  <Building2 className="w-4 h-4" />
                  <span>Bank Account Details</span>
                </div>
                {(
                  [
                    { key: 'holder', label: 'Account Holder', value: effectiveBank.accountHolderName },
                    { key: 'bank', label: 'Bank Name', value: effectiveBank.bankName },
                    { key: 'account', label: 'Account Number', value: effectiveBank.accountNumber },
                    { key: 'ifsc', label: 'IFSC Code', value: effectiveBank.ifscCode },
                    { key: 'branch', label: 'Branch', value: effectiveBank.branchName },
                  ] as const
                )
                  .filter((row) => row.value)
                  .map((row) => (
                    <div
                      key={row.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-violet-300/12 bg-[#121636]/75 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-400">{row.label}</p>
                        <p className="text-xs font-mono font-semibold text-white truncate">
                          {row.value}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(row.key, row.value)}
                        aria-label={`Copy ${row.label}`}
                        className="min-h-[34px] px-2.5 rounded-lg border border-violet-300/20 bg-[#181e46] text-[11px] font-semibold inline-flex items-center gap-1 text-amber-200 hover:border-amber-400/50 cursor-pointer shrink-0"
                      >
                        {copiedField === row.key ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-300" />
                            <span className="text-emerald-300">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  ))}
              </div>
            ) : (
              <div className="rounded-2xl bg-[#0a0d22]/90 border border-violet-300/18 p-4 flex flex-col items-center text-center gap-3">
                {(() => {
                  const hasAdminQr = hasResolvedQr;
                  const showDynamic =
                    Boolean(dynamicQrUrl && !qrFailed) && (!hasAdminQr || preferDynamicQr);
                  const activeQrSrc = showDynamic
                    ? dynamicQrUrl
                    : hasAdminQr
                      ? resolvedQrImageUrl
                      : '';
                  return (
                    <>
                      {hasAdminQr && dynamicQrUrl && !qrFailed && (
                        <div className="inline-flex rounded-xl border border-violet-300/20 bg-[#121636] p-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setPreferDynamicQr(false)}
                            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition ${
                              !preferDynamicQr
                                ? 'bg-amber-500/25 text-amber-200'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Official QR
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreferDynamicQr(true)}
                            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition ${
                              preferDynamicQr
                                ? 'bg-amber-500/25 text-amber-200'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Amount QR ({formatINR(parsedAmount)})
                          </button>
                        </div>
                      )}

                      {activeQrSrc ? (
                        <div className="p-3 bg-white rounded-2xl shadow-lg flex flex-col items-center">
                          <img
                            src={activeQrSrc}
                            alt={`Payment QR code for ${effectivePayment.accountLabel}`}
                            referrerPolicy="no-referrer"
                            onError={() => {
                              if (showDynamic) setQrFailed(true);
                            }}
                            className="h-48 w-48 object-contain"
                          />
                          <span className="text-[11px] font-mono font-semibold text-slate-700 mt-1">
                            {formatINR(parsedAmount)} · ID: {txnRef}
                          </span>
                        </div>
                      ) : (
                        <div className="h-36 w-36 rounded-2xl border border-dashed border-violet-300/35 bg-[#121636]/60 flex flex-col items-center justify-center gap-2 px-3 text-center">
                          <QrCode className="w-8 h-8 text-violet-300/80" />
                          <p className="text-xs text-slate-300">
                            No QR uploaded yet. Please check back shortly.
                          </p>
                        </div>
                      )}

                      <div className="space-y-2 w-full">
                        <p className="text-sm font-semibold text-white">
                          {effectivePayment.accountLabel || effectiveBank?.accountHolderName || 'Payment Account'}
                        </p>
                        {hasUpiId && (
                          <button
                            type="button"
                            onClick={handleCopyUpi}
                            className="mx-auto min-h-[40px] px-3.5 rounded-xl border border-violet-300/20 bg-[#14193a] text-xs font-mono text-amber-200 hover:border-amber-400/50 transition inline-flex items-center gap-2 cursor-pointer"
                          >
                            <span>{trimmedUpiId}</span>
                            {copiedUpi ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-300" />
                                <span className="font-sans text-[11px] text-emerald-300">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span className="font-sans text-[11px]">Copy</span>
                              </>
                            )}
                          </button>
                        )}

                        {universalUpiUri && (
                          <div className="space-y-2 pt-1">
                            {hasVerifiedMerchantUpi ? (
                              <a
                                href={universalUpiUri}
                                className="gold-button w-full min-h-[46px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                Pay Now via UPI App (Verified Merchant)
                              </a>
                            ) : (
                              <>
                                <p className="text-[11px] text-emerald-200/95 leading-relaxed bg-emerald-500/10 border border-emerald-400/25 rounded-xl px-3 py-2 text-left">
                                  <strong>Best Way (No Risk Alert):</strong> Upar <strong>Copy UPI ID</strong> dabayein ya <strong>Download QR</strong> karke Paytm / PhonePe / GPay me <em>Scan from Gallery</em> ya <em>Pay to UPI ID</em> se pay karein.
                                </p>
                                <a
                                  href={universalUpiUri}
                                  className="w-full min-h-[42px] px-3 rounded-xl border border-violet-300/25 bg-[#14193a] hover:bg-[#1c2350] text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 text-amber-300" />
                                  Direct Open UPI App (Merchant UPI IDs only)
                                </a>
                              </>
                            )}
                          </div>
                        )}

                        {activeQrSrc && (
                          <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() =>
                                void handleDownloadQrImage(activeQrSrc, `studiowale-qr-${txnRef}`)
                              }
                              className="min-h-[38px] px-3.5 rounded-xl border border-violet-300/20 bg-[#121636] text-xs font-semibold text-slate-200 hover:border-amber-400/50 hover:text-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Download QR
                            </button>
                          </div>
                        )}

                        {effectivePayment.instructions && (
                          <p className="text-xs text-slate-400 leading-relaxed pt-0.5">
                            {effectivePayment.instructions}
                          </p>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            <div className="space-y-3">
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3 text-sm text-rose-200"
                >
                  {errorMsg}
                </div>
              )}

              {razorpayAutoPayEnabled && onCreateRazorpayLink && (
                <button
                  type="button"
                  onClick={() => void handleStartAutoPay()}
                  disabled={!canPayOnline || autoPayCreating}
                  className="gold-button w-full min-h-[52px] px-4 rounded-2xl text-sm font-bold transition disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Zap className="w-4 h-4" />
                  <span>
                    {autoPayCreating
                      ? 'Starting Auto-Pay...'
                      : `Auto-Pay Without UTR (${formatINR(parsedAmount)})`}
                  </span>
                </button>
              )}

              {selectedMethod === 'bank' || !razorpayAutoPayEnabled || showManualUtr ? (
                <>
                  <div>
                    <label htmlFor="deposit-utr" className="block text-sm font-semibold text-white mb-1.5">
                      UTR / Transaction Reference ID
                    </label>
                    <input
                      id="deposit-utr"
                      type="text"
                      required
                      minLength={6}
                      maxLength={80}
                      value={utrReference}
                      onChange={(e) => setUtrReference(e.target.value)}
                      placeholder="Enter 12-digit UTR after payment"
                      className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm font-mono uppercase"
                    />
                  </div>

                  <div>
                    <label htmlFor="deposit-note" className="block text-sm font-medium text-slate-200 mb-1.5">
                      Payment App / Note (optional)
                    </label>
                    <input
                      id="deposit-note"
                      type="text"
                      maxLength={200}
                      value={senderNote}
                      onChange={(e) => setSenderNote(e.target.value)}
                      placeholder="PhonePe, Google Pay, Paytm, etc."
                      className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || isOffline}
                    className="w-full min-h-[48px] rounded-2xl border border-amber-400/45 bg-amber-500/20 hover:bg-amber-500/30 text-sm font-bold text-amber-100 transition disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? 'Submitting...' : 'Submit UTR for Auto-Verify'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowManualUtr(true)}
                  className="w-full min-h-[40px] rounded-xl border border-violet-300/18 bg-[#0f132e] text-xs font-medium text-slate-300 hover:text-amber-200 cursor-pointer"
                >
                  Already paid via Static QR? Enter UTR (optional)
                </button>
              )}

              <button
                type="button"
                onClick={() => setStep('pay')}
                className="w-full min-h-[44px] rounded-2xl border border-violet-300/18 bg-[#0b0e24] text-sm font-medium text-slate-300 hover:text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Change Amount
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: Live Verification Status (Pending / Success / Failed) */}
        {step === 'status' && liveTrackedPayment && (
          <div className="space-y-5 py-2 text-center">
            {liveTrackedPayment.status === 'approved' ? (
              <>
                <div className="mx-auto h-16 w-16 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center">
                  <CheckCircle2 className="w-9 h-9 text-emerald-300" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-xl font-bold text-emerald-300">Payment Success</h3>
                  <p className="text-sm text-slate-200">
                    {formatINR(liveTrackedPayment.amount)} has been verified and credited to your wallet.
                  </p>
                  {liveTrackedPayment.adminNote && (
                    <p className="text-xs text-emerald-200/85 pt-0.5">
                      {liveTrackedPayment.adminNote}
                    </p>
                  )}
                </div>
              </>
            ) : liveTrackedPayment.status === 'rejected' ? (
              <>
                <div className="mx-auto h-16 w-16 rounded-2xl bg-rose-500/15 border border-rose-400/35 flex items-center justify-center">
                  <XCircle className="w-9 h-9 text-rose-300" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-xl font-bold text-rose-300">Payment Failed</h3>
                  <p className="text-sm text-slate-300">
                    This payment could not be verified and no wallet balance was added.
                  </p>
                  {liveTrackedPayment.adminNote && (
                    <p className="text-xs text-rose-200/90 pt-1">
                      Reason: {liveTrackedPayment.adminNote}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="mx-auto h-16 w-16 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center">
                  <Clock className="w-9 h-9 text-amber-300" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-xl font-bold text-amber-300">Payment Pending</h3>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Your wallet has <strong>not</strong> been credited yet. Balance is added only after server-side or admin verification.
                  </p>
                </div>
              </>
            )}

            <div className="rounded-2xl bg-[#0a0d22]/85 border border-violet-300/15 p-3.5 text-xs font-mono text-slate-300 space-y-1 text-left">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Amount</span>
                <span className="text-amber-300 font-semibold tabular-nums">
                  {formatINR(liveTrackedPayment.amount)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">UTR</span>
                <span className="text-white truncate">{liveTrackedPayment.utrReference}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Request ID</span>
                <span className="text-slate-200">{liveTrackedPayment.id}</span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              {liveTrackedPayment.status === 'pending' && (
                <button
                  type="button"
                  onClick={onRefreshStatus}
                  disabled={refreshing || isOffline}
                  className="flex-1 min-h-[48px] rounded-2xl border border-violet-300/25 bg-[#121636] text-sm font-semibold text-white hover:bg-[#1a1f4a] disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh Status
                </button>
              )}
              <button
                type="button"
                onClick={handleCloseReset}
                className="flex-1 gold-button min-h-[48px] rounded-2xl text-sm font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
