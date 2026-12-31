import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import type {
  NotificationAudience,
  OrderNotificationRecord,
  OrderRecord,
} from '../types';
import {
  fetchAdminNotifications,
  fetchClientNotifications,
  registerDevicePushToken,
  type StoredGuestCredentials,
} from './api';
import { supabase } from './supabase';
import { loadVoiceAlertPrefs, speakOrderAlert, speakPaymentAlert } from './voiceAlerts';

const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://kqgumhehevipqdlboqeh.supabase.co';
const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_pJnSPwOLX1nd7rPxpVmH2A_W2UUTfkn';
const FCM_ENABLED = import.meta.env.VITE_FCM_ENABLED === 'true';

export const ADMIN_CHANNEL_ID = 'swh_orders_admin';
export const CLIENT_CHANNEL_ID = 'swh_orders_client';

const SEEN_IDS_KEY = 'swh_seen_notif_ids_v1';
const ADMIN_SEEDED_ORDERS_KEY = 'swh_admin_seeded_order_ids_v1';

function historyKey(scope: string): string {
  return `swh_notif_inbox_v1_${scope}`;
}

function bgPrefKey(audience: NotificationAudience): string {
  return `swh_bg_monitor_v1_${audience}`;
}

function clientStatusMapKey(guestId: string): string {
  return `swh_client_order_statuses_v1_${guestId}`;
}

function getNativeOrderMonitorPlugin(): {
  configure?: (opts: Record<string, unknown>) => Promise<void>;
  startBackgroundMonitor?: () => Promise<{ running?: boolean }>;
  stopBackgroundMonitor?: () => Promise<{ running?: boolean }>;
  isMonitorRunning?: () => Promise<{ running?: boolean }>;
  launchUpiIntent?: (opts: { uri: string }) => Promise<{
    launched?: boolean;
    resultCode?: number;
    response?: string;
    status?: string;
    error?: string;
  }>;
} | null {
  try {
    if (!Capacitor.isNativePlatform()) return null;
    const plugins = (Capacitor as unknown as { Plugins?: Record<string, any> }).Plugins;
    return plugins?.SwhOrderMonitor || null;
  } catch {
    return null;
  }
}

export async function launchNativeUpiPayment(uri: string): Promise<{
  supported: boolean;
  utr?: string;
  status?: string;
  error?: string;
}> {
  const plugin = getNativeOrderMonitorPlugin();
  if (!plugin || typeof plugin.launchUpiIntent !== 'function') {
    return { supported: false };
  }
  try {
    const res = await plugin.launchUpiIntent({ uri });
    if (!res?.launched) {
      return {
        supported: true,
        error: res?.error || 'Could not open a UPI app on this device.',
      };
    }
    const rawResponse = typeof res.response === 'string' ? res.response : '';
    const params = new URLSearchParams(rawResponse);
    const statusVal = (params.get('Status') || res.status || '').trim().toUpperCase();
    const approvalRef = (params.get('ApprovalRefNo') || '').trim().toUpperCase();
    const txnRef = (params.get('txnRef') || '').trim().toUpperCase();
    // Ignore our own static merchant tr constant when scanning returned UPI response
    const candidateRef =
      approvalRef && approvalRef !== 'NA' && approvalRef !== 'NULL'
        ? approvalRef
        : txnRef && txnRef !== 'UIMHWRO96AKPKVQRV2' && /^[A-Z0-9]{10,30}$/.test(txnRef)
          ? txnRef
          : '';
    return {
      supported: true,
      status: statusVal || undefined,
      utr: candidateRef || undefined,
    };
  } catch (err) {
    return {
      supported: true,
      error: err instanceof Error ? err.message : 'Unable to open UPI app.',
    };
  }
}

export function isNativeAndroidApk(): boolean {
  return Capacitor.isNativePlatform();
}

export function hasNativeBackgroundMonitor(): boolean {
  return Boolean(getNativeOrderMonitorPlugin());
}

export function loadBackgroundMonitorPref(audience: NotificationAudience): boolean {
  try {
    const raw = window.localStorage.getItem(bgPrefKey(audience));
    if (raw === null) return Capacitor.isNativePlatform();
    return raw === 'true';
  } catch {
    return Capacitor.isNativePlatform();
  }
}

