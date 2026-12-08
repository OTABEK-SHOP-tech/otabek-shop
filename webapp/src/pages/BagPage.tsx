import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Camera, Check, ChevronDown, Coins, Copy, CreditCard, Minus, Plus, Send, ShoppingBag, Ticket, Trash2, Truck } from 'lucide-react';
import type { CartSummary, CouponValidation, Order, ReferralCoupon, ReferralStats, ShopSettings, UserCashback } from '../types';
import type { Language, Translations } from '../i18n';
import { calculateCargo, formatPrice, getMediaUrl } from '../utils/format';
import { cargoStages, commerceCopy, getCargoOptions, getCartWeight } from '../utils/commerce';
import { copyTextToClipboard, getTelegramWebApp, haptic, openTelegramLink, playBoutiqueSound } from '../utils/telegram';
import { EmptyState } from '../components/EmptyState';

interface BagPageProps {
  cart: CartSummary | null;
  settings: ShopSettings;
  onUpdateQty: (itemId: number, newQty: number) => Promise<void>;
  onRemoveItem: (itemId: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onOrderSuccess: (order: Order) => void;
  onContinueShopping: () => void;
  t: Translations;
  initData: string;
  language?: Language;
}

const shopBotUrl = 'https://t.me/moonlight_chinese_bot';

function useCheckoutData<T>(path: string, initData: string): T | null {
  const [result, setResult] = useState<T | null>(null);

  useEffect(() => {
    setResult(null);
    if (!initData) return;

    const abort = new AbortController();
    fetch(path, { headers: { 'X-Telegram-Init-Data': initData }, signal: abort.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: T | null) => { if (!abort.signal.aborted) setResult(data); })
      .catch(() => {});
    return () => abort.abort();
  }, [path, initData]);

  return result;
}

function paymentContactUrl(contact: string): string {
  const address = contact.replace(/^@/, '');
  return 'https://t.me/' + (/^\+?\d+$/.test(address) ? '+' + address.replace(/^\+/, '') : address);
}

function OrderReceipt({
  order, settings, language, t, onContinueShopping,
}: {
  order: Order;
  settings: ShopSettings;
  language: Language;
  t: Translations;
  onContinueShopping: () => void;
}) {
  const labels = commerceCopy(language);
  const [copied, setCopied] = useState<'card' | 'summary' | null>(null);
  const [copyError, setCopyError] = useState('');

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(null), 2000);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const copy = async (type: 'card' | 'summary', text: string) => {
    const success = await copyTextToClipboard(text);
    setCopyError(success ? '' : labels.copyError);
    if (success) {
      setCopied(type);
      haptic.notification('success');
    }
  };

  const [paymentNumber = '', bankDetails] = (settings.payment_card || '').split(/\s*\(/);
  const paymentOwner = bankDetails?.replace(/\)\s*$/, '');
  const stageIndex = cargoStages.findIndex((stage) => stage.key === order.cargo_stage);
  const trackingStatus = cargoStages[stageIndex]?.[language] || order.formatted_cargo_stage;
  const currency = formatPrice(order.total);
  const summary = [
    t.shopName + ' #' + order.id,
    order.customer_name,
    ...order.items_snapshot.map((item) => [
      item.title, item.size, item.color, item.qty + ' × ' + formatPrice(item.price),
    ].filter(Boolean).join(' · ')),
    labels.payNow + ' · ' + currency,
    order.discount_amount ? labels.coupon + ' −' + formatPrice(order.discount_amount) : '',
    order.cashback_used ? labels.cashback + ' −' + formatPrice(order.cashback_used) : '',
    labels.shipping,
    trackingStatus ? labels.tracking + ' · ' + trackingStatus : '',
  ].filter(Boolean).join('\n');

