import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  History,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
  XCircle,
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
import { launchNativeUpiPayment } from '../lib/notifications';

interface AddMoneyModalProps {
  open: boolean;
  initialAmount?: number;
  guestId: string;
  paymentSettings: PaymentSettings;
  bankDetails?: BankDetails;
  payments: PaymentRequestRecord[];
  refreshing: boolean;
  onRefreshStatus: () => void;
  onClose: () => void;
  onSubmitPayment: (payload: {
    amount: number;
    utrReference: string;
    senderNote: string;
  }) => Promise<PaymentRequestRecord>;
}

type PaymentMethodId = 'all_upi' | 'qr' | 'bank';
type ModalStep = 'pay' | 'verify' | 'status' | 'history';

const PRESET_AMOUNTS = [1, 10, 50, 100];
const MIN_DEPOSIT_INR = 1;

function isValidUpiId(upiId: string): boolean {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/.test(upiId.trim());
}

function validateUtrValue(raw: string, isBank: boolean): { ok: boolean; reason: string } {
  const clean = raw.trim().replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const minLen = isBank ? 8 : 12;
  if (!clean) {
    return { ok: false, reason: isBank ? 'Enter transaction reference (8+ characters).' : 'Enter 12-digit UTR number from your UPI receipt.' };
  }
  if (clean.length < minLen) {
    return {
      ok: false,
      reason: isBank
        ? `Reference too short (${clean.length}/${minLen} chars).`
        : `12-digit UTR required (${clean.length}/12 characters entered).`,
    };
  }
  if (/^([A-Z0-9])\1{7,}$/.test(clean) || clean === '123456789012') {
    return { ok: false, reason: 'Please enter your real payment UTR, not a sample number.' };
  }
  return { ok: true, reason: 'Valid UTR entered — ready to submit.' };
}