export function saveBackgroundMonitorPref(audience: NotificationAudience, enabled: boolean): void {
  try {
    window.localStorage.setItem(bgPrefKey(audience), enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function loadNotificationHistory(scope: string): OrderNotificationRecord[] {
  try {
    const raw = window.localStorage.getItem(historyKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveNotificationHistory(
  scope: string,
  items: OrderNotificationRecord[],
): OrderNotificationRecord[] {
  const trimmed = items.slice(0, 60);
  try {
    window.localStorage.setItem(historyKey(scope), JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors
  }
  return trimmed;
}

export function appendNotificationToHistory(
  scope: string,
  notif: OrderNotificationRecord,
): OrderNotificationRecord[] {
  const current = loadNotificationHistory(scope);
  if (current.some((n) => n.id === notif.id)) return current;
  return saveNotificationHistory(scope, [{ ...notif, read: false }, ...current]);
}

export function markAllNotificationsRead(scope: string): OrderNotificationRecord[] {
  const current = loadNotificationHistory(scope);
  const next = current.map((n) => ({ ...n, read: true }));
  return saveNotificationHistory(scope, next);
}

export function clearNotificationHistory(scope: string): OrderNotificationRecord[] {
  return saveNotificationHistory(scope, []);
}

function loadSeenIds(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function hasSeenNotificationId(id: string): boolean {
  return loadSeenIds().includes(id);
}

function markNotificationIdSeen(id: string): void {
  const next = [id, ...loadSeenIds().filter((x) => x !== id)].slice(0, 300);
  try {
    window.localStorage.setItem(SEEN_IDS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

let channelsInitialized = false;

export async function ensureNotificationChannels(): Promise<void> {
  if (!Capacitor.isNativePlatform() || channelsInitialized) return;
  channelsInitialized = true;
  try {
    await LocalNotifications.createChannel({
      id: ADMIN_CHANNEL_ID,
      name: 'New Order Alerts (Admin)',
      description: 'Instant sound & banner alerts whenever a customer places a new order',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#f59e0b',
    });
    await LocalNotifications.createChannel({
      id: CLIENT_CHANNEL_ID,
      name: 'Order Status Updates',
      description: 'Alerts when your order is Pending, Completed, or Refunded',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#10b981',
    });
  } catch {
    channelsInitialized = false;
  }
}

export async function getNotificationPermissionStatus(): Promise<'granted' | 'denied' | 'prompt'> {
  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display === 'granted') return 'granted';
      if (perm.display === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'prompt';
    }
  }
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
  }
  return 'prompt';
}

export async function ensureNotificationPermission(): Promise<'granted' | 'denied' | 'prompt'> {
  if (Capacitor.isNativePlatform()) {
    try {
      await ensureNotificationChannels();
      const check = await LocalNotifications.checkPermissions();
      if (check.display === 'granted') return 'granted';
      const req = await LocalNotifications.requestPermissions();
      if (req.display === 'granted') return 'granted';
      if (req.display === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'prompt';
    }
  }
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    try {
      const res = await Notification.requestPermission();
      return res === 'granted' ? 'granted' : res === 'denied' ? 'denied' : 'prompt';
    } catch {
      return 'prompt';
    }
  }
  return 'prompt';
}

export function playNotificationChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, now);
    osc.frequency.setValueAtTime(1046.5, now + 0.09);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 500);
  } catch {
    // Ignore WebAudio restrictions
  }
}

function stableNumericNotificationId(strId: string): number {
  let hash = 0;
  for (let i = 0; i < strId.length; i++) {
    hash = (hash * 31 + strId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 2_000_000_000 + 100;
}

export async function triggerSystemNotification(notif: OrderNotificationRecord): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await ensureNotificationChannels();
      const check = await LocalNotifications.checkPermissions();
      if (check.display === 'granted') {
        await LocalNotifications.schedule({
          notifications: [
            {
              id: stableNumericNotificationId(notif.id),
              title: notif.title,
              body: notif.body,
              channelId: notif.audience === 'admin' ? ADMIN_CHANNEL_ID : CLIENT_CHANNEL_ID,
              schedule: { at: new Date(Date.now() + 80) },
              extra: {
                orderId: notif.orderId,
                status: notif.status,
                audience: notif.audience,
              },
            },
          ],
        });
      }
    } catch {
      // Ignore native local notification errors
    }
  } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(notif.title, {
        body: notif.body,
        tag: notif.id,
        icon: notif.audience === 'admin' ? '/admin-pwa-192x192.png' : '/pwa-192x192.png',
      });
    } catch {
      // Ignore web notification failures (e.g., restricted iframe)
    }
  }
  playNotificationChime();
}

export async function syncNativeOrderMonitor(params: {
  audience: NotificationAudience;
  guestId?: string;
  backgroundServiceEnabled: boolean;
}): Promise<{ running: boolean }> {
  const plugin = getNativeOrderMonitorPlugin();
  if (!plugin?.configure) return { running: false };
  try {
    const voicePrefs = loadVoiceAlertPrefs();
    await plugin.configure({
      mode: params.audience,
      guestId: params.guestId || '',
      supabaseUrl: SUPABASE_URL,
      supabaseAnonKey: SUPABASE_ANON_KEY,
      enabled: params.backgroundServiceEnabled,
      voiceEnabled: voicePrefs.enabled,
      voiceLang: voicePrefs.language,
    });
    if (params.backgroundServiceEnabled && plugin.startBackgroundMonitor) {
      const res = await plugin.startBackgroundMonitor();
      return { running: Boolean(res?.running ?? true) };
    }
    if (!params.backgroundServiceEnabled && plugin.stopBackgroundMonitor) {
      await plugin.stopBackgroundMonitor();
      return { running: false };
    }
  } catch {
    // Never crash JS thread if native service cannot start
  }
  return { running: false };
}

export async function initPushNotificationsIfConfigured(params: {
  audience: NotificationAudience;
  guestCreds?: StoredGuestCredentials | null;
  adminToken?: string | null;
  onPushReceived?: (notif: OrderNotificationRecord) => void;
}): Promise<() => void> {
  // CRITICAL: Only call PushNotifications.register() when google-services.json was bundled at build time
  if (!Capacitor.isNativePlatform() || !FCM_ENABLED) {
    return () => undefined;
  }

  const cleanups: Array<{ remove: () => Promise<void> }> = [];
  try {
    await ensureNotificationChannels();
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== 'granted') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') {
      return () => undefined;
    }

    const regHandle = await PushNotifications.addListener('registration', async (tokenObj) => {
      const token = tokenObj?.value;
      if (!token) return;
      try {
        await supabase.from('push_tokens').upsert({
          token,
          audience: params.audience,
          guest_id: params.guestCreds?.guestId || '',
          platform: 'android',
          updated_at: new Date().toISOString(),
        });
      } catch {
        // Ignore if table not present yet
      }
      if (params.adminToken || params.guestCreds) {
        await registerDevicePushToken({
          pushToken: token,
          audience: params.audience,
          guestCreds: params.guestCreds,
          adminToken: params.adminToken,
          platform: 'android',
        }).catch(() => undefined);
      }
    });
    cleanups.push(regHandle);

    const recvHandle = await PushNotifications.addListener('pushNotificationReceived', (push) => {
      const data = (push.data || {}) as Record<string, string>;
      const notif: OrderNotificationRecord = {
        id: data.notificationId || `FCM-${Date.now()}`,
        audience: params.audience,
        guestId: data.guestId || params.guestCreds?.guestId || '',
        orderId: data.orderId || '',
        eventType: data.eventType || 'push',
        status: data.status || 'pending',
        title: push.title || 'STUDIO WALE HUB',
        body: push.body || 'New order update',
        amount: 0,
        refundedAmount: 0,
        serviceName: '',
        createdAt: new Date().toISOString(),
      };
      if (!hasSeenNotificationId(notif.id)) {
        markNotificationIdSeen(notif.id);
        void triggerSystemNotification(notif);
        params.onPushReceived?.(notif);
      }
    });
    cleanups.push(recvHandle);

    await PushNotifications.register();
  } catch {
    // Never crash startup on push failure
  }

  return () => {
    for (const h of cleanups) {
      void h.remove().catch(() => undefined);
    }
  };
}

