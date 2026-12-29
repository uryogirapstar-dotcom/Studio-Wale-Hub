import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Banknote,
  Bell,
  Building2,
  CheckCircle2,
  Cloud,
  Coins,
  CreditCard,
  ExternalLink,
  Gift,
  Headphones,
  History,
  LogOut,
  Megaphone,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AdProvider,
  AdSettings,
  AdminOverviewResponse,
  AdminStatusResponse,
  AppControlSettings,
  BankDetails,
  BroadcastNotification,
  OfferItem,
  OrderRecord,
  OrderStatus,
  PaymentRules,
  PlatformCategory,
  ServiceItem,
  ServiceQuality,
  TicketStatus,
} from '../types';
import {
  adjustAdminCustomer,
  approveAdminPayment,
  approveAdminWithdrawal,
  blockAdminCustomer,
  changeAdminPassword,
  createAdminService,
  deleteAdminService,
  fetchAdminOverview,
  fetchAdminStatus,
  formatDateTime,
  formatINR,
  loginAdmin,
  loginAdminWithGoogle,
  logoutAdmin,
  refundAdminOrder,
  rejectAdminPayment,
  rejectAdminWithdrawal,
  resetAdminPasswordWithGoogle,
  restoreAdminFromCloud,
  saveAdminBroadcast,
  saveAdminPaymentRules,
  saveAdminPaymentSettings,
  saveAdminReferralSettings,
  saveAdminSupportSettings,
  setupAdminPassword,
  syncAdminServicesFromCloud,
  updateAdminOrder,
  updateAdminService,
  updateAdminTicket,
} from '../lib/api';
import {
  APP_VERSION_CODE,
  DEFAULT_AD_SETTINGS,
  DEFAULT_APP_CONTROL,
  DEFAULT_BROADCAST_NOTIFICATION,
  DEFAULT_PAYMENT_RULES,
  EMPTY_BANK_DETAILS,
  fetchAppSettingsOnce,
  saveAppSettingsToFirestore,
  sanitizeBroadcastNotification,
} from '../lib/appSettings';
import {
  loadAdminSnapshotFromFirestore,
  syncAdminOverviewToFirestore,
} from '../lib/cloudStore';
import {
  ADMIN_OWNER_EMAIL,
  ADMIN_OWNER_UID,
  FIREBASE_AUTH_HANDLER_URL,
  FIREBASE_DATABASE_ID,
  FIREBASE_PROJECT_ID,
  auth,
  consumeGoogleRedirectResult,
  formatFirebaseErrorMessage,
  getResolvedUserEmail,
  isAuthorizedAdminUser,
  isVerifiedOwner,
  signInAdminWithGoogle,
  signOutFirebase,
  verifyAdminCloudAccess,
  waitForAuthReady,
  type AdminCloudAccessStatus,
} from '../lib/firebase';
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
  updateAvailable?: boolean;
  checkingUpdate?: boolean;
  updateMessage?: string | null;
  onCheckUpdate?: () => void;
  onApplyUpdate?: () => void;
}

type AdminSection =
  | 'payments'
  | 'withdrawals'
  | 'orders'
  | 'services'
  | 'qr'
  | 'offers'
  | 'ads'
  | 'control'
  | 'notifications'
  | 'support'
  | 'referrals'
  | 'wallets'
  | 'transactions'
  | 'profile';

