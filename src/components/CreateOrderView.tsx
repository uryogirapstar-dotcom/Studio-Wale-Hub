import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Coins, Info, PlayCircle, PlusCircle, RefreshCw, Sparkles } from 'lucide-react';
import type { AdSettings, OfferItem, PlatformCategory, ServiceItem, ServiceQuality } from '../types';
import { formatINR } from '../lib/api';
import {
  DEFAULT_AD_SETTINGS,
  fetchAppSettingsOnce,
  subscribeAppSettings,
} from '../lib/appSettings';
import { getActiveNetworkMeta } from '../lib/adLoader';
import {
  HERO_BACKDROP_SRC,
  PLATFORM_META,
  PlatformGlyph,
  QUALITY_META,
  QualityTierIcon,
  SERVICE_QUALITIES,
} from './BrandAssets';

interface CreateOrderViewProps {
  services: ServiceItem[];
  offers?: OfferItem[];
  adSettings?: AdSettings;
  walletBalance: number;
  guestId: string;
  displayName?: string;
  onPlaceOrder: (payload: {
    serviceId: string;
    targetLink: string;
    quantity: number;
  }) => Promise<void>;
  onOpenAddMoney: (suggestedAmount?: number) => void;
  onOpenProfile: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  coinBalance?: number;
  coinsPerAd?: number;
  adsEnabled?: boolean;
  adsRemainingToday?: number;
  adCooldownSeconds?: number;
  onWatchAd?: () => void;
  onOpenCoinWallet?: () => void;
}

const PLATFORMS: PlatformCategory[] = ['instagram', 'facebook', 'youtube'];