function extractUtrFromClipboardText(raw: string, isBank: boolean): string | null {
  const text = raw.trim();
  if (!text) return null;
  const twelveDigitMatches = text.match(/\b\d{12}\b/g);
  if (twelveDigitMatches) {
    for (const candidate of twelveDigitMatches) {
      if (validateUtrValue(candidate, isBank).ok) {
        return candidate;
      }
    }
  }
  if (isBank && text.length <= 40) {
    const clean = text.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (clean.length >= 8 && clean.length <= 30 && validateUtrValue(clean, true).ok) {
      return clean;
    }
  }
  return null;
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
  onRefreshStatus,
  onClose,
  onSubmitPayment,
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
  const [upiLaunchNote, setUpiLaunchNote] = useState<string | null>(null);
  const [clipboardAutoNote, setClipboardAutoNote] = useState<string | null>(null);
  const [pasteFeedback, setPasteFeedback] = useState<string | null>(null);
  const [showUtrHelp, setShowUtrHelp] = useState(false);
  const [trackedPaymentId, setTrackedPaymentId] = useState<string | null>(null);
  const [trackedFallback, setTrackedFallback] = useState<PaymentRequestRecord | null>(null);
  const [livePaymentOverride, setLivePaymentOverride] = useState<PaymentSettings | null>(null);
  const [liveBankOverride, setLiveBankOverride] = useState<BankDetails | null>(null);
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

  const tryReadClipboardUtr = useCallback(
    async (manualTrigger: boolean) => {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
        if (manualTrigger) {
          setPasteFeedback('Auto-paste supported nahi hai — UTR box par long-press karke Paste karein.');
        }
        return;
      }
      try {
        const clipText = await navigator.clipboard.readText();
        const extracted = extractUtrFromClipboardText(clipText, selectedMethod === 'bank');
        if (extracted) {
          setUtrReference(extracted);
          setErrorMsg(null);
          setPasteFeedback(null);
          setClipboardAutoNote(
            `Clipboard se UTR (${extracted}) auto-fill ho gaya! Ab niche "Submit Payment & UTR" dabayein.`,
          );
          return;
        }
        if (manualTrigger) {
          const fallbackClean = clipText.trim().replace(/[^A-Za-z0-9]/g, '').toUpperCase();
          if (fallbackClean && fallbackClean.length <= 32) {
            setUtrReference(fallbackClean);
            setPasteFeedback(
              'Clipboard text paste ho gaya — check karein ki ye sahi 12-digit UTR number hai.',
            );
          } else {
            setPasteFeedback(
              'Clipboard me 12-digit UTR nahi mila. Pehle PhonePe / GPay / Paytm History se UTR copy karein.',
            );
            setShowUtrHelp(true);
          }
        }
      } catch {
        if (manualTrigger) {
          setPasteFeedback('UTR input box par tap karke long-press → Paste karein.');
        }
      }
    },
    [selectedMethod],
  );

  useEffect(() => {
    if (!open || step !== 'verify') return;
    const onReturnToApp = () => {
      if (document.visibilityState === 'hidden') return;
      if (utrReference.trim()) return;
      void tryReadClipboardUtr(false);
    };
    window.addEventListener('focus', onReturnToApp);
    document.addEventListener('visibilitychange', onReturnToApp);
    return () => {
      window.removeEventListener('focus', onReturnToApp);
      document.removeEventListener('visibilitychange', onReturnToApp);
    };
  }, [open, step, utrReference, tryReadClipboardUtr]);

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
      setErrorMsg('QR download blocked by device — screenshot QR or tap Copy UPI ID below.');
    }
  }

  function handleGenerateQrOrPay(method: PaymentMethodId) {
    setErrorMsg(null);
    setUpiLaunchNote(null);
    setClipboardAutoNote(null);
    setPasteFeedback(null);
    setShowUtrHelp(false);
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

  async function handleLaunchUpiApp() {
    if (!universalUpiUri) return;
    setErrorMsg(null);
    setUpiLaunchNote(null);
    const nativeRes = await launchNativeUpiPayment(universalUpiUri);
    if (!nativeRes.supported) {
      const a = document.createElement('a');
      a.href = universalUpiUri;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    if (nativeRes.error) {
      setErrorMsg(nativeRes.error);
      return;
    }
    if (nativeRes.utr) {
      setUtrReference(nativeRes.utr);
      setUpiLaunchNote(`UTR ${nativeRes.utr} auto-captured! Tap Submit Payment & UTR below.`);
      return;
    }
    if (nativeRes.status === 'FAILURE') {
      setErrorMsg('Payment was cancelled or failed in the UPI app.');
      return;
    }
    setShowUtrHelp(true);
    setUpiLaunchNote(
      'UPI app se wapas aa gaye hain. Agar payment ho gaya hai aur UTR copy nahi kiya, to PhonePe / GPay / Paytm History se 12-digit UTR copy karein aur yahan Paste UTR dabayein.',
    );
  }

  const utrValidation = validateUtrValue(utrReference, selectedMethod === 'bank');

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
    if (!utrValidation.ok) {
      setErrorMsg(utrValidation.reason);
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

  function handleCloseReset() {
    setStep('pay');
    setSelectedMethod('all_upi');
    setErrorMsg(null);
    setUpiLaunchNote(null);
    setClipboardAutoNote(null);
    setPasteFeedback(null);
    setShowUtrHelp(false);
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
                  : step === 'verify'
                    ? selectedMethod === 'bank'
                      ? 'Bank Transfer & Verify'
                      : 'Scan & Pay via UPI'
                    : 'Payment Status'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {guestId ? `Account ${guestId}` : 'Offline mode'}
              {step === 'verify' && isValidAmount ? ` · ${formatINR(parsedAmount)} · ${txnRef}` : ''}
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

              <button
                type="button"
                onClick={() => handleGenerateQrOrPay('qr')}
                disabled={!canPayOnline || (!hasUpiId && !hasResolvedQr)}
                className="gold-button w-full min-h-[54px] px-5 rounded-2xl text-base font-bold transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2.5 cursor-pointer"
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
                Payment karne ke baad PhonePe / GPay / Paytm se <strong>12-digit UTR zaroor copy karein</strong> — app par wapas aate hi UTR auto-fill / paste karke submit karein.
              </p>
            </div>
          </div>
        )}

        {/* STEP 2: Dynamic UPI QR Code with Unique Txn ID + UPI Intent + UTR Submit */}
        {step === 'verify' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-2xl border border-amber-400/45 bg-gradient-to-br from-amber-500/18 to-orange-500/10 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-100 leading-relaxed">
                  <p className="font-bold text-amber-200">
                    {selectedMethod === 'bank'
                      ? `Pay ${formatINR(parsedAmount)} & UTR/Ref Copy Karein · ${txnRef}`
                      : `Zaroori: Pay ${formatINR(parsedAmount)} ke baad UTR Copy zaroor karein!`}
                  </p>
                  <p className="text-[11px] text-amber-100/90 mt-0.5">
                    {selectedMethod === 'bank'
                      ? 'Bank transfer ke baad 8+ digit Reference / UTR number copy karke niche paste karein.'
                      : 'PhonePe / GPay / Paytm me payment complete hote hi 12-digit UTR copy karein, fir yahan aayein (auto-fill ho jayega).'}
                  </p>
                </div>
              </div>
              {selectedMethod !== 'bank' && (
                <div className="grid grid-cols-3 gap-1.5 text-[10px] font-semibold text-center">
                  <div className="rounded-lg bg-[#0d1027]/75 border border-amber-300/20 px-2 py-1.5 text-amber-200">
                    1. Pay {formatINR(parsedAmount)}
                  </div>
                  <div className="rounded-lg bg-[#0d1027]/75 border border-amber-300/35 px-2 py-1.5 text-white">
                    2. Copy 12-Digit UTR
                  </div>
                  <div className="rounded-lg bg-[#0d1027]/75 border border-emerald-400/30 px-2 py-1.5 text-emerald-300">
                    3. Auto-Fill / Submit
                  </div>
                </div>
              )}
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

                        {activeQrSrc && (
                          <div className="flex justify-center pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                void handleDownloadQrImage(activeQrSrc, `studiowale-qr-${txnRef}`)
                              }
                              className="gold-button w-full min-h-[46px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                              1. Download QR (Copy UTR aaram se — Auto-Return nahi hoga)
                            </button>
                          </div>
                        )}

                        {universalUpiUri && (
                          <div className="space-y-2 pt-1">
                            <p className="text-[11px] text-emerald-200/95 leading-relaxed bg-emerald-500/10 border border-emerald-400/25 rounded-xl px-3 py-2 text-left">
                              <strong>Best Way (UTR copy karne ke liye):</strong> Upar <strong>Download QR</strong> ya <strong>Copy UPI ID</strong> karke PhonePe / GPay / Paytm se pay karein — payment ke baad app khud band nahi hoga aur aap aaram se UTR copy kar payenge.
                            </p>
                            <button
                              type="button"
                              onClick={() => void handleLaunchUpiApp()}
                              className="w-full min-h-[42px] px-3 rounded-xl border border-violet-300/25 bg-[#14193a] hover:bg-[#1c2350] text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-amber-300" />
                              {hasVerifiedMerchantUpi
                                ? 'Open UPI App Directly (Auto-Capture UTR)'
                                : 'Direct Open UPI App'}
                            </button>
                            {upiLaunchNote && (
                              <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3 py-2 text-[11px] text-emerald-200 text-left leading-relaxed">
                                {upiLaunchNote}
                              </div>
                            )}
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

              {clipboardAutoNote && (
                <div className="rounded-2xl border border-emerald-400/45 bg-emerald-500/14 p-3 text-xs text-emerald-200 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                  <span>{clipboardAutoNote}</span>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="deposit-utr" className="block text-sm font-semibold text-white">
                    UTR / Transaction Reference ID <span className="text-rose-300">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void tryReadClipboardUtr(true)}
                    className="min-h-[30px] px-2.5 rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-semibold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>Paste UTR</span>
                  </button>
                </div>
                <input
                  id="deposit-utr"
                  type="text"
                  required
                  minLength={selectedMethod === 'bank' ? 8 : 12}
                  maxLength={80}
                  value={utrReference}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setClipboardAutoNote(null);
                    setPasteFeedback(null);
                    setUtrReference(e.target.value);
                  }}
                  placeholder={selectedMethod === 'bank' ? 'Enter IMPS/NEFT Reference ID' : '12-digit UTR yahan paste ya type karein'}
                  className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm font-mono uppercase"
                />
                <p
                  className={`text-[11px] mt-1.5 ${
                    utrValidation.ok ? 'text-emerald-300' : 'text-amber-300/90'
                  }`}
                >
                  {utrValidation.reason}
                </p>
                {pasteFeedback && (
                  <p className="text-[11px] mt-1 text-amber-200/95">{pasteFeedback}</p>
                )}

                {selectedMethod !== 'bank' && (
                  <div className="mt-2.5 rounded-xl border border-violet-300/18 bg-[#0b0e24]/85 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowUtrHelp((prev) => !prev)}
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-semibold text-amber-200 hover:bg-[#13183b]/70 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <HelpCircle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        <span>Bina UTR copy kiye wapas aa gaye? Yahan dekhein UTR kahan milega</span>
                      </span>
                      {showUtrHelp ? (
                        <ChevronUp className="w-4 h-4 text-slate-300 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-300 shrink-0" />
                      )}
                    </button>
                    {showUtrHelp && (
                      <div className="px-3 pb-3 pt-1 space-y-1.5 text-[11px] text-slate-200 border-t border-violet-300/12 leading-relaxed">
                        <p>
                          <strong className="text-violet-200">PhonePe:</strong> App kholein → Neeche <strong>History</strong> → Last payment kholein → <strong>UTR</strong> ke side me <strong>Copy</strong> dabayein.
                        </p>
                        <p>
                          <strong className="text-sky-200">Google Pay (GPay):</strong> App kholein → Last payment par tap karein → <strong>UPI transaction ID</strong> (12 digit) copy karein.
                        </p>
                        <p>
                          <strong className="text-cyan-200">Paytm:</strong> App kholein → <strong>Balance & History</strong> → Last payment kholein → <strong>UPI Ref No.</strong> copy karein.
                        </p>
                        <p className="text-emerald-300/95 pt-0.5">
                          Copy karke is app par wapas aayenge to UTR apne aap bhar jayega (ya upar <strong>Paste UTR</strong> dabayein).
                        </p>
                      </div>
                    )}
                  </div>
                )}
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
                disabled={submitting || isOffline || !utrValidation.ok}
                className="gold-button w-full min-h-[52px] rounded-2xl text-base font-bold transition disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {submitting
                  ? 'Submitting...'
                  : utrValidation.ok
                    ? 'Submit Payment & UTR'
                    : 'Enter Valid UTR First to Submit'}
              </button>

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