  return (
    <div className="mx-auto max-w-2xl px-4 pt-5 pb-[calc(var(--shop-nav-height,4rem)+1.5rem)]">
      <header>
        <p className="text-sm font-bold text-shop-rose dark:text-sakura-pink">#{order.id}</p>
        <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-shop-ink dark:text-white">{t.orderSuccessTitle}</h2>
      </header>

      <section className="mt-5 rounded-2xl border border-shop-line bg-white p-4 text-shop-ink dark:border-white/10 dark:bg-sakura-darkcard dark:text-white">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-extrabold"><CreditCard className="size-4 text-shop-rose dark:text-sakura-pink" /> {labels.payNow}</h3>
          <strong className="text-right text-lg font-black tabular-nums text-shop-rose dark:text-sakura-pink">{currency}</strong>
        </div>
        <p className="mt-1 text-sm opacity-80">{labels.shipping}</p>
        {paymentNumber ? (
          <div className="mt-4 border-t border-shop-line pt-3 dark:border-white/10">
            <p className="text-sm font-bold">{labels.card}</p>
            <button
              type="button"
              onClick={() => void copy('card', paymentNumber.trim())}
              className="mt-1 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-shop-paper px-3 font-bold tabular-nums dark:bg-sakura-darkcardsoft"
            >
              <span className="break-all">{paymentNumber}</span>
              {copied === 'card' ? <Check className="size-4 shrink-0" aria-label={t.copied} /> : <Copy className="size-4 shrink-0" aria-label={t.copySummary} />}
            </button>
            {paymentOwner && <p className="mt-1 text-sm opacity-80">{paymentOwner}</p>}
          </div>
        ) : <p className="mt-3 text-sm opacity-80">{labels.cardUnavailable}</p>}

        <div className="mt-4 border-t border-shop-line pt-3 dark:border-white/10">
          <p className="text-sm font-bold">{labels.receiptPending}</p>
          <p className="mt-1 text-sm opacity-85">{labels.receiptHelp}</p>
          <button
            type="button"
            onClick={() => {
              const tg = getTelegramWebApp();
              haptic.selection();
              if (tg?.initData && tg?.close) tg.close();
              else openTelegramLink(shopBotUrl);
            }}
            className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-shop-rose px-3 text-sm font-bold text-white"
          >
            <Camera className="size-5" /> {labels.receipt}
          </button>
        </div>
        {copyError && <p role="alert" className="mt-2 text-sm text-rose-700 dark:text-rose-300">{copyError}</p>}
      </section>

      {trackingStatus && (
        <details className="group mt-4 rounded-2xl border border-shop-line px-4 text-sm dark:border-white/10">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 font-bold">
            <span className="flex items-center gap-2"><Truck className="size-4 shrink-0 text-shop-rose dark:text-sakura-pink" /> {labels.tracking}</span>
            <span className="flex items-center gap-1 text-right text-xs opacity-80">{trackingStatus}<ChevronDown className="size-4 shrink-0 group-open:rotate-180" /></span>
          </summary>
          <ol className="space-y-2 border-t border-shop-line py-3 dark:border-white/10">
            {cargoStages.map((stage, index) => (
              <li key={stage.key} aria-current={index === stageIndex ? 'step' : undefined} className={['flex items-center gap-2', index === stageIndex ? 'font-extrabold' : 'opacity-70'].join(' ')}>
                <span aria-hidden="true" className={['grid size-5 place-items-center rounded-full text-xs', index <= stageIndex ? 'bg-shop-rose text-white' : 'bg-sakura-blush dark:bg-sakura-darkcardsoft'].join(' ')}>{index + 1}</span>
                {stage[language]}
              </li>
            ))}
          </ol>
        </details>
      )}

      <details className="mt-4 rounded-2xl border border-shop-line px-4 dark:border-white/10">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-sm font-bold">
          {labels.orderDetails} <ChevronDown className="size-4" />
        </summary>
        <div className="space-y-3 pb-4 text-sm">
          <pre className="whitespace-pre-wrap break-words font-sans leading-relaxed">{summary}</pre>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void copy('summary', summary)} className="flex min-h-11 items-center gap-2 rounded-xl border border-shop-line px-3 font-bold dark:border-white/15">
              {copied === 'summary' ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied === 'summary' ? t.copied : t.copySummary}
            </button>
            <button type="button" onClick={() => openTelegramLink(paymentContactUrl(settings.contact_username || 'MOONLIGHT_ADMINNN') + '?text=' + encodeURIComponent(summary))} className="flex min-h-11 items-center gap-2 rounded-xl border border-shop-line px-3 font-bold dark:border-white/15">
              <Send className="size-4 text-shop-rose dark:text-sakura-pink" /> {labels.ask}
            </button>
          </div>
        </div>
      </details>