const ADMIN_SECTION_KEY = 'swh_admin_section_v1';
const VALID_ADMIN_SECTIONS: AdminSection[] = [
  'payments',
  'withdrawals',
  'orders',
  'services',
  'qr',
  'offers',
  'ads',
  'control',
  'notifications',
  'support',
  'referrals',
  'wallets',
  'transactions',
  'profile',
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
  updateAvailable = false,
  checkingUpdate = false,
  updateMessage = null,
  onCheckUpdate,
  onApplyUpdate,
}: AdminPanelProps) {
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Forgot Password recovery (verified via Owner Google Account)
  const [forgotMode, setForgotMode] = useState(false);
  const [showPasswordLogin, setShowPasswordLogin] = useState(false);
  const [resetNewPass, setResetNewPass] = useState('');
  const [resetConfirmPass, setResetConfirmPass] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);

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

  // Payment Settings & Bank Details (persisted permanently in Firestore app_settings/main)
  const [upiId, setUpiId] = useState('');
  const [accountLabel, setAccountLabel] = useState('STUDIO WALE HUB');
  const [instructions, setInstructions] = useState('');
  const [qrImageUrl, setQrImageUrl] = useState('');
  const [bankDetails, setBankDetails] = useState<BankDetails>(EMPTY_BANK_DETAILS);
  const [pendingQrDataUrl, setPendingQrDataUrl] = useState<string | null>(null);
  const [savingQr, setSavingQr] = useState(false);

  // Firebase Auth Owner session (required for permanent Firestore writes)
  const [cloudUser, setCloudUser] = useState<User | null>(() => auth.currentUser);
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false);
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [cloudSyncInfo, setCloudSyncInfo] = useState<string | null>(null);
  const [cloudServices, setCloudServices] = useState<ServiceItem[]>([]);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const hasRestoredFromCloudRef = useRef(false);

  // Promotional Offers (persisted permanently in Firestore app_settings/main)
  const [offers, setOffers] = useState<OfferItem[]>([]);
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [offerTitle, setOfferTitle] = useState('');
  const [offerDesc, setOfferDesc] = useState('');
  const [offerBadge, setOfferBadge] = useState('');
  const [offerActive, setOfferActive] = useState(true);
  const [savingOffer, setSavingOffer] = useState(false);

  // Dynamic Ad Settings, Payment Rules & App Control (persisted permanently in Firestore app_settings/main)
  const [adSettings, setAdSettings] = useState<AdSettings>(DEFAULT_AD_SETTINGS);
  const [savingAds, setSavingAds] = useState(false);
  const [paymentRules, setPaymentRules] = useState<PaymentRules>(DEFAULT_PAYMENT_RULES);
  const [appControl, setAppControl] = useState<AppControlSettings>(DEFAULT_APP_CONTROL);
  const [savingControl, setSavingControl] = useState(false);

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
  // Payment & withdrawal note edits
  const [paymentNotes, setPaymentNotes] = useState<Record<string, string>>({});
  const [withdrawalNotes, setWithdrawalNotes] = useState<Record<string, string>>({});
  // Manual wallet / coin adjustment & block management
  const [adjustTarget, setAdjustTarget] = useState<string | null>(null);
  const [adjustType, setAdjustType] = useState<'wallet' | 'coins'>('wallet');
  const [adjustAction, setAdjustAction] = useState<'add' | 'deduct'>('add');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [blockingGuestId, setBlockingGuestId] = useState<string | null>(null);
  const [blockReasonInput, setBlockReasonInput] = useState<Record<string, string>>({});
  const [customerSearch, setCustomerSearch] = useState('');

  // Broadcast push notifications & transactions filter
  const [broadcast, setBroadcast] = useState<BroadcastNotification>(DEFAULT_BROADCAST_NOTIFICATION);
  const [savingBroadcast, setSavingBroadcast] = useState(false);
  const [txnFilter, setTxnFilter] = useState<'all' | 'credit' | 'debit' | 'refund'>('all');
  const [txnSearch, setTxnSearch] = useState('');
  const [cloudAccess, setCloudAccess] = useState<AdminCloudAccessStatus | null>(null);
  const [testingFirestoreWrite, setTestingFirestoreWrite] = useState(false);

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

  useEffect(() => {
    let mounted = true;
    waitForAuthReady()
      .then((readyUser) => {
        if (!mounted) return;
        setCloudUser(readyUser);
        if (readyUser) {
          verifyAdminCloudAccess(false)
            .then((access) => {
              if (mounted) setCloudAccess(access);
            })
            .catch(() => undefined);
        } else {
          setCloudAccess(null);
        }
      })
      .catch(() => undefined);

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      if (user) {
        verifyAdminCloudAccess(false)
          .then(setCloudAccess)
          .catch(() => undefined);
      } else {
        setCloudAccess(null);
      }
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  // Complete Google Sign-In redirect flow if standalone mobile/APK used redirect fallback
  useEffect(() => {
    let active = true;
    consumeGoogleRedirectResult()
      .then(async (redirectUser) => {
        if (!active || !redirectUser) return;
        const authorized = await isAuthorizedAdminUser(redirectUser, true);
        if (!authorized) {
          await signOutFirebase();
          if (active) {
            setAuthError(`Access denied. Only ${ADMIN_OWNER_EMAIL} can sign in to SW Admin.`);
          }
          return;
        }
        setCloudUser(redirectUser);
        const [idToken, access] = await Promise.all([
          redirectUser.getIdToken(true),
          verifyAdminCloudAccess(false).catch(() => null),
        ]);
        if (active && access) setCloudAccess(access);
        const res = await loginAdminWithGoogle(idToken);
        if (!active) return;
        onTokenChange(res.token);
        setStatus((prev) => ({
          configured: prev?.configured ?? true,
          envManaged: prev?.envManaged ?? false,
          authenticated: true,
        }));
      })
      .catch((err) => {
        if (active) {
          setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
        }
      });
    return () => {
      active = false;
    };
  }, [onTokenChange]);

  const cloudIsOwner = isVerifiedOwner(cloudUser) || Boolean(cloudAccess?.isAuthorized);
  const activeCloudEmail = getResolvedUserEmail(cloudUser) || cloudAccess?.email || '';

  const ensureLiveCloudAdmin = useCallback(async (): Promise<boolean> => {
    if (cloudIsOwner) return true;
    const readyUser = await waitForAuthReady();
    if (!readyUser) return false;
    setCloudUser(readyUser);
    const access = await verifyAdminCloudAccess(false).catch(() => null);
    if (access) setCloudAccess(access);
    return Boolean(access?.isAuthorized) || (await isAuthorizedAdminUser(readyUser, false));
  }, [cloudIsOwner]);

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
      const [initialData, cloud, accessStatus] = await Promise.all([
        fetchAdminOverview(token),
        fetchAppSettingsOnce().catch(() => null),
        verifyAdminCloudAccess(false).catch(() => null),
      ]);
      let data = initialData;
      if (auth.currentUser) {
        setCloudUser(auth.currentUser);
      }
      if (accessStatus) setCloudAccess(accessStatus);
      const activeOwner =
        isVerifiedOwner(auth.currentUser) || Boolean(accessStatus?.isAuthorized);

      // Load and merge persisted Firestore admin collections when Owner Google session is active
      if (activeOwner && !hasRestoredFromCloudRef.current) {
        hasRestoredFromCloudRef.current = true;
        try {
          const cloudRecords = await loadAdminSnapshotFromFirestore();
          const hasMissingOrders = cloudRecords.orders.some(
            (co) => !data.orders.some((so) => so.id === co.id),
          );
          const hasMissingPayments = cloudRecords.payments.some(
            (cp) => !data.payments.some((sp) => sp.id === cp.id),
          );
          const hasMissingWithdrawals = (cloudRecords.withdrawals || []).some(
            (cw) => !(data.withdrawals || []).some((sw) => sw.id === cw.id),
          );
          const hasMissingTickets = cloudRecords.tickets.some(
            (ct) => !data.tickets.some((st) => st.id === ct.id),
          );
          const hasMissingReferrals = cloudRecords.referrals.some(
            (cr) => !data.referrals.some((sr) => sr.id === cr.id),
          );
          const shouldRestoreSettings = Boolean(
            cloud &&
              (cloud.supportSettings ||
                cloud.referralSettings ||
                (!data.paymentSettings.upiId && cloud.upiId)),
          );
          if (
            hasMissingOrders ||
            hasMissingPayments ||
            hasMissingWithdrawals ||
            hasMissingTickets ||
            hasMissingReferrals ||
            shouldRestoreSettings
          ) {
            await restoreAdminFromCloud(token, {
              ...(cloud
                ? {
                    paymentSettings: {
                      upiId: cloud.upiId,
                      accountLabel: cloud.accountLabel,
                      instructions: cloud.instructions,
                      qrImageUrl: cloud.qrImageUrl,
                    },
                    ...(cloud.supportSettings ? { supportSettings: cloud.supportSettings } : {}),
                    ...(cloud.referralSettings ? { referralSettings: cloud.referralSettings } : {}),
                  }
                : {}),
              orders: cloudRecords.orders,
              payments: cloudRecords.payments,
              withdrawals: cloudRecords.withdrawals,
              tickets: cloudRecords.tickets,
              referrals: cloudRecords.referrals,
            }).catch(() => undefined);
            data = await fetchAdminOverview(token);
          }
          if (cloudRecords.meta) {
            setCloudSyncInfo(
              `Cloud records: ${cloudRecords.users.length} users · ${cloudRecords.orders.length} orders · ${cloudRecords.payments.length} payments`,
            );
          }
        } catch (err) {
          console.error('Could not load Firestore admin snapshot:', err);
        }
      }

      setOverview(data);

      // Prefer permanent Firestore app_settings/main values over ephemeral server defaults
      if (cloud) {
        setCloudLoaded(true);
        setUpiId(cloud.upiId);
        setAccountLabel(cloud.accountLabel || 'STUDIO WALE HUB');
        setInstructions(cloud.instructions);
        setQrImageUrl(cloud.qrImageUrl || '');
        setBankDetails(cloud.bankDetails);
        setOffers(cloud.offers);
        setAdSettings(cloud.adSettings ?? DEFAULT_AD_SETTINGS);
        setPaymentRules(cloud.paymentRules ?? DEFAULT_PAYMENT_RULES);
        setAppControl(cloud.appControl ?? DEFAULT_APP_CONTROL);
        setBroadcast(
          cloud.broadcastNotification
            ? cloud.broadcastNotification
            : data.broadcastNotification ?? DEFAULT_BROADCAST_NOTIFICATION,
        );
        setCloudServices(cloud.serviceRates.length > 0 ? cloud.serviceRates : data.services);
        // Quietly keep server.ts order pricing & paymentRules synced with Firestore after restarts
        if (cloud.serviceRates.length > 0) {
          syncAdminServicesFromCloud(token, cloud.serviceRates).catch(() => undefined);
        }
        if (cloud.paymentRules) {
          saveAdminPaymentRules(token, cloud.paymentRules).catch(() => undefined);
        }
        setSupWhatsapp(cloud.supportSettings?.whatsappNumber ?? data.supportSettings.whatsappNumber);
        setSupTelegram(cloud.supportSettings?.telegramHandle ?? data.supportSettings.telegramHandle);
        setSupEmail(cloud.supportSettings?.email ?? data.supportSettings.email);
        setSupHours(cloud.supportSettings?.hoursText ?? data.supportSettings.hoursText);
        setSupWelcome(cloud.supportSettings?.welcomeMessage ?? data.supportSettings.welcomeMessage);
        setRefEnabled(cloud.referralSettings?.enabled ?? data.referralSettings.enabled);
        setRefPercent(
          String(cloud.referralSettings?.commissionPercent ?? data.referralSettings.commissionPercent),
        );
        setRefMinDeposit(
          String(
            cloud.referralSettings?.minDepositForBonus ?? data.referralSettings.minDepositForBonus,
          ),
        );
      } else {
        setCloudLoaded(false);
        setUpiId(data.paymentSettings.upiId);
        setAccountLabel(data.paymentSettings.accountLabel);
        setInstructions(data.paymentSettings.instructions);
        setQrImageUrl(
          data.paymentSettings.qrImageUrl?.startsWith('https://')
            ? data.paymentSettings.qrImageUrl
            : '',
        );
        if (data.paymentRules) setPaymentRules(data.paymentRules);
        if (data.broadcastNotification) setBroadcast(data.broadcastNotification);
        setCloudServices(data.services);
        setSupWhatsapp(data.supportSettings.whatsappNumber);
        setSupTelegram(data.supportSettings.telegramHandle);
        setSupEmail(data.supportSettings.email);
        setSupHours(data.supportSettings.hoursText);
        setSupWelcome(data.supportSettings.welcomeMessage);
        setRefEnabled(data.referralSettings.enabled);
        setRefPercent(String(data.referralSettings.commissionPercent));
        setRefMinDeposit(String(data.referralSettings.minDepositForBonus));
      }

      // Silently keep Firestore collections in sync when Owner Google session is active
      if (activeOwner) {
        syncAdminOverviewToFirestore(data, cloud?.serviceRates.length || data.services.length)
          .then((meta) => {
            setCloudSyncInfo(
              `Synced permanently: ${meta.totalUsers} users · ${meta.totalOrders} orders · ${meta.totalPayments} payments`,
            );
          })
          .catch(() => undefined);
      }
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

  async function handleGoogleAdminLogin() {
    setAuthError(null);
    setResetMessage(null);
    setCloudAuthBusy(true);
    try {
      const user = await signInAdminWithGoogle();
      if (!user) {
        // Redirect flow started on standalone browser/APK
        return;
      }
      const authorized = await isAuthorizedAdminUser(user, true);
      if (!authorized) {
        await signOutFirebase();
        setAuthError(
          `Access denied. Only the verified owner account (${ADMIN_OWNER_EMAIL}) can sign in to SW Admin.`,
        );
        return;
      }
      setCloudUser(user);
      const [idToken, access] = await Promise.all([
        user.getIdToken(true),
        verifyAdminCloudAccess(false).catch(() => null),
      ]);
      if (access) setCloudAccess(access);
      const res = await loginAdminWithGoogle(idToken);
      hasRestoredFromCloudRef.current = false;
      onTokenChange(res.token);
      setStatus((prev) => ({
        configured: prev?.configured ?? true,
        envManaged: prev?.envManaged ?? false,
        authenticated: true,
      }));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setCloudAuthBusy(false);
    }
  }

  async function handleConnectCloudOwner() {
    setCloudAuthBusy(true);
    setBanner(null);
    try {
      const user = await signInAdminWithGoogle();
      if (!user) {
        // Redirect flow started
        return;
      }
      const authorized = await isAuthorizedAdminUser(user, true);
      if (!authorized) {
        await signOutFirebase();
        setBanner({
          type: 'err',
          text: `Only the verified owner account (${ADMIN_OWNER_EMAIL}) can save changes to Firestore.`,
        });
        return;
      }

      setCloudUser(user);
      // Force-refresh ID token immediately so Firestore rules see the verified owner email/UID claim
      await user.getIdToken(true);
      const access = await verifyAdminCloudAccess(false).catch(() => null);
      if (access) setCloudAccess(access);

      hasRestoredFromCloudRef.current = false;
      const existing = await fetchAppSettingsOnce().catch(() => null);
      if (existing) {
        setCloudLoaded(true);
        setUpiId(existing.upiId);
        setAccountLabel(existing.accountLabel || 'STUDIO WALE HUB');
        setInstructions(existing.instructions);
        setQrImageUrl(existing.qrImageUrl || '');
        setBankDetails(existing.bankDetails);
        setOffers(existing.offers);
        setAdSettings(existing.adSettings ?? DEFAULT_AD_SETTINGS);
        setPaymentRules(existing.paymentRules ?? DEFAULT_PAYMENT_RULES);
        setAppControl(existing.appControl ?? DEFAULT_APP_CONTROL);
        if (existing.supportSettings) {
          setSupWhatsapp(existing.supportSettings.whatsappNumber);
          setSupTelegram(existing.supportSettings.telegramHandle);
          setSupEmail(existing.supportSettings.email);
          setSupHours(existing.supportSettings.hoursText);
          setSupWelcome(existing.supportSettings.welcomeMessage);
        }
        if (existing.referralSettings) {
          setRefEnabled(existing.referralSettings.enabled);
          setRefPercent(String(existing.referralSettings.commissionPercent));
          setRefMinDeposit(String(existing.referralSettings.minDepositForBonus));
        }
        if (existing.serviceRates.length > 0) {
          setCloudServices(existing.serviceRates);
          if (token) {
            syncAdminServicesFromCloud(token, existing.serviceRates).catch(() => undefined);
          }
        }
        if (overview) {
          const meta = await syncAdminOverviewToFirestore(
            overview,
            existing.serviceRates.length || overview.services.length,
          );
          setCloudSyncInfo(
            `Synced permanently: ${meta.totalUsers} users · ${meta.totalOrders} orders · ${meta.totalPayments} payments`,
          );
        }
        setBanner({
          type: 'ok',
          text: `Connected as ${getResolvedUserEmail(user) || ADMIN_OWNER_EMAIL}. Loaded existing data & synced permanently with Firestore.`,
        });
        return;
      }

      if (overview) {
        const targetServices = cloudServices.length > 0 ? cloudServices : overview.services;
        await saveAppSettingsToFirestore({
          upiId: upiId.trim(),
          accountLabel: accountLabel.trim() || 'STUDIO WALE HUB',
          qrImageUrl: qrImageUrl.trim(),
          instructions: instructions.trim(),
          bankDetails,
          offers,
          serviceRates: targetServices,
          adSettings,
          paymentRules,
          appControl,
          supportSettings: {
            whatsappNumber: supWhatsapp.trim(),
            telegramHandle: supTelegram.trim(),
            email: supEmail.trim(),
            hoursText: supHours.trim(),
            welcomeMessage: supWelcome.trim(),
          },
          referralSettings: {
            enabled: refEnabled,
            commissionPercent: Number(refPercent) || 0,
            minDepositForBonus: Number(refMinDeposit) || 50,
          },
        });
        const meta = await syncAdminOverviewToFirestore(overview, targetServices.length);
        setCloudSyncInfo(
          `Synced permanently: ${meta.totalUsers} users · ${meta.totalOrders} orders · ${meta.totalPayments} payments`,
        );
        setCloudLoaded(true);
        onPublicDataChanged();
        setBanner({
          type: 'ok',
          text: `Connected as ${getResolvedUserEmail(user) || ADMIN_OWNER_EMAIL} and saved ${targetServices.length} services, settings, users & orders permanently into Firestore.`,
        });
      } else {
        setBanner({
          type: 'ok',
          text: `Connected to Firestore permanently as ${getResolvedUserEmail(user) || ADMIN_OWNER_EMAIL}.`,
        });
      }
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Google Sign-In failed.',
      });
    } finally {
      setCloudAuthBusy(false);
    }
  }

  async function handleSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const hasMix = /[A-Z]/.test(password) && /[a-z]/.test(password) && /[0-9]/.test(password);
    if (password.length < 10 || !hasMix) {
      setAuthError('Use at least 10 characters with uppercase, lowercase, and a number.');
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
    await signOutFirebase().catch(() => undefined);
    hasRestoredFromCloudRef.current = false;
    setCloudSyncInfo(null);
    setCloudLoaded(false);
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

  const persistCloudSnapshot = useCallback(
    async (overrides?: {
      upiId?: string;
      accountLabel?: string;
      qrImageUrl?: string;
      instructions?: string;
      bankDetails?: BankDetails;
      offers?: OfferItem[];
      serviceRates?: ServiceItem[];
      adSettings?: AdSettings;
      paymentRules?: PaymentRules;
      appControl?: AppControlSettings;
      broadcastNotification?: BroadcastNotification;
      supportSettings?: {
        whatsappNumber: string;
        telegramHandle: string;
        email: string;
        hoursText: string;
        welcomeMessage: string;
      };
      referralSettings?: {
        enabled: boolean;
        commissionPercent: number;
        minDepositForBonus: number;
      };
    }) => {
      const activeServices = overrides?.serviceRates ?? (cloudServices.length > 0 ? cloudServices : overview?.services ?? []);
      return saveAppSettingsToFirestore({
        upiId: overrides?.upiId ?? upiId,
        accountLabel: overrides?.accountLabel ?? accountLabel,
        qrImageUrl: overrides?.qrImageUrl ?? qrImageUrl,
        instructions: overrides?.instructions ?? instructions,
        bankDetails: overrides?.bankDetails ?? bankDetails,
        offers: overrides?.offers ?? offers,
        serviceRates: activeServices,
        adSettings: overrides?.adSettings ?? adSettings,
        paymentRules: overrides?.paymentRules ?? paymentRules,
        appControl: overrides?.appControl ?? appControl,
        broadcastNotification: overrides?.broadcastNotification ?? broadcast,
        supportSettings: overrides?.supportSettings ?? {
          whatsappNumber: supWhatsapp.trim(),
          telegramHandle: supTelegram.trim(),
          email: supEmail.trim(),
          hoursText: supHours.trim(),
          welcomeMessage: supWelcome.trim(),
        },
        referralSettings: overrides?.referralSettings ?? {
          enabled: refEnabled,
          commissionPercent: Number(refPercent) || 0,
          minDepositForBonus: Number(refMinDeposit) || 50,
        },
      });
    },
    [
      upiId,
      accountLabel,
      qrImageUrl,
      instructions,
      bankDetails,
      offers,
      cloudServices,
      overview?.services,
      adSettings,
      paymentRules,
      appControl,
      broadcast,
      supWhatsapp,
      supTelegram,
      supEmail,
      supHours,
      supWelcome,
      refEnabled,
      refPercent,
      refMinDeposit,
    ],
  );

  async function handleSavePaymentSettings(e: React.FormEvent, removeQr = false) {
    e.preventDefault();
    if (!token) return;
    setSavingQr(true);
    setBanner(null);
    try {
      const [serverRes] = await Promise.all([
        saveAdminPaymentSettings(token, {
          upiId,
          accountLabel,
          instructions,
          qrImageUrl: removeQr ? '' : qrImageUrl.trim(),
          qrDataUrl: pendingQrDataUrl || undefined,
          removeQr,
        }),
        saveAdminPaymentRules(token, paymentRules),
      ]);
      setPendingQrDataUrl(null);
      const nextQrUrl = removeQr
        ? ''
        : qrImageUrl.trim() ||
          (serverRes.paymentSettings.qrImageUrl?.startsWith('https://')
            ? serverRes.paymentSettings.qrImageUrl
            : '');
      if (removeQr) setQrImageUrl('');

      const hasCloudOwner = await ensureLiveCloudAdmin();
      if (hasCloudOwner) {
        await persistCloudSnapshot({
          upiId: upiId.trim(),
          accountLabel: accountLabel.trim() || 'STUDIO WALE HUB',
          instructions: instructions.trim(),
          qrImageUrl: nextQrUrl,
          bankDetails,
          paymentRules,
        });
        setCloudLoaded(true);
        setBanner({
          type: 'ok',
          text: removeQr
            ? 'QR removed and saved permanently to Firestore.'
            : 'UPI, QR URL, Bank Details & Payment Rules saved permanently to Firestore (app_settings/main).',
        });
      } else {
        setBanner({
          type: 'err',
          text: 'Saved to server temporarily. Connect your Owner Google Account above to save permanently in Firestore!',
        });
      }
      await loadOverview();
      onPublicDataChanged();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not save QR settings.' });
    } finally {
      setSavingQr(false);
    }
  }

  function startEditOffer(offer: OfferItem) {
    setEditingOfferId(offer.id);
    setOfferTitle(offer.title);
    setOfferDesc(offer.description);
    setOfferBadge(offer.badge);
    setOfferActive(offer.active);
  }

  function resetOfferForm() {
    setEditingOfferId(null);
    setOfferTitle('');
    setOfferDesc('');
    setOfferBadge('');
    setOfferActive(true);
  }

  async function handleSaveOffer(e: React.FormEvent) {
    e.preventDefault();
    if (!(await ensureLiveCloudAdmin())) {
      setBanner({
        type: 'err',
        text: 'Connect your Owner Google Account first to save Offers permanently in Firestore.',
      });
      return;
    }
    const title = offerTitle.trim();
    if (!title) return;
    setSavingOffer(true);
    setBanner(null);
    try {
      const id = editingOfferId || `OFR-${Date.now().toString(36).toUpperCase()}`;
      const nextItem: OfferItem = {
        id,
        title,
        description: offerDesc.trim(),
        badge: offerBadge.trim(),
        active: offerActive,
      };
      const nextOffers = editingOfferId
        ? offers.map((o) => (o.id === editingOfferId ? nextItem : o))
        : [...offers, nextItem];
      await persistCloudSnapshot({ offers: nextOffers });
      setOffers(nextOffers);
      setCloudLoaded(true);
      resetOfferForm();
      setBanner({ type: 'ok', text: 'Offer saved permanently to Firestore (app_settings/main).' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not save offer.' });
    } finally {
      setSavingOffer(false);
    }
  }

  async function handleDeleteOffer(id: string) {
    if (!(await ensureLiveCloudAdmin())) {
      setBanner({
        type: 'err',
        text: 'Connect your Owner Google Account first to update Offers in Firestore.',
      });
      return;
    }
    setBanner(null);
    try {
      const nextOffers = offers.filter((o) => o.id !== id);
      await persistCloudSnapshot({ offers: nextOffers });
      setOffers(nextOffers);
      setBanner({ type: 'ok', text: 'Offer removed from Firestore.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Delete failed.' });
    }
  }

  async function handleSaveAdSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!(await ensureLiveCloudAdmin())) {
      setBanner({
        type: 'err',
        text: 'Connect your Owner Google Account first to save Ad Settings permanently in Firestore.',
      });
      return;
    }
    setSavingAds(true);
    setBanner(null);
    try {
      if (token) {
        await saveAdminPaymentRules(token, paymentRules).catch(() => undefined);
      }
      await persistCloudSnapshot({ adSettings, paymentRules });
      setCloudLoaded(true);
      setBanner({
        type: 'ok',
        text: 'Rewards & Ad Settings saved permanently to Firestore (app_settings/main).',
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not save Ad Settings.' });
    } finally {
      setSavingAds(false);
    }
  }

  async function handleSaveAppControl(e: React.FormEvent) {
    e.preventDefault();
    if (!(await ensureLiveCloudAdmin())) {
      setBanner({
        type: 'err',
        text: 'Connect your Owner Google Account first to save App Control settings permanently in Firestore.',
      });
      return;
    }
    setSavingControl(true);
    setBanner(null);
    try {
      await persistCloudSnapshot({ appControl });
      setCloudLoaded(true);
      setBanner({
        type: 'ok',
        text: 'App Control & Compliance settings saved permanently to Firestore (app_settings/main).',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not save App Control settings.',
      });
    } finally {
      setSavingControl(false);
    }
  }

  async function handlePushAllToFirestore() {
    if (!overview) return;
    if (!(await ensureLiveCloudAdmin())) {
      setBanner({
        type: 'err',
        text: 'Connect your Owner Google Account first to sync all settings to Firestore.',
      });
      return;
    }
    setSyncingCloud(true);
    setBanner(null);
    try {
      const targetServices = cloudServices.length > 0 ? cloudServices : overview.services;
      await persistCloudSnapshot({ serviceRates: targetServices });
      if (token) {
        await syncAdminServicesFromCloud(token, targetServices);
      }
      const meta = await syncAdminOverviewToFirestore(overview, targetServices.length);
      setCloudSyncInfo(
        `Synced permanently: ${meta.totalUsers} users · ${meta.totalOrders} orders · ${meta.totalPayments} payments`,
      );
      setCloudLoaded(true);
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: `All settings, ${targetServices.length} services, ${meta.totalUsers} users, ${meta.totalOrders} orders & ${meta.totalPayments} payments synced permanently to Firestore.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Cloud sync failed.' });
    } finally {
      setSyncingCloud(false);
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
    if (!token || !overview) return;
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
      const now = new Date().toISOString();
      const baseList = cloudServices.length > 0 ? cloudServices : overview.services;
      let nextServices: ServiceItem[];

      if (editingServiceId) {
        const updatedItem: ServiceItem = {
          ...(baseList.find((s) => s.id === editingServiceId) || {
            id: editingServiceId,
            createdAt: now,
          }),
          ...payload,
          id: editingServiceId,
          updatedAt: now,
        };
        nextServices = baseList.map((s) => (s.id === editingServiceId ? updatedItem : s));
        await updateAdminService(token, editingServiceId, payload).catch(() =>
          syncAdminServicesFromCloud(token, nextServices),
        );
      } else {
        const res = await createAdminService(token, payload);
        nextServices = [...baseList, res.service];
      }

      setCloudServices(nextServices);
      const hasCloudOwner = await ensureLiveCloudAdmin();
      if (hasCloudOwner) {
        await persistCloudSnapshot({ serviceRates: nextServices });
        setCloudLoaded(true);
        setBanner({
          type: 'ok',
          text: editingServiceId
            ? 'Service rate updated permanently in Firestore.'
            : 'New service added permanently in Firestore.',
        });
      } else {
        setBanner({
          type: 'err',
          text: 'Updated on server only. Connect your Owner Google Account above to save permanently in Firestore!',
        });
      }
      resetServiceForm();
      await loadOverview();
      onPublicDataChanged();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not save service.' });
    } finally {
      setSavingService(false);
    }
  }

  async function handleDeleteService(id: string) {
    if (!token || !overview) return;
    setBanner(null);
    try {
      await deleteAdminService(token, id).catch(() => undefined);
      const baseList = cloudServices.length > 0 ? cloudServices : overview.services;
      const nextServices = baseList.filter((s) => s.id !== id);
      setCloudServices(nextServices);
      const hasCloudOwner = await ensureLiveCloudAdmin();
      if (hasCloudOwner) {
        await persistCloudSnapshot({ serviceRates: nextServices });
        setBanner({ type: 'ok', text: 'Service deleted from server & Firestore.' });
      } else {
        setBanner({
          type: 'err',
          text: 'Deleted on server only. Connect Owner Google Account to update Firestore.',
        });
      }
      await loadOverview();
      onPublicDataChanged();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Delete failed.' });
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

  async function handleApproveWithdrawal(id: string) {
    if (!token) return;
    setBanner(null);
    try {
      await approveAdminWithdrawal(token, id, withdrawalNotes[id] || 'UPI payout completed.');
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Withdrawal ${id} marked Paid & Approved.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Withdrawal approval failed.' });
    }
  }

  async function handleRejectWithdrawal(id: string) {
    if (!token) return;
    setBanner(null);
    try {
      await rejectAdminWithdrawal(
        token,
        id,
        withdrawalNotes[id] || 'Withdrawal rejected and refunded to wallet.',
      );
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Withdrawal ${id} rejected and refunded to customer wallet.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Withdrawal rejection failed.' });
    }
  }

  async function handleToggleCustomerBlock(guestId: string, currentlyBlocked: boolean) {
    if (!token) return;
    setBlockingGuestId(guestId);
    setBanner(null);
    try {
      const reason = !currentlyBlocked ? blockReasonInput[guestId]?.trim() || 'Suspended by Admin' : '';
      await blockAdminCustomer(token, guestId, !currentlyBlocked, reason);
      await loadOverview();
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: !currentlyBlocked
          ? `User ${guestId} has been blocked.`
          : `User ${guestId} has been unblocked.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not update user status.' });
    } finally {
      setBlockingGuestId(null);
    }
  }

  async function handleManualAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !adjustTarget) return;
    setBanner(null);
    try {
      const numAmount = Number(adjustAmount);
      if (!Number.isFinite(numAmount) || numAmount <= 0) {
        setBanner({ type: 'err', text: 'Enter a valid positive amount.' });
        return;
      }
      await adjustAdminCustomer(token, adjustTarget, {
        target: adjustType,
        action: adjustAction,
        amount: numAmount,
        reason:
          adjustReason.trim() ||
          `Admin ${adjustAction === 'add' ? 'credit' : 'deduct'} (${adjustType})`,
      });
      const updatedTarget = adjustTarget;
      const label = adjustType === 'coins' ? 'Coins' : 'Wallet (₹)';
      setAdjustTarget(null);
      setAdjustAmount('');
      setAdjustReason('');
      await loadOverview();
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: `${label} ${adjustAction === 'add' ? 'added' : 'deducted'} for ${updatedTarget}.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Adjustment failed.' });
    }
  }

  async function handleSaveBroadcast(e: React.FormEvent, pauseOnly = false) {
    e.preventDefault();
    if (!token) return;
    setSavingBroadcast(true);
    setBanner(null);
    try {
      const nextPayload = sanitizeBroadcastNotification({
        ...broadcast,
        id: broadcast.id || `BCAST-${Date.now().toString(36).toUpperCase()}`,
        active: pauseOnly ? false : broadcast.active,
        createdAt: new Date().toISOString(),
      });
      if (!pauseOnly && (!nextPayload.title || !nextPayload.message)) {
        setBanner({ type: 'err', text: 'Enter both a notification title and message.' });
        setSavingBroadcast(false);
        return;
      }
      if (!pauseOnly) {
        nextPayload.id = `BCAST-${Date.now().toString(36).toUpperCase()}`;
      }
      await saveAdminBroadcast(token, nextPayload);
      setBroadcast(nextPayload);
      const hasCloudOwner = await ensureLiveCloudAdmin();
      if (hasCloudOwner) {
        await persistCloudSnapshot({ broadcastNotification: nextPayload });
        setCloudLoaded(true);
      }
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: pauseOnly
          ? 'Broadcast notification paused across Client App.'
          : hasCloudOwner
            ? 'Live notification published to Client App & Firestore!'
            : 'Notification published to server (connect Owner Google Account for permanent Firestore push).',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not publish notification.',
      });
    } finally {
      setSavingBroadcast(false);
    }
  }

  async function handleVerifyAndTestFirestoreWrite() {
    setTestingFirestoreWrite(true);
    setBanner(null);
    try {
      const statusRes = await verifyAdminCloudAccess(true);
      setCloudAccess(statusRes);
      if (!statusRes.signedIn) {
        setBanner({
          type: 'err',
          text: `Not signed in to Firebase Google Auth. Tap "Sign In with Google" first (${ADMIN_OWNER_EMAIL}).`,
        });
        return;
      }
      if (!statusRes.isAuthorized) {
        setBanner({
          type: 'err',
          text: `Signed in as ${statusRes.email} [uid:${statusRes.uid}], which does NOT have Admin role or Owner Gmail permission.`,
        });
        return;
      }
      await persistCloudSnapshot();
      setCloudLoaded(true);
      setBanner({
        type: 'ok',
        text: `Firestore write verified! Saved app_settings/main as ${statusRes.email} [uid:${statusRes.uid}] with zero permission errors.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Firestore write verification failed.',
      });
    } finally {
      setTestingFirestoreWrite(false);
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
      const nextSupport = {
        whatsappNumber: supWhatsapp.trim(),
        telegramHandle: supTelegram.trim(),
        email: supEmail.trim(),
        hoursText: supHours.trim(),
        welcomeMessage: supWelcome.trim(),
      };
      await saveAdminSupportSettings(token, nextSupport);
      const hasCloudOwner = await ensureLiveCloudAdmin();
      if (hasCloudOwner) {
        await persistCloudSnapshot({ supportSettings: nextSupport });
        setCloudLoaded(true);
      }
      await loadOverview();
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: hasCloudOwner
          ? 'Support settings saved permanently to Firestore.'
          : 'Support settings saved.',
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not save support settings.' });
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
      const nextReferral = {
        enabled: refEnabled,
        commissionPercent: Number(refPercent),
        minDepositForBonus: Number(refMinDeposit),
      };
      await saveAdminReferralSettings(token, nextReferral);
      const hasCloudOwner = await ensureLiveCloudAdmin();
      if (hasCloudOwner) {
        await persistCloudSnapshot({ referralSettings: nextReferral });
        setCloudLoaded(true);
      }
      await loadOverview();
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: hasCloudOwner
          ? 'Referral settings saved permanently to Firestore.'
          : 'Referral settings saved.',
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not save referral settings.' });
    } finally {
      setSavingRef(false);
    }
  }

  async function handleQuickToggleAds() {
    const nextEnabled = !adSettings.enabled;
    const nextAds = { ...adSettings, enabled: nextEnabled };
    setAdSettings(nextAds);
    if (!(await ensureLiveCloudAdmin())) {
      setBanner({
        type: 'err',
        text: `Ads switched ${nextEnabled ? 'ON' : 'OFF'} locally. Tap "Sign In with Google" above to save permanently to Firestore!`,
      });
      return;
    }
    setSavingAds(true);
    setBanner(null);
    try {
      await persistCloudSnapshot({ adSettings: nextAds, paymentRules });
      setCloudLoaded(true);
      setBanner({
        type: 'ok',
        text: nextEnabled
          ? 'Ads turned ON permanently in Firestore — live on Customer App.'
          : 'Ads turned OFF permanently in Firestore — paused on Customer App.',
      });
    } catch (err) {
      setAdSettings(adSettings);
      setBanner({ type: 'err', text: err instanceof Error ? formatFirebaseErrorMessage(err) : 'Could not toggle ads.' });
    } finally {
      setSavingAds(false);
    }
  }

  async function handleForgotPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setResetMessage(null);
    const hasMix = /[A-Z]/.test(resetNewPass) && /[a-z]/.test(resetNewPass) && /[0-9]/.test(resetNewPass);
    if (resetNewPass.length < 10 || !hasMix) {
      setAuthError('Use at least 10 characters with uppercase, lowercase, and a number.');
      return;
    }
    if (resetNewPass !== resetConfirmPass) {
      setAuthError('New passwords do not match.');
      return;
    }
    setResetBusy(true);
    try {
      const user = await signInAdminWithGoogle();
      if (!user) {
        return;
      }
      const authorized = await isAuthorizedAdminUser(user, true);
      if (!authorized) {
        await signOutFirebase();
        setAuthError(`Only the verified owner account (${ADMIN_OWNER_EMAIL}) can reset this password.`);
        return;
      }
      setCloudUser(user);
      const idToken = await user.getIdToken(true);
      const res = await resetAdminPasswordWithGoogle(idToken, resetNewPass);
      setResetNewPass('');
      setResetConfirmPass('');
      setForgotMode(false);
      onTokenChange(res.token);
      setStatus((prev) => (prev ? { ...prev, configured: true, authenticated: true } : null));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setResetBusy(false);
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
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-4 rounded-xl border border-emerald-400/35 bg-emerald-500/12 text-sm font-medium text-emerald-200 hover:bg-emerald-500/22 inline-flex items-center gap-2 cursor-pointer"
        >
          <ExternalLink className="w-4 h-4" />
          {standalone ? 'Open Client App' : 'Back to App'}
        </button>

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

          {resetMessage && (
            <div role="status" className="rounded-2xl border border-emerald-400/35 bg-emerald-500/12 p-3 text-sm text-emerald-100">
              {resetMessage}
            </div>
          )}

          {forgotMode && !needsSetup ? (
            <form onSubmit={handleForgotPasswordReset} className="space-y-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                Verify your owner Google account (<span className="text-amber-300 font-semibold">{ADMIN_OWNER_EMAIL}</span>) to securely set a new Admin password.
              </p>
              <div>
                <label htmlFor="reset-new-password" className="block text-sm font-medium text-slate-200 mb-1.5">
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
                <label htmlFor="reset-confirm-password" className="block text-sm font-medium text-slate-200 mb-1.5">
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
                  setAuthError(null);
                }}
                className="w-full min-h-[42px] text-xs font-semibold text-slate-300 hover:text-white underline cursor-pointer"
              >
                Back to Admin Login
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              {/* Primary Owner Google Sign-In (connects both SW Admin & permanent Firestore sync in one tap) */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleGoogleAdminLogin}
                  disabled={cloudAuthBusy}
                  className="gold-button w-full min-h-[52px] rounded-2xl text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2.5 transition disabled:opacity-50 cursor-pointer"
                >
                  <Cloud className="w-5 h-5" />
                  <span>
                    {cloudAuthBusy ? 'Signing in with Google...' : 'Sign In with Owner Google Account'}
                  </span>
                </button>
                <p className="text-[11px] text-slate-400 text-center leading-relaxed">
                  Authorized owner Gmail only: <span className="text-amber-300 font-semibold">{ADMIN_OWNER_EMAIL}</span>
                  <br />
                  Automatically enables permanent Firebase Firestore sync for all settings, services, orders, payments &amp; ads.
                </p>
              </div>

              <div className="pt-2 border-t border-violet-300/15">
                <button
                  type="button"
                  onClick={() => {
                    setShowPasswordLogin((prev) => !prev);
                    setAuthError(null);
                  }}
                  className="w-full min-h-[38px] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  {showPasswordLogin
                    ? 'Hide password login'
                    : needsSetup
                      ? 'Or set up a backup admin password'
                      : 'Or sign in with admin password'}
                </button>
              </div>

              {showPasswordLogin && (
                <form onSubmit={needsSetup ? handleSetupSubmit : handleLoginSubmit} className="space-y-4 pt-1">
                  <div>
                    <label htmlFor="admin-password" className="block text-sm font-medium text-slate-200 mb-1.5">
                      {needsSetup ? 'Strong Admin Password (10+ chars, A-Z, a-z, 0-9)' : 'Admin Password'}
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
                    className="w-full min-h-[48px] rounded-2xl border border-violet-300/25 bg-[#121633] hover:border-amber-400/50 text-sm font-semibold text-white transition disabled:opacity-50 cursor-pointer"
                  >
                    {authBusy
                      ? 'Verifying...'
                      : needsSetup
                        ? 'Save Backup Password & Enter'
                        : 'Sign In with Password'}
                  </button>

                  {!needsSetup && !status?.envManaged && (
                    <button
                      type="button"
                      onClick={() => {
                        setForgotMode(true);
                        setAuthError(null);
                        setResetMessage(null);
                      }}
                      className="w-full min-h-[38px] text-xs font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                    >
                      Forgot Password?
                    </button>
                  )}
                </form>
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

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25 inline-flex items-center gap-2 cursor-pointer"
          >
            <ExternalLink className="w-4 h-4" />
            Client App
          </button>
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

      {/* Quick Native Control Row: One-Tap Ads ON/OFF + In-App Update */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div
          className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${
            adSettings.enabled
              ? 'border-emerald-400/35 bg-emerald-500/10'
              : 'border-rose-400/30 bg-rose-500/10'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                adSettings.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              <Megaphone className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">
                Ads Status: {adSettings.enabled ? 'ON' : 'OFF'}
              </p>
              <p className="text-xs text-slate-300 truncate">
                {adSettings.provider === 'startio'
                  ? `Start.io In-App (${adSettings.appId || '211427072'})`
                  : adSettings.provider === 'adsterra'
                    ? 'In-App Banner Script'
                    : 'Google AdMob'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleQuickToggleAds}
            disabled={savingAds}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55 ${
              adSettings.enabled
                ? 'bg-rose-500/85 hover:bg-rose-500 text-white'
                : 'bg-emerald-500 hover:bg-emerald-400 text-[#071110]'
            }`}
          >
            {savingAds ? 'Saving...' : adSettings.enabled ? 'Turn OFF' : 'Turn ON'}
          </button>
        </div>

        {(onCheckUpdate || onApplyUpdate) && (
          <div className="rounded-2xl border border-violet-300/22 bg-[#0e122b]/88 p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                  updateAvailable ? 'bg-amber-500/20 text-amber-300' : 'bg-violet-500/20 text-violet-200'
                }`}
              >
                <RefreshCw className={`w-5 h-5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  SW Admin Update · v1.3.0 (v{APP_VERSION_CODE})
                </p>
                <p className="text-xs text-slate-300 truncate">
                  {updateMessage ||
                    (updateAvailable ? 'New update ready — tap Update Now' : 'Pull latest updates without reinstall')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={updateAvailable ? onApplyUpdate : onCheckUpdate}
              disabled={checkingUpdate}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55 ${
                updateAvailable
                  ? 'gold-button'
                  : 'border border-amber-400/40 bg-amber-500/14 text-amber-200 hover:bg-amber-500/24'
              }`}
            >
              {updateAvailable ? 'Update Now' : checkingUpdate ? 'Checking...' : 'Check'}
            </button>
          </div>
        )}
      </div>

      {/* Permanent Firestore Cloud Persistence Bar */}
      <div
        className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
          cloudIsOwner
            ? 'border-emerald-400/35 bg-emerald-500/10'
            : 'border-amber-400/35 bg-amber-500/10'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0">
          <span
            className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
              cloudIsOwner
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            <Cloud className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">
              {cloudIsOwner
                ? 'Permanent Firestore Sync Active'
                : activeCloudEmail
                  ? `Wrong Google Account (${activeCloudEmail})`
                  : 'Connect Owner Google Account for Permanent Save'}
            </p>
            <p className="text-xs text-slate-300 leading-relaxed">
              {cloudIsOwner
                ? `Signed in as ${activeCloudEmail || ADMIN_OWNER_EMAIL}. ${cloudLoaded ? cloudSyncInfo || 'UPI, QR URL, Bank, Offers, Rates, Ads, Users & Orders synced with Firestore.' : 'Tap Sync Now to initialize Firestore storage.'}`
                : activeCloudEmail
                  ? `Currently signed in as ${activeCloudEmail}. Only ${ADMIN_OWNER_EMAIL} has Admin Firestore access — tap below to switch.`
                  : `Sign in with ${ADMIN_OWNER_EMAIL} so all settings, services, ads, users, orders & payments persist permanently in Firestore.`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {cloudIsOwner ? (
            <button
              type="button"
              onClick={handlePushAllToFirestore}
              disabled={syncingCloud || !overview}
              className="min-h-[42px] px-4 rounded-xl border border-emerald-400/45 bg-emerald-600/25 hover:bg-emerald-600/40 text-xs font-semibold text-emerald-100 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {syncingCloud ? 'Syncing...' : 'Sync Now'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnectCloudOwner}
              disabled={cloudAuthBusy}
              className="gold-button min-h-[42px] px-4 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {cloudAuthBusy ? 'Connecting...' : 'Sign In with Google'}
            </button>
          )}
        </div>
      </div>

      {/* Live Analytics Dashboard KPI Strip */}
      {overview && (() => {
        const completedOrders = overview.orders.filter((o) => o.status === 'completed').length;
        const pendingWithdrawalsCount = overview.stats.pendingWithdrawals ?? (overview.withdrawals || []).filter((w) => w.status === 'pending').length;
        const pendingRequests =
          overview.stats.pendingPayments + overview.stats.pendingOrders + pendingWithdrawalsCount;
        const activeServicesCount = (cloudServices.length > 0 ? cloudServices : overview.services).filter(
          (s) => s.active,
        ).length;
        const activeCustomersCount = overview.stats.activeCustomers ?? overview.customers.filter((c) => !c.blocked).length;
        const blockedCustomersCount = overview.stats.blockedCustomers ?? overview.customers.filter((c) => c.blocked).length;
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="glossy-card rounded-2xl p-4 border-violet-300/20">
                <p className="text-xs text-slate-400">Total Users</p>
                <p className="font-display text-2xl sm:text-3xl font-bold text-white tabular-nums mt-1">
                  {overview.stats.totalCustomers}
                </p>
                <p className="text-[11px] text-emerald-300 mt-0.5 tabular-nums">
                  {activeCustomersCount} active (7d)
                </p>
              </div>
              <div className="glossy-card rounded-2xl p-4 border-emerald-400/25">
                <p className="text-xs text-slate-400">Orders Completed</p>
                <p className="font-display text-2xl sm:text-3xl font-bold text-emerald-300 tabular-nums mt-1">
                  {completedOrders}
                </p>
              </div>
              <div className="glossy-card rounded-2xl p-4 border-amber-400/25">
                <p className="text-xs text-slate-400">Pending Requests</p>
                <p className="font-display text-2xl sm:text-3xl font-bold text-amber-300 tabular-nums mt-1">
                  {pendingRequests}
                </p>
              </div>
              <div className="glossy-card rounded-2xl p-4 border-sky-400/25">
                <p className="text-xs text-slate-400">Verified Deposits</p>
                <p className="font-display text-2xl sm:text-3xl font-bold text-sky-300 tabular-nums mt-1">
                  {formatINR(overview.stats.approvedDepositsTotal)}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="glossy-card-soft rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-400">Pending Payments</span>
                <span className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                  {overview.stats.pendingPayments}
                </span>
              </div>
              <div className="glossy-card-soft rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-400">Withdrawals</span>
                <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                  {pendingWithdrawalsCount} pending
                </span>
              </div>
              <div className="glossy-card-soft rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-400">Active Orders</span>
                <span className="font-mono text-sm font-bold text-sky-300 tabular-nums">
                  {overview.stats.pendingOrders}
                </span>
              </div>
              <div className="glossy-card-soft rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-400">Wallet Liability</span>
                <span className="font-mono text-sm font-bold text-white tabular-nums">
                  {formatINR(overview.stats.totalWalletLiability)}
                </span>
              </div>
              <div className="glossy-card-soft rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-400">Services / Blocked</span>
                <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                  {activeServicesCount} / <span className="text-rose-300">{blockedCustomersCount}</span>
                </span>
              </div>
            </div>
          </div>
        );
      })()}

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
            { id: 'withdrawals', label: 'Withdrawals', icon: Banknote },
            { id: 'orders', label: 'Orders & Refunds', icon: RotateCcw },
            { id: 'services', label: 'Services & Prices', icon: Plus },
            { id: 'qr', label: 'UPI / QR / Bank', icon: QrCode },
            { id: 'offers', label: 'Offers', icon: Sparkles },
            { id: 'ads', label: 'Rewards & Ads', icon: Megaphone },
            { id: 'notifications', label: 'Notifications', icon: Bell },
            { id: 'control', label: 'App Control', icon: SlidersHorizontal },
            { id: 'wallets', label: 'Customers', icon: Users },
            { id: 'transactions', label: 'Transactions', icon: History },
            { id: 'support', label: 'Support', icon: Headphones },
            { id: 'referrals', label: 'Refer & Earn', icon: Gift },
            { id: 'profile', label: 'Profile & Security', icon: UserCheck },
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

      {/* Section: Withdrawals Management */}
      {section === 'withdrawals' && overview && (
        <section className="space-y-3">
          {(overview.withdrawals || []).length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              No withdrawal requests submitted yet.
            </div>
          ) : (
            (overview.withdrawals || []).map((wd) => (
              <div key={wd.id} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div>
                    <p className="font-display text-xl font-bold text-emerald-300 tabular-nums">
                      {formatINR(wd.amount)}
                    </p>
                    <p className="text-xs text-slate-300 font-mono tabular-nums mt-0.5">
                      {wd.id} · Guest: {wd.guestId} · UPI: {wd.upiId}
                      {wd.accountHolder ? ` (${wd.accountHolder})` : ''} · {formatDateTime(wd.createdAt)}
                    </p>
                  </div>
                  <span
                    className={`text-sm font-semibold capitalize ${
                      wd.status === 'approved'
                        ? 'text-emerald-300'
                        : wd.status === 'rejected'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                    }`}
                  >
                    {wd.status === 'pending'
                      ? 'Pending Payout'
                      : wd.status === 'approved'
                        ? 'Approved & Paid'
                        : 'Rejected & Refunded'}
                  </span>
                </div>

                {wd.status === 'pending' ? (
                  <div className="pt-3 border-t border-violet-300/12 flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      placeholder="UTR / payout note for customer"
                      value={withdrawalNotes[wd.id] || ''}
                      onChange={(e) =>
                        setWithdrawalNotes((prev) => ({ ...prev, [wd.id]: e.target.value }))
                      }
                      className="input-dark flex-1 min-h-[44px] px-3.5 rounded-xl text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleApproveWithdrawal(wd.id)}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Approve (Mark Paid)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRejectWithdrawal(wd.id)}
                      className="min-h-[44px] px-4 rounded-xl border border-rose-400/35 bg-rose-500/12 hover:bg-rose-500/22 text-sm font-semibold text-rose-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      Reject &amp; Refund
                    </button>
                  </div>
                ) : (
                  wd.adminNote && (
                    <p className="text-xs text-slate-400 pt-2 border-t border-violet-300/10">
                      Admin note: {wd.adminNote}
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

            {(cloudServices.length > 0 ? cloudServices : overview.services)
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

      {/* Section: Payment UPI / QR / Bank Details (Firestore app_settings/main) */}
      {section === 'qr' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <form onSubmit={(e) => handleSavePaymentSettings(e, false)} className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">UPI, QR Code &amp; Bank Details</h2>

            <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-[#0a0d22]/85 border border-violet-300/18">
              {pendingQrDataUrl ||
              qrImageUrl.startsWith('https://') ||
              (overview.paymentSettings.qrImageAvailable && overview.paymentSettings.qrImageUrl) ? (
                <div className="p-2 bg-white rounded-2xl">
                  <img
                    src={
                      pendingQrDataUrl ||
                      (qrImageUrl.startsWith('https://')
                        ? qrImageUrl
                        : overview.paymentSettings.qrImageUrl || '')
                    }
                    alt="Current payment QR preview"
                    referrerPolicy="no-referrer"
                    className="h-48 w-48 object-contain"
                  />
                </div>
              ) : (
                <div className="h-40 w-40 rounded-2xl border border-dashed border-violet-300/35 flex flex-col items-center justify-center gap-2 text-slate-400">
                  <QrCode className="w-8 h-8" />
                  <span className="text-xs">No QR configured</span>
                </div>
              )}

              <label className="min-h-[44px] px-4 rounded-xl border border-amber-400/45 bg-amber-500/14 text-xs font-semibold text-amber-200 hover:bg-amber-500/24 inline-flex items-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4" />
                Upload PNG / JPG / WebP
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleQrFileChange}
                  className="hidden"
                />
              </label>
            </div>

            <div>
              <label htmlFor="qr-url" className="block text-xs font-medium text-slate-300 mb-1">
                Permanent QR Code Image URL (https:// — saved in Firestore)
              </label>
              <input
                id="qr-url"
                type="url"
                value={qrImageUrl}
                onChange={(e) => setQrImageUrl(e.target.value)}
                placeholder="https://your-image-host.com/qr-code.png"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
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
                UPI ID (shown under QR &amp; direct PhonePe / UPI pay)
              </label>
              <input
                id="qr-upi"
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="yourname@ybl"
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

            <div className="pt-3 border-t border-violet-300/14 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                <Building2 className="w-4 h-4" />
                <span>Bank Transfer Details (optional · saved in Firestore)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bank-holder" className="block text-xs font-medium text-slate-300 mb-1">
                    Account Holder Name
                  </label>
                  <input
                    id="bank-holder"
                    type="text"
                    maxLength={100}
                    value={bankDetails.accountHolderName}
                    onChange={(e) =>
                      setBankDetails((prev) => ({ ...prev, accountHolderName: e.target.value }))
                    }
                    className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="bank-name" className="block text-xs font-medium text-slate-300 mb-1">
                    Bank Name
                  </label>
                  <input
                    id="bank-name"
                    type="text"
                    maxLength={100}
                    value={bankDetails.bankName}
                    onChange={(e) =>
                      setBankDetails((prev) => ({ ...prev, bankName: e.target.value }))
                    }
                    className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="bank-acc" className="block text-xs font-medium text-slate-300 mb-1">
                    Account Number
                  </label>
                  <input
                    id="bank-acc"
                    type="text"
                    maxLength={40}
                    value={bankDetails.accountNumber}
                    onChange={(e) =>
                      setBankDetails((prev) => ({ ...prev, accountNumber: e.target.value }))
                    }
                    className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="bank-ifsc" className="block text-xs font-medium text-slate-300 mb-1">
                    IFSC Code
                  </label>
                  <input
                    id="bank-ifsc"
                    type="text"
                    maxLength={20}
                    value={bankDetails.ifscCode}
                    onChange={(e) =>
                      setBankDetails((prev) => ({ ...prev, ifscCode: e.target.value.toUpperCase() }))
                    }
                    className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono uppercase"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="bank-branch" className="block text-xs font-medium text-slate-300 mb-1">
                  Branch Name
                </label>
                <input
                  id="bank-branch"
                  type="text"
                  maxLength={100}
                  value={bankDetails.branchName}
                  onChange={(e) =>
                    setBankDetails((prev) => ({ ...prev, branchName: e.target.value }))
                  }
                  className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-violet-300/14 space-y-3">
              <div className="text-sm font-semibold text-amber-200">
                Withdrawal &amp; Ad Reward Rules (saved in Firestore)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pay-min-withdraw" className="block text-xs font-medium text-slate-300 mb-1">
                    Minimum Withdrawal (₹)
                  </label>
                  <input
                    id="pay-min-withdraw"
                    type="number"
                    min={0}
                    max={1000000}
                    step="1"
                    value={paymentRules.minWithdrawal}
                    onChange={(e) =>
                      setPaymentRules((prev) => ({
                        ...prev,
                        minWithdrawal: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="pay-coins-per-ad" className="block text-xs font-medium text-slate-300 mb-1">
                    Reward Coins per Ad Watched
                  </label>
                  <input
                    id="pay-coins-per-ad"
                    type="number"
                    min={0}
                    max={100000}
                    step="1"
                    value={paymentRules.rewardCoinsPerAd}
                    onChange={(e) =>
                      setPaymentRules((prev) => ({
                        ...prev,
                        rewardCoinsPerAd: Math.max(0, Math.round(Number(e.target.value) || 0)),
                      }))
                    }
                    className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="submit"
                disabled={savingQr}
                className="gold-button flex-1 min-h-[48px] px-5 rounded-2xl text-sm font-bold cursor-pointer disabled:opacity-50"
              >
                {savingQr ? 'Saving...' : 'Save Permanently'}
              </button>
              {(qrImageUrl || overview.paymentSettings.qrImageAvailable) && (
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

      {/* Section: Promotional Offers (saved permanently in Firestore app_settings/main) */}
      {section === 'offers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveOffer} className="lg:col-span-5 glossy-card rounded-3xl p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">
                {editingOfferId ? 'Edit Offer' : 'Add Offer'}
              </h2>
              {editingOfferId && (
                <button
                  type="button"
                  onClick={resetOfferForm}
                  className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
            <div>
              <label htmlFor="offer-title" className="block text-xs font-medium text-slate-300 mb-1">
                Offer Title
              </label>
              <input
                id="offer-title"
                type="text"
                required
                maxLength={100}
                value={offerTitle}
                onChange={(e) => setOfferTitle(e.target.value)}
                placeholder="e.g., Flat 10% Extra on ₹500+"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
              />
            </div>
            <div>
              <label htmlFor="offer-badge" className="block text-xs font-medium text-slate-300 mb-1">
                Short Label (optional)
              </label>
              <input
                id="offer-badge"
                type="text"
                maxLength={40}
                value={offerBadge}
                onChange={(e) => setOfferBadge(e.target.value)}
                placeholder="e.g., HOT DEAL"
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm"
              />
            </div>
            <div>
              <label htmlFor="offer-desc" className="block text-xs font-medium text-slate-300 mb-1">
                Offer Description
              </label>
              <textarea
                id="offer-desc"
                rows={3}
                maxLength={300}
                value={offerDesc}
                onChange={(e) => setOfferDesc(e.target.value)}
                placeholder="Short message shown to customers above services"
                className="input-dark w-full p-3.5 rounded-xl text-sm"
              />
            </div>
            <label className="flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={offerActive}
                onChange={(e) => setOfferActive(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
              Show offer live in Create Order screen
            </label>
            <button
              type="submit"
              disabled={savingOffer || offers.length >= 20 && !editingOfferId}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {savingOffer ? 'Saving...' : editingOfferId ? 'Update Offer' : 'Save Offer'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {offers.length === 0 ? (
              <div className="glossy-card-soft rounded-3xl p-8 text-center text-slate-400">
                No promotional offers added yet. Add one on the left to show it live in the customer app.
              </div>
            ) : (
              offers.map((offer) => (
                <div
                  key={offer.id}
                  className="glossy-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display font-semibold text-base text-white">{offer.title}</p>
                      {offer.badge && (
                        <span className="text-[11px] font-semibold text-amber-300">
                          · {offer.badge}
                        </span>
                      )}
                      <span
                        className={`text-[11px] font-semibold ${
                          offer.active ? 'text-emerald-300' : 'text-slate-400'
                        }`}
                      >
                        · {offer.active ? 'Active' : 'Paused'}
                      </span>
                    </div>
                    {offer.description && (
                      <p className="text-xs text-slate-300 leading-relaxed">{offer.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditOffer(offer)}
                      className="min-h-[40px] px-3.5 rounded-xl border border-violet-300/22 bg-[#121633] text-xs font-semibold text-slate-200 hover:border-amber-400/50 cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteOffer(offer.id)}
                      aria-label={`Delete ${offer.title}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-rose-400/25 bg-rose-500/10 flex items-center justify-center text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Section: Dynamic Ad Settings (Firestore app_settings/main) */}
      {section === 'ads' && (
        <form onSubmit={handleSaveAdSettings} className="max-w-2xl glossy-card rounded-3xl p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-white">Dynamic Ad Settings</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Update AdMob, Start.io, or Adsterra IDs and toggle ads remotely without rebuilding your APK.
              </p>
            </div>
            <label className="inline-flex items-center gap-2.5 text-sm font-semibold text-white cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={adSettings.enabled}
                onChange={(e) =>
                  setAdSettings((prev) => ({ ...prev, enabled: e.target.checked }))
                }
                className="h-5 w-5 accent-emerald-400"
              />
              <span>{adSettings.enabled ? 'Ads ON' : 'Ads OFF'}</span>
            </label>
          </div>

          <div className="rounded-2xl border border-sky-400/25 bg-sky-500/10 p-3.5 text-xs text-sky-100 leading-relaxed space-y-1">
            <p className="font-semibold text-white">Safe In-App Ads (Family-Friendly):</p>
            <p>
              <strong>Recommended (Default):</strong> Select <strong>Start.io</strong> with App ID{' '}
              <code>211427072</code>. Both Banner Ads and Rewarded Ads stay 100% inside the APK with zero adult popups.
            </p>
            <p>
              <strong>Notice:</strong> External third-party direct links (like popunder/adult pages) are automatically blocked in Client APK so users never leave the app.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="ad-provider" className="block text-xs font-medium text-slate-300 mb-1">
                Active Ad Network
              </label>
              <select
                id="ad-provider"
                value={adSettings.provider}
                onChange={(e) =>
                  setAdSettings((prev) => ({ ...prev, provider: e.target.value as AdProvider }))
                }
                className="input-dark w-full min-h-[46px] px-3 rounded-xl text-sm"
              >
                <option value="startio">Start.io (In-App Safe)</option>
                <option value="admob">Google AdMob</option>
                <option value="adsterra">Adsterra (.js Banner Only)</option>
              </select>
            </div>
            <div>
              <label htmlFor="ad-app-id" className="block text-xs font-medium text-slate-300 mb-1">
                App ID
              </label>
              <input
                id="ad-app-id"
                type="text"
                maxLength={160}
                value={adSettings.appId}
                onChange={(e) => setAdSettings((prev) => ({ ...prev, appId: e.target.value }))}
                placeholder="ca-app-pub-xxxxxxxxxxxxxxxx~yyyyyyyyyy"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="ad-banner-id" className="block text-xs font-medium text-slate-300 mb-1">
                Banner Ad Unit ID
              </label>
              <input
                id="ad-banner-id"
                type="text"
                maxLength={160}
                value={adSettings.bannerUnitId}
                onChange={(e) =>
                  setAdSettings((prev) => ({ ...prev, bannerUnitId: e.target.value }))
                }
                placeholder="ca-app-pub-.../banner"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="ad-interstitial-id" className="block text-xs font-medium text-slate-300 mb-1">
                Interstitial Ad Unit ID
              </label>
              <input
                id="ad-interstitial-id"
                type="text"
                maxLength={160}
                value={adSettings.interstitialUnitId}
                onChange={(e) =>
                  setAdSettings((prev) => ({ ...prev, interstitialUnitId: e.target.value }))
                }
                placeholder="ca-app-pub-.../interstitial"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ad-rewarded-id" className="block text-xs font-medium text-slate-300 mb-1">
              Rewarded Ad Unit ID
            </label>
            <input
              id="ad-rewarded-id"
              type="text"
              maxLength={160}
              value={adSettings.rewardedUnitId}
              onChange={(e) =>
                setAdSettings((prev) => ({ ...prev, rewardedUnitId: e.target.value }))
              }
              placeholder="ca-app-pub-.../rewarded"
              className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="ad-adsterra-url" className="block text-xs font-medium text-slate-300 mb-1">
              Adsterra Script / Direct Link URL (https:// only, optional)
            </label>
            <input
              id="ad-adsterra-url"
              type="url"
              maxLength={500}
              value={adSettings.adsterraScriptUrl}
              onChange={(e) =>
                setAdSettings((prev) => ({ ...prev, adsterraScriptUrl: e.target.value }))
              }
              placeholder="https://www.highperformanceformat.com/..."
              className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
            />
          </div>

            <div className="pt-4 border-t border-violet-300/14 space-y-3.5">
              <div>
                <h3 className="text-sm font-semibold text-amber-200">Rewards Center Rules</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Control Daily Login coins, Coins per Ad, Daily Ad Limit, and 10-Order Milestone Mega Bonus live.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="rew-daily-coins" className="block text-xs font-medium text-slate-300 mb-1">
                    Daily Login Reward Coins
                  </label>
                  <input
                    id="rew-daily-coins"
                    type="number"
                    min={0}
                    max={100000}
                    step="1"
                    value={paymentRules.dailyLoginCoins ?? 20}
                    onChange={(e) =>
                      setPaymentRules((prev) => ({
                        ...prev,
                        dailyLoginCoins: Math.max(0, Math.round(Number(e.target.value) || 0)),
                      }))
                    }
                    className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="rew-ad-coins" className="block text-xs font-medium text-slate-300 mb-1">
                    Coins per Ad Watched
                  </label>
                  <input
                    id="rew-ad-coins"
                    type="number"
                    min={0}
                    max={100000}
                    step="1"
                    value={paymentRules.rewardCoinsPerAd}
                    onChange={(e) =>
                      setPaymentRules((prev) => ({
                        ...prev,
                        rewardCoinsPerAd: Math.max(0, Math.round(Number(e.target.value) || 0)),
                      }))
                    }
                    className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="rew-daily-limit" className="block text-xs font-medium text-slate-300 mb-1">
                    Daily Ad Watch Limit
                  </label>
                  <input
                    id="rew-daily-limit"
                    type="number"
                    min={0}
                    max={500}
                    step="1"
                    value={paymentRules.dailyAdLimit ?? 10}
                    onChange={(e) =>
                      setPaymentRules((prev) => ({
                        ...prev,
                        dailyAdLimit: Math.max(0, Math.round(Number(e.target.value) || 0)),
                      }))
                    }
                    className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="rew-milestone-coins" className="block text-xs font-medium text-slate-300 mb-1">
                    10-Order Milestone Bonus Coins
                  </label>
                  <input
                    id="rew-milestone-coins"
                    type="number"
                    min={0}
                    max={1000000}
                    step="1"
                    value={paymentRules.milestoneBonusCoins ?? 100}
                    onChange={(e) =>
                      setPaymentRules((prev) => ({
                        ...prev,
                        milestoneBonusCoins: Math.max(0, Math.round(Number(e.target.value) || 0)),
                      }))
                    }
                    className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingAds}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {savingAds ? 'Saving...' : 'Save Rewards & Ad Settings'}
            </button>
        </form>
      )}

      {/* Section: App Control & Compliance (Firestore app_settings/main) */}
      {section === 'control' && (
        <form onSubmit={handleSaveAppControl} className="max-w-2xl glossy-card rounded-3xl p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-white">App Control &amp; Compliance</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Changes reflect live on the Customer App without rebuilding the APK. SW Admin always stays accessible.
            </p>
          </div>

          {/* Maintenance Mode */}
          <div className="p-4 rounded-2xl bg-[#0a0d22]/85 border border-amber-400/25 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-sm font-semibold text-white">Maintenance Mode</p>
                <p className="text-xs text-slate-400">
                  Temporarily pauses Customer App with a maintenance screen.
                </p>
              </div>
              <input
                type="checkbox"
                checked={appControl.maintenanceMode}
                onChange={(e) =>
                  setAppControl((prev) => ({ ...prev, maintenanceMode: e.target.checked }))
                }
                className="h-5 w-5 accent-amber-400 shrink-0"
              />
            </label>
            <div>
              <label htmlFor="ctrl-maint-msg" className="block text-xs font-medium text-slate-300 mb-1">
                Maintenance Message
              </label>
              <textarea
                id="ctrl-maint-msg"
                rows={2}
                maxLength={400}
                value={appControl.maintenanceMessage}
                onChange={(e) =>
                  setAppControl((prev) => ({ ...prev, maintenanceMessage: e.target.value }))
                }
                className="input-dark w-full p-3 rounded-xl text-sm"
              />
            </div>
          </div>

          {/* Force Update */}
          <div className="p-4 rounded-2xl bg-[#0a0d22]/85 border border-violet-300/20 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-sm font-semibold text-white">Force Update</p>
                <p className="text-xs text-slate-400">
                  Current app version code is <span className="font-mono text-amber-300">{APP_VERSION_CODE}</span>.
                  Clients below Min Version Code will see the Update screen.
                </p>
              </div>
              <input
                type="checkbox"
                checked={appControl.forceUpdateEnabled}
                onChange={(e) =>
                  setAppControl((prev) => ({ ...prev, forceUpdateEnabled: e.target.checked }))
                }
                className="h-5 w-5 accent-violet-400 shrink-0"
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ctrl-min-ver" className="block text-xs font-medium text-slate-300 mb-1">
                  Minimum Version Code
                </label>
                <input
                  id="ctrl-min-ver"
                  type="number"
                  min={1}
                  max={1000000}
                  value={appControl.minVersionCode}
                  onChange={(e) =>
                    setAppControl((prev) => ({
                      ...prev,
                      minVersionCode: Math.max(1, Math.round(Number(e.target.value) || 1)),
                    }))
                  }
                  className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="ctrl-ver-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Latest Version Label
                </label>
                <input
                  id="ctrl-ver-name"
                  type="text"
                  maxLength={40}
                  value={appControl.latestVersionName}
                  onChange={(e) =>
                    setAppControl((prev) => ({ ...prev, latestVersionName: e.target.value }))
                  }
                  placeholder="1.3.0"
                  className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="ctrl-update-url" className="block text-xs font-medium text-slate-300 mb-1">
                Update Link (https:// — Play Store / APK download link)
              </label>
              <input
                id="ctrl-update-url"
                type="url"
                maxLength={500}
                value={appControl.updateUrl}
                onChange={(e) =>
                  setAppControl((prev) => ({ ...prev, updateUrl: e.target.value }))
                }
                placeholder="https://studio-wale-hub.onrender.com/"
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          {/* Compliance & Support Links */}
          <div className="space-y-3">
            <div>
              <label htmlFor="ctrl-privacy-url" className="block text-xs font-medium text-slate-300 mb-1">
                Privacy Policy URL (https:// — shown in Customer Menu)
              </label>
              <input
                id="ctrl-privacy-url"
                type="url"
                maxLength={500}
                value={appControl.privacyPolicyUrl}
                onChange={(e) =>
                  setAppControl((prev) => ({ ...prev, privacyPolicyUrl: e.target.value }))
                }
                placeholder="https://studio-wale-hub.onrender.com/privacy"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="ctrl-support-url" className="block text-xs font-medium text-slate-300 mb-1">
                Support Link (https:// Telegram / WhatsApp — shown in Customer Menu)
              </label>
              <input
                id="ctrl-support-url"
                type="url"
                maxLength={500}
                value={appControl.supportLink}
                onChange={(e) =>
                  setAppControl((prev) => ({ ...prev, supportLink: e.target.value }))
                }
                placeholder="https://t.me/studiowalehub"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingControl}
            className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {savingControl ? 'Saving App Control...' : 'Save App Control to Firestore'}
          </button>
        </form>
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

      {/* Section: Push Broadcast Notifications */}
      {section === 'notifications' && (
        <div className="max-w-2xl space-y-4">
          <form onSubmit={(e) => handleSaveBroadcast(e, false)} className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">Push Notification Broadcast</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Send a real-time announcement banner to all Client App users immediately via Firestore &amp; server sync.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-sm font-semibold text-white cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={broadcast.active}
                  onChange={(e) => setBroadcast((prev) => ({ ...prev, active: e.target.checked }))}
                  className="h-5 w-5 accent-amber-400"
                />
                <span>{broadcast.active ? 'Live' : 'Paused'}</span>
              </label>
            </div>

            <div>
              <label htmlFor="bcast-level" className="block text-xs font-medium text-slate-300 mb-1">
                Alert Type
              </label>
              <select
                id="bcast-level"
                value={broadcast.level}
                onChange={(e) =>
                  setBroadcast((prev) => ({
                    ...prev,
                    level: e.target.value as BroadcastNotification['level'],
                  }))
                }
                className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm"
              >
                <option value="info">Info Update (Blue)</option>
                <option value="promo">Special Offer / Promo (Gold)</option>
                <option value="alert">Important Alert (Red)</option>
              </select>
            </div>

            <div>
              <label htmlFor="bcast-title" className="block text-xs font-medium text-slate-300 mb-1">
                Notification Title
              </label>
              <input
                id="bcast-title"
                type="text"
                maxLength={120}
                required
                value={broadcast.title}
                onChange={(e) => setBroadcast((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="e.g., Bonus 10% Wallet Offer Live!"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
              />
            </div>

            <div>
              <label htmlFor="bcast-msg" className="block text-xs font-medium text-slate-300 mb-1">
                Notification Message
              </label>
              <textarea
                id="bcast-msg"
                rows={3}
                maxLength={500}
                required
                value={broadcast.message}
                onChange={(e) => setBroadcast((prev) => ({ ...prev, message: e.target.value }))}
                placeholder="Write the message users will see at the top of STUDIO WALE HUB..."
                className="input-dark w-full p-3.5 rounded-xl text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="submit"
                disabled={savingBroadcast}
                className="gold-button flex-1 min-h-[48px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {savingBroadcast ? 'Publishing...' : 'Publish Live Notification'}
              </button>
              {broadcast.active && (
                <button
                  type="button"
                  disabled={savingBroadcast}
                  onClick={(e) => handleSaveBroadcast(e, true)}
                  className="min-h-[48px] px-4 rounded-2xl border border-rose-400/35 bg-rose-500/12 text-sm font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
                >
                  Pause Notification
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* Section: Customers, Block/Unblock, Wallet & Coin Adjust */}
      {section === 'wallets' && overview && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              type="search"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Search by Guest ID, Name, Phone, or Email..."
              className="input-dark w-full sm:max-w-md min-h-[44px] px-3.5 rounded-xl text-sm"
            />
            <span className="text-xs text-slate-400 tabular-nums">
              Showing {overview.customers.length} users
            </span>
          </div>

          {adjustTarget && (
            <form onSubmit={handleManualAdjust} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-3 border-amber-400/40">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-white">
                  Add / Deduct Balance · <span className="font-mono text-amber-300">{adjustTarget}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <select
                  value={adjustType}
                  onChange={(e) => setAdjustType(e.target.value as 'wallet' | 'coins')}
                  className="input-dark min-h-[44px] px-3 rounded-xl text-sm"
                >
                  <option value="wallet">Wallet (₹)</option>
                  <option value="coins">Coins</option>
                </select>
                <select
                  value={adjustAction}
                  onChange={(e) => setAdjustAction(e.target.value as 'add' | 'deduct')}
                  className="input-dark min-h-[44px] px-3 rounded-xl text-sm"
                >
                  <option value="add">Add (+)</option>
                  <option value="deduct">Deduct (-)</option>
                </select>
                <input
                  type="number"
                  min={adjustType === 'coins' ? 1 : 0.01}
                  step={adjustType === 'coins' ? '1' : '0.01'}
                  required
                  placeholder={adjustType === 'coins' ? 'Coins' : 'Amount (₹)'}
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  className="input-dark min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
                <input
                  type="text"
                  placeholder="Reason / note"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  className="input-dark min-h-[44px] px-3.5 rounded-xl text-sm"
                />
              </div>
              <button
                type="submit"
                className="gold-button min-h-[44px] px-5 rounded-xl text-sm font-bold cursor-pointer"
              >
                {adjustAction === 'add' ? 'Add' : 'Deduct'} {adjustType === 'coins' ? 'Coins' : 'Wallet Funds'}
              </button>
            </form>
          )}

          {overview.customers.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              No guest accounts yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {overview.customers
                .filter((customer) => {
                  const q = customerSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    customer.guestId.toLowerCase().includes(q) ||
                    (customer.displayName || '').toLowerCase().includes(q) ||
                    (customer.username || '').toLowerCase().includes(q) ||
                    (customer.contactPhone || '').toLowerCase().includes(q) ||
                    (customer.contactEmail || '').toLowerCase().includes(q)
                  );
                })
                .map((customer) => (
                  <div key={customer.guestId} className="glossy-card-soft rounded-2xl p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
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
                          {customer.blocked && (
                            <span className="text-[11px] font-bold text-rose-300 uppercase">
                              · Blocked
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                          {customer.contactPhone ? `${customer.contactPhone} · ` : ''}
                          {customer.contactEmail ? `${customer.contactEmail} · ` : ''}
                          {customer.orderCount} orders · {customer.pendingPayments} pending · Joined{' '}
                          {formatDateTime(customer.createdAt)}
                        </p>
                        {customer.blocked && customer.blockedReason && (
                          <p className="text-xs text-rose-300 mt-1">Reason: {customer.blockedReason}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <span className="font-mono text-base font-bold text-amber-300 tabular-nums">
                          {formatINR(customer.walletBalance)}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-200 bg-amber-500/12 border border-amber-400/25 px-2.5 py-1 rounded-lg tabular-nums">
                          <Coins className="w-3.5 h-3.5" />
                          {(customer.coinBalance ?? 0).toLocaleString('en-IN')}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustTarget(customer.guestId);
                            setAdjustType('wallet');
                            setAdjustAction('add');
                          }}
                          className="min-h-[40px] px-3 rounded-xl border border-amber-400/35 bg-amber-500/14 text-xs font-semibold text-amber-200 hover:bg-amber-500/24 cursor-pointer"
                        >
                          Adjust Wallet/Coins
                        </button>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-violet-300/10 flex flex-col sm:flex-row gap-2">
                      {!customer.blocked && (
                        <input
                          type="text"
                          placeholder="Optional block reason..."
                          value={blockReasonInput[customer.guestId] || ''}
                          onChange={(e) =>
                            setBlockReasonInput((prev) => ({
                              ...prev,
                              [customer.guestId]: e.target.value,
                            }))
                          }
                          className="input-dark flex-1 min-h-[38px] px-3 rounded-xl text-xs"
                        />
                      )}
                      <button
                        type="button"
                        disabled={blockingGuestId === customer.guestId}
                        onClick={() =>
                          handleToggleCustomerBlock(customer.guestId, Boolean(customer.blocked))
                        }
                        className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                          customer.blocked
                            ? 'border-emerald-400/35 bg-emerald-500/14 text-emerald-200 hover:bg-emerald-500/24'
                            : 'border-rose-400/35 bg-rose-500/12 text-rose-200 hover:bg-rose-500/22'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                        {blockingGuestId === customer.guestId
                          ? 'Updating...'
                          : customer.blocked
                            ? 'Unblock User'
                            : 'Block User'}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {/* Section: Global Transaction History */}
      {section === 'transactions' && overview && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(['all', 'credit', 'debit', 'refund'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTxnFilter(t)}
                  className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold capitalize whitespace-nowrap cursor-pointer ${
                    txnFilter === t
                      ? 'border-amber-400/60 bg-amber-500/18 text-amber-200'
                      : 'border-violet-300/18 bg-[#0e122b] text-slate-300'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={txnSearch}
              onChange={(e) => setTxnSearch(e.target.value)}
              placeholder="Search guest ID, reason, or ref..."
              className="input-dark w-full sm:max-w-xs min-h-[40px] px-3.5 rounded-xl text-xs"
            />
          </div>

          {(overview.transactions || []).length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              No wallet transactions recorded yet.
            </div>
          ) : (
            <div className="glossy-card rounded-3xl divide-y divide-violet-300/12">
              {(overview.transactions || [])
                .filter((tx) => {
                  if (txnFilter !== 'all' && tx.type !== txnFilter) return false;
                  const q = txnSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    tx.guestId.toLowerCase().includes(q) ||
                    tx.reason.toLowerCase().includes(q) ||
                    (tx.referenceId || '').toLowerCase().includes(q)
                  );
                })
                .map((tx) => {
                  const isIn = tx.type === 'credit' || tx.type === 'refund';
                  return (
                    <div key={tx.id} className="p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
                            tx.type === 'refund'
                              ? 'bg-violet-500/20 text-violet-300'
                              : isIn
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {tx.type === 'refund' ? (
                            <RotateCcw className="w-4 h-4" />
                          ) : isIn ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{tx.reason}</p>
                          <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                            {tx.guestId} · {formatDateTime(tx.createdAt)}
                            {tx.referenceId ? ` · ${tx.referenceId}` : ''}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                          isIn ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {isIn ? '+' : '-'}
                        {formatINR(tx.amount)}
                      </span>
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      )}

      {/* Section: Admin Profile, Firebase Role Verification & Security */}
      {section === 'profile' && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <div className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">Admin Profile &amp; Firebase Role</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Project: <span className="font-mono text-slate-300">{FIREBASE_PROJECT_ID}</span> · DB:{' '}
                  <span className="font-mono text-slate-300">{FIREBASE_DATABASE_ID}</span>
                </p>
              </div>
              <ShieldCheck className="w-6 h-6 text-emerald-300 shrink-0" />
            </div>

            <div className="rounded-2xl border border-violet-300/18 bg-[#0b0f27]/85 p-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Authorized Owner Email</span>
                <span className="font-mono text-amber-300">{ADMIN_OWNER_EMAIL}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Active Firebase Email</span>
                <span className="font-mono text-white">
                  {activeCloudEmail || 'Not signed in'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Firebase UID</span>
                <span className="font-mono text-slate-200 break-all text-right">
                  {cloudAccess?.uid || cloudUser?.uid || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Email Verified</span>
                <span className={cloudAccess?.emailVerified || cloudUser?.emailVerified ? 'text-emerald-300 font-semibold' : 'text-rose-300'}>
                  {cloudAccess?.emailVerified || cloudUser?.emailVerified ? 'Yes' : 'No'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Custom Claim / Role Doc</span>
                <span className="font-mono text-slate-200">
                  {cloudAccess?.hasAdminClaim
                    ? 'Claim: admin'
                    : cloudAccess?.hasAdminRoleDoc
                      ? 'RoleDoc: /admins/uid'
                      : (cloudAccess?.uid || cloudUser?.uid) === ADMIN_OWNER_UID
                        ? 'Owner UID + Email Rule'
                        : 'Owner Email Rule'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={testingFirestoreWrite}
                onClick={handleVerifyAndTestFirestoreWrite}
                className="gold-button flex-1 min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {testingFirestoreWrite ? 'Testing Write...' : 'Verify Role & Test app_settings/main'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[46px] px-4 rounded-2xl border border-rose-400/35 bg-rose-500/12 text-xs sm:text-sm font-semibold text-rose-200 hover:bg-rose-500/22 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>

          {!status?.envManaged && (
            <form onSubmit={handlePasswordChange} className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
              <h2 className="text-lg font-semibold text-white">Change Backup Admin Password</h2>
              <div>
                <label htmlFor="prof-cur-pass" className="block text-xs font-medium text-slate-300 mb-1">
                  Current Password
                </label>
                <input
                  id="prof-cur-pass"
                  type="password"
                  required
                  value={curPass}
                  onChange={(e) => setCurPass(e.target.value)}
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
                />
              </div>
              <div>
                <label htmlFor="prof-new-pass" className="block text-xs font-medium text-slate-300 mb-1">
                  New Password (min 8 characters)
                </label>
                <input
                  id="prof-new-pass"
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
                Update Backup Password
              </button>
            </form>
          )}
        </section>
      )}

      {/* Fixed Native Bottom Navigation Bar for Full-Screen SW Admin App */}
      {standalone && (
        <nav
          aria-label="SW Admin navigation"
          className="fixed bottom-0 left-0 right-0 z-40 border-t border-purple-400/22 bg-[#070a1b]/95 backdrop-blur-xl pb-safe"
        >
          <div className="max-w-lg mx-auto grid grid-cols-5 items-center h-16 px-1">
            {(
              [
                { id: 'payments', label: 'Payments', icon: CreditCard },
                { id: 'orders', label: 'Orders', icon: RotateCcw },
                { id: 'services', label: 'Services', icon: Plus },
                { id: 'ads', label: 'Ads', icon: Megaphone },
                { id: 'control', label: 'Control', icon: SlidersHorizontal },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
                    active ? 'text-amber-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[10px] font-semibold whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
