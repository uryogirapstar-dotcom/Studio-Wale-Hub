import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  QrCode,
  RefreshCw,
  ShieldCheck,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import type { BankDetails, PaymentRequestRecord, PaymentSettings } from '../types';
import { formatINR } from '../lib/api';
import { hasBankDetails, subscribeAppSettings } from '../lib/appSettings';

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

type PaymentMethodId = 'phonepe' | 'other_upi' | 'qr' | 'bank';
type ModalStep = 'pay' | 'verify' | 'status';

const PRESET_AMOUNTS = [1, 10, 50, 100];

const UPI_METHOD_META: Record<
  'phonepe' | 'other_upi',
  {
    label: string;
    subtitle: string;
    schemePrefix: string;
    cardClass: string;
  }
> = {
  phonepe: {
    label: 'PhonePe',
    subtitle: 'Open PhonePe with amount pre-filled',
    schemePrefix: 'phonepe://pay',
    cardClass: 'border-purple-400/35 bg-purple-600/14 hover:bg-purple-600/24',
  },
  other_upi: {
    label: 'Other UPI Apps',
    subtitle: 'Google Pay, Paytm, BHIM & all UPI apps',
    schemePrefix: 'upi://pay',
    cardClass: 'border-amber-400/35 bg-amber-500/12 hover:bg-amber-500/22',
  },
};