      <button type="button" onClick={onContinueShopping} className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-shop-rose dark:text-sakura-pink">
        {t.continueShopping} <ArrowRight className="size-4" />
      </button>
    </div>
  );
}

export const BagPage: React.FC<BagPageProps> = ({
  cart, settings, onUpdateQty, onRemoveItem, onClearCart, onOrderSuccess, onContinueShopping, t, initData, language = 'uz',
}) => {
  const labels = commerceCopy(language);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitting = useRef(false);
  const [isUpdatingCart, setIsUpdatingCart] = useState(false);
  const updatingCart = useRef(false);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [orderError, setOrderError] = useState('');
  const [useCashback, setUseCashback] = useState(false);
  const [selectedCoupon, setSelectedCoupon] = useState<ReferralCoupon | null>(null);
  const [manualCouponCode, setManualCouponCode] = useState(() => new URLSearchParams(window.location.search).get('promo')?.trim().toUpperCase() || '');
  const [discountsOpen, setDiscountsOpen] = useState(Boolean(manualCouponCode));
  const [validatedCoupon, setValidatedCoupon] = useState<CouponValidation | null>(null);
  const [couponQuoteSubtotal, setCouponQuoteSubtotal] = useState<number | null>(null);
  const [isValidatingCoupon, setIsValidatingCoupon] = useState(false);
  const couponRequest = useRef<AbortController | null>(null);
  const [couponError, setCouponError] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const checkoutRef = useRef<() => void>(() => {});

  useEffect(() => () => couponRequest.current?.abort(), []);

  const cashback = useCheckoutData<UserCashback>('/api/orders/me/cashback', initData);
  const referralStats = useCheckoutData<ReferralStats>('/api/referrals/me', initData);
  const availableCoupons = (referralStats?.available_coupons || []).filter((coupon) => coupon.is_valid && !coupon.is_used);
  const items = cart?.items || [];
  const hasItems = items.length > 0;
  const highestPriceItem = items.reduce<(typeof items)[number] | undefined>((highest, item) =>
    !highest || item.product_price >= highest.product_price ? item : highest, undefined);
  const targetProduct = items.find((item) => item.product_id === selectedProductId) || highestPriceItem;
  const uniqueProducts = [...new Map(items.map((item) => [item.product_id, item])).values()];
  const rawSubtotal = cart?.subtotal || 0;
  const currentQuote = validatedCoupon && targetProduct
    && validatedCoupon.product_id === targetProduct.product_id
    && (validatedCoupon.unit_price === undefined || validatedCoupon.unit_price === targetProduct.product_price)
    && couponQuoteSubtotal === rawSubtotal ? validatedCoupon : null;
  const activeCouponCode = selectedCoupon?.code || currentQuote?.code;
  const couponDiscount = selectedCoupon && targetProduct
    ? Math.floor(targetProduct.product_price * (selectedCoupon.discount_percent / 100))
    : currentQuote?.discount_amount ?? 0;
  const subtotalAfterCoupon = Math.max(0, rawSubtotal - couponDiscount);
  const maxAllowedCashback = Math.min(
    cashback?.cashback_balance || 0,
    Math.floor(subtotalAfterCoupon * ((cashback?.max_order_cashback_percent ?? 20) / 100)),
  );
  const cashbackDiscount = useCashback ? maxAllowedCashback : 0;
  const payable = Math.max(0, subtotalAfterCoupon - cashbackDiscount);
  const cartWeight = getCartWeight(items);
  const awaitingCoupon = Boolean(manualCouponCode.trim() && !activeCouponCode);

  const tg = getTelegramWebApp();
  const nativeCheckout = tg?.initData && tg?.platform !== 'unknown' ? tg.MainButton : null;

  useEffect(() => {
    if (!nativeCheckout || !hasItems || completedOrder) return;
    const click = () => checkoutRef.current();
    nativeCheckout.onClick(click);
    nativeCheckout.show();
    return () => {
      nativeCheckout.offClick(click);
      nativeCheckout.hideProgress();
      nativeCheckout.hide();
    };
  }, [nativeCheckout, hasItems, completedOrder]);

  useEffect(() => {
    if (!nativeCheckout || !hasItems || completedOrder) return;
    nativeCheckout.setText(labels.checkout + ' · ' + formatPrice(payable));
    if (isSubmitting) {
      nativeCheckout.showProgress();
      nativeCheckout.disable();
    } else {
      nativeCheckout.hideProgress();
      if (awaitingCoupon || isValidatingCoupon || isUpdatingCart) nativeCheckout.disable();
      else nativeCheckout.enable();
    }
  }, [nativeCheckout, hasItems, completedOrder, labels.checkout, payable, isSubmitting, awaitingCoupon, isValidatingCoupon, isUpdatingCart]);

  const clearCoupon = () => {
    setSelectedCoupon(null);
    setValidatedCoupon(null);
    setCouponQuoteSubtotal(null);
    setManualCouponCode('');
    setCouponError('');
  };

  const validateCoupon = async (productId = targetProduct?.product_id) => {
    const code = manualCouponCode.trim();
    if (!code || !productId || updatingCart.current || couponRequest.current) return;
    if (!initData) { setCouponError(labels.openTelegram); return; }
    const abort = new AbortController();
    couponRequest.current = abort;
    setCouponError('');
    setIsValidatingCoupon(true);

    try {
      const response = await fetch('/api/referrals/validate-coupon', {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData },
        body: JSON.stringify({ code, product_id: productId }),
      });
      const validation = await response.json();
      if (!response.ok || !validation.valid) {
        const message = validation.detail || validation.message;
        setCouponError(typeof message === 'string' ? message : labels.couponError);
      } else {
        setValidatedCoupon({ ...validation, code: validation.code || code });
        setCouponQuoteSubtotal(rawSubtotal);
        haptic.notification('success');
      }
    } catch {
      if (!abort.signal.aborted) setCouponError(labels.couponError);
    } finally {
      if (!abort.signal.aborted) setIsValidatingCoupon(false);
      couponRequest.current = null;
    }
  };

  const updateCart = async (change: () => Promise<void>) => {
    if (submitting.current || updatingCart.current || couponRequest.current) return;
    updatingCart.current = true;
    setIsUpdatingCart(true);
    haptic.selection();
    try {
      await change();
    } finally {
      updatingCart.current = false;
      setIsUpdatingCart(false);
    }
  };

  const checkout = async () => {
    if (!hasItems || submitting.current || updatingCart.current || awaitingCoupon || couponRequest.current) return;
    if (!initData) { openTelegramLink(shopBotUrl); return; }

    submitting.current = true;
    setIsSubmitting(true);
    setOrderError('');
    haptic.impact('medium');
    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData },
        body: JSON.stringify({
          use_cashback: cashbackDiscount,
          coupon_code: activeCouponCode,
          coupon_product_id: activeCouponCode ? targetProduct?.product_id : undefined,
        }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(typeof error?.detail === 'string' ? error.detail : labels.orderError);
      }
      const order: Order = await response.json();
      setCompletedOrder(order);
      playBoutiqueSound('success');
      haptic.notification('success');
      onOrderSuccess(order);
    } catch (error) {
      haptic.notification('error');
      setOrderError(error instanceof Error ? error.message : labels.orderError);
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };
  checkoutRef.current = () => void checkout();

  if (completedOrder) {
    return <OrderReceipt order={completedOrder} settings={settings} language={language} t={t} onContinueShopping={onContinueShopping} />;
  }

  if (!hasItems) {
    return (
      <div className="mx-auto max-w-2xl p-4 pb-28">
        <EmptyState title={t.emptyBag} subtitle={t.emptyBagSubtitle} actionButton={{ text: t.continueShopping, onClick: onContinueShopping }} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 pt-4 pb-[calc(var(--shop-nav-height,4rem)+10rem)] text-shop-ink dark:text-sakura-blush">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-2xl font-extrabold tracking-tight dark:text-white">{t.bag} <span className="text-base opacity-65">({cart?.total_items ?? 0})</span></h2>
        <button type="button" onClick={() => void updateCart(onClearCart)} disabled={isSubmitting || isUpdatingCart || isValidatingCoupon} className="min-h-11 rounded-lg px-2 text-right text-sm font-bold text-shop-rose dark:text-sakura-pink">{labels.clear}</button>
      </header>

      <ul className="divide-y divide-shop-line overflow-hidden rounded-2xl border border-shop-line bg-white dark:divide-white/10 dark:border-white/10 dark:bg-sakura-darkcard">
        {items.map((item) => (
          <li key={item.id} className="grid grid-cols-[3.75rem_minmax(0,1fr)_auto] items-center gap-2.5 p-3 sm:gap-4">
            <img src={getMediaUrl(item.product_photo)} alt="" className="aspect-[4/5] w-full self-start rounded-lg bg-shop-paper object-cover dark:bg-sakura-darkcardsoft" />
            <div className="min-w-0">
              <h3 className="break-words text-sm font-extrabold leading-snug dark:text-white">{item.product_title}</h3>
              {(item.size || item.color) && <p className="mt-1 break-words text-xs opacity-75">{[item.size, item.color].filter(Boolean).join(' · ')}</p>}
              <p className="mt-1 break-words text-sm font-black tabular-nums text-shop-rose dark:text-sakura-pink">{formatPrice(item.item_total)}</p>
            </div>
            <div className="flex shrink-0 items-center rounded-xl border border-shop-line dark:border-white/15">
              <button
                type="button"
                aria-label={item.qty <= 1 ? labels.remove : labels.removeOne}
                disabled={isSubmitting || isUpdatingCart || isValidatingCoupon}
                onClick={() => void updateCart(() => item.qty <= 1 ? onRemoveItem(item.id) : onUpdateQty(item.id, item.qty - 1))}
                className="grid h-11 w-9 place-items-center rounded-l-xl hover:bg-shop-paper dark:hover:bg-sakura-darkcardsoft sm:size-11"
              >
                {item.qty <= 1 ? <Trash2 className="size-4 text-shop-rose dark:text-sakura-pink" /> : <Minus className="size-4" />}
              </button>
              <span className="min-w-4 text-center text-sm font-bold tabular-nums">{item.qty}</span>
              <button
                type="button"
                aria-label={labels.addOne}
                disabled={isSubmitting || isUpdatingCart || isValidatingCoupon}
                onClick={() => void updateCart(() => onUpdateQty(item.id, item.qty + 1))}
                className="grid h-11 w-9 place-items-center rounded-r-xl hover:bg-shop-paper dark:hover:bg-sakura-darkcardsoft sm:size-11"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </li>
        ))}
      </ul>

      <details
        open={discountsOpen}
        onToggle={(event) => setDiscountsOpen(event.currentTarget.open)}
        className="group mt-4 rounded-2xl border border-shop-line bg-white px-3.5 dark:border-white/10 dark:bg-sakura-darkcard"
      >
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 text-sm font-extrabold">
          <span className="flex items-center gap-2"><Ticket className="size-4 text-shop-rose dark:text-sakura-pink" />{labels.discounts}</span>
          <span className="flex items-center gap-2 text-xs text-shop-rose dark:text-sakura-pink">
            {couponDiscount + cashbackDiscount > 0 && '−' + formatPrice(couponDiscount + cashbackDiscount)}
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <div className="space-y-3 border-t border-shop-line py-3 text-sm dark:border-white/10">
          {availableCoupons.length > 0 && (
            <div className="flex flex-wrap gap-2" aria-label={labels.coupon}>
              {availableCoupons.map((coupon) => (
                <button
                  type="button"
                  key={coupon.id}
                  disabled={isValidatingCoupon || isSubmitting}
                  aria-pressed={selectedCoupon?.id === coupon.id}
                  onClick={() => {
                    if (selectedCoupon?.id === coupon.id) { clearCoupon(); return; }
                    setSelectedCoupon(coupon);
                    setValidatedCoupon(null);
                    setManualCouponCode(coupon.code);
                    setCouponError('');
                    haptic.selection();
                  }}
                  className={[
                    'min-h-11 break-all rounded-xl border px-3 text-xs font-bold',
                    selectedCoupon?.id === coupon.id
                      ? 'border-shop-rose bg-shop-rose text-white'
                      : 'border-shop-line bg-shop-paper dark:border-white/15 dark:bg-sakura-darkcardsoft',
                  ].join(' ')}
                >
                  {coupon.code} · −{coupon.discount_percent}%
                </button>
              ))}
            </div>
          )}
          <div>
            <label htmlFor="coupon-code" className="font-bold">{labels.couponCode}</label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="coupon-code"
                value={manualCouponCode}
                onChange={(event) => {
                  setSelectedCoupon(null);
                  setValidatedCoupon(null);
                  setManualCouponCode(event.target.value.toUpperCase());
                  setCouponError('');
                }}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                disabled={isValidatingCoupon || isSubmitting}
                className="h-11 min-w-0 flex-1 rounded-xl border border-shop-line bg-shop-paper px-3 font-mono dark:border-white/15 dark:bg-sakura-darkcardsoft"
              />
              {activeCouponCode ? (
                <button type="button" disabled={isSubmitting} onClick={clearCoupon} className="min-h-11 rounded-xl border border-shop-line px-3 font-bold dark:border-white/15">{t.cancel}</button>
              ) : (
                <button type="button" onClick={() => void validateCoupon()} disabled={!manualCouponCode.trim() || isValidatingCoupon || isSubmitting || isUpdatingCart} className="min-h-11 rounded-xl bg-shop-rose px-3 font-bold text-white disabled:opacity-55">
                  {isValidatingCoupon ? '…' : labels.apply}
                </button>
              )}
            </div>
            {couponError && <p role="alert" className="mt-2 text-sm text-rose-700 dark:text-rose-300">{couponError}</p>}
          </div>

          {(selectedCoupon || validatedCoupon) && targetProduct && uniqueProducts.length > 1 && (
            <div>
              <label htmlFor="coupon-target" className="font-bold">{labels.couponTarget}</label>
              <select
                id="coupon-target"
                value={targetProduct.product_id}
                disabled={isSubmitting || isUpdatingCart || isValidatingCoupon}
                onChange={(event) => {
                  const productId = Number(event.target.value);
                  setSelectedProductId(productId);
                  if (!selectedCoupon) void validateCoupon(productId);
                }}
                className="mt-1.5 h-11 w-full rounded-xl border border-shop-line bg-shop-paper px-2 dark:border-white/15 dark:bg-sakura-darkcardsoft"
              >
                {uniqueProducts.map((item) => <option key={item.product_id} value={item.product_id}>{item.product_title}</option>)}
              </select>
            </div>
          )}
          {maxAllowedCashback > 0 && cashback && (
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl bg-shop-paper px-3 py-2 dark:bg-sakura-darkcardsoft">
              <span className="flex items-center gap-2">
                <Coins className="size-4 shrink-0 text-shop-rose dark:text-sakura-pink" />
                <span><b>{labels.useCashback}</b><span className="block text-xs opacity-80">{labels.cashbackBalance} · {formatPrice(cashback.cashback_balance)}</span></span>
              </span>
              <input type="checkbox" checked={useCashback} disabled={isSubmitting} onChange={(event) => { haptic.selection(); setUseCashback(event.target.checked); }} className="size-5 shrink-0 accent-shop-rose" />
            </label>
          )}
        </div>
      </details>

      <section className="mt-4 rounded-2xl border border-shop-line bg-white p-3.5 text-sm dark:border-white/10 dark:bg-sakura-darkcard">
        <dl className="space-y-2.5">
          <div className="flex justify-between gap-2">
            <dt>{labels.subtotal}</dt><dd className="font-bold tabular-nums">{formatPrice(rawSubtotal)}</dd>
          </div>
          {couponDiscount > 0 && <div className="flex justify-between gap-2"><dt>{labels.coupon}</dt><dd className="font-bold tabular-nums">−{formatPrice(couponDiscount)}</dd></div>}
          {cashbackDiscount > 0 && <div className="flex justify-between gap-2"><dt>{labels.cashback}</dt><dd className="font-bold tabular-nums">−{formatPrice(cashbackDiscount)}</dd></div>}
        </dl>
        <div className="mt-3 border-t border-shop-line pt-3 dark:border-white/10">
          <h3 className="flex items-center gap-2 font-extrabold"><Truck className="size-4 text-shop-rose dark:text-sakura-pink" /> {labels.shipping}</h3>
          {cartWeight ? (
            <div className="mt-2">
              <p className="mb-1 text-xs opacity-75">{labels.estimate} · {cartWeight} g</p>
              <dl className="space-y-1">
                {getCargoOptions(settings).map((option) => (
                  <div key={option.name} className="flex justify-between gap-2">
                    <dt>{option.name}</dt><dd className="font-bold tabular-nums">≈ {formatPrice(calculateCargo(cartWeight, option.rate))}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : (
            <p className="mt-1.5 text-xs opacity-85">{labels.unknownWeight}</p>
          )}
        </div>
      </section>

      <section className="fixed inset-x-0 bottom-[var(--shop-nav-height,4rem)] z-30 border-t border-shop-line bg-shop-paper/95 backdrop-blur dark:border-white/10 dark:bg-sakura-darkbg/95">
        <div className="mx-auto max-w-2xl px-4 py-2.5">
          {orderError && <p role="alert" className="mb-2 text-sm font-semibold text-rose-700 dark:text-rose-300">{orderError}</p>}
          {awaitingCoupon && !isValidatingCoupon && <p role="status" className="mb-2 text-xs font-semibold text-shop-rose dark:text-sakura-pink">{labels.couponPending}</p>}
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold opacity-80">{labels.payNow}</p>
              <strong className="block text-lg font-black tabular-nums text-shop-rose dark:text-sakura-pink" aria-live="polite">{formatPrice(payable)}</strong>
            </div>
            {!nativeCheckout && (
              <button
                type="button"
                onClick={() => void checkout()}
                disabled={isSubmitting || awaitingCoupon || isValidatingCoupon || isUpdatingCart}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-shop-rose px-3 py-2 text-center text-sm font-extrabold leading-tight text-white disabled:opacity-55"
              >
                <ShoppingBag className="size-[18px] shrink-0" /> {isSubmitting ? labels.submitting : initData ? labels.checkout : labels.telegram}
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