export async function sendTestNotification(
  audience: NotificationAudience,
  scope: string,
  onEmitted?: (notif: OrderNotificationRecord) => void,
): Promise<OrderNotificationRecord> {
  await ensureNotificationPermission();
  const notif: OrderNotificationRecord = {
    id: `TEST-${Date.now()}`,
    audience,
    guestId: '',
    orderId: 'TEST-101',
    eventType: audience === 'admin' ? 'new_order' : 'status_completed',
    status: audience === 'admin' ? 'pending' : 'completed',
    title:
      audience === 'admin'
        ? 'New Order Alert Active!'
        : 'Order Alerts Active!',
    body:
      audience === 'admin'
        ? 'Jab bhi koi client order lagayega, aapko aisi hi instant notification aayegi.'
        : 'Jab aapka order Pending, Complete ya Refund hoga, aapko instant alert milega.',
    amount: 0,
    refundedAmount: 0,
    serviceName: 'STUDIO WALE HUB',
    createdAt: new Date().toISOString(),
  };
  await triggerSystemNotification(notif);
  appendNotificationToHistory(scope, notif);
  onEmitted?.(notif);
  return notif;
}

export function buildClientStatusNotification(order: {
  id: string;
  guestId: string;
  serviceName: string;
  status: string;
  totalAmount?: number;
  refundedAmount?: number;
  updatedAt?: string;
}): OrderNotificationRecord | null {
  const status = String(order.status || '').toLowerCase();
  if (!['pending', 'completed', 'refunded', 'in_progress', 'cancelled'].includes(status)) {
    return null;
  }
  const amount = Number(order.totalAmount) || 0;
  const refunded = Number(order.refundedAmount) || amount;

  let title = 'Order Update';
  let body = `${order.serviceName} (${order.id}) updated.`;

  if (status === 'pending') {
    title = `Order Pending · ${order.serviceName}`;
    body = `Order ${order.id} (₹${amount.toFixed(2)}) abhi Pending queue me hai.`;
  } else if (status === 'completed') {
    title = `Order Completed! · ${order.serviceName}`;
    body = `Badhai ho! Order ${order.id} successfully Complete ho gaya hai.`;
  } else if (status === 'refunded') {
    title = `Order Refunded · ₹${refunded.toFixed(2)}`;
    body = `${order.serviceName} (${order.id}) ka refund ₹${refunded.toFixed(2)} wallet me aa gaya hai.`;
  } else if (status === 'in_progress') {
    title = `Order In Progress · ${order.serviceName}`;
    body = `Order ${order.id} ab process ho raha hai.`;
  } else if (status === 'cancelled') {
    title = `Order Cancelled · ${order.serviceName}`;
    body = `Order ${order.id} cancel ho gaya hai.`;
  }

  return {
    id: `ORD-${order.id}-${status}`,
    audience: 'client',
    guestId: order.guestId,
    orderId: order.id,
    eventType: `status_${status}`,
    status,
    title,
    body,
    amount,
    refundedAmount: status === 'refunded' ? refunded : 0,
    serviceName: order.serviceName,
    createdAt: order.updatedAt || new Date().toISOString(),
  };
}