export function CreateOrderView({
  services,
  offers = [],
  adSettings,
  walletBalance,
  guestId,
  displayName,
  onPlaceOrder,
  onOpenAddMoney,
  onOpenProfile,
  onRefresh,
  refreshing,
  coinBalance = 0,
  coinsPerAd = 15,
  adsEnabled = true,
  adsRemainingToday = 10,
  adCooldownSeconds = 0,
  onWatchAd,
  onOpenCoinWallet,
}: CreateOrderViewProps) {
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformCategory>('instagram');
  const [selectedQuality, setSelectedQuality] = useState<ServiceQuality>('normal');
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [targetLink, setTargetLink] = useState('');
  const [quantityInput, setQuantityInput] = useState('1000');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cloudServices, setCloudServices] = useState<ServiceItem[] | null>(null);
  const [cloudOffers, setCloudOffers] = useState<OfferItem[] | null>(null);
  const [cloudAdSettings, setCloudAdSettings] = useState<AdSettings | null>(null);
  const [successOrder, setSuccessOrder] = useState<{
    id: string;
    serviceName: string;
    quality: ServiceQuality;
    total: number;
  } | null>(null);

  const formRef = useRef<HTMLDivElement | null>(null);

  // Live Supabase fetch + realtime subscription from app_settings & offers
  useEffect(() => {
    let active = true;
    const applyCloud = (cloud: Awaited<ReturnType<typeof fetchAppSettingsOnce>>) => {
      if (!active || !cloud) return;
      if (cloud.serviceRates.length > 0) {
        setCloudServices(cloud.serviceRates);
      }
      setCloudOffers(cloud.offers);
      if (cloud.adSettings) {
        setCloudAdSettings(cloud.adSettings);
      }
    };

    void fetchAppSettingsOnce().then(applyCloud);
    const unsubscribe = subscribeAppSettings(applyCloud);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const effectiveServices =
    cloudServices && cloudServices.length > 0 ? cloudServices : services;
  const activeOffers = useMemo(
    () => (cloudOffers ?? offers).filter((o) => o.active),
    [cloudOffers, offers],
  );
  const effectiveAdSettings = cloudAdSettings ?? adSettings ?? DEFAULT_AD_SETTINGS;
  const effectiveAdsEnabled = effectiveAdSettings.enabled && adsEnabled;
  const activeAdMeta = getActiveNetworkMeta(effectiveAdSettings);

  const allPlatformServices = useMemo(
    () => effectiveServices.filter((s) => s.platform === selectedPlatform && s.active),
    [effectiveServices, selectedPlatform],
  );

  const platformServices = useMemo(
    () =>
      allPlatformServices.filter((s) => (s.quality || 'normal') === selectedQuality),
    [allPlatformServices, selectedQuality],
  );

  useEffect(() => {
    if (platformServices.length === 0) {
      setSelectedServiceId('');
      return;
    }
    const stillValid = platformServices.some((s) => s.id === selectedServiceId);
    if (!stillValid) {
      const first = platformServices[0];
      setSelectedServiceId(first.id);
      setQuantityInput(String(Math.max(first.minQuantity, Math.min(1000, first.maxQuantity))));
    }
  }, [platformServices, selectedServiceId]);

  const selectedService = useMemo(
    () => platformServices.find((s) => s.id === selectedServiceId) || null,
    [platformServices, selectedServiceId],
  );

  const quantityNum = Number(quantityInput);
  const validQuantity =
    selectedService !== null &&
    Number.isInteger(quantityNum) &&
    quantityNum >= selectedService.minQuantity &&
    quantityNum <= selectedService.maxQuantity;

  const estimatedTotal = useMemo(() => {
    if (!selectedService || !Number.isFinite(quantityNum) || quantityNum <= 0) return 0;
    return Math.round(((quantityNum / 1000) * selectedService.ratePer1000 + Number.EPSILON) * 100) / 100;
  }, [selectedService, quantityNum]);

  const shortfall = Math.max(0, Math.round((estimatedTotal - walletBalance + Number.EPSILON) * 100) / 100);

  function handleSelectService(service: ServiceItem) {
    setSelectedServiceId(service.id);
    setQuantityInput(String(Math.max(service.minQuantity, Math.min(1000, service.maxQuantity))));
    setErrorMsg(null);
    setSuccessOrder(null);
    if (window.innerWidth < 1024) {
      setTimeout(() => {
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessOrder(null);

    if (!selectedService) {
      setErrorMsg('Select a service to continue.');
      return;
    }

    const trimmedLink = targetLink.trim();
    if (!trimmedLink.startsWith('http://') && !trimmedLink.startsWith('https://')) {
      setErrorMsg('Enter a full link starting with https:// or http://.');
      return;
    }

    if (!validQuantity) {
      setErrorMsg(
        `Enter a whole quantity between ${selectedService.minQuantity.toLocaleString('en-IN')} and ${selectedService.maxQuantity.toLocaleString('en-IN')}.`,
      );
      return;
    }

    if (shortfall > 0) {
      setErrorMsg(`Wallet balance is short by ${formatINR(shortfall)}. Add money first.`);
      return;
    }

    setSubmitting(true);
    try {
      await onPlaceOrder({
        serviceId: selectedService.id,
        targetLink: trimmedLink,
        quantity: quantityNum,
      });
      setSuccessOrder({
        id: `${selectedService.platform.toUpperCase()}`,
        serviceName: selectedService.name,
        quality: selectedService.quality || 'normal',
        total: estimatedTotal,
      });
      setTargetLink('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to place order right now.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Coin Wallet Banner */}
      {onWatchAd && (
        <section
          aria-label="Coin Wallet & Earn Free Coins"
          className="rounded-3xl border border-amber-400/45 bg-gradient-to-r from-[#1f1640] via-[#17183c] to-[#2b1a3d] p-4 sm:p-5 shadow-[0_18px_42px_-20px_rgba(234,179,8,0.35)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-12 w-12 rounded-2xl bg-amber-500/20 border border-amber-400/45 flex items-center justify-center text-amber-300 shrink-0">
              <Coins className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  Coin Wallet
                </p>
                {onOpenCoinWallet && (
                  <button
                    type="button"
                    onClick={onOpenCoinWallet}
                    className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                  >
                    View Ledger
                  </button>
                )}
              </div>
              <p className="font-display text-2xl sm:text-3xl font-bold text-amber-300 tabular-nums leading-tight">
                {coinBalance.toLocaleString('en-IN')} Coins
              </p>
              <p className="text-xs text-slate-300/85 mt-0.5">
                {!effectiveAdsEnabled
                  ? 'Ads paused by admin right now.'
                  : adsRemainingToday <= 0
                    ? 'Daily ad limit reached. Come back tomorrow!'
                    : `${adsRemainingToday} ads left today · +${coinsPerAd} coins · Network: ${activeAdMeta.label}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onWatchAd}
            disabled={!effectiveAdsEnabled || adsRemainingToday <= 0 || adCooldownSeconds > 0}
            className="gold-button min-h-[48px] px-5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
          >
            <PlayCircle className="w-4 h-4 shrink-0" />
            <span>
              {adCooldownSeconds > 0
                ? `Wait ${adCooldownSeconds}s...`
                : !effectiveAdsEnabled
                  ? 'Ads Paused'
                  : adsRemainingToday <= 0
                    ? 'Limit Reached'
                    : `Watch Ad (${activeAdMeta.label}) +${coinsPerAd}`}
            </span>
          </button>
        </section>
      )}

      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-violet-300/20 shadow-[0_24px_56px_-22px_rgba(3,5,18,0.92)]">
        <img
          src={HERO_BACKDROP_SRC}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-85"
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#070917]/92 via-[#120d2e]/78 to-[#1c103b]/72"
          aria-hidden="true"
        />
        <div className="relative p-5 sm:p-8 flex flex-col md:flex-row md:items-end md:justify-between gap-5">
          <div className="max-w-xl space-y-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-amber-300/95">
              <span>
                {displayName ? displayName : 'Guest Account'} ·{' '}
                <span className="font-mono tabular-nums">{guestId}</span>
              </span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <button
                type="button"
                onClick={onOpenProfile}
                className="text-violet-200 hover:text-white underline underline-offset-2 cursor-pointer whitespace-nowrap"
              >
                Profile
              </button>
            </div>
            <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
              Launch social campaigns in seconds
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Pick Instagram, Facebook, or YouTube below. Every deposit and order is verified manually for your safety.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="min-h-[48px] px-4 rounded-2xl border border-violet-300/25 bg-[#0f132e]/80 text-sm font-medium text-slate-100 hover:bg-[#1a1f47]/90 active:scale-[0.99] transition flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh Rates
            </button>
            <button
              type="button"
              onClick={() => onOpenAddMoney()}
              className="gold-button min-h-[48px] px-5 rounded-2xl text-sm font-bold transition flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              Add Money
            </button>
          </div>
        </div>
      </section>

      {/* Live Offers Banner (managed permanently in Supabase app_settings & offers) */}
      {activeOffers.length > 0 && (
        <section aria-label="Special offers" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {activeOffers.map((offer) => (
            <div
              key={offer.id}
              className="rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-purple-600/14 to-[#121636]/90 p-4 flex items-start gap-3"
            >
              <span className="h-9 w-9 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display font-semibold text-sm text-white">
                    {offer.title}
                  </p>
                  {offer.badge && (
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                      · {offer.badge}
                    </span>
                  )}
                </div>
                {offer.description && (
                  <p className="text-xs text-slate-300 leading-relaxed">{offer.description}</p>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Platform Category Selector */}
      <section aria-label="Service categories" className="grid grid-cols-3 gap-3 sm:gap-4">
        {PLATFORMS.map((platform) => {
          const meta = PLATFORM_META[platform];
          const isActive = selectedPlatform === platform;
          const count = effectiveServices.filter((s) => s.platform === platform && s.active).length;

          return (
            <button
              key={platform}
              type="button"
              onClick={() => {
                setSelectedPlatform(platform);
                setErrorMsg(null);
                setSuccessOrder(null);
              }}
              className={`min-h-[76px] sm:min-h-[84px] p-3 sm:p-4 rounded-2xl border text-left transition duration-150 cursor-pointer flex flex-col justify-between ${
                isActive
                  ? meta.activeClass
                  : 'glossy-card-soft text-slate-300 hover:border-violet-300/30 hover:text-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <PlatformGlyph
                  platform={platform}
                  className={`w-5 h-5 sm:w-6 sm:h-6 shrink-0 ${isActive ? 'text-amber-300' : meta.accentClass}`}
                />
                <span className="text-[11px] font-mono tabular-nums text-slate-300/85 hidden sm:inline">
                  {count} services
                </span>
              </div>
              <div>
                <p className="font-display font-semibold text-sm sm:text-base leading-tight whitespace-nowrap truncate">
                  {meta.label}
                </p>
                <p className="text-[11px] text-slate-300/80 truncate hidden sm:block mt-0.5">
                  {meta.tagline}
                </p>
              </div>
            </button>
          );
        })}
      </section>

      {/* Quality Tier Selector (Basic / Silver · Pro / Gold · Premium / VIP) */}
      <section aria-label="Service quality tiers" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Select Quality Tier
          </span>
          <span className="text-xs text-slate-300 inline-flex items-center gap-1.5">
            <QualityTierIcon quality={selectedQuality} className="w-3.5 h-3.5" />
            <span>
              {PLATFORM_META[selectedPlatform].label} · {QUALITY_META[selectedQuality].label}
            </span>
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {SERVICE_QUALITIES.map((quality) => {
            const qMeta = QUALITY_META[quality];
            const isSelected = selectedQuality === quality;
            const tierServices = allPlatformServices.filter((s) => (s.quality || 'normal') === quality);
            const lowestRate =
              tierServices.length > 0
                ? Math.min(...tierServices.map((s) => s.ratePer1000))
                : null;

            return (
              <button
                key={quality}
                type="button"
                onClick={() => {
                  setSelectedQuality(quality);
                  setErrorMsg(null);
                  setSuccessOrder(null);
                }}
                aria-pressed={isSelected}
                className={`min-h-[74px] p-2.5 sm:p-3.5 rounded-2xl border text-left transition duration-150 cursor-pointer flex flex-col justify-between ${
                  isSelected
                    ? qMeta.activeClass
                    : `${qMeta.cardClass} text-slate-200 hover:text-white`
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <QualityTierIcon quality={quality} className="w-4 h-4" />
                    <span className="font-display font-semibold text-xs sm:text-sm leading-tight truncate">
                      <span className="sm:hidden">{qMeta.shortLabel}</span>
                      <span className="hidden sm:inline">{qMeta.label}</span>
                    </span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-300/80 hidden sm:inline">
                    {tierServices.length}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 mt-1.5">
                  <span className="text-[11px] text-slate-300/85 truncate hidden sm:inline">
                    {qMeta.hint}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-amber-300/95 whitespace-nowrap">
                    {lowestRate !== null ? `From ${formatINR(lowestRate)}` : '0 active'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Split: Services Grid + Order Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Service Cards */}
        <section
          className="lg:col-span-7 space-y-3"
          aria-label={`${PLATFORM_META[selectedPlatform].label} ${QUALITY_META[selectedQuality].label} services`}
        >
          <div className="flex items-baseline justify-between gap-3 px-1">
            <h2 className="text-lg sm:text-xl font-semibold text-white">
              {PLATFORM_META[selectedPlatform].label} · {QUALITY_META[selectedQuality].label}
            </h2>
            <span className="text-xs text-slate-400">
              Rates shown per 1,000 units
            </span>
          </div>

          {platformServices.length === 0 ? (
            <div className="glossy-card rounded-3xl p-8 text-center">
              <p className="text-base font-medium text-white">
                No active {QUALITY_META[selectedQuality].label} services in {PLATFORM_META[selectedPlatform].label}
              </p>
              <p className="text-sm text-slate-400 mt-1">
                Try another quality tier above, or an admin can enable {QUALITY_META[selectedQuality].label} services in the Admin Panel.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {platformServices.map((service) => {
                const isSelected = service.id === selectedServiceId;
                const q = service.quality || 'normal';
                const qMeta = QUALITY_META[q];
                return (
                  <button
                    key={service.id}
                    type="button"
                    onClick={() => handleSelectService(service)}
                    className={`w-full text-left p-4 sm:p-5 rounded-2xl border transition duration-150 cursor-pointer flex items-center justify-between gap-4 ${
                      isSelected
                        ? qMeta.activeClass
                        : qMeta.cardClass
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display font-semibold text-base text-white truncate">
                          {service.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${qMeta.badgeClass}`}
                        >
                          <QualityTierIcon quality={q} className="w-3 h-3" />
                          <span>{qMeta.label}</span>
                        </span>
                      </div>
                      <p className="text-sm text-slate-300/90 line-clamp-2">
                        {service.description}
                      </p>
                      <p className="text-xs text-slate-400 tabular-nums">
                        Min {service.minQuantity.toLocaleString('en-IN')} · Max{' '}
                        {service.maxQuantity.toLocaleString('en-IN')} · {service.deliveryNote}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-display text-lg font-bold text-amber-300 tabular-nums whitespace-nowrap">
                        {formatINR(service.ratePer1000)}
                      </p>
                      <p className="text-[11px] text-slate-400 whitespace-nowrap">per 1,000</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Order Placement Card */}
        <section ref={formRef} className="lg:col-span-5 lg:sticky lg:top-24 scroll-mt-24">
          <div className="glossy-card rounded-3xl p-5 sm:p-6 space-y-5">
            <div>
              <h2 className="text-xl font-semibold text-white">Create Order</h2>
              <p className="text-sm text-slate-400 mt-0.5">
                {selectedService
                  ? `${selectedService.name} (${QUALITY_META[selectedService.quality || 'normal'].label}) · ${formatINR(selectedService.ratePer1000)} per 1,000`
                  : 'Choose a service to start your order.'}
              </p>
            </div>

            {successOrder && (
              <div
                role="status"
                className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-4 flex items-start gap-3"
              >
                <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
                <div className="text-sm text-emerald-100">
                  <p className="font-semibold">Order submitted for review</p>
                  <p className="text-emerald-200/85 mt-0.5">
                    {successOrder.serviceName} ({QUALITY_META[successOrder.quality].label}) · {formatINR(successOrder.total)} is now queued as Pending in My Orders.
                  </p>
                </div>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-400/40 bg-rose-500/12 p-3.5 text-sm text-rose-200"
              >
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="order-link" className="block text-sm font-medium text-slate-200 mb-1.5">
                  Profile, post, or video link
                </label>
                <input
                  id="order-link"
                  type="url"
                  required
                  value={targetLink}
                  onChange={(e) => setTargetLink(e.target.value)}
                  placeholder={
                    selectedPlatform === 'instagram'
                      ? 'https://instagram.com/yourhandle'
                      : selectedPlatform === 'facebook'
                        ? 'https://facebook.com/yourpage'
                        : 'https://youtube.com/watch?v=...'
                  }
                  className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-sm transition"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="order-qty" className="text-sm font-medium text-slate-200">
                    Quantity
                  </label>
                  {selectedService && (
                    <span className="text-xs text-slate-400 tabular-nums">
                      {selectedService.minQuantity.toLocaleString('en-IN')} –{' '}
                      {selectedService.maxQuantity.toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
                <input
                  id="order-qty"
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={selectedService?.minQuantity ?? 1}
                  max={selectedService?.maxQuantity ?? 1000000}
                  required
                  value={quantityInput}
                  onChange={(e) => setQuantityInput(e.target.value)}
                  className="input-dark w-full min-h-[48px] px-4 rounded-2xl text-base font-mono tabular-nums transition"
                />

                {selectedService && (
                  <div className="grid grid-cols-4 gap-2 mt-2.5">
                    {[
                      selectedService.minQuantity,
                      Math.max(selectedService.minQuantity, 500),
                      Math.max(selectedService.minQuantity, 1000),
                      Math.max(selectedService.minQuantity, Math.min(5000, selectedService.maxQuantity)),
                    ]
                      .filter((v, idx, arr) => v <= selectedService.maxQuantity && arr.indexOf(v) === idx)
                      .map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setQuantityInput(String(preset))}
                          className={`min-h-[40px] rounded-xl border text-xs font-mono tabular-nums transition cursor-pointer ${
                            quantityNum === preset
                              ? 'border-amber-400/60 bg-amber-500/18 text-amber-200'
                              : 'border-violet-300/18 bg-[#0b0e24]/60 text-slate-300 hover:border-violet-300/35'
                          }`}
                        >
                          {preset.toLocaleString('en-IN')}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-violet-300/14 space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-400">Wallet available</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {formatINR(walletBalance)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-200">Total charge</span>
                  <span className="font-display text-2xl font-bold text-amber-300 tabular-nums">
                    {formatINR(estimatedTotal)}
                  </span>
                </div>
              </div>

              {shortfall > 0 && estimatedTotal > 0 ? (
                <button
                  type="button"
                  onClick={() => onOpenAddMoney(Math.max(1, Math.ceil(shortfall)))}
                  className="gold-button w-full min-h-[52px] px-5 rounded-2xl text-base font-bold transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <PlusCircle className="w-5 h-5" />
                  Add {formatINR(Math.max(1, Math.ceil(shortfall)))} to Wallet
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={submitting || !selectedService}
                  className="gold-button w-full min-h-[52px] px-5 rounded-2xl text-base font-bold transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {submitting ? 'Submitting Order...' : 'Place Order'}
                  {!submitting && <ArrowRight className="w-5 h-5" />}
                </button>
              )}

              <p className="text-xs text-slate-400 flex items-start gap-2 leading-relaxed">
                <Info className="w-4 h-4 shrink-0 text-violet-300 mt-0.5" />
                <span>
                  Orders start as Pending and are fulfilled manually by our team. No automatic delivery is simulated.
                </span>
              </p>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
