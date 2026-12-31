import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Bell,
  ClipboardList,
  Coins,
  ExternalLink,
  Menu,
  PlusCircle,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AdSettings,
  AppControlSettings,
  AppTab,
  BankDetails,
  BroadcastNotification,
  GuestAccountSummary,
  GuestLoginResponse,
  GuestProfileUpdatePayload,
  OfferItem,
  OrderNotificationRecord,
  OrderRecord,
  PaymentRequestRecord,
  PaymentRules,
  PaymentSettings,
  ReferralSettings,
  ReferralSummaryResponse,
  ServiceItem,
  SupportSettings,
  SupportTicketRecord,
  WalletTransaction,
  WithdrawalRequestRecord,
} from './types';
import {
  applyReferralCode,
  clearStoredGuest,
  convertCoinsToWallet,
  createCustomerOrder,
  createRazorpayPaymentLink,
  createSupportTicket,
  createWithdrawalRequest,
  fetchBootstrap,
  fetchGuestDashboard,
  fetchReferralSummary,
  fetchSupportTickets,
  formatINR,
  loadStoredGuest,
  loginGuestWithContact,
  saveStoredGuest,
  submitPaymentRequest,
  syncGuestCoins,
  updateGuestProfile,
  verifyRazorpayPaymentLink,
  type StoredGuestCredentials,
} from './lib/api';
import { AdminBrandLogo, BrandLogo } from './components/BrandAssets';
import { CreateOrderView } from './components/CreateOrderView';
import { OrdersView } from './components/OrdersView';
import { MenuView } from './components/MenuView';
import { ProfileView } from './components/ProfileView';
import { SupportView } from './components/SupportView';
import { ReferEarnView } from './components/ReferEarnView';
import { AddMoneyModal } from './components/AddMoneyModal';
import { NotificationCenterModal } from './components/NotificationCenterModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SplashScreen } from './components/SplashScreen';
import { ClientAuthScreen } from './components/ClientAuthScreen';
import { RewardAdModal } from './components/RewardAdModal';
import { AdBanner } from './components/AdBanner';
import { useAppUpdate } from './hooks/useAppUpdate';
import {
  clearNotificationHistory,
  ensureNotificationPermission,
  getNotificationPermissionStatus,
  initPushNotificationsIfConfigured,
  loadBackgroundMonitorPref,
  loadNotificationHistory,
  markAllNotificationsRead,
  reconcileClientOrdersForAlerts,
  saveBackgroundMonitorPref,
  sendTestNotification,
  startClientOrderWatcher,
  syncNativeOrderMonitor,
} from './lib/notifications';
import {
  mirrorOrderToSupabaseAndNotifyAdmin,
  mirrorUserToSupabase,
} from './lib/supabaseAdmin';

const APP_BUILD_MODE: 'client' | 'admin' | 'all' =
  typeof __APP_BUILD_MODE__ !== 'undefined' ? __APP_BUILD_MODE__ : 'all';
const IS_CLIENT_ONLY_BUILD = APP_BUILD_MODE === 'client';
const IS_ADMIN_ONLY_BUILD = APP_BUILD_MODE === 'admin';

const LazyAdminPanel = IS_CLIENT_ONLY_BUILD
  ? null
  : lazy(() => import('./components/AdminPanel').then((m) => ({ default: m.AdminPanel })));