export function buildAdminNewOrderNotification(order: {
  id: string;
  guestId: string;
  serviceName: string;
  quantity?: number;
  totalAmount?: number;
  status?: string;
  createdAt?: string;
}): OrderNotificationRecord {
  const amt = Number(order.totalAmount) || 0;
  const qty = Number(order.quantity) || 0;
  return {
    id: `ADMIN-NEW-${order.id}`,
    audience: 'admin',
    guestId: order.guestId,
    orderId: order.id,
    eventType: 'new_order',
    status: order.status || 'pending',
    title: `New Order! ₹${amt.toFixed(2)}`,
    body: `${order.serviceName} · Qty ${qty.toLocaleString('en-IN')} (${order.guestId})`,
    amount: amt,
    refundedAmount: 0,
    serviceName: order.serviceName,
    createdAt: order.createdAt || new Date().toISOString(),
  };
}

function loadAdminSeededOrderIds(): string[] | null {
  try {
    const raw = window.localStorage.getItem(ADMIN_SEEDED_ORDERS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

function saveAdminSeededOrderIds(ids: string[]): void {
  try {
    window.localStorage.setItem(ADMIN_SEEDED_ORDERS_KEY, JSON.stringify(ids.slice(0, 400)));
  } catch {
    // Ignore storage quota errors
  }
}

export function startAdminOrderWatcher(params: {
  token?: string | null;
  scope?: string;
  onNotification: (notif: OrderNotificationRecord) => void;
  onNewOrderDetected?: () => void;
}): () => void {
  const scope = params.scope || 'admin';
  let stopped = false;

  const emitAdminNotif = (notif: OrderNotificationRecord) => {
    if (stopped || hasSeenNotificationId(notif.id)) return;
    markNotificationIdSeen(notif.id);
    appendNotificationToHistory(scope, notif);
    void triggerSystemNotification(notif);
    if (notif.eventType === 'new_order') {
      speakOrderAlert(notif.amount);
    }
    params.onNotification(notif);
    params.onNewOrderDetected?.();
  };

  const checkOrdersSnapshot = async (orders: Array<{
    id: string;
    guest_id?: string;
    guestId?: string;
    service_name?: string;
    serviceName?: string;
    quantity?: number;
    total_amount?: number;
    totalAmount?: number;
    status?: string;
    created_at?: string;
    createdAt?: string;
  }>) => {
    if (stopped) return;
    const seeded = loadAdminSeededOrderIds();
    const allIds = orders.map((o) => String(o.id)).filter(Boolean);
    if (seeded === null) {
      // First run: seed existing orders so historical orders don't flood alerts
      saveAdminSeededOrderIds(allIds);
      return;
    }
    const seededSet = new Set(seeded);
    let added = false;
    for (const o of orders) {
      const oid = String(o.id || '');
      if (!oid || seededSet.has(oid)) continue;
      seededSet.add(oid);
      added = true;
      emitAdminNotif(
        buildAdminNewOrderNotification({
          id: oid,
          guestId: String(o.guest_id ?? o.guestId ?? ''),
          serviceName: String(o.service_name ?? o.serviceName ?? 'Order'),
          quantity: Number(o.quantity) || 0,
          totalAmount: Number(o.total_amount ?? o.totalAmount) || 0,
          status: String(o.status || 'pending'),
          createdAt: String(o.created_at ?? o.createdAt ?? new Date().toISOString()),
        }),
      );
    }
    if (added) {
      saveAdminSeededOrderIds(Array.from(seededSet));
    }
  };

  const pollNow = async () => {
    if (stopped) return;
    try {
      const { data } = await supabase
        .from('admin_orders')
        .select('id,guest_id,service_name,quantity,total_amount,status,created_at')
        .order('created_at', { ascending: false })
        .limit(40);
      if (Array.isArray(data)) {
        await checkOrdersSnapshot(data);
      }
    } catch {
      // Ignore transient network errors
    }

    if (params.token) {
      try {
        const res = await fetchAdminNotifications(params.token);
        for (const item of res.notifications || []) {
          if (item.eventType === 'new_order') {
            emitAdminNotif({ ...item, id: `ADMIN-NEW-${item.orderId}` });
          }
        }
      } catch {
        // Ignore when running standalone APK without local Express server
      }
    }
  };

  void pollNow();
  const pollTimer = window.setInterval(() => {
    void pollNow();
  }, 10000);

  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    const adminChannelName = `swh_admin_orders_live_alerts_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    channel = supabase
      .channel(adminChannelName)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'admin_orders' },
        (payload) => {
          const row = (payload.new || {}) as Record<string, any>;
          if (!row.id) return;
          const seeded = new Set(loadAdminSeededOrderIds() || []);
          if (!seeded.has(String(row.id))) {
            seeded.add(String(row.id));
            saveAdminSeededOrderIds(Array.from(seeded));
            emitAdminNotif(
              buildAdminNewOrderNotification({
                id: String(row.id),
                guestId: String(row.guest_id || ''),
                serviceName: String(row.service_name || 'New Service Order'),
                quantity: Number(row.quantity) || 0,
                totalAmount: Number(row.total_amount) || 0,
                status: String(row.status || 'pending'),
                createdAt: String(row.created_at || new Date().toISOString()),
              }),
            );
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'order_notifications', filter: 'audience=eq.admin' },
        (payload) => {
          const row = (payload.new || {}) as Record<string, any>;
          if (!row.order_id) return;
          emitAdminNotif({
            id: `ADMIN-NEW-${row.order_id}`,
            audience: 'admin',
            guestId: String(row.guest_id || ''),
            orderId: String(row.order_id),
            eventType: String(row.event_type || 'new_order'),
            status: String(row.status || 'pending'),
            title: String(row.title || 'New Order!'),
            body: String(row.body || ''),
            amount: Number(row.amount) || 0,
            refundedAmount: Number(row.refunded_amount) || 0,
            serviceName: String(row.service_name || ''),
            createdAt: String(row.created_at || new Date().toISOString()),
          });
        },
      )
      .subscribe();
  } catch {
    channel = null;
  }

  return () => {
    stopped = true;
    window.clearInterval(pollTimer);
    if (channel) {
      void supabase.removeChannel(channel).catch(() => undefined);
    }
  };
}

const ADMIN_SEEDED_PAYMENTS_KEY = 'swh_admin_seeded_payments_v1';

function loadAdminSeededPaymentMap(): Record<string, string> | null {
  try {
    const raw = window.localStorage.getItem(ADMIN_SEEDED_PAYMENTS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : null;
  } catch {
    return null;
  }
}

function saveAdminSeededPaymentMap(map: Record<string, string>): void {
  try {
    const entries = Object.entries(map).slice(-350);
    window.localStorage.setItem(ADMIN_SEEDED_PAYMENTS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota errors
  }
}

function buildAdminPaymentNotification(pay: {
  id: string;
  guestId: string;
  amount: number;
  status: string;
  utrReference: string;
  source?: string;
  createdAt?: string;
}): OrderNotificationRecord {
  const amt = Number(pay.amount) || 0;
  const isApproved = String(pay.status || '').toLowerCase() === 'approved';
  const cleanAmt = Number.isInteger(amt) ? String(amt) : amt.toFixed(2);
  return {
    id: `ADMIN-PAY-${pay.id}-${isApproved ? 'OK' : 'NEW'}`,
    audience: 'admin',
    guestId: pay.guestId,
    orderId: pay.id,
    eventType: 'payment_received',
    status: isApproved ? 'approved' : String(pay.status || 'pending'),
    title: isApproved ? `Payment Received! ₹${cleanAmt}` : `New Payment Request! ₹${cleanAmt}`,
    body: `${pay.guestId || 'Customer'} · Ref ${pay.utrReference || pay.id}${pay.source === 'webhook' ? ' (Auto)' : ''}`,
    amount: amt,
    refundedAmount: 0,
    serviceName: isApproved ? 'Wallet Auto-Credit' : 'UPI / QR Payment',
    createdAt: pay.createdAt || new Date().toISOString(),
  };
}

export function startAdminPaymentVoiceWatcher(params: {
  scope?: string;
  onNotification: (notif: OrderNotificationRecord) => void;
  onPaymentDetected?: () => void;
}): () => void {
  const scope = params.scope || 'admin';
  let stopped = false;

  const emitPaymentAlert = (notif: OrderNotificationRecord) => {
    if (stopped || hasSeenNotificationId(notif.id)) return;
    markNotificationIdSeen(notif.id);
    appendNotificationToHistory(scope, notif);
    void triggerSystemNotification(notif);
    speakPaymentAlert(notif.amount, { status: notif.status });
    params.onNotification(notif);
    params.onPaymentDetected?.();
  };

  const processPayments = (
    rows: Array<{
      id: string;
      guest_id?: string;
      amount?: number;
      utr_reference?: string;
      status?: string;
      source?: string;
      created_at?: string;
    }>,
  ) => {
    if (stopped) return;
    const stored = loadAdminSeededPaymentMap();
    if (stored === null) {
      // First load: seed existing payments silently so old payments aren't announced
      const initial: Record<string, string> = {};
      for (const r of rows) {
        if (r?.id) initial[String(r.id)] = String(r.status || 'pending');
      }
      saveAdminSeededPaymentMap(initial);
      return;
    }

    let changed = false;
    for (const r of rows) {
      const pid = String(r?.id || '');
      if (!pid) continue;
      const status = String(r.status || 'pending').toLowerCase();
      const prevStatus = stored[pid];
      if (prevStatus === status) continue;

      stored[pid] = status;
      changed = true;

      if (status === 'rejected') continue;
      const source = String(r.source || '').toLowerCase();
      const utrRef = String(r.utr_reference || '');
      // Skip unfinished Razorpay checkout links; only speak once approved/paid
      if (status === 'pending' && (source === 'razorpay_link' || utrRef.startsWith('PLINK_'))) {
        continue;
      }
      // Speak on brand-new payment OR when a pending payment becomes approved automatically
      if (!prevStatus || (prevStatus !== 'approved' && status === 'approved')) {
        emitPaymentAlert(
          buildAdminPaymentNotification({
            id: pid,
            guestId: String(r.guest_id || ''),
            amount: Number(r.amount) || 0,
            status,
            utrReference: String(r.utr_reference || ''),
            source: r.source ? String(r.source) : undefined,
            createdAt: String(r.created_at || new Date().toISOString()),
          }),
        );
      }
    }
    if (changed) {
      saveAdminSeededPaymentMap(stored);
    }
  };

  const pollNow = async () => {
    if (stopped) return;
    try {
      const { data } = await supabase
        .from('admin_payments')
        .select('id,guest_id,amount,utr_reference,status,source,created_at')
        .order('created_at', { ascending: false })
        .limit(40);
      if (Array.isArray(data)) {
        processPayments(data);
      }
    } catch {
      // Ignore transient network errors
    }
  };

  void pollNow();
  const pollTimer = window.setInterval(() => {
    void pollNow();
  }, 10000);

  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    const channelName = `swh_admin_payments_voice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'admin_payments' },
        (payload) => {
          const row = (payload.new || {}) as Record<string, any>;
          if (!row.id) return;
          processPayments([
            {
              id: String(row.id),
              guest_id: row.guest_id,
              amount: Number(row.amount) || 0,
              utr_reference: row.utr_reference,
              status: row.status,
              source: row.source,
              created_at: row.created_at,
            },
          ]);
        },
      )
      .subscribe();
  } catch {
    channel = null;
  }

  return () => {
    stopped = true;
    window.clearInterval(pollTimer);
    if (channel) {
      void supabase.removeChannel(channel).catch(() => undefined);
    }
  };
}

