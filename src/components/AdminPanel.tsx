import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Banknote,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  Cloud,
  Coins,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Gift,
  Headphones,
  History,
  LogOut,
  Mail,
  Megaphone,
  Plus,
  QrCode,
  Radio,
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
  Volume2,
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
  OrderNotificationRecord,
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
  fetchSupabaseStatus,
  formatDateTime,
  formatINR,
  logoutAdmin,
  refundAdminOrder,
  rejectAdminPayment,
  rejectAdminWithdrawal,
  saveAdminAppSettings,
  saveAdminBroadcast,
  saveAdminPaymentRules,
  saveAdminPaymentSettings,
  saveAdminReferralSettings,
  saveAdminSupportSettings,
  syncAdminServicesFromCloud,
  triggerSupabaseSync,
  updateAdminOrder,
  updateAdminService,
  updateAdminTicket,
} from '../lib/api';
import type { Session } from '@supabase/supabase-js';
import {
  APP_VERSION_CODE,
  APP_VERSION_NAME,
  DEFAULT_AD_SETTINGS,
  DEFAULT_APP_CONTROL,
  DEFAULT_BROADCAST_NOTIFICATION,
  DEFAULT_MERCHANT_EXTERNAL_QR_URL,
  DEFAULT_MERCHANT_LABEL,
  DEFAULT_MERCHANT_QR_PATH,
  DEFAULT_MERCHANT_UPI_ID,
  DEFAULT_PAYMENT_RULES,
  EMPTY_BANK_DETAILS,
  buildExternalQrUrlFromUpi,
  fetchAppSettingsOnce,
  sanitizeAdSettings,
  sanitizeBroadcastNotification,
  sanitizePaymentRules,
} from '../lib/appSettings';
import { ADMIN_OWNER_EMAIL, supabase } from '../lib/supabase';
import {
  adjustSupabaseDirectCustomer,
  approveSupabaseDirectPayment,
  approveSupabaseDirectWithdrawal,
  blockSupabaseDirectCustomer,
  fetchSupabaseAdminOverview,
  refundSupabaseDirectOrder,
  rejectSupabaseDirectPayment,
  rejectSupabaseDirectWithdrawal,
  saveSupabaseDirectAppSettings,
  updateSupabaseDirectOrderStatus,
  updateSupabaseDirectTicket,
} from '../lib/supabaseAdmin';
import {
  clearNotificationHistory,
  ensureNotificationPermission,
  getNotificationPermissionStatus,
  initPushNotificationsIfConfigured,
  loadBackgroundMonitorPref,
  loadNotificationHistory,
  markAllNotificationsRead,
  saveBackgroundMonitorPref,
  sendTestNotification,
  startAdminOrderWatcher,
  startAdminPaymentVoiceWatcher,
  syncNativeOrderMonitor,
} from '../lib/notifications';
import {
  loadVoiceAlertPrefs,
  saveVoiceAlertPrefs,
  speakTestVoiceAlert,
  speakTestVoiceAlertAsync,
  type VoiceAlertLang,
} from '../lib/voiceAlerts';
import { AdminAuthScreen } from './AdminAuthScreen';
import { NotificationCenterModal } from './NotificationCenterModal';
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
  hideClientSwitch?: boolean;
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
  hideClientSwitch = false,
  updateAvailable = false,
  checkingUpdate = false,
  updateMessage = null,
  onCheckUpdate,
  onApplyUpdate,
}: AdminPanelProps) {
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [checking, setChecking] = useState(true);
  const [supaSession, setSupaSession] = useState<Session | null>(null);
  const [supaAuthReady, setSupaAuthReady] = useState(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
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
  const [banner, setBannerState] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const setBanner = useCallback((next: { type: 'ok' | 'err'; text: string } | null) => {
    setBannerState(next);
    if (next) {
      setToast(next);
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Payment Settings & Bank Details (persisted permanently in Supabase app_settings)
  const [upiId, setUpiId] = useState('');
  const [accountLabel, setAccountLabel] = useState('STUDIO WALE HUB');
  const [instructions, setInstructions] = useState('');
  const [qrImageUrl, setQrImageUrl] = useState('');
  const [bankDetails, setBankDetails] = useState<BankDetails>(EMPTY_BANK_DETAILS);
  const [pendingQrDataUrl, setPendingQrDataUrl] = useState<string | null>(null);
  const [qrCompressionInfo, setQrCompressionInfo] = useState<string | null>(null);
  const [copiedPreviewField, setCopiedPreviewField] = useState<string | null>(null);
  const [savingQr, setSavingQr] = useState(false);

  // Supabase Live Sync State
  const [, setCloudLoaded] = useState(false);
  const [cloudSyncInfo, setCloudSyncInfo] = useState<string | null>(null);
  const [supabaseConnected, setSupabaseConnected] = useState<boolean>(true);
  const [cloudServices, setCloudServices] = useState<ServiceItem[]>([]);
  const [syncingCloud, setSyncingCloud] = useState(false);

  // Promotional Offers (persisted permanently in Supabase app_settings)
  const [offers, setOffers] = useState<OfferItem[]>([]);
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [offerTitle, setOfferTitle] = useState('');
  const [offerDesc, setOfferDesc] = useState('');
  const [offerBadge, setOfferBadge] = useState('');
  const [offerActive, setOfferActive] = useState(true);
  const [savingOffer, setSavingOffer] = useState(false);

  // Dynamic Ad Settings, Payment Rules & App Control (persisted permanently in Supabase app_settings)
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

  // Order note edits & link copy state
  const [orderNotes, setOrderNotes] = useState<Record<string, string>>({});
  const [copiedOrderId, setCopiedOrderId] = useState<string | null>(null);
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
  const [customerFilter, setCustomerFilter] = useState<'all' | 'new' | 'verified' | 'guest'>('all');

  // Broadcast push notifications & transactions filter
  const [broadcast, setBroadcast] = useState<BroadcastNotification>(DEFAULT_BROADCAST_NOTIFICATION);
  const [savingBroadcast, setSavingBroadcast] = useState(false);
  const [txnFilter, setTxnFilter] = useState<'all' | 'credit' | 'debit' | 'refund'>('all');
  const [txnSearch, setTxnSearch] = useState('');
  const [testingSupabaseWrite, setTestingSupabaseWrite] = useState(false);

  // Real-time & Closed-APK Order Notifications (Admin)
  const [adminNotifications, setAdminNotifications] = useState<OrderNotificationRecord[]>(() =>
    loadNotificationHistory('admin'),
  );
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const [notifPermission, setNotifPermission] = useState<'granted' | 'denied' | 'prompt'>('prompt');
  const [bgMonitorEnabled, setBgMonitorEnabled] = useState<boolean>(() =>
    loadBackgroundMonitorPref('admin'),
  );
  const [voiceAlertEnabled, setVoiceAlertEnabled] = useState<boolean>(() =>
    loadVoiceAlertPrefs().enabled,
  );
  const [voiceAlertLang, setVoiceAlertLang] = useState<VoiceAlertLang>(() =>
    loadVoiceAlertPrefs().language,
  );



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
      // In standalone APK (https://localhost) there is no local backend server.
      // Silently stay on direct Supabase Auth without showing an error banner.
      setStatus(null);
    } finally {
      setChecking(false);
    }
  }, [token, onTokenChange]);

  const isOwnerEmail = useCallback((email?: string | null) => {
    return (email || '').trim().toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        const session = data.session;
        if (session && !isOwnerEmail(session.user?.email)) {
          supabase.auth.signOut().catch(() => undefined);
          setSupaSession(null);
          setAuthError(`Access denied. Only ${ADMIN_OWNER_EMAIL} is authorized.`);
        } else {
          setSupaSession(session ?? null);
        }
        setSupaAuthReady(true);
      })
      .catch(() => {
        if (active) setSupaAuthReady(true);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        if (!session || isOwnerEmail(session.user?.email)) {
          setSupaSession(session ?? null);
          setIsPasswordRecovery(true);
          setAuthError(null);
          setAuthNotice('Reset link verified! Set your new Admin password below.');
        }
        return;
      }
      if (event === 'SIGNED_OUT') {
        setSupaSession(null);
        setIsPasswordRecovery(false);
        return;
      }
      if (session && !isOwnerEmail(session.user?.email)) {
        supabase.auth.signOut().catch(() => undefined);
        setSupaSession(null);
        setAuthError(`Access denied. Only ${ADMIN_OWNER_EMAIL} is authorized.`);
        return;
      }
      setSupaSession(session ?? null);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [isOwnerEmail]);

  const loadOverview = useCallback(async () => {
    if (!token && !supaSession) return;
    setLoadingOverview(true);
    try {
      let data: AdminOverviewResponse;
      let supaStat: Awaited<ReturnType<typeof fetchSupabaseStatus>> | null = null;
      let usedDirectSupabase = false;

      const supaApp = await fetchAppSettingsOnce().catch(() => null);

      if (token) {
        try {
          const [serverData, serverSupaStat] = await Promise.all([
            fetchAdminOverview(token),
            fetchSupabaseStatus(token).catch(() => null),
          ]);
          data = serverData;
          supaStat = serverSupaStat;
        } catch (err) {
          if (err instanceof Error && err.message.toLowerCase().includes('authentication')) {
            onTokenChange(null);
          }
          if (!supaSession) throw err;
          data = await fetchSupabaseAdminOverview();
          usedDirectSupabase = true;
        }
      } else {
        data = await fetchSupabaseAdminOverview();
        usedDirectSupabase = true;
      }

      setOverview(data);

      // Hydrate from server + Supabase (authoritative PostgreSQL database)
      setCloudLoaded(true);
      const hydratedUpi = data.paymentSettings.upiId || supaApp?.upiId || DEFAULT_MERCHANT_UPI_ID;
      const hydratedQr =
        data.paymentSettings.qrImageUrl?.startsWith('https://') ||
        data.paymentSettings.qrImageUrl?.startsWith('data:image/') ||
        data.paymentSettings.qrImageUrl?.startsWith('/assets/')
          ? data.paymentSettings.qrImageUrl
          : supaApp?.qrImageUrl || '';
      setUpiId(hydratedUpi);
      setAccountLabel(
        data.paymentSettings.accountLabel || supaApp?.accountLabel || DEFAULT_MERCHANT_LABEL,
      );
      setInstructions(data.paymentSettings.instructions || supaApp?.instructions || '');
      setQrImageUrl(
        hydratedQr ||
          (hydratedUpi.trim().toLowerCase() === DEFAULT_MERCHANT_UPI_ID
            ? DEFAULT_MERCHANT_EXTERNAL_QR_URL
            : ''),
      );
      setBankDetails(
        data.bankDetails && typeof data.bankDetails === 'object'
          ? { ...EMPTY_BANK_DETAILS, ...data.bankDetails }
          : supaApp?.bankDetails ?? EMPTY_BANK_DETAILS,
      );
      setOffers(Array.isArray(data.offers) ? data.offers : supaApp?.offers ?? []);
      const rawAds =
        data.adSettings && Object.keys(data.adSettings).length > 0
          ? data.adSettings
          : supaApp?.adSettings ?? DEFAULT_AD_SETTINGS;
      setAdSettings(sanitizeAdSettings(rawAds));
      setPaymentRules(sanitizePaymentRules(data.paymentRules ?? supaApp?.paymentRules ?? DEFAULT_PAYMENT_RULES));
      setAppControl(
        data.appControl && Object.keys(data.appControl).length > 0
          ? data.appControl
          : supaApp?.appControl ?? DEFAULT_APP_CONTROL,
      );
      setBroadcast(
        data.broadcastNotification ?? supaApp?.broadcastNotification ?? DEFAULT_BROADCAST_NOTIFICATION,
      );
      setCloudServices(Array.isArray(data.services) ? data.services : supaApp?.serviceRates ?? []);

      setSupWhatsapp(data.supportSettings.whatsappNumber || supaApp?.supportSettings?.whatsappNumber || '');
      setSupTelegram(data.supportSettings.telegramHandle || supaApp?.supportSettings?.telegramHandle || '');
      setSupEmail(data.supportSettings.email || supaApp?.supportSettings?.email || '');
      setSupHours(data.supportSettings.hoursText || supaApp?.supportSettings?.hoursText || '');
      setSupWelcome(data.supportSettings.welcomeMessage || supaApp?.supportSettings?.welcomeMessage || '');
      setRefEnabled(data.referralSettings.enabled);
      setRefPercent(String(data.referralSettings.commissionPercent));
      setRefMinDeposit(String(data.referralSettings.minDepositForBonus));

      if (usedDirectSupabase) {
        setSupabaseConnected(true);
        setCloudSyncInfo(
          `Supabase Cloud Direct: ${data.customers.length} users · ${data.orders.length} orders · ${data.payments.length} payments`,
        );
      } else if (supaStat?.ok && supaStat.connected) {
        setSupabaseConnected(true);
        setCloudSyncInfo(
          `Supabase Live Sync: ${supaStat.totalUsers} users · ${supaStat.totalOrders} orders · ${supaStat.totalPayments} payments`,
        );
      } else {
        setSupabaseConnected(false);
        setCloudSyncInfo(
          `Server Storage Active: ${data.customers.length} users · ${data.orders.length} orders · ${data.payments.length} payments`,
        );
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
  }, [token, supaSession, onTokenChange, setBanner]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if ((token && status?.authenticated) || supaSession) {
      loadOverview();
    }
  }, [token, status?.authenticated, supaSession, loadOverview]);

  const loadOverviewRef = useRef(loadOverview);
  useEffect(() => {
    loadOverviewRef.current = loadOverview;
  }, [loadOverview]);

  const bgMonitorRef = useRef(bgMonitorEnabled);
  useEffect(() => {
    bgMonitorRef.current = bgMonitorEnabled;
  }, [bgMonitorEnabled]);

  useEffect(() => {
    const authed = Boolean((token && status?.authenticated) || supaSession);
    if (!authed) return;

    let cleanPush: (() => void) | undefined;

    void getNotificationPermissionStatus().then((perm) => {
      setNotifPermission(perm);
      if (perm === 'prompt') {
        void ensureNotificationPermission().then((nextPerm) => {
          setNotifPermission(nextPerm);
          if (nextPerm === 'granted' && bgMonitorRef.current) {
            void syncNativeOrderMonitor({
              audience: 'admin',
              backgroundServiceEnabled: true,
            });
          }
        });
      } else if (perm === 'granted' && bgMonitorRef.current) {
        void syncNativeOrderMonitor({
          audience: 'admin',
          backgroundServiceEnabled: true,
        });
      }
    });

    void initPushNotificationsIfConfigured({
      audience: 'admin',
      adminToken: token,
      onPushReceived: (notif) => {
        setAdminNotifications(loadNotificationHistory('admin'));
        setToast({ type: 'ok', text: `${notif.title} — ${notif.body}` });
      },
    }).then((cleanup) => {
      cleanPush = cleanup;
    });

    const stopWatcher = startAdminOrderWatcher({
      token,
      scope: 'admin',
      onNotification: (notif) => {
        setAdminNotifications(loadNotificationHistory('admin'));
        setToast({ type: 'ok', text: `${notif.title} — ${notif.body}` });
      },
      onNewOrderDetected: () => {
        void loadOverviewRef.current();
      },
    });

    let usersChannel: ReturnType<typeof supabase.channel> | null = null;
    try {
      const usersChannelName = `swh_admin_users_live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      usersChannel = supabase
        .channel(usersChannelName)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'admin_users' },
          (payload: any) => {
            if (payload?.eventType === 'INSERT' && payload?.new?.guest_id) {
              const newId = String(payload.new.guest_id);
              const contact = String(payload.new.contact_phone || payload.new.contact_email || '');
              setToast({
                type: 'ok',
                text: `New User ID Joined: ${newId}${contact ? ` (${contact})` : ''}`,
              });
            }
            void loadOverviewRef.current();
          },
        )
        .subscribe();
    } catch {
      usersChannel = null;
    }

    const stopPaymentVoiceWatcher = startAdminPaymentVoiceWatcher({
      scope: 'admin',
      onNotification: (notif) => {
        setAdminNotifications(loadNotificationHistory('admin'));
        setToast({ type: 'ok', text: `${notif.title} — ${notif.body}` });
      },
      onPaymentDetected: () => {
        void loadOverviewRef.current();
      },
    });

    return () => {
      stopWatcher();
      stopPaymentVoiceWatcher();
      cleanPush?.();
      if (usersChannel) {
        void supabase.removeChannel(usersChannel).catch(() => undefined);
      }
    };
  }, [token, status?.authenticated, supaSession]);

  async function handleRequestAdminNotifPermission() {
    const res = await ensureNotificationPermission();
    setNotifPermission(res);
    if (res === 'granted') {
      await syncNativeOrderMonitor({
        audience: 'admin',
        backgroundServiceEnabled: bgMonitorEnabled,
      });
      setToast({ type: 'ok', text: 'Order notifications enabled!' });
    }
  }

  async function handleToggleAdminBgMonitor(nextEnabled: boolean) {
    setBgMonitorEnabled(nextEnabled);
    saveBackgroundMonitorPref('admin', nextEnabled);
    if (nextEnabled && notifPermission !== 'granted') {
      const perm = await ensureNotificationPermission();
      setNotifPermission(perm);
    }
    await syncNativeOrderMonitor({
      audience: 'admin',
      backgroundServiceEnabled: nextEnabled,
    });
    setToast({
      type: 'ok',
      text: nextEnabled
        ? '24/7 Closed-App Order Alerts ON! APK band hone par bhi naye order ki notification aayegi.'
        : '24/7 Closed-App Order Alerts paused.',
    });
  }

  useEffect(() => {
    const authed = Boolean((token && status?.authenticated) || supaSession);
    if (!authed) return;

    let cleanPush: (() => void) | undefined;

    void getNotificationPermissionStatus().then((perm) => {
      setNotifPermission(perm);
      if (perm === 'prompt') {
        void ensureNotificationPermission().then((nextPerm) => {
          setNotifPermission(nextPerm);
          if (nextPerm === 'granted' && bgMonitorEnabled) {
            void syncNativeOrderMonitor({
              audience: 'admin',
              backgroundServiceEnabled: true,
            });
          }
        });
      } else if (perm === 'granted' && bgMonitorEnabled) {
        void syncNativeOrderMonitor({
          audience: 'admin',
          backgroundServiceEnabled: true,
        });
      }
    });

    void initPushNotificationsIfConfigured({
      audience: 'admin',
      adminToken: token,
      onPushReceived: (notif) => {
        setAdminNotifications(loadNotificationHistory('admin'));
        setToast({ type: 'ok', text: `${notif.title} — ${notif.body}` });
      },
    }).then((cleanup) => {
      cleanPush = cleanup;
    });

    const stopWatcher = startAdminOrderWatcher({
      token,
      scope: 'admin',
      onNotification: (notif) => {
        setAdminNotifications(loadNotificationHistory('admin'));
        setToast({ type: 'ok', text: `${notif.title} — ${notif.body}` });
      },
      onNewOrderDetected: () => {
        void loadOverview();
      },
    });

    const stopPaymentVoiceWatcher = startAdminPaymentVoiceWatcher({
      scope: 'admin',
      onNotification: (notif) => {
        setAdminNotifications(loadNotificationHistory('admin'));
        setToast({ type: 'ok', text: `${notif.title} — ${notif.body}` });
      },
      onPaymentDetected: () => {
        void loadOverview();
      },
    });

    return () => {
      stopWatcher();
      stopPaymentVoiceWatcher();
      cleanPush?.();
    };
  }, [token, status?.authenticated, supaSession, bgMonitorEnabled, loadOverview]);



  function getAuthRedirectUrl(): string | undefined {
    if (typeof window === 'undefined') return undefined;
    const { protocol, hostname, origin, pathname } = window.location;
    // Inside Capacitor Android APK, origin is https://localhost which cannot be opened from Gmail.
    // Returning undefined lets Supabase use its configured Site URL cleanly.
    if (
      protocol !== 'https:' ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.endsWith('.local')
    ) {
      return undefined;
    }
    return origin + (pathname.startsWith('/admin') ? '/admin' : '/');
  }

  async function handleSupabaseSignIn(email: string, password: string): Promise<boolean> {
    setAuthError(null);
    setAuthNotice(null);
    setUnconfirmedEmail(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!isOwnerEmail(cleanEmail)) {
      setAuthError(`Only authorized owner email (${ADMIN_OWNER_EMAIL}) can sign in.`);
      return false;
    }
    setAuthBusy(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error) {
        const errCode = (error as { code?: string }).code || '';
        const lowerMsg = (error.message || '').toLowerCase();
        if (errCode === 'email_not_confirmed' || lowerMsg.includes('not confirmed')) {
          setUnconfirmedEmail(cleanEmail);
          setAuthError(
            `Aapka email (${cleanEmail}) abhi verify nahi hua hai. Gmail inbox/Spam me Supabase confirmation link click karein, ya neeche "Resend Confirmation Email" dabayein.`,
          );
        } else if (errCode === 'invalid_credentials' || lowerMsg.includes('invalid login credentials')) {
          setAuthError(
            'Email ya password match nahi hua. Eye icon se password check karein (capital letter ya extra space), ya "Forgot Password?" se naya password set karein.',
          );
        } else {
          setAuthError(error.message || 'Sign in failed. Check email/password or use Forgot Password.');
        }
        return false;
      }
      setUnconfirmedEmail(null);
      setSupaSession(data.session ?? null);
      setIsPasswordRecovery(false);
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign in failed.');
      return false;
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSupabaseSignUp(
    email: string,
    password: string,
    confirmPassword: string,
  ): Promise<'signed_in' | 'confirm' | 'exists' | 'error'> {
    setAuthError(null);
    setAuthNotice(null);
    setUnconfirmedEmail(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!isOwnerEmail(cleanEmail)) {
      setAuthError(`Only authorized owner email (${ADMIN_OWNER_EMAIL}) can create the Admin account.`);
      return 'error';
    }
    if (password.length < 8) {
      setAuthError('Password must be at least 8 characters.');
      return 'error';
    }
    if (password !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return 'error';
    }
    setAuthBusy(true);
    try {
      const redirectTo = getAuthRedirectUrl();
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        ...(redirectTo ? { options: { emailRedirectTo: redirectTo } } : {}),
      });
      if (error) {
        const lowerMsg = (error.message || '').toLowerCase();
        if (lowerMsg.includes('already registered') || lowerMsg.includes('already exists')) {
          setAuthError(
            'Ye email pehle se registered hai! Apne purane password se Sign In karein, ya "Forgot Password?" se naya password set karein.',
          );
          return 'exists';
        }
        setAuthError(error.message || 'Account setup failed.');
        return 'error';
      }
      // Supabase returns empty identities array when the account already exists (obfuscated signup)
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setAuthError(
          'Ye email pehle se registered hai! Apne password se Sign In karein, ya "Forgot Password?" se reset link mangwayein.',
        );
        return 'exists';
      }
      if (data.session) {
        setSupaSession(data.session);
        setAuthNotice('Admin account created and signed in!');
        return 'signed_in';
      }
      setUnconfirmedEmail(cleanEmail);
      setAuthNotice(
        `Account ban gaya! Login se pehle Gmail inbox (aur Spam) me Supabase ka Confirmation link click karein. Verify hote hi isi password se Sign In ho jayega.`,
      );
      return 'confirm';
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Account setup failed.');
      return 'error';
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSupabaseResendConfirmation(email: string): Promise<boolean> {
    setAuthError(null);
    setAuthNotice(null);
    const cleanEmail = (email || ADMIN_OWNER_EMAIL).trim().toLowerCase();
    if (!isOwnerEmail(cleanEmail)) {
      setAuthError(`Only authorized owner email (${ADMIN_OWNER_EMAIL}) is allowed.`);
      return false;
    }
    setAuthBusy(true);
    try {
      const redirectTo = getAuthRedirectUrl();
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: cleanEmail,
        ...(redirectTo ? { options: { emailRedirectTo: redirectTo } } : {}),
      });
      if (error) {
        setAuthError(error.message || 'Could not resend confirmation email.');
        return false;
      }
      setAuthNotice(
        `Confirmation email ${cleanEmail} par dubara bhej diya hai! Inbox aur Spam folder check karke link click karein.`,
      );
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not resend confirmation email.');
      return false;
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSupabaseForgotPassword(email: string): Promise<boolean> {
    setAuthError(null);
    setAuthNotice(null);
    const cleanEmail = (email || ADMIN_OWNER_EMAIL).trim().toLowerCase();
    if (!isOwnerEmail(cleanEmail)) {
      setAuthError(`Only authorized owner email (${ADMIN_OWNER_EMAIL}) can request a password reset.`);
      return false;
    }
    setAuthBusy(true);
    try {
      const redirectTo = getAuthRedirectUrl();
      const { error } = await supabase.auth.resetPasswordForEmail(
        cleanEmail,
        redirectTo ? { redirectTo } : undefined,
      );
      if (error) {
        setAuthError(error.message || 'Could not send password reset email.');
        return false;
      }
      const msg = `Password reset link sent to ${cleanEmail}. Check your inbox (and Spam folder).`;
      setAuthNotice(msg);
      if (supaSession || (token && status?.authenticated)) {
        setBanner({ type: 'ok', text: msg });
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send password reset email.';
      setAuthError(msg);
      if (supaSession || (token && status?.authenticated)) {
        setBanner({ type: 'err', text: msg });
      }
      return false;
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSupabaseUpdatePassword(
    newPassword: string,
    confirmPassword: string,
  ): Promise<boolean> {
    setAuthError(null);
    setAuthNotice(null);
    if (newPassword.length < 8) {
      setAuthError('New password must be at least 8 characters.');
      return false;
    }
    if (newPassword !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return false;
    }
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setAuthError(error.message || 'Could not update password.');
        return false;
      }
      setIsPasswordRecovery(false);
      setAuthNotice('Password updated successfully! You are signed in.');
      setBanner({ type: 'ok', text: 'Admin password updated in Supabase Auth!' });
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not update password.');
      return false;
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await Promise.all([
      token ? logoutAdmin(token).catch(() => undefined) : Promise.resolve(),
      supabase.auth.signOut().catch(() => undefined),
    ]);
    setCloudSyncInfo(null);
    setCloudLoaded(false);
    setAuthError(null);
    setAuthNotice(null);
    setUnconfirmedEmail(null);
    setIsPasswordRecovery(false);
    setSupaSession(null);
    onTokenChange(null);
    setOverview(null);
    setStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
  }

  function compressImageToQrBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 480;
          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;
          if (width > maxDim || height > maxDim) {
            const scale = Math.min(maxDim / width, maxDim / height);
            width = Math.max(1, Math.round(width * scale));
            height = Math.max(1, Math.round(height * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Could not initialize image compressor.'));
            return;
          }
          // Fill white background so transparent PNG QR codes stay crisp & scannable
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const qualities = [0.82, 0.72, 0.6, 0.5];
          let output = canvas.toDataURL('image/jpeg', 0.82);
          for (const q of qualities) {
            const candidate = canvas.toDataURL('image/jpeg', q);
            output = candidate;
            if (candidate.length <= 160000) break;
          }
          if (output.length > 420000) {
            reject(new Error('QR image is still too large after compression. Try cropping tighter.'));
            return;
          }
          resolve(output);
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to compress QR image.'));
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Unable to read the selected image file.'));
      };
      img.src = objectUrl;
    });
  }

  async function handleQrFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setBanner({ type: 'err', text: 'Select a PNG, JPG, or WebP QR code image.' });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setBanner({ type: 'err', text: 'QR code image must be under 10 MB.' });
      return;
    }
    try {
      const compressed = await compressImageToQrBase64(file);
      const approxKb = Math.max(1, Math.round((compressed.length * 0.75) / 1024));
      setPendingQrDataUrl(compressed);
      setQrCompressionInfo(`Compressed & ready (~${approxKb} KB Base64) — click Save to publish live`);
      setBanner({
        type: 'ok',
        text: `QR image compressed to ~${approxKb} KB. Click "Save / Update Payment Details" to make it live.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not process the QR image.',
      });
    }
  }

  async function handlePreviewCopy(field: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPreviewField(field);
      setTimeout(() => setCopiedPreviewField(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handlePreviewDownloadQr(src: string) {
    if (!src) return;
    try {
      let href = src;
      let revoke = false;
      if (!src.startsWith('data:')) {
        const res = await fetch(src);
        const blob = await res.blob();
        href = URL.createObjectURL(blob);
        revoke = true;
      }
      const a = document.createElement('a');
      a.href = href;
      a.download = 'payment-qr-code.jpg';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (revoke) URL.revokeObjectURL(href);
    } catch {
      // Fallback: open directly
      window.open(src, '_blank', 'noopener,noreferrer');
    }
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
      const payload = {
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
      };

      if (token) {
        try {
          await saveAdminAppSettings(token, payload);
          return payload as any;
        } catch (err) {
          if (!supaSession) throw err;
        }
      }
      if (!supaSession) {
        throw new Error('Admin session expired. Please sign in again.');
      }
      await saveSupabaseDirectAppSettings(payload);
      return payload as any;
    },
    [
      token,
      supaSession,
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
    if (!token && !supaSession) return;
    setSavingQr(true);
    setBanner(null);
    try {
      const normalizedBank: BankDetails = {
        accountHolderName: bankDetails.accountHolderName.trim(),
        bankName: bankDetails.bankName.trim(),
        accountNumber: bankDetails.accountNumber.trim(),
        ifscCode: bankDetails.ifscCode.trim().toUpperCase(),
        branchName: bankDetails.branchName.trim(),
      };
      const cleanUpi = upiId.trim();
      const cleanLabel = accountLabel.trim() || normalizedBank.accountHolderName || 'STUDIO WALE HUB';
      const cleanInstructions = instructions.trim();
      const qrCandidate = removeQr ? '' : pendingQrDataUrl || qrImageUrl.trim();

      let nextQrUrl = removeQr
        ? ''
        : qrCandidate.startsWith('data:image/') ||
            qrCandidate.startsWith('https://') ||
            qrCandidate.startsWith('/assets/')
          ? qrCandidate
          : '';
      let savedToSupabase = false;

      const cleanRules = sanitizePaymentRules(paymentRules);
      setPaymentRules(cleanRules);
      if (token) {
        const [serverRes] = await Promise.all([
          saveAdminPaymentSettings(token, {
            upiId: cleanUpi,
            accountLabel: cleanLabel,
            instructions: cleanInstructions,
            qrImageUrl: removeQr ? '' : qrCandidate,
            qrDataUrl: !removeQr && pendingQrDataUrl ? pendingQrDataUrl : undefined,
            removeQr,
            bankDetails: normalizedBank,
          }),
          saveAdminPaymentRules(token, cleanRules),
        ]);
        nextQrUrl = removeQr ? '' : serverRes.paymentSettings.qrImageUrl || nextQrUrl;
        savedToSupabase = Boolean(serverRes.savedToSupabase);
        await persistCloudSnapshot({
          upiId: cleanUpi,
          accountLabel: cleanLabel,
          instructions: cleanInstructions,
          qrImageUrl: nextQrUrl,
          bankDetails: normalizedBank,
          paymentRules: cleanRules,
        }).catch(() => undefined);
      } else {
        await persistCloudSnapshot({
          upiId: cleanUpi,
          accountLabel: cleanLabel,
          instructions: cleanInstructions,
          qrImageUrl: nextQrUrl,
          bankDetails: normalizedBank,
          paymentRules: cleanRules,
        });
        savedToSupabase = true;
      }

      setPendingQrDataUrl(null);
      setQrCompressionInfo(null);
      setBankDetails(normalizedBank);
      setUpiId(cleanUpi);
      setAccountLabel(cleanLabel);
      setInstructions(cleanInstructions);
      setQrImageUrl(nextQrUrl);
      setCloudLoaded(true);

      const successText = removeQr
        ? 'QR removed and payment details updated live for all users.'
        : savedToSupabase
          ? 'Payment details, UPI ID, Bank Account & QR Code saved permanently to Supabase and live for all users!'
          : 'Payment details, UPI ID, Bank Account & QR Code saved and live for all users!';
      setBanner({ type: 'ok', text: successText });
      await loadOverview();
      onPublicDataChanged();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save payment settings.',
      });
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
      onPublicDataChanged();
      setBanner({ type: 'ok', text: 'Offer saved permanently to Supabase.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save offer.' });
    } finally {
      setSavingOffer(false);
    }
  }

  async function handleDeleteOffer(id: string) {
    setBanner(null);
    try {
      const nextOffers = offers.filter((o) => o.id !== id);
      await persistCloudSnapshot({ offers: nextOffers });
      setOffers(nextOffers);
      onPublicDataChanged();
      setBanner({ type: 'ok', text: 'Offer removed from Supabase.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  }

  async function handleSaveAdSettings(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSavingAds(true);
    setBanner(null);
    try {
      const cleanAds = sanitizeAdSettings({
        ...adSettings,
        activeAdNetwork: adSettings.activeAdNetwork || adSettings.provider,
        provider: adSettings.activeAdNetwork || adSettings.provider,
      });
      setAdSettings(cleanAds);
      const cleanRules = sanitizePaymentRules(paymentRules);
      setPaymentRules(cleanRules);
      if (token) {
        await saveAdminPaymentRules(token, cleanRules);
      }
      await persistCloudSnapshot({ adSettings: cleanAds, paymentRules: cleanRules });
      setCloudLoaded(true);
      onPublicDataChanged();
      const networkLabel =
        cleanAds.activeAdNetwork === 'adsterra'
          ? 'Adsterra'
          : cleanAds.activeAdNetwork === 'admob'
            ? 'AdMob'
            : 'Start.io';
      setBanner({
        type: 'ok',
        text: `${networkLabel} activated & all 3 ad credentials saved permanently in Supabase!`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save Ad Settings.' });
    } finally {
      setSavingAds(false);
    }
  }

  async function handleSaveAppControl(e: React.FormEvent) {
    e.preventDefault();
    setSavingControl(true);
    setBanner(null);
    try {
      await persistCloudSnapshot({ appControl });
      setCloudLoaded(true);
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: 'App Control & Compliance settings saved permanently to Supabase.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save App Control settings.',
      });
    } finally {
      setSavingControl(false);
    }
  }

  async function handlePushAllToSupabase() {
    if (!overview || (!token && !supaSession)) return;
    setSyncingCloud(true);
    setBanner(null);
    try {
      const targetServices = cloudServices.length > 0 ? cloudServices : overview.services;
      await persistCloudSnapshot({ serviceRates: targetServices });
      let usersCount = overview.customers.length;
      let ordersCount = overview.orders.length;
      let paymentsCount = overview.payments.length;
      if (token) {
        await syncAdminServicesFromCloud(token, targetServices);
        await triggerSupabaseSync(token);
        const supaStat = await fetchSupabaseStatus(token).catch(() => null);
        usersCount = supaStat?.totalUsers ?? usersCount;
        ordersCount = supaStat?.totalOrders ?? ordersCount;
        paymentsCount = supaStat?.totalPayments ?? paymentsCount;
      }
      setSupabaseConnected(true);
      setCloudSyncInfo(
        `${token ? 'Supabase Live Sync' : 'Supabase Cloud Direct'}: ${usersCount} users · ${ordersCount} orders · ${paymentsCount} payments`,
      );
      setCloudLoaded(true);
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: `All settings & ${targetServices.length} services synced permanently to Supabase.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Supabase sync failed.' });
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
    if ((!token && !supaSession) || !overview) return;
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
        if (token) {
          await updateAdminService(token, editingServiceId, payload).catch(() =>
            syncAdminServicesFromCloud(token, nextServices),
          );
        }
      } else if (token) {
        const res = await createAdminService(token, payload);
        nextServices = [...baseList, res.service];
      } else {
        const newItem: ServiceItem = {
          ...payload,
          id: `SRV-${Date.now().toString(36).toUpperCase()}`,
          createdAt: now,
          updatedAt: now,
        };
        nextServices = [...baseList, newItem];
      }

      setCloudServices(nextServices);
      await persistCloudSnapshot({ serviceRates: nextServices });
      setCloudLoaded(true);
      setBanner({
        type: 'ok',
        text: editingServiceId
          ? 'Service rate updated permanently in Supabase.'
          : 'New service added permanently in Supabase.',
      });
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
    if ((!token && !supaSession) || !overview) return;
    setBanner(null);
    try {
      if (token) {
        await deleteAdminService(token, id).catch(() => undefined);
      }
      const baseList = cloudServices.length > 0 ? cloudServices : overview.services;
      const nextServices = baseList.filter((s) => s.id !== id);
      setCloudServices(nextServices);
      await persistCloudSnapshot({ serviceRates: nextServices });
      setBanner({ type: 'ok', text: 'Service deleted permanently from Supabase.' });
      await loadOverview();
      onPublicDataChanged();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  }

  const requireBackendToast = () => {
    setBanner({
      type: 'err',
      text: 'This transaction action requires the live web backend session.',
    });
  };

  async function handleApprovePayment(id: string) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    const noteText = paymentNotes[id] || '';
    try {
      if (token) {
        try {
          await approveAdminPayment(token, id, { adminNote: noteText });
        } catch (err) {
          if (!supaSession) throw err;
          await approveSupabaseDirectPayment(id, noteText);
        }
      } else {
        await approveSupabaseDirectPayment(id, noteText);
      }
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: 'Payment verified and customer wallet credited.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Approval failed.' });
    }
  }

  async function handleRejectPayment(id: string) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    const noteText = paymentNotes[id] || 'Payment could not be verified.';
    try {
      if (token) {
        try {
          await rejectAdminPayment(token, id, noteText);
        } catch (err) {
          if (!supaSession) throw err;
          await rejectSupabaseDirectPayment(id, noteText);
        }
      } else {
        await rejectSupabaseDirectPayment(id, noteText);
      }
      await loadOverview();
      setBanner({ type: 'ok', text: 'Payment marked rejected.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Reject failed.' });
    }
  }

  async function handleOrderStatus(order: OrderRecord, nextStatus: Exclude<OrderStatus, 'refunded'>) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    const noteText = orderNotes[order.id] ?? order.adminNote;
    try {
      if (token) {
        try {
          await updateAdminOrder(token, order.id, {
            status: nextStatus,
            adminNote: noteText,
          });
        } catch (err) {
          if (!supaSession) throw err;
          await updateSupabaseDirectOrderStatus(order, nextStatus, noteText);
        }
      } else {
        await updateSupabaseDirectOrderStatus(order, nextStatus, noteText);
      }
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Order ${order.id} updated to ${nextStatus.replace('_', ' ')}.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Order update failed.' });
    }
  }

  async function handleRefundOrder(order: OrderRecord) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    const reasonText = orderNotes[order.id] || `Refund issued by admin (${order.id})`;
    try {
      if (token) {
        try {
          await refundAdminOrder(token, order.id, {
            reason: reasonText,
          });
        } catch (err) {
          if (!supaSession) throw err;
          await refundSupabaseDirectOrder(order, reasonText);
        }
      } else {
        await refundSupabaseDirectOrder(order, reasonText);
      }
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Refunded ${formatINR(order.totalAmount)} to ${order.guestId}.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Refund failed.' });
    }
  }

  async function handleApproveWithdrawal(id: string) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    const noteText = withdrawalNotes[id] || 'UPI payout completed.';
    try {
      if (token) {
        try {
          await approveAdminWithdrawal(token, id, noteText);
        } catch (err) {
          if (!supaSession) throw err;
          await approveSupabaseDirectWithdrawal(id, noteText);
        }
      } else {
        await approveSupabaseDirectWithdrawal(id, noteText);
      }
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Withdrawal ${id} marked Paid & Approved.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Withdrawal approval failed.' });
    }
  }

  async function handleRejectWithdrawal(id: string) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    const noteText = withdrawalNotes[id] || 'Withdrawal rejected and refunded to wallet.';
    try {
      if (token) {
        try {
          await rejectAdminWithdrawal(token, id, noteText);
        } catch (err) {
          if (!supaSession) throw err;
          await rejectSupabaseDirectWithdrawal(id, noteText);
        }
      } else {
        await rejectSupabaseDirectWithdrawal(id, noteText);
      }
      await loadOverview();
      onPublicDataChanged();
      setBanner({ type: 'ok', text: `Withdrawal ${id} rejected and refunded to customer wallet.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Withdrawal rejection failed.' });
    }
  }

  async function handleToggleCustomerBlock(guestId: string, currentlyBlocked: boolean) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBlockingGuestId(guestId);
    setBanner(null);
    try {
      const reason = !currentlyBlocked ? blockReasonInput[guestId]?.trim() || 'Suspended by Admin' : '';
      if (token) {
        try {
          await blockAdminCustomer(token, guestId, !currentlyBlocked, reason);
        } catch (err) {
          if (!supaSession) throw err;
          await blockSupabaseDirectCustomer(guestId, !currentlyBlocked, reason);
        }
      } else {
        await blockSupabaseDirectCustomer(guestId, !currentlyBlocked, reason);
      }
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
    if (!adjustTarget) return;
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    try {
      const numAmount = Number(adjustAmount);
      if (!Number.isFinite(numAmount) || numAmount <= 0) {
        setBanner({ type: 'err', text: 'Enter a valid positive amount.' });
        return;
      }
      const adjustPayload = {
        target: adjustType,
        action: adjustAction,
        amount: numAmount,
        reason:
          adjustReason.trim() ||
          `Admin ${adjustAction === 'add' ? 'credit' : 'deduct'} (${adjustType})`,
      };
      if (token) {
        try {
          await adjustAdminCustomer(token, adjustTarget, adjustPayload);
        } catch (err) {
          if (!supaSession) throw err;
          await adjustSupabaseDirectCustomer(adjustTarget, adjustPayload);
        }
      } else {
        await adjustSupabaseDirectCustomer(adjustTarget, adjustPayload);
      }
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
    if (!token && !supaSession) return;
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
      if (token) {
        await saveAdminBroadcast(token, nextPayload);
      }
      setBroadcast(nextPayload);
      await persistCloudSnapshot({ broadcastNotification: nextPayload });
      setCloudLoaded(true);
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: pauseOnly
          ? 'Broadcast notification paused across Client App.'
          : 'Live notification published to Client App & Supabase!',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not publish notification.',
      });
    } finally {
      setSavingBroadcast(false);
    }
  }

  async function handleVerifyAndTestSupabaseSync() {
    if (!token && !supaSession) return;
    setTestingSupabaseWrite(true);
    setBanner(null);
    try {
      await persistCloudSnapshot();
      if (token) {
        await triggerSupabaseSync(token);
        const supaStat = await fetchSupabaseStatus(token);
        setSupabaseConnected(Boolean(supaStat.connected));
        setCloudLoaded(true);
        setCloudSyncInfo(
          `Supabase Live Sync: ${supaStat.totalUsers} users · ${supaStat.totalOrders} orders · ${supaStat.totalPayments} payments`,
        );
        setBanner({
          type: 'ok',
          text: `Supabase write & sync verified! Synced ${supaStat.totalUsers} users, ${supaStat.totalOrders} orders & ${supaStat.totalPayments} payments with zero errors.`,
        });
      } else {
        const direct = await fetchSupabaseAdminOverview();
        setSupabaseConnected(true);
        setCloudLoaded(true);
        setCloudSyncInfo(
          `Supabase Cloud Direct: ${direct.customers.length} users · ${direct.orders.length} orders · ${direct.payments.length} payments`,
        );
        setBanner({
          type: 'ok',
          text: `Supabase direct write & read verified! (${direct.customers.length} users · ${direct.orders.length} orders · ${direct.payments.length} payments)`,
        });
      }
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Supabase sync verification failed.',
      });
    } finally {
      setTestingSupabaseWrite(false);
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    if (!token && !supaSession) return;
    setBanner(null);
    try {
      if (supaSession && !token) {
        if (newPass.length < 8) {
          setBanner({ type: 'err', text: 'New password must be at least 8 characters.' });
          return;
        }
        const { error } = await supabase.auth.updateUser({ password: newPass });
        if (error) throw new Error(error.message);
        setCurPass('');
        setNewPass('');
        setBanner({ type: 'ok', text: 'Supabase Admin password updated!' });
        return;
      }
      if (token) {
        await changeAdminPassword(token, curPass, newPass);
      }
      if (supaSession && newPass.length >= 8) {
        await supabase.auth.updateUser({ password: newPass }).catch(() => undefined);
      }
      setCurPass('');
      setNewPass('');
      setBanner({ type: 'ok', text: 'Admin password updated.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Password change failed.' });
    }
  }

  async function handleSaveSupportSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!token && !supaSession) return;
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
      if (token) {
        await saveAdminSupportSettings(token, nextSupport);
      }
      await persistCloudSnapshot({ supportSettings: nextSupport });
      setCloudLoaded(true);
      await loadOverview();
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: 'Support settings saved permanently to Supabase.',
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save support settings.' });
    } finally {
      setSavingSupport(false);
    }
  }

  async function handleTicketAction(id: string, status: TicketStatus, existingReply: string) {
    if (!token && !supaSession) {
      requireBackendToast();
      return;
    }
    setBanner(null);
    try {
      const replyText = ticketReplies[id] !== undefined ? ticketReplies[id].trim() : existingReply;
      if (token) {
        try {
          await updateAdminTicket(token, id, { status, adminReply: replyText });
        } catch (err) {
          if (!supaSession) throw err;
          await updateSupabaseDirectTicket(id, { status, adminReply: replyText });
        }
      } else {
        await updateSupabaseDirectTicket(id, { status, adminReply: replyText });
      }
      await loadOverview();
      setBanner({ type: 'ok', text: `Ticket ${id} updated.` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Ticket update failed.' });
    }
  }

  async function handleSaveReferralSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!token && !supaSession) return;
    setSavingRef(true);
    setBanner(null);
    try {
      const nextReferral = {
        enabled: refEnabled,
        commissionPercent: Number(refPercent),
        minDepositForBonus: Number(refMinDeposit),
      };
      if (token) {
        await saveAdminReferralSettings(token, nextReferral);
      }
      await persistCloudSnapshot({ referralSettings: nextReferral });
      setCloudLoaded(true);
      await loadOverview();
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: 'Referral settings saved permanently to Supabase.',
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not save referral settings.' });
    } finally {
      setSavingRef(false);
    }
  }

  async function handleQuickToggleAds() {
    const nextEnabled = !adSettings.enabled;
    const nextAds = { ...adSettings, enabled: nextEnabled };
    setAdSettings(nextAds);
    setSavingAds(true);
    setBanner(null);
    try {
      await persistCloudSnapshot({ adSettings: nextAds, paymentRules });
      setCloudLoaded(true);
      onPublicDataChanged();
      setBanner({
        type: 'ok',
        text: nextEnabled
          ? 'Ads turned ON permanently in Supabase — live on Customer App.'
          : 'Ads turned OFF permanently in Supabase — paused on Customer App.',
      });
    } catch (err) {
      setAdSettings(adSettings);
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Could not toggle ads.' });
    } finally {
      setSavingAds(false);
    }
  }

  // Unified Auth Gate: allow direct Supabase Auth session (works on APK & Web) or verified backend session
  if (!supaAuthReady || (token && checking)) {
    return (
      <div className="glossy-card rounded-3xl p-8 text-center text-slate-300">
        Verifying SW Admin &amp; Supabase session...
      </div>
    );
  }

  const hasBackendSession = Boolean(token && status?.authenticated);
  const hasSupabaseSession = Boolean(supaSession);
  if ((!hasBackendSession && !hasSupabaseSession) || isPasswordRecovery) {
    return (
      <AdminAuthScreen
        standalone={standalone}
        hideClientSwitch={hideClientSwitch}
        onBack={onBack}
        status={status}
        hasBackendSession={hasBackendSession}
        hasSupabaseSession={hasSupabaseSession}
        isPasswordRecovery={isPasswordRecovery}
        authError={authError}
        authNotice={authNotice}
        unconfirmedEmail={unconfirmedEmail}
        authBusy={authBusy}
        onClearMessages={() => {
          setAuthError(null);
          setAuthNotice(null);
        }}
        onResetAllSessions={handleLogout}
        onSupabaseSignIn={handleSupabaseSignIn}
        onSupabaseSignUp={handleSupabaseSignUp}
        onSupabaseResendConfirmation={handleSupabaseResendConfirmation}
        onSupabaseForgotPassword={handleSupabaseForgotPassword}
        onSupabaseUpdatePassword={handleSupabaseUpdatePassword}
        onCancelRecovery={() => setIsPasswordRecovery(false)}
      />
    );
  }

  const renderSoundboxCard = () => (
    <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-2.5 min-w-0">
        <span className="h-9 w-9 rounded-xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0">
          <Volume2 className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-semibold text-white">
            Soundbox Voice Payment Alert {voiceAlertEnabled ? '(ON)' : '(OFF)'}
          </p>
          <p className="text-[11px] text-emerald-100/80 leading-snug">
            Payment aate hi bol kar batayega ({voiceAlertLang === 'hi-IN' ? 'Hindi' : 'English'}).
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            const next = !voiceAlertEnabled;
            setVoiceAlertEnabled(next);
            saveVoiceAlertPrefs({ enabled: next, language: voiceAlertLang });
            if (next) speakTestVoiceAlert(voiceAlertLang);
          }}
          className={`min-h-[34px] px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
            voiceAlertEnabled
              ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-100'
              : 'border-violet-300/25 bg-[#121636] text-slate-300'
          }`}
        >
          {voiceAlertEnabled ? 'ON' : 'Turn ON'}
        </button>
        <button
          type="button"
          onClick={() => {
            const nextLang: VoiceAlertLang = voiceAlertLang === 'hi-IN' ? 'en-IN' : 'hi-IN';
            setVoiceAlertLang(nextLang);
            saveVoiceAlertPrefs({ enabled: voiceAlertEnabled, language: nextLang });
          }}
          className="min-h-[34px] px-3 rounded-xl border border-violet-300/25 bg-[#121636] text-xs font-semibold text-slate-200 hover:border-amber-400/45 cursor-pointer"
        >
          {voiceAlertLang === 'hi-IN' ? 'हिंदी' : 'EN'}
        </button>
        <button
          type="button"
          onClick={() => {
            void speakTestVoiceAlertAsync(voiceAlertLang).then((res) => {
              setToast({
                type: res.ok ? 'ok' : 'err',
                text: res.ok
                  ? 'Soundbox voice alert tested!'
                  : res.error || 'Voice playback is not supported on this device browser.',
              });
            });
          }}
          className="min-h-[34px] px-3 rounded-xl border border-amber-400/45 bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold text-amber-100 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Volume2 className="w-3.5 h-3.5" />
          Test Voice
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Floating Toast Notification for Instant Save Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-[max(1rem,env(safe-area-inset-top,0px))] right-4 z-50 max-w-sm rounded-2xl border px-4 py-3 shadow-2xl backdrop-blur-xl flex items-start gap-2.5 text-sm font-medium transition ${
            toast.type === 'ok'
              ? 'border-emerald-400/50 bg-[#0b1f1c]/95 text-emerald-100'
              : 'border-rose-400/50 bg-[#250d16]/95 text-rose-100'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-snug">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs opacity-70 hover:opacity-100 underline cursor-pointer shrink-0"
          >
            Close
          </button>
        </div>
      )}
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
          {!hideClientSwitch && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25 inline-flex items-center gap-2 cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              Client App
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setAdminNotifications(markAllNotificationsRead('admin'));
              setNotifModalOpen(true);
            }}
            className="relative min-h-[44px] px-4 rounded-xl border border-amber-400/35 bg-amber-500/14 text-sm font-semibold text-amber-200 hover:bg-amber-500/24 inline-flex items-center gap-2 cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            <span>Alerts</span>
            {adminNotifications.filter((n) => !n.read).length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold tabular-nums leading-none">
                {adminNotifications.filter((n) => !n.read).length}
              </span>
            )}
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

      <NotificationCenterModal
        open={notifModalOpen}
        onClose={() => setNotifModalOpen(false)}
        audience="admin"
        notifications={adminNotifications}
        permissionStatus={notifPermission}
        backgroundMonitorEnabled={bgMonitorEnabled}
        onRequestPermission={handleRequestAdminNotifPermission}
        onToggleBackgroundMonitor={handleToggleAdminBgMonitor}
        onSendTestNotification={() => {
          void sendTestNotification('admin', 'admin', () => {
            setAdminNotifications(loadNotificationHistory('admin'));
          });
        }}
        onClearAll={() => {
          setAdminNotifications(clearNotificationHistory('admin'));
        }}
        voiceAlertEnabled={voiceAlertEnabled}
        voiceAlertLang={voiceAlertLang}
        onToggleVoiceAlert={(next) => {
          setVoiceAlertEnabled(next);
          saveVoiceAlertPrefs({ enabled: next, language: voiceAlertLang });
          if (next) speakTestVoiceAlert(voiceAlertLang);
        }}
        onChangeVoiceLang={(nextLang) => {
          setVoiceAlertLang(nextLang);
          saveVoiceAlertPrefs({ enabled: voiceAlertEnabled, language: nextLang });
        }}
        onTestVoiceAlert={() => {
          void speakTestVoiceAlertAsync(voiceAlertLang).then((res) => {
            setToast({
              type: res.ok ? 'ok' : 'err',
              text: res.ok
                ? 'Soundbox voice alert tested!'
                : res.error || 'Voice playback is not supported on this device browser.',
            });
          });
        }}
      />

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
                {adSettings.activeAdNetwork === 'adsterra'
                  ? `Active: Adsterra (${adSettings.adsterraScriptUrl ? 'Link/Script Saved' : 'Add Link'})`
                  : adSettings.activeAdNetwork === 'admob'
                    ? `Active: AdMob (${adSettings.rewardedUnitId || adSettings.admobAppId || 'Configure Unit'})`
                    : `Active: Start.io (${adSettings.startioAppId || adSettings.appId || '211427072'})`}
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
                  SW Admin Update · v{APP_VERSION_NAME} (v{APP_VERSION_CODE})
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
        <div className="sm:col-span-2">{renderSoundboxCard()}</div>
      </div>

      {/* Permanent Supabase Cloud Persistence Bar */}
      <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0 bg-emerald-500/20 text-emerald-300">
            <Cloud className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">
              Permanent Supabase Sync Active
            </p>
            <p className="text-xs text-slate-300 leading-relaxed">
              {`Owner: ${ADMIN_OWNER_EMAIL}. ${cloudSyncInfo || 'UPI, QR URL, Bank, Offers, Rates, Ads, Users & Orders auto-synced with Supabase PostgreSQL.'}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handlePushAllToSupabase}
            disabled={syncingCloud || !overview}
            className="min-h-[42px] px-4 rounded-xl border border-emerald-400/45 bg-emerald-600/25 hover:bg-emerald-600/40 text-xs font-semibold text-emerald-100 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {syncingCloud ? 'Syncing to Supabase...' : 'Sync to Supabase Now'}
          </button>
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
            { id: 'qr', label: 'Payment Settings', icon: QrCode },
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
      {section === 'payments' && (
        <section className="space-y-3">
          {renderSoundboxCard()}

          {!overview ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              {loadingOverview
                ? 'Loading payment requests...'
                : 'Could not load payment requests yet. Tap Refresh above.'}
            </div>
          ) : overview.payments.length === 0 ? (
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
                    {pay.status === 'pending'
                      ? 'Pending Verification'
                      : pay.status === 'approved' && (pay.source === 'webhook' || pay.source === 'razorpay_link')
                        ? 'Auto-Approved (Razorpay)'
                        : pay.status}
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
                    <div className="mt-2 rounded-xl border border-sky-400/25 bg-[#0a0f26]/90 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="text-xs text-sky-300 break-all select-all">{order.targetLink}</p>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              if (navigator.clipboard?.writeText) {
                                await navigator.clipboard.writeText(order.targetLink);
                              } else {
                                const el = document.createElement('textarea');
                                el.value = order.targetLink;
                                el.setAttribute('readonly', '');
                                el.style.position = 'fixed';
                                el.style.opacity = '0';
                                document.body.appendChild(el);
                                el.select();
                                document.execCommand('copy');
                                document.body.removeChild(el);
                              }
                              setCopiedOrderId(order.id);
                              window.setTimeout(() => {
                                setCopiedOrderId((prev) => (prev === order.id ? null : prev));
                              }, 2000);
                            } catch {
                              setBanner({ type: 'err', text: 'Could not copy link automatically. Please select & copy.' });
                            }
                          }}
                          className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                            copiedOrderId === order.id
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                              : 'border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200'
                          }`}
                        >
                          {copiedOrderId === order.id ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy Link</span>
                            </>
                          )}
                        </button>
                        {/^https?:\/\/[^\s]+$/i.test(order.targetLink.trim()) && (
                          <a
                            href={order.targetLink.trim()}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[34px] px-2.5 rounded-lg border border-violet-300/25 bg-[#14193a] hover:border-amber-400/45 text-xs font-semibold text-slate-200 inline-flex items-center gap-1"
                            title="Open target link"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open</span>
                          </a>
                        )}
                      </div>
                    </div>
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

      {/* Section: Payment Settings (Bank Account, UPI ID, Compressed Base64 QR & Live Preview) */}
      {section === 'qr' && overview && (() => {
        const previewQrSrc =
          pendingQrDataUrl ||
          (qrImageUrl.startsWith('data:image/') ||
          qrImageUrl.startsWith('https://') ||
          qrImageUrl.startsWith('/assets/')
            ? qrImageUrl
            : overview.paymentSettings.qrImageAvailable && overview.paymentSettings.qrImageUrl
              ? overview.paymentSettings.qrImageUrl
              : '');
        const isBase64Qr = qrImageUrl.startsWith('data:image/');
        const previewQrKb = previewQrSrc.startsWith('data:image/')
          ? Math.max(1, Math.round((previewQrSrc.length * 0.75) / 1024))
          : null;
        return (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <form
              onSubmit={(e) => handleSavePaymentSettings(e, false)}
              className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-white">Payment Settings</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Update Bank Account, UPI ID &amp; QR Code. Changes appear live on every user&apos;s Deposit screen.
                  </p>
                </div>
              </div>

              {/* QR Upload & Compression */}
              <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-[#0a0d22]/85 border border-violet-300/18">
                {previewQrSrc ? (
                  <div className="p-2.5 bg-white rounded-2xl shadow-lg">
                    <img
                      src={previewQrSrc}
                      alt="Payment QR preview"
                      referrerPolicy="no-referrer"
                      className="h-44 w-44 object-contain"
                    />
                  </div>
                ) : (
                  <div className="h-40 w-40 rounded-2xl border border-dashed border-violet-300/35 flex flex-col items-center justify-center gap-2 text-slate-400">
                    <QrCode className="w-8 h-8" />
                    <span className="text-xs text-center px-2">No QR uploaded yet</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingQrDataUrl(null);
                      setQrCompressionInfo('Verified Razorpay Merchant external HTTPS QR URL filled');
                      setQrImageUrl(DEFAULT_MERCHANT_EXTERNAL_QR_URL);
                      setUpiId(DEFAULT_MERCHANT_UPI_ID);
                      setAccountLabel(DEFAULT_MERCHANT_LABEL);
                      setBanner({
                        type: 'ok',
                        text: 'Razorpay Merchant External QR Image URL & UPI ID filled! Tap "Save / Update Payment Details" below to make it live on all APKs.',
                      });
                    }}
                    className="min-h-[42px] px-4 rounded-xl border border-emerald-400/45 bg-emerald-500/15 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 inline-flex items-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Use My Razorpay Merchant QR
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingQrDataUrl(null);
                      setQrCompressionInfo('Official Razorpay Merchant card image selected');
                      setQrImageUrl(DEFAULT_MERCHANT_QR_PATH);
                      setUpiId(DEFAULT_MERCHANT_UPI_ID);
                      setAccountLabel(DEFAULT_MERCHANT_LABEL);
                      setBanner({
                        type: 'ok',
                        text: 'Local Razorpay Merchant card image filled! Tap "Save / Update Payment Details" below.',
                      });
                    }}
                    className="min-h-[42px] px-3.5 rounded-xl border border-violet-300/30 bg-[#121636] text-xs font-semibold text-slate-200 hover:border-amber-400/50 inline-flex items-center gap-2 cursor-pointer"
                  >
                    <QrCode className="w-4 h-4" />
                    Use Card Image
                  </button>
                  <label className="min-h-[42px] px-4 rounded-xl border border-amber-400/45 bg-amber-500/14 text-xs font-semibold text-amber-200 hover:bg-amber-500/24 inline-flex items-center gap-2 cursor-pointer">
                    <Upload className="w-4 h-4" />
                    Upload QR from Gallery
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleQrFileChange}
                      className="hidden"
                    />
                  </label>
                  {previewQrSrc && (
                    <button
                      type="button"
                      disabled={savingQr}
                      onClick={(e) => handleSavePaymentSettings(e, true)}
                      className="min-h-[42px] px-3.5 rounded-xl border border-rose-400/35 bg-rose-500/12 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                    >
                      Remove QR
                    </button>
                  )}
                </div>

                {qrCompressionInfo ? (
                  <p className="text-[11px] text-amber-200 text-center">{qrCompressionInfo}</p>
                ) : previewQrKb ? (
                  <p className="text-[11px] text-emerald-300 text-center">
                    Stored cleanly as compressed Base64 (~{previewQrKb} KB) · GitHub-safe
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-400 text-center">
                    PNG / JPG / WebP auto-compressed to lightweight Base64 in database
                  </p>
                )}
              </div>

              {/* External HTTPS QR Image URL */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="qr-url" className="block text-xs font-medium text-slate-300">
                    External QR Image URL (https://)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const targetUpi = upiId.trim() || DEFAULT_MERCHANT_UPI_ID;
                        const targetLabel = accountLabel.trim() || DEFAULT_MERCHANT_LABEL;
                        const generatedUrl = buildExternalQrUrlFromUpi(targetUpi, targetLabel);
                        if (!generatedUrl) {
                          setBanner({ type: 'err', text: 'Enter a valid UPI ID first to generate QR URL.' });
                          return;
                        }
                        setPendingQrDataUrl(null);
                        setQrImageUrl(generatedUrl);
                        if (!upiId.trim()) setUpiId(DEFAULT_MERCHANT_UPI_ID);
                        if (!accountLabel.trim()) setAccountLabel(DEFAULT_MERCHANT_LABEL);
                        setQrCompressionInfo(`External QR Image URL generated for ${targetUpi}`);
                        setBanner({
                          type: 'ok',
                          text: 'External QR Image URL ready! Tap "Save / Update Payment Details" below to sync live.',
                        });
                      }}
                      className="min-h-[30px] px-2.5 rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-semibold text-amber-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <QrCode className="w-3 h-3" />
                      <span>Generate URL</span>
                    </button>
                    {!isBase64Qr && qrImageUrl.startsWith('https://') && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(qrImageUrl.trim());
                          } catch {
                            const ta = document.createElement('textarea');
                            ta.value = qrImageUrl.trim();
                            ta.style.position = 'fixed';
                            ta.style.opacity = '0';
                            document.body.appendChild(ta);
                            ta.select();
                            document.execCommand('copy');
                            document.body.removeChild(ta);
                          }
                          setBanner({ type: 'ok', text: 'External QR Image URL copied!' });
                        }}
                        className="min-h-[30px] px-2.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-semibold text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy URL</span>
                      </button>
                    )}
                  </div>
                </div>
                <input
                  id="qr-url"
                  type="url"
                  value={isBase64Qr ? '' : qrImageUrl}
                  onChange={(e) => {
                    setPendingQrDataUrl(null);
                    setQrCompressionInfo(null);
                    setQrImageUrl(e.target.value);
                  }}
                  placeholder={
                    isBase64Qr
                      ? 'Using uploaded Base64 QR (paste https:// URL or tap Generate URL)'
                      : 'https://your-image-host.com/qr-code.png'
                  }
                  className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Tap <strong>Generate URL</strong> to create a live public <span className="font-mono">https://</span> QR image link from your UPI ID, then save to update every Client APK.
                </p>
              </div>

              {/* Bank Account Details */}
              <div className="pt-3 border-t border-violet-300/14 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                  <Building2 className="w-4 h-4" />
                  <span>Bank Account Details</span>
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
                      placeholder="Enter account holder name"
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
                      placeholder="Enter bank name"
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
                      placeholder="Enter bank account number"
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
                      placeholder="e.g. CNRB0000000"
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
                    Branch Name (optional)
                  </label>
                  <input
                    id="bank-branch"
                    type="text"
                    maxLength={100}
                    placeholder="Branch location"
                    value={bankDetails.branchName}
                    onChange={(e) =>
                      setBankDetails((prev) => ({ ...prev, branchName: e.target.value }))
                    }
                    className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm"
                  />
                </div>
              </div>

              {/* UPI ID & Display Label */}
              <div className="pt-3 border-t border-violet-300/14 space-y-3">
                <div>
                  <label htmlFor="qr-upi" className="block text-xs font-medium text-slate-300 mb-1">
                    UPI ID (e.g., name@upi)
                  </label>
                  <input
                    id="qr-upi"
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="name@upi"
                    className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="qr-label" className="block text-xs font-medium text-slate-300 mb-1">
                    Display Name / Account Label
                  </label>
                  <input
                    id="qr-label"
                    type="text"
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    placeholder="Shown under QR code"
                    className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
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
                    placeholder="Instructions shown on the Deposit screen..."
                    className="input-dark w-full p-3.5 rounded-xl text-sm"
                  />
                </div>
              </div>

              {/* Withdrawal & Reward Rules */}
              <div className="pt-3 border-t border-violet-300/14 space-y-3">
                <div className="text-sm font-semibold text-amber-200">
                  Withdrawal &amp; Ad Reward Rules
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
                  <div>
                    <label htmlFor="pay-coins-per-inr" className="block text-xs font-medium text-slate-300 mb-1">
                      Coins per ₹1 (Conversion Rate)
                    </label>
                    <input
                      id="pay-coins-per-inr"
                      type="number"
                      min={1}
                      max={1000000}
                      step="1"
                      value={paymentRules.coinsPerInr ?? 100}
                      onChange={(e) =>
                        setPaymentRules((prev) => ({
                          ...prev,
                          coinsPerInr: Math.max(1, Math.round(Number(e.target.value) || 1)),
                        }))
                      }
                      className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-min-convert" className="block text-xs font-medium text-slate-300 mb-1">
                      Minimum Coins to Convert
                    </label>
                    <input
                      id="pay-min-convert"
                      type="number"
                      min={1}
                      max={1000000}
                      step="1"
                      value={paymentRules.minCoinsToConvert ?? 100}
                      onChange={(e) =>
                        setPaymentRules((prev) => ({
                          ...prev,
                          minCoinsToConvert: Math.max(1, Math.round(Number(e.target.value) || 1)),
                        }))
                      }
                      className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-amber-200/80">
                  Live Coin Rate: {(paymentRules.coinsPerInr ?? 100).toLocaleString('en-IN')} Coins = ₹1.00 · Min Convert:{' '}
                  {(paymentRules.minCoinsToConvert ?? 100).toLocaleString('en-IN')} Coins
                </p>
              </div>

              <button
                type="submit"
                disabled={savingQr}
                className="gold-button w-full min-h-[50px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{savingQr ? 'Saving...' : 'Save / Update Payment Details'}</span>
              </button>
            </form>

            {/* Right column: Live User Preview Card + Optional Admin Password */}
            <div className="space-y-5">
              <div className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold text-white">Live Preview (User Deposit Screen)</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Verify how your saved QR code &amp; bank details look to users.
                    </p>
                  </div>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 text-emerald-300 shrink-0">
                    {pendingQrDataUrl ? 'Unsaved Preview' : 'Saved'}
                  </span>
                </div>

                <div className="rounded-2xl bg-[#0a0d22]/90 border border-violet-300/18 p-4 flex flex-col items-center gap-3">
                  {previewQrSrc ? (
                    <>
                      <div className="p-2.5 bg-white rounded-2xl shadow-lg">
                        <img
                          src={previewQrSrc}
                          alt="Live saved payment QR"
                          referrerPolicy="no-referrer"
                          className="h-44 w-44 object-contain"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handlePreviewDownloadQr(previewQrSrc)}
                        className="min-h-[38px] px-3.5 rounded-xl border border-violet-300/25 bg-[#121636] text-xs font-semibold text-slate-200 hover:border-amber-400/50 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download QR
                      </button>
                    </>
                  ) : (
                    <div className="h-32 w-32 rounded-2xl border border-dashed border-violet-300/30 flex flex-col items-center justify-center gap-1.5 text-slate-400">
                      <QrCode className="w-7 h-7" />
                      <span className="text-[11px]">No QR saved</span>
                    </div>
                  )}

                  <div className="w-full space-y-2 pt-1">
                    {(
                      [
                        { key: 'upi', label: 'UPI ID', value: upiId.trim() },
                        { key: 'holder', label: 'Account Holder', value: bankDetails.accountHolderName.trim() },
                        { key: 'bank', label: 'Bank Name', value: bankDetails.bankName.trim() },
                        { key: 'account', label: 'Account Number', value: bankDetails.accountNumber.trim() },
                        { key: 'ifsc', label: 'IFSC Code', value: bankDetails.ifscCode.trim() },
                        { key: 'branch', label: 'Branch', value: bankDetails.branchName.trim() },
                      ] as const
                    )
                      .filter((r) => r.value)
                      .map((row) => (
                        <div
                          key={row.key}
                          className="flex items-center justify-between gap-2 rounded-xl border border-violet-300/14 bg-[#121636]/75 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-wide text-slate-400">{row.label}</p>
                            <p className="text-xs font-mono font-semibold text-white truncate">
                              {row.value}
                            </p>
                          </div>
                          {(row.key === 'upi' || row.key === 'account' || row.key === 'ifsc') && (
                            <button
                              type="button"
                              onClick={() => void handlePreviewCopy(row.key, row.value)}
                              className="min-h-[32px] px-2.5 rounded-lg border border-violet-300/20 bg-[#181e46] text-[11px] font-semibold text-amber-200 hover:border-amber-400/50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              {copiedPreviewField === row.key ? (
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

                    {!upiId.trim() &&
                      !bankDetails.accountHolderName.trim() &&
                      !bankDetails.accountNumber.trim() && (
                        <p className="text-xs text-slate-400 text-center py-2">
                          No payment details entered yet. Fill the form and click Save.
                        </p>
                      )}
                  </div>
                </div>

                {overview.paymentSettings.updatedAt && (
                  <p className="text-[11px] text-slate-500 text-right">
                    Last updated: {formatDateTime(overview.paymentSettings.updatedAt)}
                  </p>
                )}
              </div>

              {hasBackendSession && !status?.envManaged && (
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
          </div>
        );
      })()}

      {/* Section: Promotional Offers (saved permanently in Supabase app_settings) */}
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

      {/* Section: Ad Network Control — 1-Click Switcher (Supabase app_settings) */}
      {section === 'ads' && (
        <form onSubmit={handleSaveAdSettings} className="max-w-3xl glossy-card rounded-3xl p-5 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-white">Ad Network Control (1-Click Switcher)</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Save all 3 ad network credentials once in Supabase. Switch active network anytime in 1 click without touching code or rebuilding APK.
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

          {/* 1-Click Active Network Selector */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                1-Click Active Ad Network Selector
              </label>
              <span className="text-xs text-emerald-300 font-semibold">
                Currently Active:{' '}
                {adSettings.activeAdNetwork === 'adsterra'
                  ? 'Adsterra'
                  : adSettings.activeAdNetwork === 'admob'
                    ? 'AdMob'
                    : 'Start.io'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  {
                    id: 'adsterra' as AdProvider,
                    title: 'Adsterra',
                    subtitle: 'Direct Link or Banner .js',
                    summary: adSettings.adsterraScriptUrl
                      ? 'URL Saved'
                      : 'No link saved yet',
                  },
                  {
                    id: 'startio' as AdProvider,
                    title: 'Start.io',
                    subtitle: `App ID: ${adSettings.startioAppId || '211427072'}`,
                    summary: adSettings.startioAppId ? 'App ID Ready' : 'Enter App ID',
                  },
                  {
                    id: 'admob' as AdProvider,
                    title: 'AdMob / Partner',
                    subtitle: 'Ad Unit ID / Custom Link',
                    summary:
                      adSettings.rewardedUnitId || adSettings.bannerUnitId || adSettings.admobAppId
                        ? 'Unit Saved'
                        : 'Configure Units',
                  },
                ] as const
              ).map((net) => {
                const selected = adSettings.activeAdNetwork === net.id;
                return (
                  <label
                    key={net.id}
                    className={`rounded-2xl border p-4 cursor-pointer transition flex items-start gap-3 ${
                      selected
                        ? 'border-amber-400/70 bg-amber-500/14 shadow-[0_0_24px_rgba(245,158,11,0.12)]'
                        : 'border-violet-300/18 bg-[#0b0f27]/80 hover:border-violet-300/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="active-ad-network"
                      value={net.id}
                      checked={selected}
                      onChange={() =>
                        setAdSettings((prev) => ({
                          ...prev,
                          activeAdNetwork: net.id,
                          provider: net.id,
                        }))
                      }
                      className="mt-1 h-4 w-4 accent-amber-400 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white flex items-center gap-1.5">
                        <Radio className={`w-3.5 h-3.5 ${selected ? 'text-amber-300' : 'text-slate-500'}`} />
                        {net.title}
                      </p>
                      <p className="text-xs text-slate-300 mt-0.5 truncate">{net.subtitle}</p>
                      <p
                        className={`text-[11px] font-medium mt-1 ${
                          selected ? 'text-emerald-300' : 'text-slate-400'
                        }`}
                      >
                        {net.summary}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Permanent Saved Credential Block 1: Adsterra */}
          <div className="rounded-2xl border border-amber-400/22 bg-[#0a0d22]/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">1. Adsterra Credentials</h3>
              {adSettings.activeAdNetwork === 'adsterra' && (
                <span className="text-[11px] font-bold text-amber-300">SELECTED</span>
              )}
            </div>
            <div>
              <label htmlFor="ad-adsterra-url" className="block text-xs font-medium text-slate-300 mb-1">
                Adsterra Direct Link or Banner Script URL (https://)
              </label>
              <input
                id="ad-adsterra-url"
                type="url"
                maxLength={600}
                value={adSettings.adsterraScriptUrl}
                onChange={(e) =>
                  setAdSettings((prev) => ({ ...prev, adsterraScriptUrl: e.target.value }))
                }
                placeholder="https://www.highperformanceformat.com/.../invoke.js or Direct Link"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          {/* Permanent Saved Credential Block 2: Start.io */}
          <div className="rounded-2xl border border-indigo-400/25 bg-[#0a0d22]/85 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">2. Start.io Credentials</h3>
              {adSettings.activeAdNetwork === 'startio' && (
                <span className="text-[11px] font-bold text-indigo-300">SELECTED</span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ad-startio-appid" className="block text-xs font-medium text-slate-300 mb-1">
                  Start.io App ID
                </label>
                <input
                  id="ad-startio-appid"
                  type="text"
                  maxLength={160}
                  value={adSettings.startioAppId}
                  onChange={(e) =>
                    setAdSettings((prev) => ({ ...prev, startioAppId: e.target.value }))
                  }
                  placeholder="211427072"
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="ad-startio-script" className="block text-xs font-medium text-slate-300 mb-1">
                  Start.io Tag / Script URL (https://, optional)
                </label>
                <input
                  id="ad-startio-script"
                  type="url"
                  maxLength={600}
                  value={adSettings.startioScriptUrl || ''}
                  onChange={(e) =>
                    setAdSettings((prev) => ({ ...prev, startioScriptUrl: e.target.value }))
                  }
                  placeholder="https://..."
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
            </div>
          </div>

          {/* Permanent Saved Credential Block 3: AdMob / Third Network */}
          <div className="rounded-2xl border border-emerald-400/22 bg-[#0a0d22]/85 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">3. AdMob / Third Network Credentials</h3>
              {adSettings.activeAdNetwork === 'admob' && (
                <span className="text-[11px] font-bold text-emerald-300">SELECTED</span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ad-admob-appid" className="block text-xs font-medium text-slate-300 mb-1">
                  AdMob App ID
                </label>
                <input
                  id="ad-admob-appid"
                  type="text"
                  maxLength={160}
                  value={adSettings.admobAppId || ''}
                  onChange={(e) =>
                    setAdSettings((prev) => ({ ...prev, admobAppId: e.target.value }))
                  }
                  placeholder="ca-app-pub-xxxxxxxxxxxxxxxx~yyyyyyyyyy"
                  className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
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
            </div>
            <div>
              <label htmlFor="ad-admob-link" className="block text-xs font-medium text-slate-300 mb-1">
                Third Network Custom Ad Link / Script URL (https://, optional)
              </label>
              <input
                id="ad-admob-link"
                type="url"
                maxLength={600}
                value={adSettings.admobCustomLink || ''}
                onChange={(e) =>
                  setAdSettings((prev) => ({ ...prev, admobCustomLink: e.target.value }))
                }
                placeholder="https://..."
                className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingAds}
            className="gold-button w-full min-h-[52px] rounded-2xl text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Radio className="w-5 h-5" />
            {savingAds
              ? 'Activating & Saving to Supabase...'
              : 'Activate Selected Ad Network'}
          </button>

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
              <div>
                <label htmlFor="rew-coins-per-inr" className="block text-xs font-medium text-slate-300 mb-1">
                  Coins per ₹1 (Coin → INR Rate)
                </label>
                <input
                  id="rew-coins-per-inr"
                  type="number"
                  min={1}
                  max={1000000}
                  step="1"
                  value={paymentRules.coinsPerInr ?? 100}
                  onChange={(e) =>
                    setPaymentRules((prev) => ({
                      ...prev,
                      coinsPerInr: Math.max(1, Math.round(Number(e.target.value) || 1)),
                    }))
                  }
                  className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="rew-min-convert" className="block text-xs font-medium text-slate-300 mb-1">
                  Minimum Coins to Convert
                </label>
                <input
                  id="rew-min-convert"
                  type="number"
                  min={1}
                  max={1000000}
                  step="1"
                  value={paymentRules.minCoinsToConvert ?? 100}
                  onChange={(e) =>
                    setPaymentRules((prev) => ({
                      ...prev,
                      minCoinsToConvert: Math.max(1, Math.round(Number(e.target.value) || 1)),
                    }))
                  }
                  className="input-dark w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono"
                />
              </div>
            </div>
            <p className="text-[11px] text-amber-200/80">
              Client Conversion Rate: {(paymentRules.coinsPerInr ?? 100).toLocaleString('en-IN')} Coins = ₹1.00 (Minimum:{' '}
              {(paymentRules.minCoinsToConvert ?? 100).toLocaleString('en-IN')} Coins)
            </p>
            <button
              type="button"
              onClick={() => handleSaveAdSettings()}
              disabled={savingAds}
              className="w-full min-h-[46px] rounded-2xl border border-amber-400/40 bg-amber-500/14 hover:bg-amber-500/24 text-sm font-bold text-amber-200 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {savingAds ? 'Saving...' : 'Save Rewards & Ad Credentials'}
            </button>
          </div>
        </form>
      )}

      {/* Section: App Control & Compliance (Supabase app_settings) */}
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
                  placeholder={APP_VERSION_NAME}
                  className="input-dark w-full min-h-[44px] px-3 rounded-xl text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="ctrl-update-url" className="block text-xs font-medium text-slate-300 mb-1">
                Update Link (Auto-filled with permanent GitHub APK link — manual change optional)
              </label>
              <input
                id="ctrl-update-url"
                type="url"
                maxLength={500}
                value={appControl.updateUrl}
                onChange={(e) =>
                  setAppControl((prev) => ({ ...prev, updateUrl: e.target.value }))
                }
                placeholder="https://github.com/uryogirapstar-dotcom/Studio-Wale-Hub/releases/latest/download/Studio-Wale-Hub-Final-Release.apk"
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
            {savingControl ? 'Saving App Control...' : 'Save App Control to Supabase'}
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
          {renderSoundboxCard()}
          <form onSubmit={(e) => handleSaveBroadcast(e, false)} className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">Push Notification Broadcast</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Send a real-time announcement banner to all Client App users immediately via Supabase &amp; server sync.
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
      {section === 'wallets' && overview && (() => {
        const nowMs = Date.now();
        const isNewUser = (iso: string) => {
          const ts = new Date(iso).getTime();
          return Number.isFinite(ts) && nowMs - ts <= 48 * 60 * 60 * 1000;
        };
        const isGuestAccount = (c: (typeof overview.customers)[number]) =>
          c.isGuest !== undefined
            ? Boolean(c.isGuest)
            : c.guestId.startsWith('SWH-') && !c.contactEmail && !c.contactPhone;
        const isVerifiedAccount = (c: (typeof overview.customers)[number]) =>
          Boolean(c.isVerified || c.authMethod === 'phone_otp' || c.authMethod === 'email_otp' || c.guestId.startsWith('USR-'));

        const totalNewCount = overview.customers.filter((c) => isNewUser(c.createdAt)).length;
        const totalVerifiedCount = overview.customers.filter((c) => isVerifiedAccount(c)).length;
        const totalGuestCount = overview.customers.filter((c) => isGuestAccount(c)).length;

        const filteredCustomers = [...overview.customers]
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
          .filter((customer) => {
            if (customerFilter === 'new' && !isNewUser(customer.createdAt)) return false;
            if (customerFilter === 'verified' && !isVerifiedAccount(customer)) return false;
            if (customerFilter === 'guest' && !isGuestAccount(customer)) return false;
            const q = customerSearch.trim().toLowerCase();
            if (!q) return true;
            return (
              customer.guestId.toLowerCase().includes(q) ||
              (customer.displayName || '').toLowerCase().includes(q) ||
              (customer.username || '').toLowerCase().includes(q) ||
              (customer.contactPhone || '').toLowerCase().includes(q) ||
              (customer.contactEmail || '').toLowerCase().includes(q)
            );
          });

        return (
        <section className="space-y-4">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <input
                type="search"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Search by User ID (USR-...), Name, Mobile No, or Gmail..."
                className="input-dark w-full sm:max-w-md min-h-[44px] px-3.5 rounded-xl text-sm"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadOverview()}
                  className="min-h-[38px] px-3 rounded-xl border border-violet-300/20 bg-[#121636] text-xs font-semibold text-slate-200 hover:border-amber-400/50 cursor-pointer"
                >
                  Refresh IDs
                </button>
                <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                  {filteredCustomers.length} / {overview.customers.length} users
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {([
                { id: 'all', label: `All Users (${overview.customers.length})` },
                { id: 'new', label: `New 48h (${totalNewCount})` },
                { id: 'verified', label: `OTP Verified (${totalVerifiedCount})` },
                { id: 'guest', label: `Old Guest (${totalGuestCount})` },
              ] as const).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setCustomerFilter(pill.id)}
                  className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                    customerFilter === pill.id
                      ? pill.id === 'new'
                        ? 'border-emerald-400/60 bg-emerald-500/22 text-emerald-100'
                        : 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                      : 'border-violet-300/18 bg-[#0f1330] text-slate-300 hover:border-violet-300/35'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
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

          {filteredCustomers.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center text-slate-400">
              No matching users found in this filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredCustomers.map((customer) => {
                const isNew = isNewUser(customer.createdAt);
                const method =
                  customer.authMethod ||
                  (isGuestAccount(customer)
                    ? 'guest'
                    : customer.contactPhone
                      ? 'phone_otp'
                      : customer.contactEmail
                        ? 'email_otp'
                        : 'password');
                const badgeClass =
                  method === 'phone_otp'
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                    : method === 'email_otp'
                      ? 'border-sky-400/40 bg-sky-500/15 text-sky-200'
                      : method === 'password'
                        ? 'border-violet-400/40 bg-violet-500/15 text-violet-200'
                        : 'border-amber-400/30 bg-amber-500/10 text-amber-200/90';
                const badgeLabel =
                  method === 'phone_otp'
                    ? 'Mobile OTP'
                    : method === 'email_otp'
                      ? 'Gmail OTP'
                      : method === 'password'
                        ? 'Password'
                        : 'Old Guest';

                return (
                  <div
                    key={customer.guestId}
                    className={`glossy-card-soft rounded-2xl p-4 space-y-3 ${
                      isNew ? 'border border-emerald-400/40' : ''
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-amber-200 tracking-wide">
                            {customer.guestId}
                          </span>
                          {isNew && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500 text-slate-950 text-[10px] font-extrabold uppercase tracking-wider">
                              NEW
                            </span>
                          )}
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${badgeClass}`}>
                            {badgeLabel}
                          </span>
                          {customer.displayName ? (
                            <span className="font-sans text-sm font-semibold text-white">
                              {customer.displayName}
                            </span>
                          ) : null}
                          {customer.username ? (
                            <span className="text-amber-300 text-xs">@{customer.username}</span>
                          ) : null}
                          {customer.blocked && (
                            <span className="text-[11px] font-bold text-rose-300 uppercase">
                              · Blocked
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-200">
                          {customer.contactPhone && (
                            <span className="font-mono text-emerald-200">
                              📱 {customer.contactPhone}
                            </span>
                          )}
                          {customer.contactEmail && (
                            <span className="text-sky-200 break-all">
                              ✉️ {customer.contactEmail}
                            </span>
                          )}
                          {!customer.contactPhone && !customer.contactEmail && (
                            <span className="text-slate-400 italic">No phone/email linked</span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 tabular-nums">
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
                );
              })}
            </div>
          )}
        </section>
        );
      })()}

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

      {/* Section: Admin Profile, Supabase Connection & Security */}
      {section === 'profile' && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <div className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">Admin Profile &amp; Supabase Cloud</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Database: <span className="font-mono text-emerald-300">Supabase PostgreSQL</span> · Table:{' '}
                  <span className="font-mono text-slate-300">app_settings</span>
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
                <span className="text-slate-400">Supabase Tables</span>
                <span className="font-mono text-white">app_settings · offers</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Supabase Status</span>
                <span className={supabaseConnected ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                  {supabaseConnected ? 'Connected & Auto-Syncing' : 'Connecting...'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Live Summary</span>
                <span className="font-mono text-slate-200 text-right">
                  {cloudSyncInfo || 'Ready'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={testingSupabaseWrite}
                onClick={handleVerifyAndTestSupabaseSync}
                className="gold-button flex-1 min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {testingSupabaseWrite ? 'Syncing Supabase...' : 'Verify & Sync All to Supabase'}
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

            <div className="rounded-2xl border border-amber-400/30 bg-amber-500/8 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs sm:text-sm font-semibold text-amber-200">
                    Client APK Signup &amp; Order Fix (One-Time Setup)
                  </h3>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                    Agar Client APK me RLS (42501) error aaye, bas niche wala SQL copy karein,
                    Supabase SQL Editor khol kar Paste &amp; Run kar dein:
                  </p>
                </div>
              </div>
              <pre className="rounded-xl bg-[#060917] border border-violet-300/15 p-2.5 text-[10px] font-mono text-emerald-200 overflow-x-auto leading-relaxed select-all">
{`grant usage on schema public to anon, authenticated;
grant all on admin_users, admin_orders, admin_payments, admin_withdrawals, admin_tickets, admin_referrals to anon, authenticated;
alter table admin_users disable row level security;
alter table admin_orders disable row level security;
alter table admin_payments disable row level security;
alter table admin_withdrawals disable row level security;
alter table admin_tickets disable row level security;
alter table admin_referrals disable row level security;`}
              </pre>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const sql = [
                      'grant usage on schema public to anon, authenticated;',
                      'grant all on admin_users, admin_orders, admin_payments, admin_withdrawals, admin_tickets, admin_referrals to anon, authenticated;',
                      'alter table admin_users disable row level security;',
                      'alter table admin_orders disable row level security;',
                      'alter table admin_payments disable row level security;',
                      'alter table admin_withdrawals disable row level security;',
                      'alter table admin_tickets disable row level security;',
                      'alter table admin_referrals disable row level security;',
                    ].join('\n');
                    try {
                      await navigator.clipboard.writeText(sql);
                      setBanner({
                        type: 'ok',
                        text: 'Fix SQL copy ho gaya! Ab Supabase SQL Editor me Paste karke Run dabayein.',
                      });
                    } catch {
                      setBanner({
                        type: 'err',
                        text: 'Clipboard access denied — upar box se manually select karke copy karein.',
                      });
                    }
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-semibold text-amber-100 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  1-Tap Copy SQL
                </button>
                <a
                  href="https://supabase.com/dashboard/project/kqgumhehevipqdlboqeh/sql/new"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-3.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-semibold text-emerald-100 inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Supabase SQL Editor
                </a>
              </div>
            </div>
          </div>

          {(hasSupabaseSession || !status?.envManaged) && (
            <div className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-white">
                  {hasSupabaseSession && !hasBackendSession
                    ? 'Change Supabase Admin Password'
                    : 'Change Admin Password'}
                </h2>
              </div>
              <form onSubmit={handlePasswordChange} className="space-y-4">
                {hasBackendSession && !status?.envManaged && (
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
                )}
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
                  Update Admin Password
                </button>
              </form>

              <div className="pt-3 border-t border-violet-300/15 space-y-2">
                <p className="text-xs text-slate-400">
                  Forgot password later? Send a reset link anytime to{' '}
                  <span className="font-mono text-amber-200">{ADMIN_OWNER_EMAIL}</span>.
                </p>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => handleSupabaseForgotPassword(ADMIN_OWNER_EMAIL)}
                  className="min-h-[44px] w-full rounded-2xl border border-amber-400/35 bg-amber-500/12 hover:bg-amber-500/22 text-xs sm:text-sm font-semibold text-amber-200 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Mail className="w-4 h-4" />
                  {authBusy ? 'Sending reset link...' : 'Send Password Reset Email'}
                </button>
              </div>
            </div>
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