function UpiAppLogo({ method }: { method: 'phonepe' | 'other_upi' }) {
  if (method === 'phonepe') {
    return (
      <span
        className="h-10 w-10 rounded-xl bg-[#5f259f] flex items-center justify-center shrink-0 shadow-md"
        aria-hidden="true"
      >
        <svg viewBox="0 0 36 36" className="w-7 h-7" fill="none">
          <path
            d="M11 10.5H25M20.5 10.5V26.5M20.5 17.5C20.5 21 17.8 22.8 14.8 22.8C12.8 22.8 11.4 21.6 11.4 19.6C11.4 17.5 13 15.8 16.5 15.8H20.5"
            stroke="#FFFFFF"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15.8 7L20.6 10.5"
            stroke="#FFFFFF"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }

  return (
    <span
      className="h-10 w-10 rounded-xl bg-white flex items-center justify-center shrink-0 shadow-md"
      aria-hidden="true"
    >
      <svg viewBox="0 0 36 24" className="w-7 h-5">
        <path d="M13 3L6 21h5l7-18h-5Z" fill="#FF6B00" />
        <path d="M21 3l-7 18h5l7-18h-5Z" fill="#097939" />
      </svg>
    </span>
  );
}

function isValidUpiId(upiId: string): boolean {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/.test(upiId.trim());
}

function buildUpiQuery(
  upiId: string,
  accountLabel: string,
  amount: number,
): string {
  // Format cleanly (integer or 2 decimals) and encode spaces as %20 — NOT '+'
  // because PhonePe/Paytm/BHIM reject '+' in pn/tn and reject unsigned 'tr' on personal UPI IDs.
  const rounded = Number(amount.toFixed(2));
  const cleanAmount = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  const cleanName = (accountLabel || 'Studio Wale')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40) || 'Studio Wale';
  const cleanNote = 'Studio Wale Wallet Recharge';

  return [
    `pa=${encodeURIComponent(upiId.trim())}`,
    `pn=${encodeURIComponent(cleanName)}`,
    `am=${encodeURIComponent(cleanAmount)}`,
    'cu=INR',
    `tn=${encodeURIComponent(cleanNote)}`,
  ].join('&');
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
    initialAmount && initialAmount >= 1 ? String(initialAmount) : initialAmount ? '1' : '100',
  );
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodId | null>(null);
  const [utrReference, setUtrReference] = useState('');
  const [senderNote, setSenderNote] = useState('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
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

  // Direct live Firestore subscription (app_settings/main) when modal is open
  useEffect(() => {
    if (!open) return;
    const unsubscribe = subscribeAppSettings((cloud) => {
      if (!cloud) return;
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
    });
    return unsubscribe;
  }, [open]);

  if (!open) return null;

  const effectivePayment = livePaymentOverride ?? paymentSettings;
  const effectiveBank = liveBankOverride ?? bankDetails;
  const showBankTransfer = hasBankDetails(effectiveBank);

  const parsedAmount = Number(amount);
  const isValidAmount =
    Number.isFinite(parsedAmount) && parsedAmount >= 1 && parsedAmount <= 1000000000;
  const trimmedUpiId = effectivePayment.upiId.trim();
  const hasUpiId = isValidUpiId(trimmedUpiId);
  const canPayOnline = !isOffline && isValidAmount;
  const upiQuery =
    hasUpiId && isValidAmount
      ? buildUpiQuery(trimmedUpiId, effectivePayment.accountLabel, parsedAmount)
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

  function handleSelectUpiMethod(method: 'phonepe' | 'other_upi') {
    setErrorMsg(null);
    setSelectedMethod(method);
    const meta = UPI_METHOD_META[method];
    setSenderNote(`Paid via ${meta.label}`);
    setStep('verify');
  }

  function handleSelectQrMethod() {
    setErrorMsg(null);
    setSelectedMethod('qr');
    setSenderNote('Paid via QR Code');
    setStep('verify');
  }

  function handleSelectBankMethod() {
    setErrorMsg(null);
    setSelectedMethod('bank');
    setSenderNote('Paid via Bank Transfer');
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
      setErrorMsg('Enter an amount starting from ₹1.');
      return;
    }
    const cleanUtr = utrReference.trim().replace(/[^A-Za-z0-9]/g, '');
    if (cleanUtr.length < 6) {
      setErrorMsg('Enter your valid UTR / transaction reference (at least 6 letters or digits).');
      return;
    }

    setSubmitting(true);
    try {
      const created = await onSubmitPayment({
        amount: parsedAmount,
        utrReference: utrReference.trim().toUpperCase(),
        senderNote: senderNote.trim(),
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
    setSelectedMethod(null);
    setErrorMsg(null);
    setTrackedPaymentId(null);
    setTrackedFallback(null);
    onClose();
  }

  const activeUpiMeta =
    selectedMethod === 'phonepe' || selectedMethod === 'other_upi'
      ? UPI_METHOD_META[selectedMethod]
      : null;
  const activeUpiHref =
    activeUpiMeta && upiQuery ? `${activeUpiMeta.schemePrefix}?${upiQuery}` : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-money-title"
    >
      <div className="glossy-card w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="add-money-title" className="text-xl sm:text-2xl font-bold text-white">
              {step === 'pay'
                ? 'Add Money to Wallet'
                : step === 'verify'
                  ? selectedMethod === 'qr'
                    ? 'Scan QR Code & Verify'
                    : selectedMethod === 'bank'
                      ? 'Bank Transfer & Verify'
                      : `Complete ${activeUpiMeta?.label || 'UPI'} Payment`
                  : 'Payment Status'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {guestId ? `Account ${guestId}` : 'Offline preview'}
              {step !== 'pay' && isValidAmount ? ` · ${formatINR(parsedAmount)}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCloseReset}
            aria-label="Close Add Money dialog"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-violet-300/20 bg-[#0d1027]/80 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isOffline && (
          <div className="rounded-2xl border border-amber-400/35 bg-amber-500/12 p-3 flex items-start gap-2.5 text-xs text-amber-100">
            <WifiOff className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Internet required for payment.</strong> Offline me baki features dekh sakte hain; payment ke liye internet on karein.
            </p>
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

        {/* STEP 1: Enter Amount + Direct Pay Options (PhonePe, Other UPI Apps, QR) */}
        {step === 'pay' && (
          <div className="space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="deposit-amount" className="text-sm font-semibold text-white">
                  Enter Amount (₹)
                </label>
                <span className="text-xs font-medium text-amber-300/90 tabular-nums">
                  Min ₹1 · Any amount
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {PRESET_AMOUNTS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(String(preset))}
                    className={`min-h-[44px] rounded-xl border text-xs font-mono tabular-nums font-semibold transition cursor-pointer ${
                      Number(amount) === preset
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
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
                min={1}
                max={1000000000}
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="Enter amount (₹1+)"
                className="input-dark w-full min-h-[52px] px-4 rounded-2xl text-lg font-mono tabular-nums"
              />
            </div>

            {isValidAmount ? (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-white">
                    Pay {formatINR(parsedAmount)}
                  </p>
                  <span className="text-[11px] text-slate-400">Choose option</span>
                </div>

                {!hasUpiId && !isOffline && (
                  <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100 leading-relaxed">
                    {trimmedUpiId ? (
                      <>
                        Saved UPI ID (<span className="font-mono">{trimmedUpiId}</span>) format sahi nahi hai. <strong>Admin Panel → Payment QR</strong> me valid UPI ID (jaise <span className="font-mono">name@ybl</span>) save karein.
                      </>
                    ) : (
                      <>
                        Admin UPI ID is not set yet in <strong>Admin Panel → Payment QR</strong>. Use <strong>Scan QR Code</strong> below or save your UPI ID to enable direct PhonePe &amp; Other UPI pay.
                      </>
                    )}
                  </div>
                )}

                <div className="space-y-2.5">
                  {(['phonepe', 'other_upi'] as const).map((methodId) => {
                    const meta = UPI_METHOD_META[methodId];
                    const href = hasUpiId && upiQuery ? `${meta.schemePrefix}?${upiQuery}` : '';
                    if (!hasUpiId || !canPayOnline) {
                      return (
                        <button
                          key={methodId}
                          type="button"
                          disabled
                          className="w-full min-h-[60px] px-4 rounded-2xl border border-violet-300/12 bg-[#0d1129]/60 flex items-center justify-between gap-3 opacity-55 cursor-not-allowed text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <UpiAppLogo method={methodId} />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white">{meta.label}</p>
                              <p className="text-xs text-slate-400 truncate">
                                {isOffline ? 'Internet required to pay' : 'UPI ID required'}
                              </p>
                            </div>
                          </div>
                        </button>
                      );
                    }

                    return (
                      <a
                        key={methodId}
                        href={href}
                        onClick={() => handleSelectUpiMethod(methodId)}
                        className={`w-full min-h-[64px] px-4 rounded-2xl border transition flex items-center justify-between gap-3 ${meta.cardClass}`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <UpiAppLogo method={methodId} />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white">
                              Pay with {meta.label}
                            </p>
                            <p className="text-xs text-slate-300/80 truncate">{meta.subtitle}</p>
                          </div>
                        </div>
                        <ExternalLink className="w-4 h-4 text-slate-200 shrink-0" />
                      </a>
                    );
                  })}

                  <button
                    type="button"
                    onClick={handleSelectQrMethod}
                    disabled={isOffline}
                    className="w-full min-h-[64px] px-4 rounded-2xl border border-violet-300/25 bg-[#121636]/85 hover:bg-[#191f49] disabled:opacity-55 disabled:cursor-not-allowed transition flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="h-10 w-10 rounded-xl bg-violet-500/25 border border-violet-400/35 text-violet-200 flex items-center justify-center shrink-0">
                        <QrCode className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white">Scan QR Code</p>
                        <p className="text-xs text-slate-300/80 truncate">
                          {isOffline
                            ? 'Internet required to verify payment'
                            : 'Pay directly using the Studio Wale QR code'}
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-200 shrink-0" />
                  </button>

                  {showBankTransfer && (
                    <button
                      type="button"
                      onClick={handleSelectBankMethod}
                      disabled={isOffline}
                      className="w-full min-h-[64px] px-4 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 hover:bg-emerald-500/18 disabled:opacity-55 disabled:cursor-not-allowed transition flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="h-10 w-10 rounded-xl bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 flex items-center justify-center shrink-0">
                          <Building2 className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white">Bank Transfer</p>
                          <p className="text-xs text-slate-300/80 truncate">
                            {effectiveBank?.bankName || 'IMPS / NEFT / RTGS direct account transfer'}
                          </p>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-200 shrink-0" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-violet-300/25 bg-[#0b0e24]/60 p-4 text-center text-xs text-slate-400">
                Enter ₹1 or more above to see direct PhonePe, Other UPI Apps, and QR Code pay options.
              </div>
            )}

            <div className="rounded-2xl bg-[#0a0d22]/85 border border-violet-300/14 p-3 flex items-start gap-2.5 text-xs text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Wallet balance is credited <strong>only after server-side verification</strong> of your real payment.
              </p>
            </div>
          </div>
        )}

        {/* STEP 2: Payment Pending + UTR Verification */}
        {step === 'verify' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-100 leading-relaxed space-y-0.5">
                <p className="font-semibold text-amber-200">Payment Pending</p>
                <p>
                  No balance has been added yet. Complete the payment of{' '}
                  <strong>{formatINR(parsedAmount)}</strong> and submit your real 12-digit UTR below for verification.
                </p>
              </div>
            </div>

            {selectedMethod === 'qr' ? (
              <div className="rounded-2xl bg-[#0a0d22]/90 border border-violet-300/18 p-4 flex flex-col items-center text-center gap-3">
                {effectivePayment.qrImageAvailable && effectivePayment.qrImageUrl && !qrFailed ? (
                  <div className="p-2.5 bg-white rounded-2xl shadow-lg">
                    <img
                      src={effectivePayment.qrImageUrl}
                      alt={`Payment QR code for ${effectivePayment.accountLabel}`}
                      referrerPolicy="no-referrer"
                      onError={() => setQrFailed(true)}
                      className="h-44 w-44 object-contain"
                    />
                  </div>
                ) : (
                  <div className="h-36 w-36 rounded-2xl border border-dashed border-violet-300/35 bg-[#121636]/60 flex flex-col items-center justify-center gap-2 px-3 text-center">
                    <QrCode className="w-8 h-8 text-violet-300/80" />
                    <p className="text-xs text-slate-300">
                      QR code not set yet. Save a QR URL in Admin Panel → Payment QR.
                    </p>
                  </div>
                )}

                <div className="space-y-1 w-full">
                  <p className="text-sm font-semibold text-white">{effectivePayment.accountLabel}</p>
                  {hasUpiId && (
                    <button
                      type="button"
                      onClick={handleCopyUpi}
                      className="mx-auto min-h-[40px] px-3.5 rounded-xl border border-violet-300/20 bg-[#14193a] text-xs font-mono text-amber-200 hover:border-amber-400/50 transition inline-flex items-center gap-2 cursor-pointer"
                    >
                      <span>{trimmedUpiId}</span>
                      {copiedUpi ? (
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                  <p className="text-xs text-slate-400 leading-relaxed pt-0.5">
                    {effectivePayment.instructions}
                  </p>
                </div>
              </div>
            ) : selectedMethod === 'bank' && effectiveBank ? (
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
                        onClick={() => handleCopyText(row.key, row.value)}
                        aria-label={`Copy ${row.label}`}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-violet-300/20 bg-[#181e46] flex items-center justify-center text-amber-200 hover:border-amber-400/50 cursor-pointer shrink-0"
                      >
                        {copiedField === row.key ? (
                          <Check className="w-3.5 h-3.5 text-emerald-300" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                {effectivePayment.instructions && (
                  <p className="text-xs text-slate-400 leading-relaxed pt-1">
                    {effectivePayment.instructions}
                  </p>
                )}
              </div>
            ) : (
              activeUpiMeta &&
              activeUpiHref &&
              (selectedMethod === 'phonepe' || selectedMethod === 'other_upi') && (
                <div className="rounded-2xl bg-[#0a0d22]/90 border border-violet-300/18 p-4 space-y-3 text-center">
                  <div className="flex items-center justify-center gap-2.5 text-sm font-semibold text-white">
                    <UpiAppLogo method={selectedMethod} />
                    <span>{activeUpiMeta.label} · {formatINR(parsedAmount)}</span>
                  </div>
                  <p className="text-xs text-slate-400">
                    Payee: <strong className="text-slate-200">{effectivePayment.accountLabel}</strong> ·{' '}
                    <span className="font-mono text-amber-200">{trimmedUpiId}</span>
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <a
                      href={activeUpiHref}
                      className={`flex-1 min-h-[46px] px-4 rounded-xl border text-sm font-semibold transition inline-flex items-center justify-center gap-2 ${activeUpiMeta.cardClass}`}
                    >
                      <ExternalLink className="w-4 h-4" />
                      Open {activeUpiMeta.label} Again
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyUpi}
                      className="min-h-[46px] px-4 rounded-xl border border-violet-300/20 bg-[#14193a] text-xs font-semibold text-amber-200 hover:border-amber-400/50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedUpi ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedUpi ? 'Copied UPI' : 'Copy UPI ID'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Agar app direct link par warning dikhaye, to <strong className="text-slate-200">Copy UPI ID</strong> karke ya <strong className="text-slate-200">Scan QR Code</strong> se pay karein.
                  </p>
                </div>
              )
            )}

            <div className="space-y-3">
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
                  Payment Note (optional)
                </label>
                <input
                  id="deposit-note"
                  type="text"
                  maxLength={200}
                  value={senderNote}
                  onChange={(e) => setSenderNote(e.target.value)}
                  placeholder="App name or sender hint"
                  className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || isOffline}
                className="gold-button w-full min-h-[52px] rounded-2xl text-base font-bold transition disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Submit UTR for Verification'}
              </button>

              <button
                type="button"
                onClick={() => setStep('pay')}
                className="w-full min-h-[44px] rounded-2xl border border-violet-300/18 bg-[#0b0e24] text-sm font-medium text-slate-300 hover:text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Change Amount / Payment Method
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: Live Verification Status (Pending / Successful / Failed) */}
        {step === 'status' && liveTrackedPayment && (
          <div className="space-y-5 py-2 text-center">
            {liveTrackedPayment.status === 'approved' ? (
              <>
                <div className="mx-auto h-16 w-16 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center">
                  <CheckCircle2 className="w-9 h-9 text-emerald-300" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-xl font-bold text-emerald-300">Payment Successful</h3>
                  <p className="text-sm text-slate-200">
                    {formatINR(liveTrackedPayment.amount)} has been verified and credited to your wallet.
                  </p>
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
                    Your wallet has <strong>not</strong> been credited yet. Balance will be added only after server-side verification of your UTR.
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