export function reconcileClientOrdersForAlerts(
  guestId: string,
  orders: OrderRecord[],
  onNotification: (notif: OrderNotificationRecord) => void,
): void {
  if (!guestId) return;
  let storedMap: Record<string, string> | null = null;
  try {
    const raw = window.localStorage.getItem(clientStatusMapKey(guestId));
    if (raw) storedMap = JSON.parse(raw) as Record<string, string>;
  } catch {
    storedMap = null;
  }

  if (storedMap === null) {
    const initial: Record<string, string> = {};
    for (const o of orders) {
      initial[o.id] = o.status;
    }
    try {
      window.localStorage.setItem(clientStatusMapKey(guestId), JSON.stringify(initial));
    } catch {
      // Ignore storage error
    }
    return;
  }

  let changed = false;
  for (const o of orders) {
    const prevStatus = storedMap[o.id];
    if (prevStatus === o.status) continue;
    storedMap[o.id] = o.status;
    changed = true;
    const notif = buildClientStatusNotification(o);
    if (notif && !hasSeenNotificationId(notif.id)) {
      markNotificationIdSeen(notif.id);
      appendNotificationToHistory(`client_${guestId}`, notif);
      void triggerSystemNotification(notif);
      onNotification(notif);
    }
  }

  if (changed) {
    try {
      window.localStorage.setItem(clientStatusMapKey(guestId), JSON.stringify(storedMap));
    } catch {
      // Ignore storage error
    }
  }
}