import {
  clearOfflineGuestSnapshot,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from './lib/offlineCache';
import {
  APP_VERSION_CODE,
  APP_VERSION_NAME,
  DEFAULT_AD_SETTINGS,
  DEFAULT_APP_CONTROL,
  DEFAULT_BROADCAST_NOTIFICATION,
  DEFAULT_PAYMENT_RULES,
  EMPTY_BANK_DETAILS,
  fetchAppSettingsOnce,
  sanitizeAdSettings,
  sanitizeAppControl,
  sanitizeBankDetails,
  sanitizeOffers,
  sanitizeServiceRates,
  subscribeAppSettings,
} from './lib/appSettings';
import {
  getActiveNetworkMeta,
  syncActiveAdNetworkToDom,
  triggerExternalAdLink,
} from './lib/adLoader';
import {
  DEFAULT_REWARD_STATE,
  appendCoinLedgerEntry,
  canClaimDailyReward,
  getAdCooldownSecondsLeft,
  getAdsWatchedToday,
  getDailyRewardHoursLeft,
  getMilestoneStatus,
  getUtcDateKey,
  loadRewardState,
  saveRewardState,
  type RewardState,
} from './lib/rewards';

const EMPTY_PAYMENT_SETTINGS: PaymentSettings = {
  qrImageAvailable: false,
  qrImageUrl: null,
  upiId: '',
  accountLabel: 'STUDIO WALE HUB',
  instructions:
    'Scan the QR code in any UPI app, pay the exact amount, and submit your UTR reference below.',
  updatedAt: '',
};

const EMPTY_SUPPORT_SETTINGS: SupportSettings = {
  whatsappNumber: '',
  telegramHandle: '',
  email: '',
  hoursText: '',
  welcomeMessage: 'Need help with a deposit, order, or refund? Send us a support ticket below.',
  updatedAt: '',
};

const NAV_STATE_KEY = 'swh_last_view_v1';
const ADMIN_TOKEN_KEY = 'swh_admin_token_v1';

interface SavedNavState {
  activeTab?: AppTab;
  showProfile?: boolean;
  showSupport?: boolean;
  showRefer?: boolean;
}

function loadSavedNavState(): SavedNavState {
  try {
    const raw = window.localStorage.getItem(NAV_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedNavState;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function loadSavedAdminToken(): string | null {
  try {
    const tok = window.localStorage.getItem(ADMIN_TOKEN_KEY);
    return tok && tok.length > 0 ? tok : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [adminViewingClient, setAdminViewingClient] = useState(false);

  const isAdminAppMode = IS_CLIENT_ONLY_BUILD
    ? false
    : IS_ADMIN_ONLY_BUILD
      ? !adminViewingClient
      : typeof window !== 'undefined' &&
        (window.location.pathname === '/sw-admin' ||
          window.location.pathname.startsWith('/sw-admin/') ||
          window.location.pathname === '/admin' ||
          window.location.pathname.startsWith('/admin/'));

  const initialNav = useRef<SavedNavState | null>(null);
  if (initialNav.current === null) {
    initialNav.current = loadSavedNavState();
  }

  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    const t = initialNav.current?.activeTab;
    return t === 'orders' || t === 'create' || t === 'menu' ? t : 'create';
  });
  const [showProfile, setShowProfile] = useState(() =>
    isAdminAppMode ? false : Boolean(initialNav.current?.showProfile),
  );
  const [showSupport, setShowSupport] = useState(() =>
    isAdminAppMode ? false : Boolean(initialNav.current?.showSupport),
  );
  const [showRefer, setShowRefer] = useState(() =>
    isAdminAppMode ? false : Boolean(initialNav.current?.showRefer),
  );
  const appUpdate = useAppUpdate();

  // Revocable opaque admin session token (password is never stored on device)
  const [adminToken, setAdminTokenState] = useState<string | null>(() =>
    IS_CLIENT_ONLY_BUILD ? null : loadSavedAdminToken(),
  );

  const setAdminToken = useCallback((nextToken: string | null) => {
    if (IS_CLIENT_ONLY_BUILD) return;
    setAdminTokenState(nextToken);
    try {
      if (nextToken) {
        window.localStorage.setItem(ADMIN_TOKEN_KEY, nextToken);
      } else {
        window.localStorage.removeItem(ADMIN_TOKEN_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (isAdminAppMode) return;
    try {
      const payload: SavedNavState = {
        activeTab,
        showProfile,
        showSupport,
        showRefer,
      };
      window.localStorage.setItem(NAV_STATE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [isAdminAppMode, activeTab, showProfile, showSupport, showRefer]);

  const [creds, setCreds] = useState<StoredGuestCredentials | null>(null);
  const [guestSummary, setGuestSummary] = useState<GuestAccountSummary | null>(null);
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings>(EMPTY_PAYMENT_SETTINGS);
  const [bankDetails, setBankDetails] = useState<BankDetails>(EMPTY_BANK_DETAILS);
  const [offers, setOffers] = useState<OfferItem[]>([]);
  const [adSettings, setAdSettings] = useState<AdSettings>(DEFAULT_AD_SETTINGS);
  const [paymentRules, setPaymentRules] = useState<PaymentRules>(DEFAULT_PAYMENT_RULES);
  const [appControl, setAppControl] = useState<AppControlSettings>(DEFAULT_APP_CONTROL);
  const [broadcastNotification, setBroadcastNotification] = useState<BroadcastNotification>(
    DEFAULT_BROADCAST_NOTIFICATION,
  );
  const [dismissedBroadcastId, setDismissedBroadcastId] = useState<string>(() => {
    try {
      return window.localStorage.getItem('swh_dismissed_broadcast_id') || '';
    } catch {
      return '';
    }
  });
  const [showSplash, setShowSplash] = useState(() => !isAdminAppMode);
  const [rewardState, setRewardState] = useState<RewardState>(DEFAULT_REWARD_STATE);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [adModalMode, setAdModalMode] = useState<'none' | 'regular' | 'milestone'>('none');
  const [supportSettings, setSupportSettings] = useState<SupportSettings>(EMPTY_SUPPORT_SETTINGS);
  const [referralSettings, setReferralSettings] = useState<ReferralSettings | null>(null);
  const hasCloudServicesRef = useRef(false);
  const hasCloudPaymentRef = useRef(false);
  const lastServerCoinsRef = useRef<number | null>(null);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [referralSummary, setReferralSummary] = useState<ReferralSummaryResponse | null>(null);
  const [pendingRefFromUrl, setPendingRefFromUrl] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('ref')?.trim().toUpperCase() || '';
    } catch {
      return '';
    }
  });
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRequestRecord[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequestRecord[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);

  const [booting, setBooting] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const [addMoneyOpen, setAddMoneyOpen] = useState(false);
  const [suggestedAmount, setSuggestedAmount] = useState<number | undefined>(undefined);
  const [razorpayAutoPayEnabled, setRazorpayAutoPayEnabled] = useState(true);

  // Client Real-Time & Closed-APK Order Notifications
  const [clientNotifications, setClientNotifications] = useState<OrderNotificationRecord[]>([]);
  const [notifCenterOpen, setNotifCenterOpen] = useState(false);
  const [notifPermission, setNotifPermission] = useState<'granted' | 'denied' | 'prompt'>('prompt');
  const [bgMonitorEnabled, setBgMonitorEnabled] = useState<boolean>(() =>
    loadBackgroundMonitorPref('client'),
  );
  const [clientOrderToast, setClientOrderToast] = useState<OrderNotificationRecord | null>(null);



  const requireOnline = () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error(
        'Internet connection is required for payments, orders, and account updates. Please connect and try again.',
      );
    }
  };

  const syncGuestDashboard = useCallback(async (activeCreds: StoredGuestCredentials) => {
    if (!activeCreds || !activeCreds.guestId) return;
    const [dashboard, ticketRes, refRes] = await Promise.all([
      fetchGuestDashboard(activeCreds),
      fetchSupportTickets(activeCreds),
      fetchReferralSummary(activeCreds),
    ]);
    setGuestSummary(dashboard.guest);
    setWalletBalance(dashboard.guest.walletBalance);
    setOrders(dashboard.orders);
    reconcileClientOrdersForAlerts(activeCreds.guestId, dashboard.orders, (notif) => {
      setClientNotifications(loadNotificationHistory(`client_${activeCreds.guestId}`));
      setClientOrderToast(notif);
    });
    setPayments(dashboard.payments);
    setWithdrawals(Array.isArray(dashboard.withdrawals) ? dashboard.withdrawals : []);
    setTransactions(dashboard.transactions);
    setTickets(ticketRes.tickets);
    setSupportSettings(ticketRes.supportSettings);
    setReferralSummary(refRes);
    setReferralSettings(refRes.settings);

    // Reconcile server coinBalance with local rewards cleanly
    const serverCoins =
      typeof dashboard.guest.coinBalance === 'number' ? dashboard.guest.coinBalance : 0;
    const localState = loadRewardState(activeCreds.guestId);
    if (
      lastServerCoinsRef.current !== null &&
      serverCoins !== lastServerCoinsRef.current &&
      serverCoins !== localState.coins
    ) {
      const updatedReward: RewardState = { ...localState, coins: serverCoins };
      setRewardState(updatedReward);
      saveRewardState(activeCreds.guestId, updatedReward);
      lastServerCoinsRef.current = serverCoins;
    } else if (lastServerCoinsRef.current === null) {
      if (serverCoins === 0 && localState.coins > 0) {
        lastServerCoinsRef.current = localState.coins;
        syncGuestCoins(activeCreds, localState.coins).catch(() => undefined);
      } else if (serverCoins > localState.coins || (serverCoins > 0 && serverCoins !== localState.coins)) {
        const updatedReward: RewardState = { ...localState, coins: serverCoins };
        setRewardState(updatedReward);
        saveRewardState(activeCreds.guestId, updatedReward);
        lastServerCoinsRef.current = serverCoins;
      } else {
        lastServerCoinsRef.current = serverCoins;
      }
    }

    saveOfflineSnapshot({
      guestSummary: dashboard.guest,
      walletBalance: dashboard.guest.walletBalance,
      orders: dashboard.orders,
      payments: dashboard.payments,
      withdrawals: Array.isArray(dashboard.withdrawals) ? dashboard.withdrawals : [],
      transactions: dashboard.transactions,
      tickets: ticketRes.tickets,
      supportSettings: ticketRes.supportSettings,
      referralSummary: refRes,
      referralSettings: refRes.settings,
    });
  }, []);

  const syncPublicData = useCallback(async () => {
    const [bootstrap, cloud] = await Promise.all([
      fetchBootstrap().catch(() => null),
      fetchAppSettingsOnce().catch(() => null),
    ]);

    if (!bootstrap && !cloud) {
      throw new Error('Could not reach live cloud settings. Please check your internet connection.');
    }

    const resolvedServices =
      cloud && cloud.serviceRates.length > 0
        ? cloud.serviceRates
        : sanitizeServiceRates(bootstrap?.services ?? []);
    const resolvedPayment: PaymentSettings = cloud
      ? {
          qrImageAvailable: Boolean(cloud.qrImageUrl),
          qrImageUrl: cloud.qrImageUrl || null,
          upiId: cloud.upiId,
          accountLabel: cloud.accountLabel || 'STUDIO WALE HUB',
          instructions: cloud.instructions,
          updatedAt: typeof cloud.updatedAt === 'string' ? cloud.updatedAt : new Date().toISOString(),
        }
      : bootstrap?.paymentSettings ?? EMPTY_PAYMENT_SETTINGS;
    const resolvedBank = cloud
      ? cloud.bankDetails
      : sanitizeBankDetails(bootstrap?.bankDetails);
    const resolvedOffers = cloud
      ? cloud.offers
      : sanitizeOffers(bootstrap?.offers ?? []);
    const resolvedAds = cloud?.adSettings
      ? cloud.adSettings
      : sanitizeAdSettings(bootstrap?.adSettings);
    const resolvedRules = cloud?.paymentRules ?? bootstrap?.paymentRules ?? DEFAULT_PAYMENT_RULES;
    const resolvedControl = cloud?.appControl
      ? cloud.appControl
      : sanitizeAppControl(bootstrap?.appControl);
    const resolvedBroadcast =
      cloud?.broadcastNotification ?? bootstrap?.broadcastNotification ?? DEFAULT_BROADCAST_NOTIFICATION;
    const resolvedSupport: SupportSettings = bootstrap?.supportSettings ?? {
      ...EMPTY_SUPPORT_SETTINGS,
      ...(cloud?.supportSettings || {}),
    };
    const resolvedReferral = bootstrap?.referralSettings ??
      (cloud?.referralSettings
        ? {
            enabled: cloud.referralSettings.enabled,
            commissionPercent: cloud.referralSettings.commissionPercent,
            minDepositForBonus: cloud.referralSettings.minDepositForBonus,
            updatedAt: typeof cloud.updatedAt === 'string' ? cloud.updatedAt : '',
          }
        : null);

    if (cloud) {
      hasCloudPaymentRef.current = true;
      if (cloud.serviceRates.length > 0) hasCloudServicesRef.current = true;
    }

    setServices(resolvedServices);
    setPaymentSettings(resolvedPayment);
    setBankDetails(resolvedBank);
    setOffers(resolvedOffers);
    setAdSettings(resolvedAds);
    setPaymentRules(resolvedRules);
    setAppControl(resolvedControl);
    setBroadcastNotification(resolvedBroadcast);
    setSupportSettings(resolvedSupport);
    setReferralSettings(resolvedReferral);
    if (bootstrap && typeof bootstrap.razorpayAutoPayEnabled === 'boolean') {
      setRazorpayAutoPayEnabled(bootstrap.razorpayAutoPayEnabled);
    }

    saveOfflineSnapshot({
      services: resolvedServices,
      paymentSettings: resolvedPayment,
      bankDetails: resolvedBank,
      offers: resolvedOffers,
      adSettings: resolvedAds,
      paymentRules: resolvedRules,
      appControl: resolvedControl,
      broadcastNotification: resolvedBroadcast,
      supportSettings: resolvedSupport,
      referralSettings: resolvedReferral,
    });
  }, []);

  const initializeApp = useCallback(async () => {
    setBooting(true);
    setBootError(null);

    const cached = loadOfflineSnapshot();
    const stored = loadStoredGuest();
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

    if (isOffline && cached) {
      if (Array.isArray(cached.services)) setServices(cached.services);
      if (cached.paymentSettings) setPaymentSettings(cached.paymentSettings);
      if (cached.bankDetails) setBankDetails(cached.bankDetails);
      if (Array.isArray(cached.offers)) setOffers(cached.offers);
      if (cached.adSettings) setAdSettings(sanitizeAdSettings(cached.adSettings));
      if (cached.paymentRules) setPaymentRules(cached.paymentRules);
      if (cached.appControl) setAppControl(cached.appControl);
      if (cached.broadcastNotification) setBroadcastNotification(cached.broadcastNotification);
      if (cached.supportSettings) setSupportSettings(cached.supportSettings);
      if (cached.referralSettings !== undefined) setReferralSettings(cached.referralSettings);
      if (cached.guestSummary) setGuestSummary(cached.guestSummary);
      if (typeof cached.walletBalance === 'number') setWalletBalance(cached.walletBalance);
      if (Array.isArray(cached.orders)) setOrders(cached.orders);
      if (Array.isArray(cached.payments)) setPayments(cached.payments);
      if (Array.isArray(cached.withdrawals)) setWithdrawals(cached.withdrawals);
      if (Array.isArray(cached.transactions)) setTransactions(cached.transactions);
      if (Array.isArray(cached.tickets)) setTickets(cached.tickets);
      if (cached.referralSummary !== undefined) setReferralSummary(cached.referralSummary);
      if (stored) setCreds(stored);
      setBooting(false);
      return;
    }

    try {
      await syncPublicData();

      if (isAdminAppMode) {
        return;
      }

      if (!stored) {
        // Do NOT auto-create a guest ID — show OTP login screen instead
        setCreds(null);
        setGuestSummary(null);
        return;
      }

      try {
        setCreds(stored);
        await syncGuestDashboard(stored);
      } catch (sessionErr) {
        const msg = sessionErr instanceof Error ? sessionErr.message.toLowerCase() : '';
        if (msg.includes('valid guest session') || msg.includes('401') || msg.includes('unauthorized')) {
          clearStoredGuest();
          clearOfflineGuestSnapshot();
          setCreds(null);
          setGuestSummary(null);
          return;
        }
        throw sessionErr;
      }
    } catch (err) {
      if (cached) {
        if (Array.isArray(cached.services)) setServices(cached.services);
        if (cached.paymentSettings) setPaymentSettings(cached.paymentSettings);
        if (cached.bankDetails) setBankDetails(cached.bankDetails);
        if (Array.isArray(cached.offers)) setOffers(cached.offers);
        if (cached.adSettings) setAdSettings(sanitizeAdSettings(cached.adSettings));
        if (cached.paymentRules) setPaymentRules(cached.paymentRules);
        if (cached.appControl) setAppControl(cached.appControl);
        if (cached.broadcastNotification) setBroadcastNotification(cached.broadcastNotification);
        if (cached.supportSettings) setSupportSettings(cached.supportSettings);
        if (cached.referralSettings !== undefined) setReferralSettings(cached.referralSettings);
        if (cached.guestSummary) setGuestSummary(cached.guestSummary);
        if (typeof cached.walletBalance === 'number') setWalletBalance(cached.walletBalance);
        if (Array.isArray(cached.orders)) setOrders(cached.orders);
        if (Array.isArray(cached.payments)) setPayments(cached.payments);
        if (Array.isArray(cached.withdrawals)) setWithdrawals(cached.withdrawals);
        if (Array.isArray(cached.transactions)) setTransactions(cached.transactions);
        if (Array.isArray(cached.tickets)) setTickets(cached.tickets);
        if (cached.referralSummary !== undefined) setReferralSummary(cached.referralSummary);
        if (stored) setCreds(stored);
      }
      if (cached || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setBootError(null);
      } else {
        setBootError(err instanceof Error ? err.message : 'Unable to connect to STUDIO WALE HUB.');
      }
    } finally {
      setBooting(false);
    }
  }, [isAdminAppMode, syncGuestDashboard, syncPublicData]);

  useEffect(() => {
    initializeApp();
  }, [initializeApp]);

  // Load per-guest rewards state & notification history whenever guestId becomes available
  useEffect(() => {
    if (!creds?.guestId) return;
    setRewardState(loadRewardState(creds.guestId));
    setClientNotifications(loadNotificationHistory(`client_${creds.guestId}`));
  }, [creds?.guestId]);

  useEffect(() => {
    if (!clientOrderToast) return;
    const t = window.setTimeout(() => setClientOrderToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [clientOrderToast]);

  // Client Notification Watcher + Native Closed-App Background Monitor + Guarded FCM
  useEffect(() => {
    if (isAdminAppMode || !creds?.guestId) return;

    let cleanPush: (() => void) | undefined;

    void getNotificationPermissionStatus().then((perm) => {
      setNotifPermission(perm);
      if (perm === 'prompt') {
        void ensureNotificationPermission().then((nextPerm) => {
          setNotifPermission(nextPerm);
          if (nextPerm === 'granted' && bgMonitorEnabled) {
            void syncNativeOrderMonitor({
              audience: 'client',
              guestId: creds.guestId,
              backgroundServiceEnabled: true,
            });
          }
        });
      } else if (perm === 'granted' && bgMonitorEnabled) {
        void syncNativeOrderMonitor({
          audience: 'client',
          guestId: creds.guestId,
          backgroundServiceEnabled: true,
        });
      }
    });

    void initPushNotificationsIfConfigured({
      audience: 'client',
      guestCreds: creds,
      onPushReceived: (notif) => {
        setClientNotifications(loadNotificationHistory(`client_${creds.guestId}`));
        setClientOrderToast(notif);
      },
    }).then((cleanup) => {
      cleanPush = cleanup;
    });

    const stopWatcher = startClientOrderWatcher({
      guestId: creds.guestId,
      creds,
      onNotification: (notif) => {
        setClientNotifications(loadNotificationHistory(`client_${creds.guestId}`));
        setClientOrderToast(notif);
      },
      onOrderUpdated: () => {
        void syncGuestDashboard(creds).catch(() => undefined);
      },
    });

    return () => {
      stopWatcher();
      cleanPush?.();
    };
  }, [isAdminAppMode, creds, bgMonitorEnabled, syncGuestDashboard]);

  // Lightweight 1-second ticker only while ad cooldown is active
  useEffect(() => {
    const left = getAdCooldownSecondsLeft(rewardState, Date.now());
    if (left <= 0) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      if (getAdCooldownSecondsLeft(rewardState, now) <= 0) {
        window.clearInterval(id);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [rewardState]);

  // Dynamically load ONLY the selected active_ad_network script/meta tags in the document
  useEffect(() => {
    syncActiveAdNetworkToDom(adSettings);
  }, [adSettings]);

  // Live Supabase sync from app_settings & offers (permanent source of truth)
  useEffect(() => {
    const unsubscribe = subscribeAppSettings((cloud) => {
      if (!cloud) return;
      const nextPayment: PaymentSettings = {
        qrImageAvailable: Boolean(cloud.qrImageUrl),
        qrImageUrl: cloud.qrImageUrl || null,
        upiId: cloud.upiId,
        accountLabel: cloud.accountLabel || 'STUDIO WALE HUB',
        instructions: cloud.instructions,
        updatedAt: typeof cloud.updatedAt === 'string' ? cloud.updatedAt : new Date().toISOString(),
      };
      hasCloudPaymentRef.current = true;
      setPaymentSettings(nextPayment);
      setBankDetails(cloud.bankDetails);
      setOffers(cloud.offers);
      if (cloud.adSettings) setAdSettings(cloud.adSettings);
      if (cloud.paymentRules) setPaymentRules(cloud.paymentRules);
      if (cloud.appControl) setAppControl(cloud.appControl);
      if (cloud.broadcastNotification) setBroadcastNotification(cloud.broadcastNotification);
      if (cloud.serviceRates.length > 0) {
        hasCloudServicesRef.current = true;
        setServices(cloud.serviceRates);
      }
      saveOfflineSnapshot({
        paymentSettings: nextPayment,
        bankDetails: cloud.bankDetails,
        offers: cloud.offers,
        ...(cloud.adSettings ? { adSettings: cloud.adSettings } : {}),
        ...(cloud.paymentRules ? { paymentRules: cloud.paymentRules } : {}),
        ...(cloud.appControl ? { appControl: cloud.appControl } : {}),
        ...(cloud.broadcastNotification ? { broadcastNotification: cloud.broadcastNotification } : {}),
        ...(cloud.serviceRates.length > 0 ? { services: cloud.serviceRates } : {}),
      });
    });
    return unsubscribe;
  }, []);

  // Automatically re-sync live wallet, services, and orders when internet reconnects
  useEffect(() => {
    const onOnline = () => {
      initializeApp();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [initializeApp]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await syncPublicData();
      if (creds) {
        await syncGuestDashboard(creds);
      }
    } catch {
      // Preserve last loaded state on transient network error
    } finally {
      setRefreshing(false);
    }
  }, [creds, syncPublicData, syncGuestDashboard]);

  function openAddMoney(amount?: number) {
    setSuggestedAmount(amount);
    setAddMoneyOpen(true);
  }

  async function handleSubmitPayment(payload: {
    amount: number;
    utrReference: string;
    senderNote: string;
  }): Promise<PaymentRequestRecord> {
    requireOnline();
    if (!creds) throw new Error('Guest session not ready. Please connect to the internet.');
    const res = await submitPaymentRequest(creds, payload);
    if (typeof res.walletBalance === 'number') {
      setWalletBalance(res.walletBalance);
    }
    await syncGuestDashboard(creds);
    return res.payment;
  }

  async function handleCreateRazorpayLink(amount: number): Promise<{
    payment: PaymentRequestRecord;
    paymentLinkId: string;
    shortUrl: string;
  }> {
    requireOnline();
    if (!creds) throw new Error('Account session not ready. Please connect to the internet.');
    const res = await createRazorpayPaymentLink(creds, amount);
    void syncGuestDashboard(creds).catch(() => undefined);
    return res;
  }

  async function handleVerifyRazorpayPayment(payload: {
    paymentLinkId?: string;
    paymentId?: string;
  }): Promise<{
    ok: boolean;
    paid: boolean;
    alreadyCredited?: boolean;
    status?: string;
    payment: PaymentRequestRecord;
    walletBalance: number;
  }> {
    requireOnline();
    if (!creds) throw new Error('Account session not ready. Please connect to the internet.');
    const res = await verifyRazorpayPaymentLink(creds, payload);
    if (res.paid && typeof res.walletBalance === 'number') {
      setWalletBalance(res.walletBalance);
      await syncGuestDashboard(creds);
    }
    return res;
  }

  async function handleRequestWithdrawal(payload: {
    amount: number;
    upiId: string;
    accountHolder: string;
  }): Promise<void> {
    requireOnline();
    if (!creds) throw new Error('Guest session not ready. Please connect to the internet.');
    await createWithdrawalRequest(creds, payload);
    await syncGuestDashboard(creds);
  }

  async function handleConvertCoins(coinsToConvert: number): Promise<{
    coinBalance: number;
    walletBalance: number;
    creditedInr: number;
  }> {
    requireOnline();
    if (!creds) throw new Error('Account session not ready. Please connect to the internet.');
    if (rewardState.coins > 0) {
      await syncGuestCoins(creds, rewardState.coins).catch(() => undefined);
    }
    const res = await convertCoinsToWallet(creds, coinsToConvert);
    lastServerCoinsRef.current = res.coinBalance;
    const nextRewardState: RewardState = {
      ...rewardState,
      coins: res.coinBalance,
      coinHistory: appendCoinLedgerEntry(
        rewardState.coinHistory,
        'convert',
        `Converted to ₹${res.creditedInr.toFixed(2)} INR Wallet`,
        coinsToConvert,
      ),
    };
    setRewardState(nextRewardState);
    saveRewardState(creds.guestId, nextRewardState);
    setWalletBalance(res.walletBalance);
    setGuestSummary((prev) =>
      prev ? { ...prev, walletBalance: res.walletBalance, coinBalance: res.coinBalance } : prev,
    );
    saveOfflineSnapshot({ walletBalance: res.walletBalance });
    void syncGuestDashboard(creds).catch(() => undefined);
    return {
      coinBalance: res.coinBalance,
      walletBalance: res.walletBalance,
      creditedInr: res.creditedInr,
    };
  }

  async function handlePlaceOrder(payload: {
    serviceId: string;
    targetLink: string;
    quantity: number;
  }) {
    requireOnline();
    if (!creds) throw new Error('Guest session not ready. Please connect to the internet.');
    const created = await createCustomerOrder(creds, payload);
    if (created?.order) {
      void mirrorOrderToSupabaseAndNotifyAdmin(created.order);
    }
    await syncGuestDashboard(creds);
  }

  async function handleClientAuthenticated(res: GuestLoginResponse) {
    const nextCreds: StoredGuestCredentials = {
      guestId: res.guest.guestId,
      guestKey: res.guestKey,
      recoveryCode: '',
    };
    saveStoredGuest(nextCreds);
    setCreds(nextCreds);
    setGuestSummary(res.guest);
    setWalletBalance(res.guest.walletBalance ?? 0);
    setBootError(null);
    resetOverlays();
    setActiveTab('create');
    void mirrorUserToSupabase({
      guestId: res.guest.guestId,
      displayName: res.guest.displayName,
      username: res.guest.username,
      contactEmail: res.guest.contactEmail,
      contactPhone: res.guest.contactPhone,
      hasProfilePassword: res.guest.hasProfilePassword,
      authMethod: res.guest.authMethod,
      isVerified: res.guest.isVerified,
      isGuest: res.guest.isGuest,
      walletBalance: res.guest.walletBalance,
      coinBalance: res.guest.coinBalance,
      createdAt: res.guest.createdAt,
    });
    await syncGuestDashboard(nextCreds);
  }

  async function handleLogoutClient() {
    clearStoredGuest();
    clearOfflineGuestSnapshot();
    setCreds(null);
    setGuestSummary(null);
    setWalletBalance(0);
    setOrders([]);
    setPayments([]);
    setWithdrawals([]);
    setTransactions([]);
    setTickets([]);
    setReferralSummary(null);
    resetOverlays();
    setActiveTab('create');
  }

  async function handleSaveProfile(payload: GuestProfileUpdatePayload) {
    requireOnline();
    if (!creds) throw new Error('Please login first.');
    const res = await updateGuestProfile(creds, payload);
    setGuestSummary(res.guest);
    saveOfflineSnapshot({ guestSummary: res.guest });
    void mirrorUserToSupabase({
      guestId: res.guest.guestId,
      displayName: res.guest.displayName,
      username: res.guest.username,
      contactEmail: res.guest.contactEmail,
      contactPhone: res.guest.contactPhone,
      hasProfilePassword: res.guest.hasProfilePassword,
      authMethod: res.guest.authMethod,
      isVerified: res.guest.isVerified,
      isGuest: res.guest.isGuest,
      walletBalance: res.guest.walletBalance,
      coinBalance: res.guest.coinBalance,
      createdAt: res.guest.createdAt,
    });
  }

  async function handleLoginWithContact(identifier: string, password: string) {
    requireOnline();
    const res = await loginGuestWithContact(identifier, password);
    await handleClientAuthenticated(res);
  }

  async function handleStartNewGuest() {
    await handleLogoutClient();
  }

  async function handleSubmitTicket(payload: {
    subject: string;
    message: string;
    referenceId?: string;
  }) {
    requireOnline();
    if (!creds) throw new Error('Guest session not ready. Please connect to the internet.');
    await createSupportTicket(creds, payload);
    await syncGuestDashboard(creds);
  }

  async function handleApplyReferral(code: string) {
    requireOnline();
    if (!creds) throw new Error('Guest session not ready. Please connect to the internet.');
    await applyReferralCode(creds, code);
    setPendingRefFromUrl('');
    await syncGuestDashboard(creds);
  }

  function resetOverlays() {
    setShowProfile(false);
    setShowSupport(false);
    setShowRefer(false);
  }

  async function handleRequestClientNotifPermission() {
    const res = await ensureNotificationPermission();
    setNotifPermission(res);
    if (res === 'granted' && creds?.guestId) {
      await syncNativeOrderMonitor({
        audience: 'client',
        guestId: creds.guestId,
        backgroundServiceEnabled: bgMonitorEnabled,
      });
    }
  }

  async function handleToggleClientBgMonitor(nextEnabled: boolean) {
    setBgMonitorEnabled(nextEnabled);
    saveBackgroundMonitorPref('client', nextEnabled);
    if (nextEnabled && notifPermission !== 'granted') {
      const perm = await ensureNotificationPermission();
      setNotifPermission(perm);
    }
    if (creds?.guestId) {
      await syncNativeOrderMonitor({
        audience: 'client',
        guestId: creds.guestId,
        backgroundServiceEnabled: nextEnabled,
      });
    }
  }



  const pendingOrdersCount = orders.filter(
    (o) => o.status === 'pending' || o.status === 'in_progress',
  ).length;
  const completedOrdersCount = orders.filter((o) => o.status === 'completed').length;

  const dailyLoginCoins = paymentRules.dailyLoginCoins ?? 20;
  const coinsPerAd = paymentRules.rewardCoinsPerAd ?? 15;
  const dailyAdLimit = paymentRules.dailyAdLimit ?? 10;
  const milestoneBonusCoins = paymentRules.milestoneBonusCoins ?? 100;
  const adsWatchedToday = getAdsWatchedToday(rewardState, nowTick);
  const adsRemainingToday = Math.max(0, dailyAdLimit - adsWatchedToday);
  const adCooldownSeconds = getAdCooldownSecondsLeft(rewardState, nowTick);
  const dailyReady = canClaimDailyReward(rewardState, nowTick);
  const dailyHoursLeft = getDailyRewardHoursLeft(rewardState, nowTick);
  const milestone = getMilestoneStatus(completedOrdersCount, rewardState.milestonesClaimed);

  const persistRewards = useCallback(
    (next: RewardState) => {
      setRewardState(next);
      if (creds?.guestId) saveRewardState(creds.guestId, next);
      if (creds) {
        lastServerCoinsRef.current = next.coins;
        syncGuestCoins(creds, next.coins).catch(() => undefined);
      }
    },
    [creds],
  );

  function openCoinWallet() {
    resetOverlays();
    setActiveTab('menu');
    window.setTimeout(() => {
      document.getElementById('coin-wallet-section')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 80);
  }

  function handleClaimDailyReward() {
    const now = Date.now();
    if (!canClaimDailyReward(rewardState, now)) return;
    persistRewards({
      ...rewardState,
      coins: rewardState.coins + dailyLoginCoins,
      lastLoginDate: now,
      coinHistory: appendCoinLedgerEntry(
        rewardState.coinHistory,
        'daily',
        'Daily Login Bonus',
        dailyLoginCoins,
        now,
      ),
    });
    setNowTick(now);
  }

  function handleOpenRegularAd() {
    const now = Date.now();
    setNowTick(now);
    if (!adSettings.enabled) return;
    if (getAdsWatchedToday(rewardState, now) >= dailyAdLimit) return;
    if (getAdCooldownSecondsLeft(rewardState, now) > 0) return;
    const meta = getActiveNetworkMeta(adSettings);
    if (meta.primaryUrl && !meta.isScript) {
      triggerExternalAdLink(meta.primaryUrl);
    }
    setAdModalMode('regular');
  }

  function handleOpenMilestoneAd() {
    if (!adSettings.enabled || !milestone.readyToClaim) return;
    const meta = getActiveNetworkMeta(adSettings);
    if (meta.primaryUrl && !meta.isScript) {
      triggerExternalAdLink(meta.primaryUrl);
    }
    setAdModalMode('milestone');
  }

  function handleClaimAdReward() {
    const now = Date.now();
    if (adModalMode === 'regular') {
      const today = getUtcDateKey(now);
      const count = rewardState.adWatchDate === today ? rewardState.dailyAdCount : 0;
      if (count < dailyAdLimit) {
        persistRewards({
          ...rewardState,
          coins: rewardState.coins + coinsPerAd,
          adWatchDate: today,
          dailyAdCount: count + 1,
          lastAdWatchTime: now,
          totalAdsWatched: rewardState.totalAdsWatched + 1,
          totalAdCoinsEarned: rewardState.totalAdCoinsEarned + coinsPerAd,
          coinHistory: appendCoinLedgerEntry(
            rewardState.coinHistory,
            'ad',
            'In-App Video Ad Reward',
            coinsPerAd,
            now,
          ),
        });
      }
    } else if (adModalMode === 'milestone') {
      if (milestone.readyToClaim) {
        persistRewards({
          ...rewardState,
          coins: rewardState.coins + milestoneBonusCoins,
          milestonesClaimed: rewardState.milestonesClaimed + 1,
          totalAdsWatched: rewardState.totalAdsWatched + 1,
          totalAdCoinsEarned: rewardState.totalAdCoinsEarned + milestoneBonusCoins,
          coinHistory: appendCoinLedgerEntry(
            rewardState.coinHistory,
            'milestone',
            '10-Order Milestone Bonus',
            milestoneBonusCoins,
            now,
          ),
        });
      }
    }
    setNowTick(now);
    setAdModalMode('none');
  }

  // Dedicated full-screen standalone Admin App (/admin or standalone VITE_APP_MODE=admin build)
  if (isAdminAppMode && LazyAdminPanel) {
    return (
      <div className="min-h-dvh w-full max-w-full overflow-x-clip overscroll-none flex flex-col bg-[#070a1b] text-slate-100">
        <header className="sticky top-0 z-30 border-b border-purple-400/20 bg-[#070a1b]/95 backdrop-blur-xl pt-[max(0.25rem,env(safe-area-inset-top,0px))]">
          <div className="w-full max-w-6xl mx-auto h-14 px-3.5 sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <AdminBrandLogo size="sm" />
              <div className="min-w-0">
                <span className="font-display font-bold text-sm sm:text-base tracking-tight gold-text whitespace-nowrap block leading-tight">
                  SW ADMIN
                </span>
                <span className="text-[10px] text-purple-300/90 block leading-tight">
                  Owner Console · v{APP_VERSION_NAME} (v{APP_VERSION_CODE})
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (IS_ADMIN_ONLY_BUILD) {
                    setShowSplash(false);
                    setAdminViewingClient(true);
                  } else {
                    window.location.href = '/';
                  }
                }}
                className="min-h-[36px] px-3 rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Client App</span>
              </button>
              <button
                type="button"
                onClick={appUpdate.needRefresh ? appUpdate.applyUpdate : appUpdate.checkForUpdate}
                disabled={appUpdate.checking}
                className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                  appUpdate.needRefresh
                    ? 'border-amber-400/70 bg-amber-500/25 text-amber-200'
                    : 'border-violet-300/22 bg-[#121633] text-slate-200 hover:border-amber-400/50'
                }`}
              >
                <span>
                  {appUpdate.needRefresh
                    ? 'Update Now'
                    : appUpdate.checking
                      ? 'Checking...'
                      : 'Update App'}
                </span>
              </button>
            </div>
          </div>
        </header>

        <OfflineIndicator />

        <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 pt-4 pb-24">
          <Suspense
            fallback={
              <div className="glossy-card rounded-3xl p-8 text-center text-sm text-slate-300">
                Loading SW Admin...
              </div>
            }
          >
            <LazyAdminPanel
              token={adminToken}
              onTokenChange={setAdminToken}
              onBack={() => {
                if (IS_ADMIN_ONLY_BUILD) {
                  setShowSplash(false);
                  setAdminViewingClient(true);
                } else {
                  window.location.href = '/';
                }
              }}
              onPublicDataChanged={handleRefresh}
              standalone
              hideClientSwitch={false}
              updateAvailable={appUpdate.needRefresh}
              checkingUpdate={appUpdate.checking}
              updateMessage={appUpdate.statusMessage}
              onCheckUpdate={appUpdate.checkForUpdate}
              onApplyUpdate={appUpdate.applyUpdate}
            />
          </Suspense>
        </main>
      </div>
    );
  }

  const safeHttps = (url: string) => /^https:\/\/[^\s]+$/.test(url.trim());

  // Live remote Maintenance Mode gate (customer app only — SW Admin always stays accessible)
  if (!isAdminAppMode && appControl.maintenanceMode) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center p-6 text-slate-100">
        <div className="max-w-md w-full glossy-card rounded-3xl p-8 text-center space-y-5 border-amber-400/35">
          <div className="flex justify-center">
            <BrandLogo size="lg" />
          </div>
          <div className="h-12 w-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300">
            <Wrench className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-white">Under Maintenance</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              {appControl.maintenanceMessage ||
                'App is temporarily under maintenance. We will be back shortly.'}
            </p>
          </div>
          {safeHttps(appControl.supportLink) && (
            <a
              href={appControl.supportLink.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="gold-button w-full min-h-[48px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              Contact Support
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full min-h-[44px] px-5 rounded-2xl border border-violet-300/20 bg-[#121633] text-xs font-semibold text-slate-200 hover:border-amber-400/50 cursor-pointer"
          >
            Check Again
          </button>
          {IS_ADMIN_ONLY_BUILD && adminViewingClient && (
            <button
              type="button"
              onClick={() => setAdminViewingClient(false)}
              className="w-full min-h-[44px] px-5 rounded-2xl border border-purple-400/40 bg-purple-500/20 text-xs font-bold text-purple-200 hover:bg-purple-500/30 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              Back to SW Admin
            </button>
          )}
        </div>
      </div>
    );
  }

  // Live remote Force Update gate (customer app only)
  if (
    !isAdminAppMode &&
    appControl.forceUpdateEnabled &&
    appControl.minVersionCode > APP_VERSION_CODE
  ) {
    const hasUpdateUrl = safeHttps(appControl.updateUrl);
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center p-6 text-slate-100">
        <div className="max-w-md w-full glossy-card rounded-3xl p-8 text-center space-y-5 border-violet-400/40">
          <div className="flex justify-center">
            <BrandLogo size="lg" />
          </div>
          <div className="h-12 w-12 mx-auto rounded-2xl bg-violet-500/20 border border-violet-400/40 flex items-center justify-center text-violet-200">
            <ArrowUpCircle className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-white">Update Required</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              A newer version ({appControl.latestVersionName || `v${appControl.minVersionCode}`}) is
              required to continue using STUDIO WALE HUB.
            </p>
          </div>
          {hasUpdateUrl ? (
            <a
              href={appControl.updateUrl.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="gold-button w-full min-h-[48px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              Update Now
              <ExternalLink className="w-4 h-4" />
            </a>
          ) : (
            <button
              type="button"
              onClick={appUpdate.applyUpdate}
              className="gold-button w-full min-h-[48px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              Update App Now
            </button>
          )}
          {IS_ADMIN_ONLY_BUILD && adminViewingClient && (
            <button
              type="button"
              onClick={() => setAdminViewingClient(false)}
              className="w-full min-h-[44px] px-5 rounded-2xl border border-purple-400/40 bg-purple-500/20 text-xs font-bold text-purple-200 hover:bg-purple-500/30 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              Back to SW Admin
            </button>
          )}
        </div>
      </div>
    );
  }

  // Animated 2.5s Splash Screen on Customer App startup
  if (!isAdminAppMode && showSplash) {
    return <SplashScreen onFinish={() => setShowSplash(false)} />;
  }

  // Require Mobile/Gmail OTP login before entering Client App — prevents auto Guest ID creation
  if (!isAdminAppMode && !booting && !bootError && !creds?.guestId) {
    return (
      <div className="relative min-h-dvh">
        {IS_ADMIN_ONLY_BUILD && adminViewingClient && (
          <div className="fixed top-[max(0.75rem,env(safe-area-inset-top,0px))] right-3 z-50">
            <button
              type="button"
              onClick={() => setAdminViewingClient(false)}
              className="min-h-[38px] px-3.5 rounded-xl border border-purple-400/50 bg-[#121636]/95 backdrop-blur-md text-xs font-bold text-purple-200 hover:bg-purple-500/25 inline-flex items-center gap-1.5 shadow-lg cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>SW Admin</span>
            </button>
          </div>
        )}
        <ClientAuthScreen onAuthenticated={handleClientAuthenticated} />
      </div>
    );
  }

  return (
    <div className="min-h-dvh flex flex-col text-slate-100">
      {/* Compact Top Bar with Brand Logo, Wallet Balance & Add Money */}
      <header className="sticky top-0 z-30 border-b border-violet-300/14 bg-[#080b1d]/95 backdrop-blur-xl pt-[max(0.35rem,env(safe-area-inset-top,0px))]">
        <div className="max-w-6xl mx-auto h-16 px-2.5 sm:px-6 flex items-center justify-between gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => {
              resetOverlays();
              setActiveTab('create');
            }}
            className="flex items-center gap-2 min-w-0 cursor-pointer shrink"
          >
            <BrandLogo size="sm" />
            <span className="font-display font-bold text-[13px] sm:text-base tracking-tight gold-text whitespace-nowrap truncate">
              STUDIO WALE HUB
            </span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {IS_ADMIN_ONLY_BUILD && adminViewingClient && (
              <button
                type="button"
                onClick={() => setAdminViewingClient(false)}
                aria-label="Back to SW Admin"
                className="h-9 sm:h-10 px-2.5 rounded-xl border border-purple-400/45 bg-purple-500/20 hover:bg-purple-500/30 flex items-center gap-1 text-[11px] font-bold text-purple-200 transition cursor-pointer shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void appUpdate.applyUpdate();
              }}
              aria-label="Reload App / Fetch Latest Update"
              title="Reload App / Fetch Latest Update"
              className="relative h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[#121636]/90 border border-violet-300/18 hover:border-amber-400/55 flex items-center justify-center text-slate-300 hover:text-amber-200 transition cursor-pointer shrink-0"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${appUpdate.checking ? 'animate-spin' : ''}`} />
              {appUpdate.needRefresh && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                if (creds?.guestId) {
                  setClientNotifications(markAllNotificationsRead(`client_${creds.guestId}`));
                }
                setNotifCenterOpen(true);
              }}
              aria-label="Order Notifications"
              className="relative h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[#121636]/90 border border-violet-300/18 hover:border-amber-400/55 flex items-center justify-center text-amber-200 transition cursor-pointer shrink-0"
            >
              <Bell className="w-4 h-4" />
              {clientNotifications.filter((n) => !n.read).length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold tabular-nums flex items-center justify-center">
                  {clientNotifications.filter((n) => !n.read).length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={openCoinWallet}
              aria-label="Open Coin Wallet"
              className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 h-9 sm:h-10 rounded-xl bg-amber-500/12 border border-amber-400/35 hover:border-amber-400/60 transition cursor-pointer"
            >
              <Coins className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span className="font-mono text-[11px] sm:text-xs font-bold text-amber-200 tabular-nums whitespace-nowrap">
                {rewardState.coins.toLocaleString('en-IN')}
              </span>
            </button>
            <div className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3.5 h-9 sm:h-10 rounded-xl bg-[#121636]/90 border border-violet-300/18">
              <Wallet className="w-4 h-4 text-amber-300 shrink-0 hidden sm:block" />
              <span className="font-mono text-[11px] sm:text-sm font-semibold text-white tabular-nums whitespace-nowrap">
                {formatINR(walletBalance)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => openAddMoney()}
              className="gold-button h-9 sm:h-10 px-2.5 sm:px-4 rounded-xl text-[11px] sm:text-sm font-bold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span>
                Add<span className="hidden sm:inline"> Money</span>
              </span>
            </button>
          </div>
        </div>
      </header>

      {clientOrderToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[max(4.5rem,env(safe-area-inset-top,0px))] right-3 left-3 sm:left-auto sm:max-w-sm z-50 rounded-2xl border border-amber-400/50 bg-[#0d1230]/95 px-4 py-3 shadow-2xl backdrop-blur-xl flex items-start gap-3"
        >
          <Bell className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-xs sm:text-sm font-bold text-white leading-snug">
              {clientOrderToast.title}
            </p>
            <p className="text-xs text-slate-300 mt-0.5 leading-snug">{clientOrderToast.body}</p>
          </div>
          <button
            type="button"
            onClick={() => setClientOrderToast(null)}
            className="text-xs text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <OfflineIndicator />

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-4 pb-28">
        {!booting &&
          !bootError &&
          broadcastNotification.active &&
          broadcastNotification.title &&
          broadcastNotification.message &&
          dismissedBroadcastId !== broadcastNotification.id && (
            <div
              role="status"
              className={`mb-4 rounded-2xl border p-3.5 sm:p-4 flex items-start justify-between gap-3 ${
                broadcastNotification.level === 'alert'
                  ? 'border-rose-400/45 bg-rose-500/14 text-rose-100'
                  : broadcastNotification.level === 'promo'
                    ? 'border-amber-400/45 bg-amber-500/14 text-amber-100'
                    : 'border-sky-400/40 bg-sky-500/14 text-sky-100'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <span className="h-9 w-9 rounded-xl bg-black/25 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white leading-snug">
                    {broadcastNotification.title}
                  </p>
                  <p className="text-xs text-slate-200/95 leading-relaxed mt-0.5">
                    {broadcastNotification.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss announcement"
                onClick={() => {
                  const id = broadcastNotification.id || 'latest';
                  setDismissedBroadcastId(id);
                  try {
                    window.localStorage.setItem('swh_dismissed_broadcast_id', id);
                  } catch {
                    // Ignore storage error
                  }
                }}
                className="min-h-[34px] min-w-[34px] rounded-xl bg-black/20 hover:bg-black/35 flex items-center justify-center text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

        {!booting && !bootError && (
          <AdBanner
            adSettings={adSettings}
            coinsPerAd={coinsPerAd}
            canWatchAd={adSettings.enabled && adsRemainingToday > 0 && adCooldownSeconds <= 0}
            onWatchAd={handleOpenRegularAd}
          />
        )}
        {booting ? (
          <div className="glossy-card rounded-3xl p-10 text-center space-y-3 mt-6">
            <div className="flex justify-center">
              <BrandLogo size="lg" />
            </div>
            <p className="font-display text-lg font-semibold text-white">STUDIO WALE HUB</p>
            <p className="text-sm text-slate-400">Preparing your private guest wallet...</p>
          </div>
        ) : bootError ? (
          <div className="glossy-card rounded-3xl p-8 text-center space-y-4 mt-6">
            <p className="text-lg font-semibold text-white">
              {bootError.toLowerCase().includes('suspended') ? 'Account Suspended' : 'Connection issue'}
            </p>
            <p className="text-sm text-rose-200">{bootError}</p>
            <button
              type="button"
              onClick={initializeApp}
              className="gold-button min-h-[48px] px-6 rounded-2xl text-sm font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : showProfile && guestSummary ? (
          <ProfileView
            guest={guestSummary}
            onBack={() => setShowProfile(false)}
            onSaveProfile={handleSaveProfile}
            onLogin={handleLoginWithContact}
            onStartNewGuest={handleStartNewGuest}
          />
        ) : showSupport ? (
          <SupportView
            guestId={creds?.guestId || ''}
            settings={supportSettings}
            tickets={tickets}
            onBack={() => setShowSupport(false)}
            onRefresh={handleRefresh}
            refreshing={refreshing}
            onSubmitTicket={handleSubmitTicket}
          />
        ) : showRefer ? (
          <ReferEarnView
            summary={referralSummary}
            pendingRefFromUrl={pendingRefFromUrl}
            onBack={() => setShowRefer(false)}
            onRefresh={handleRefresh}
            refreshing={refreshing}
            onApplyCode={handleApplyReferral}
            adSettings={adSettings}
            adsEnabled={adSettings.enabled}
            coinsPerAd={coinsPerAd}
            adsRemainingToday={adsRemainingToday}
            adCooldownSeconds={adCooldownSeconds}
            onWatchAd={handleOpenRegularAd}
          />
        ) : activeTab === 'orders' ? (
          <OrdersView
            orders={orders}
            payments={payments}
            onRefresh={handleRefresh}
            refreshing={refreshing}
            onGoCreateOrder={() => setActiveTab('create')}
            onOpenAddMoney={() => openAddMoney()}
          />
        ) : activeTab === 'menu' ? (
          <MenuView
            guestId={creds?.guestId || ''}
            displayName={guestSummary?.displayName}
            contactEmail={guestSummary?.contactEmail}
            contactPhone={guestSummary?.contactPhone}
            walletBalance={walletBalance}
            referralPercent={referralSettings?.commissionPercent}
            referralEnabled={referralSettings?.enabled}
            transactions={transactions}
            onOpenAddMoney={() => openAddMoney()}
            onOpenProfile={() => setShowProfile(true)}
            onOpenRefer={() => setShowRefer(true)}
            onOpenSupport={() => setShowSupport(true)}
            updateAvailable={appUpdate.needRefresh}
            checkingUpdate={appUpdate.checking}
            updateMessage={appUpdate.statusMessage}
            onCheckUpdate={appUpdate.checkForUpdate}
            onApplyUpdate={appUpdate.applyUpdate}
            privacyPolicyUrl={appControl.privacyPolicyUrl}
            supportLink={appControl.supportLink}
            appVersionLabel={`${appControl.latestVersionName || APP_VERSION_NAME} (v${APP_VERSION_CODE})`}
            coinBalance={rewardState.coins}
            totalAdsWatched={rewardState.totalAdsWatched}
            totalAdCoinsEarned={rewardState.totalAdCoinsEarned}
            coinHistory={rewardState.coinHistory}
            dailyLoginCoins={dailyLoginCoins}
            canClaimDaily={dailyReady}
            dailyHoursLeft={dailyHoursLeft}
            onClaimDaily={handleClaimDailyReward}
            coinsPerAd={coinsPerAd}
            adsEnabled={adSettings.enabled}
            adsWatchedToday={adsWatchedToday}
            dailyAdLimit={dailyAdLimit}
            adCooldownSeconds={adCooldownSeconds}
            onWatchAd={handleOpenRegularAd}
            milestoneProgress={milestone.progress}
            milestoneRemaining={milestone.remaining}
            milestoneReady={milestone.readyToClaim}
            milestoneBonusCoins={milestoneBonusCoins}
            onClaimMilestone={handleOpenMilestoneAd}
            minWithdrawal={paymentRules.minWithdrawal}
            withdrawals={withdrawals}
            onRequestWithdrawal={handleRequestWithdrawal}
            coinsPerInr={paymentRules.coinsPerInr ?? 100}
            minCoinsToConvert={paymentRules.minCoinsToConvert ?? 100}
            onConvertCoins={handleConvertCoins}
            unreadNotificationsCount={clientNotifications.filter((n) => !n.read).length}
            backgroundMonitorEnabled={bgMonitorEnabled}
            onOpenNotifications={() => {
              if (creds?.guestId) {
                setClientNotifications(markAllNotificationsRead(`client_${creds.guestId}`));
              }
              setNotifCenterOpen(true);
            }}
            onToggleBackgroundMonitor={handleToggleClientBgMonitor}
          />
        ) : (
          <CreateOrderView
            services={services}
            offers={offers}
            adSettings={adSettings}
            walletBalance={walletBalance}
            guestId={creds?.guestId || ''}
            displayName={guestSummary?.displayName}
            onPlaceOrder={handlePlaceOrder}
            onOpenAddMoney={openAddMoney}
            onOpenProfile={() => setShowProfile(true)}
            onRefresh={handleRefresh}
            refreshing={refreshing}
            coinBalance={rewardState.coins}
            coinsPerAd={coinsPerAd}
            adsEnabled={adSettings.enabled}
            adsRemainingToday={adsRemainingToday}
            adCooldownSeconds={adCooldownSeconds}
            onWatchAd={handleOpenRegularAd}
            onOpenCoinWallet={openCoinWallet}
          />
        )}
      </main>

      {/* Fixed Bottom Navigation: My Orders, Create Order, Menu */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-violet-300/18 bg-[#080b1d]/92 backdrop-blur-xl pb-safe"
      >
        <div className="max-w-lg mx-auto grid grid-cols-3 items-center h-16 px-2">
          <button
            type="button"
            onClick={() => {
              resetOverlays();
              setActiveTab('orders');
            }}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              !showProfile && !showSupport && !showRefer && activeTab === 'orders'
                ? 'text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ClipboardList className="w-5 h-5" />
            <span className="text-[11px] font-semibold whitespace-nowrap">
              My Orders{pendingOrdersCount > 0 ? ` (${pendingOrdersCount})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetOverlays();
              setActiveTab('create');
            }}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              !showProfile && !showSupport && !showRefer && activeTab === 'create'
                ? 'text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShoppingBag className="w-5 h-5" />
            <span className="text-[11px] font-semibold whitespace-nowrap">Create Order</span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetOverlays();
              setActiveTab('menu');
            }}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              (!showProfile && !showSupport && !showRefer && activeTab === 'menu') ||
              showProfile ||
              showSupport ||
              showRefer
                ? 'text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[11px] font-semibold whitespace-nowrap">Menu</span>
          </button>
        </div>
      </nav>

      {/* Add Money Modal */}
      <AddMoneyModal
        key={addMoneyOpen ? `open-${suggestedAmount ?? 'default'}` : 'closed'}
        open={addMoneyOpen}
        initialAmount={suggestedAmount}
        guestId={creds?.guestId || ''}
        paymentSettings={paymentSettings}
        bankDetails={bankDetails}
        payments={payments}
        refreshing={refreshing}
        razorpayAutoPayEnabled={razorpayAutoPayEnabled}
        onRefreshStatus={handleRefresh}
        onClose={() => setAddMoneyOpen(false)}
        onSubmitPayment={handleSubmitPayment}
        onCreateRazorpayLink={handleCreateRazorpayLink}
        onVerifyRazorpayPayment={handleVerifyRazorpayPayment}
      />

      {/* Rewarded Video Ad Modal */}
      <RewardAdModal
        open={adModalMode !== 'none'}
        rewardCoins={adModalMode === 'milestone' ? milestoneBonusCoins : coinsPerAd}
        title={adModalMode === 'milestone' ? '10-Order Mega Bonus Ad' : 'Watch Ad & Earn Coins'}
        adSettings={adSettings}
        onClaim={handleClaimAdReward}
        onClose={() => setAdModalMode('none')}
      />

      {/* Client Order Notifications Modal */}
      <NotificationCenterModal
        open={notifCenterOpen}
        onClose={() => setNotifCenterOpen(false)}
        audience="client"
        notifications={clientNotifications}
        permissionStatus={notifPermission}
        backgroundMonitorEnabled={bgMonitorEnabled}
        onRequestPermission={handleRequestClientNotifPermission}
        onToggleBackgroundMonitor={handleToggleClientBgMonitor}
        onSendTestNotification={() => {
          const scope = creds?.guestId ? `client_${creds.guestId}` : 'client_guest';
          void sendTestNotification('client', scope, () => {
            setClientNotifications(loadNotificationHistory(scope));
          });
        }}
        onClearAll={() => {
          if (creds?.guestId) {
            setClientNotifications(clearNotificationHistory(`client_${creds.guestId}`));
          } else {
            setClientNotifications([]);
          }
        }}
      />
    </div>
  );
}
