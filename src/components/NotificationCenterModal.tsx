import {
  Bell,
  BellRing,
  CheckCircle2,
  Clock3,
  IndianRupee,
  RotateCcw,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import type { NotificationAudience, OrderNotificationRecord } from '../types';
import { formatDateTime } from '../lib/api';
import type { VoiceAlertLang } from '../lib/voiceAlerts';

interface NotificationCenterModalProps {
  open: boolean;
  onClose: () => void;
  audience: NotificationAudience;
  notifications: OrderNotificationRecord[];
  permissionStatus: 'granted' | 'denied' | 'prompt';
  backgroundMonitorEnabled: boolean;
  onRequestPermission: () => void;
  onToggleBackgroundMonitor: (enabled: boolean) => void;
  onSendTestNotification: () => void;
  onClearAll: () => void;
  voiceAlertEnabled?: boolean;
  voiceAlertLang?: VoiceAlertLang;
  onToggleVoiceAlert?: (enabled: boolean) => void;
  onChangeVoiceLang?: (lang: VoiceAlertLang) => void;
  onTestVoiceAlert?: () => void;
}

export function NotificationCenterModal({
  open,
  onClose,
  audience,
  notifications,
  permissionStatus,
  backgroundMonitorEnabled,
  onRequestPermission,
  onToggleBackgroundMonitor,
  onSendTestNotification,
  onClearAll,
  voiceAlertEnabled = false,
  voiceAlertLang = 'hi-IN',
  onToggleVoiceAlert,
  onChangeVoiceLang,
  onTestVoiceAlert,
}: NotificationCenterModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Order Notifications"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-violet-300/25 bg-[#0c1026] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-violet-300/15 flex items-center justify-between gap-3 bg-[#090d20]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-amber-500/18 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                {audience === 'admin' ? 'Admin Order Alerts' : 'Order Notifications'}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {audience === 'admin'
                  ? 'Instant alert whenever any customer places a new order'
                  : 'Instant alerts for Pending, Completed & Refunded orders'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="h-9 w-9 rounded-xl border border-violet-300/20 bg-[#141939] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Permission & Background Closed-App Control */}
        <div className="p-4 space-y-3 border-b border-violet-300/12 bg-[#0e1330]/75">
          {permissionStatus !== 'granted' ? (
            <div className="rounded-2xl border border-amber-400/45 bg-amber-500/14 p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-amber-100">
                    Notification Permission Needed
                  </p>
                  <p className="text-[11px] text-amber-200/85 mt-0.5">
                    {permissionStatus === 'denied'
                      ? 'Phone Settings -> Apps -> Notifications ON karein.'
                      : 'Order alerts pane ke liye permission Allow karein.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onRequestPermission}
                className="gold-button min-h-[38px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Allow
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>Notifications Enabled</span>
              </div>
              <button
                type="button"
                onClick={onSendTestNotification}
                className="min-h-[32px] px-3 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-semibold text-emerald-100 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Test Alert
              </button>
            </div>
          )}

          {/* 24/7 Closed-APK Background Monitor Toggle */}
          <label className="rounded-2xl border border-violet-300/20 bg-[#121738] p-3.5 flex items-center justify-between gap-3 cursor-pointer">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-white">
                24/7 Closed-App Alerts (APK close hone par bhi)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                {audience === 'admin'
                  ? 'APK band hone par bhi naye order ki notification phone par bhejta rahega.'
                  : 'APK band hone par bhi Pending, Complete aur Refund alert bhejta rahega.'}
              </p>
            </div>
            <input
              type="checkbox"
              checked={backgroundMonitorEnabled}
              onChange={(e) => onToggleBackgroundMonitor(e.target.checked)}
              className="h-5 w-5 accent-amber-400 shrink-0 cursor-pointer"
            />
          </label>

          {/* Voice Payment Alert (Soundbox Mode) — Admin Only */}
          {audience === 'admin' && onToggleVoiceAlert && (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 space-y-2.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Volume2 className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-semibold text-white">
                      Voice Payment Alert (Soundbox Mode)
                    </p>
                    <p className="text-[11px] text-emerald-100/80 mt-0.5 leading-snug">
                      Payment aate hi bol kar batayega — jaise Soundbox.
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={voiceAlertEnabled}
                  onChange={(e) => onToggleVoiceAlert(e.target.checked)}
                  className="h-5 w-5 accent-emerald-400 shrink-0 cursor-pointer"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="inline-flex rounded-xl border border-emerald-400/25 bg-[#0a1322] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onChangeVoiceLang?.('hi-IN')}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition ${
                      voiceAlertLang === 'hi-IN'
                        ? 'bg-emerald-500/30 text-emerald-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    हिंदी (Hindi)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeVoiceLang?.('en-IN')}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition ${
                      voiceAlertLang === 'en-IN'
                        ? 'bg-emerald-500/30 text-emerald-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    English
                  </button>
                </div>

                {onTestVoiceAlert && (
                  <button
                    type="button"
                    onClick={onTestVoiceAlert}
                    className="min-h-[32px] px-3 rounded-xl border border-emerald-400/45 bg-emerald-500/20 hover:bg-emerald-500/30 text-[11px] font-semibold text-emerald-100 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    Test Voice
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Notifications List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {notifications.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <div className="h-12 w-12 mx-auto rounded-2xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center text-violet-200">
                <Bell className="w-6 h-6" />
              </div>
              <p className="text-sm font-semibold text-white">No notifications yet</p>
              <p className="text-xs text-slate-400 max-w-xs mx-auto">
                {audience === 'admin'
                  ? 'Jaise hi koi customer order place karega, notification yahan aur phone status bar me dikhegi.'
                  : 'Jab aapke order ka status Pending, Completed ya Refunded hoga, notification yahan aayegi.'}
              </p>
            </div>
          ) : (
            notifications.map((item) => {
              const status = String(item.status || '').toLowerCase();
              const isCompleted = status === 'completed';
              const isRefunded = status === 'refunded';
              const isCancelled = status === 'cancelled';
              const isNewOrder = item.eventType === 'new_order';
              const isPayment = item.eventType === 'payment_received';

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-3.5 flex items-start gap-3 ${
                    isPayment || isCompleted
                      ? 'border-emerald-400/35 bg-emerald-500/12'
                      : isRefunded
                        ? 'border-violet-400/35 bg-violet-500/12'
                        : isNewOrder
                          ? 'border-amber-400/35 bg-amber-500/10'
                          : isCancelled
                            ? 'border-rose-400/30 bg-rose-500/10'
                            : 'border-sky-400/28 bg-sky-500/10'
                  }`}
                >
                  <div
                    className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isPayment || isCompleted
                        ? 'bg-emerald-500/22 text-emerald-300'
                        : isRefunded
                          ? 'bg-violet-500/20 text-violet-200'
                          : isNewOrder
                            ? 'bg-amber-500/20 text-amber-300'
                            : isCancelled
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-sky-500/20 text-sky-300'
                    }`}
                  >
                    {isPayment ? (
                      <IndianRupee className="w-4 h-4" />
                    ) : isNewOrder ? (
                      <ShoppingBag className="w-4 h-4" />
                    ) : isCompleted ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : isRefunded ? (
                      <RotateCcw className="w-4 h-4" />
                    ) : isCancelled ? (
                      <XCircle className="w-4 h-4" />
                    ) : (
                      <Clock3 className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs sm:text-sm font-bold text-white leading-snug">
                        {item.title}
                      </p>
                      <span className="text-[10px] text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                        {formatDateTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-200/90 mt-0.5 leading-relaxed">{item.body}</p>
                    {item.orderId && (
                      <p className="text-[10px] font-mono text-slate-400 mt-1">
                        Order: {item.orderId}
                        {item.guestId ? ` · User: ${item.guestId}` : ''}
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        {notifications.length > 0 && (
          <div className="px-4 py-3 border-t border-violet-300/15 bg-[#090d20] flex justify-end">
            <button
              type="button"
              onClick={onClearAll}
              className="min-h-[36px] px-3.5 rounded-xl border border-rose-400/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear History
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