export function startClientOrderWatcher(params: {
  guestId: string;
  creds?: StoredGuestCredentials | null;
  onNotification: (notif: OrderNotificationRecord) => void;
  onOrderUpdated?: () => void;
}): () => void {
  const { guestId, creds } = params;
  if (!guestId) return () => undefined;
  const scope = `client_${guestId}`;
  let stopped = false;

  const emitClientNotif = (notif: OrderNotificationRecord) => {
    if (stopped || hasSeenNotificationId(notif.id)) return;
    markNotificationIdSeen(notif.id);
    appendNotificationToHistory(scope, notif);
    void triggerSystemNotification(notif);
    params.onNotification(notif);
    params.onOrderUpdated?.();
  };

  const pollNow = async () => {
    if (stopped) return;
    try {
      const { data } = await supabase
        .from('admin_orders')
        .select('id,guest_id,service_name,total_amount,refunded_amount,status,created_at,updated_at')
        .eq('guest_id', guestId)
        .order('created_at', { ascending: false })
        .limit(30);
      if (Array.isArray(data) && data.length > 0) {
        const mapped: OrderRecord[] = data.map((o: any) => ({
          id: String(o.id),
          guestId: String(o.guest_id || guestId),
          serviceId: '',
          serviceName: String(o.service_name || 'Order'),
          platform: 'instagram',
          targetLink: '',
          quantity: 1,
          unitRatePer1000: 1,
          totalAmount: Number(o.total_amount) || 0,
          status: o.status || 'pending',
          adminNote: '',
          refundedAmount: Number(o.refunded_amount) || 0,
          createdAt: String(o.created_at || ''),
          updatedAt: String(o.updated_at || ''),
        }));
        reconcileClientOrdersForAlerts(guestId, mapped, params.onNotification);
      }
    } catch {
      // Ignore transient network errors
    }

    if (creds) {
      try {
        const res = await fetchClientNotifications(creds);
        for (const item of res.notifications || []) {
          emitClientNotif({
            ...item,
            id: `ORD-${item.orderId}-${item.status}`,
          });
        }
      } catch {
        // Ignore when running standalone APK without backend URL
      }
    }
  };

  void pollNow();
  const pollTimer = window.setInterval(() => {
    void pollNow();
  }, 12000);

  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    const clientChannelName = `swh_client_orders_live_${guestId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    channel = supabase
      .channel(clientChannelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'admin_orders', filter: `guest_id=eq.${guestId}` },
        (payload) => {
          const row = (payload.new || {}) as Record<string, any>;
          if (!row.id || !row.status) return;
          const notif = buildClientStatusNotification({
            id: String(row.id),
            guestId: String(row.guest_id || guestId),
            serviceName: String(row.service_name || 'Order'),
            status: String(row.status),
            totalAmount: Number(row.total_amount) || 0,
            refundedAmount: Number(row.refunded_amount) || 0,
            updatedAt: String(row.updated_at || new Date().toISOString()),
          });
          if (notif) {
            emitClientNotif(notif);
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'order_notifications', filter: `guest_id=eq.${guestId}` },
        (payload) => {
          const row = (payload.new || {}) as Record<string, any>;
          if (!row.order_id || row.audience !== 'client') return;
          emitClientNotif({
            id: `ORD-${row.order_id}-${row.status}`,
            audience: 'client',
            guestId: String(row.guest_id || guestId),
            orderId: String(row.order_id),
            eventType: String(row.event_type || 'status_update'),
            status: String(row.status || 'pending'),
            title: String(row.title || 'Order Update'),
            body: String(row.body || ''),
            amount: Number(row.amount) || 0,
            refundedAmount: Number(row.refunded_amount) || 0,
            serviceName: String(row.service_name || ''),
            createdAt: String(row.created_at || new Date().toISOString()),
          });
        },
      )
      .subscribe();
  } catch {
    channel = null;
  }

  return () => {
    stopped = true;
    window.clearInterval(pollTimer);
    if (channel) {
      void supabase.removeChannel(channel).catch(() => undefined);
    }
  };
}
