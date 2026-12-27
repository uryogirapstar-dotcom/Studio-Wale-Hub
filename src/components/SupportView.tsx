import { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Headphones,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
} from 'lucide-react';
import type { SupportSettings, SupportTicketRecord, TicketStatus } from '../types';
import { formatDateTime } from '../lib/api';

interface SupportViewProps {
  guestId: string;
  settings: SupportSettings;
  tickets: SupportTicketRecord[];
  onBack: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onSubmitTicket: (payload: {
    subject: string;
    message: string;
    referenceId?: string;
  }) => Promise<void>;
}

const TICKET_STATUS_META: Record<
  TicketStatus,
  { label: string; className: string; icon: typeof Clock }
> = {
  open: { label: 'Open', className: 'text-amber-300', icon: Clock },
  replied: { label: 'Admin Replied', className: 'text-sky-300', icon: MessageCircle },
  resolved: { label: 'Resolved', className: 'text-emerald-300', icon: CheckCircle2 },
};

export function SupportView({
  guestId,
  settings,
  tickets,
  onBack,
  onRefresh,
  refreshing,
  onSubmitTicket,
}: SupportViewProps) {
  const [subject, setSubject] = useState('');
  const [referenceId, setReferenceId] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const cleanWhatsapp = settings.whatsappNumber.replace(/[^0-9]/g, '');
  const cleanTelegram = settings.telegramHandle.replace(/^@/, '').replace(/[^a-zA-Z0-9_]/g, '');
  const hasAnyChannel = Boolean(cleanWhatsapp || cleanTelegram || settings.email);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      await onSubmitTicket({
        subject: subject.trim(),
        message: message.trim(),
        referenceId: referenceId.trim() || undefined,
      });
      setSubject('');
      setReferenceId('');
      setMessage('');
      setFeedback({
        type: 'ok',
        text: 'Support ticket submitted. Our team will reply right here.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to send support ticket.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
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
            <h1 className="text-2xl sm:text-3xl font-bold text-white">Support</h1>
            <p className="text-xs sm:text-sm text-slate-400">
              {settings.hoursText ? `Hours: ${settings.hoursText} · ` : ''}Account {guestId}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="min-h-[44px] px-4 rounded-xl border border-violet-300/22 bg-[#111532] text-sm font-medium text-slate-200 hover:border-violet-300/40 inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Replies
        </button>
      </div>

      {/* Contact Channels Banner */}
      <section className="glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="h-11 w-11 rounded-2xl bg-violet-500/20 border border-violet-400/30 flex items-center justify-center text-amber-300 shrink-0">
            <Headphones className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">STUDIO WALE HUB Help Desk</h2>
            <p className="text-sm text-slate-300/90 mt-0.5 leading-relaxed">
              {settings.welcomeMessage}
            </p>
          </div>
        </div>

        {hasAnyChannel ? (
          <div className="flex flex-wrap gap-2.5 pt-2">
            {cleanWhatsapp && (
              <a
                href={`https://wa.me/${cleanWhatsapp}?text=${encodeURIComponent(`Hi STUDIO WALE HUB, my Guest ID is ${guestId}. I need help.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[46px] px-5 rounded-2xl bg-emerald-600/90 hover:bg-emerald-500 text-sm font-semibold text-white inline-flex items-center gap-2 transition"
              >
                <MessageCircle className="w-4 h-4" />
                WhatsApp Support
              </a>
            )}
            {cleanTelegram && (
              <a
                href={`https://t.me/${cleanTelegram}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[46px] px-5 rounded-2xl bg-sky-600/90 hover:bg-sky-500 text-sm font-semibold text-white inline-flex items-center gap-2 transition"
              >
                <Send className="w-4 h-4" />
                Telegram (@{cleanTelegram})
              </a>
            )}
            {settings.email && (
              <a
                href={`mailto:${settings.email}?subject=${encodeURIComponent(`Support Request - ${guestId}`)}`}
                className="min-h-[46px] px-5 rounded-2xl border border-violet-300/28 bg-[#121633] hover:border-amber-400/50 text-sm font-semibold text-slate-100 inline-flex items-center gap-2 transition"
              >
                <Mail className="w-4 h-4 text-amber-300" />
                {settings.email}
              </a>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-400 pt-1">
            Use the in-app support ticket form below. Admins can also add WhatsApp, Telegram, or Email links in the Admin Panel.
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Submit Ticket Form */}
        <section className="lg:col-span-5 glossy-card rounded-3xl p-5 sm:p-6 space-y-4">
          <h2 className="text-lg font-semibold text-white">Send a Support Ticket</h2>

          {feedback && (
            <div
              role="status"
              className={`rounded-2xl border p-3 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-100'
                  : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label htmlFor="tkt-subject" className="block text-xs font-medium text-slate-300 mb-1">
                Subject
              </label>
              <input
                id="tkt-subject"
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Deposit pending, order help, refund..."
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm"
              />
            </div>

            <div>
              <label htmlFor="tkt-ref" className="block text-xs font-medium text-slate-300 mb-1">
                Order ID or UTR Reference (optional)
              </label>
              <input
                id="tkt-ref"
                type="text"
                maxLength={60}
                value={referenceId}
                onChange={(e) => setReferenceId(e.target.value)}
                placeholder="ORD-... or 12-digit UTR"
                className="input-dark w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono"
              />
            </div>

            <div>
              <label htmlFor="tkt-msg" className="block text-xs font-medium text-slate-300 mb-1">
                Message
              </label>
              <textarea
                id="tkt-msg"
                rows={4}
                required
                minLength={8}
                maxLength={1200}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Explain your issue clearly so our team can assist quickly."
                className="input-dark w-full p-3.5 rounded-xl text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="gold-button w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'Sending...' : 'Submit Ticket'}
            </button>
          </form>
        </section>

        {/* Ticket History */}
        <section className="lg:col-span-7 space-y-3">
          <div className="flex items-baseline justify-between px-1">
            <h2 className="text-lg font-semibold text-white">Your Tickets</h2>
            <span className="text-xs text-slate-400 tabular-nums">{tickets.length} total</span>
          </div>

          {tickets.length === 0 ? (
            <div className="glossy-card-soft rounded-3xl p-8 text-center text-sm text-slate-400">
              No support tickets yet. Submit a message whenever you need assistance.
            </div>
          ) : (
            tickets.map((ticket) => {
              const st = TICKET_STATUS_META[ticket.status];
              const StatusIcon = st.icon;
              return (
                <article key={ticket.id} className="glossy-card rounded-2xl p-4 sm:p-5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs text-slate-400 font-mono tabular-nums">
                        {ticket.id} · {formatDateTime(ticket.createdAt)}
                        {ticket.referenceId ? ` · Ref: ${ticket.referenceId}` : ''}
                      </p>
                      <h3 className="font-display text-base font-semibold text-white mt-0.5">
                        {ticket.subject}
                      </h3>
                    </div>
                    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${st.className}`}>
                      <StatusIcon className="w-3.5 h-3.5" />
                      {st.label}
                    </span>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {ticket.message}
                  </p>
                  {ticket.adminReply && (
                    <div className="pt-2.5 border-t border-violet-300/15 space-y-1">
                      <p className="text-xs font-semibold text-amber-300">Admin Reply</p>
                      <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                        {ticket.adminReply}
                      </p>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
}
