import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Heart, Ruler, Send, Share2, ShoppingBag, Truck, X, ZoomIn } from 'lucide-react';
import type { Product, ShopSettings } from '../types';
import type { Language, Translations } from '../i18n';
import { triggerPetalBurst } from '../components/PetalBurst';
import { SakuraBranchTopRight } from '../components/SakuraBranches';
import { calculateCargo, formatPrice, getMediaUrl } from '../utils/format';
import { haptic, openTelegramLink, playBoutiqueSound, shareToStory } from '../utils/telegram';
import { commerceCopy, getCargoOptions, hasRegularApparelSizes, nearestApparelSize } from '../utils/commerce';

interface ProductDetailPageProps {
  product: Product;
  settings: ShopSettings;
  isWishlisted: boolean;
  onToggleWishlist: (productId: number) => void;
  onAddToCart: (product: Product, size?: string, color?: string) => Promise<boolean>;
  onBack: () => void;
  t: Translations;
  language?: Language;
  categoryName?: string;
  petalEffects?: boolean;
}

interface VariantPickerProps {
  label: string;
  variants: string[];
  selection?: string;
  onSelect: (value: string) => void;
}

function VariantPicker({ label, variants, selection, onSelect }: VariantPickerProps) {
  return (
    <div role="group" aria-label={label} className="mt-2 flex flex-wrap gap-2">
      {variants.map((variant) => (
        <button
          type="button"
          key={variant}
          aria-pressed={selection === variant}
          onClick={() => { haptic.selection(); onSelect(variant); }}
          className={[
            'min-h-11 min-w-11 rounded-2xl border px-3.5 text-sm font-bold transition duration-200 motion-safe:active:scale-95',
            selection === variant
              ? 'border-sakura-darkrose/20 bg-gradient-to-br from-[#ac2a5b] to-sakura-darkrose text-white shadow-sakura-sm'
              : 'border-sakura-pink/55 bg-sakura-cream text-shop-ink hover:border-shop-rose hover:bg-sakura-blush/55 dark:border-sakura-pink/25 dark:bg-sakura-darkcardsoft dark:text-white',
          ].join(' ')}
        >
          {variant}
        </button>
      ))}
    </div>
  );
}

function DetailDialog({
  title, closeLabel, onClose, children, photo = false,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: React.ReactNode;
  photo?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
      return () => dialog.close();
    }
    dialog.setAttribute('open', '');
    return () => dialog.removeAttribute('open');
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className={[
        'm-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-3xl border-0 p-0 text-shop-ink shadow-sakura-lg backdrop:bg-sakura-darkbg/80 motion-safe:animate-scale-in dark:text-white',
        photo ? 'max-w-3xl bg-sakura-darkbg' : 'max-w-sm bg-sakura-cream dark:bg-sakura-darkcard',
      ].join(' ')}
    >
      <div className="relative">
        <button
          type="button"
          aria-label={closeLabel}
          onClick={onClose}
          className="absolute right-2 top-2 z-10 grid size-11 place-items-center rounded-full bg-shop-paper/95 text-shop-ink shadow-sm dark:bg-sakura-darkcard dark:text-white"
        >
          <X className="size-5" />
        </button>
        {children}
      </div>
    </dialog>
  );
}

function calculateRecommendedSize(height: number, weight: number): string {
  if (height < 158 && weight < 48) return 'S';
  if (height < 165 && weight < 56) return 'M';
  if (height < 172 && weight < 65) return 'L';
  if (height < 178 && weight < 74) return 'XL';
  return '2XL';
}

export const ProductDetailPage: React.FC<ProductDetailPageProps> = ({
  product, settings, isWishlisted, onToggleWishlist, onAddToCart, onBack, t,
  language = 'uz', categoryName, petalEffects = false,
}) => {
  const labels = commerceCopy(language);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [selectedSize, setSelectedSize] = useState<string>();
  const [selectedColor, setSelectedColor] = useState<string>();
  const [dialog, setDialog] = useState<'photo' | 'fit' | null>(null);
  const [added, setAdded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [shareMessage, setShareMessage] = useState('');
  const [fitHeight, setFitHeight] = useState(165);
  const [fitWeight, setFitWeight] = useState(55);

  useEffect(() => {
    setActivePhotoIndex(0);
    setSelectedSize(undefined);
    setSelectedColor(undefined);
    setAdded(false);
    setAddError('');
    setShareMessage('');
    setDialog(null);
  }, [product.id]);

  useEffect(() => {
    if (!added) return;
    const timeout = window.setTimeout(() => setAdded(false), 2000);
    return () => window.clearTimeout(timeout);
  }, [added]);

  useEffect(() => {
    if (!shareMessage) return;
    const timeout = window.setTimeout(() => setShareMessage(''), 3500);
    return () => window.clearTimeout(timeout);
  }, [shareMessage]);

  const photos = product.photos?.length ? product.photos : ['placeholder'];
  const activeIndex = Math.min(activePhotoIndex, photos.length - 1);
  const photo = getMediaUrl(photos[activeIndex]);
  const isDishware = product.category === 'idish';
  const sizes = isDishware ? [] : [...new Set(product.sizes || [])];
  const colors = [...new Set(product.colors || [])];
  const size = sizes.includes(selectedSize ?? '') ? selectedSize : sizes[0];
  const color = colors.includes(selectedColor ?? '') ? selectedColor : colors[0];
  const recommended = nearestApparelSize(calculateRecommendedSize(fitHeight, fitWeight), sizes);
  const canUseFit = Boolean(recommended && hasRegularApparelSizes(product.category, sizes));
  const specifications: [string, string | undefined][] = [
    [labels.dimensions, product.dimensions || undefined],
    [labels.capacity, product.capacity_ml ? String(product.capacity_ml) + ' ml' : undefined],
    [labels.pieces, product.pieces ? String(product.pieces) + ' ' + labels.count : undefined],
  ];
  const hasSpecs = specifications.some(([, value]) => Boolean(value));
  const weight = product.weight_grams && product.weight_grams > 0 ? product.weight_grams : null;

  const addToBag = async () => {
    if (!product.in_stock || adding || added) return;
    setAdding(true);
    setAddError('');
    try {
      const success = await onAddToCart(product, size, color);
      if (!success) {
        setAddError(labels.addError);
        haptic.notification('error');
        return;
      }
      setAdded(true);
      if (petalEffects) triggerPetalBurst(0.5, 0.78);
      haptic.notification('success');
      playBoutiqueSound('chime');
    } catch {
      setAddError(labels.addError);
      haptic.notification('error');
    } finally {
      setAdding(false);
    }
  };

  const share = () => {
    haptic.impact('light');
    const shared = shareToStory(new URL(photo, window.location.origin).href, t.shopName + ' — ' + product.title);
    setShareMessage(shared ? labels.shareSuccess : labels.shareUnavailable);
  };

  const askAdmin = () => {
    haptic.impact('light');
    const contact = (settings.contact_username || 'MOONLIGHT_ADMINNN').replace(/^@/, '');
    const target = /^\+?\d+$/.test(contact) ? '+' + contact.replace(/^\+/, '') : contact;
    const text = [
      product.title,
      formatPrice(product.price),
      size,
      color,
      window.location.origin + '/?product=' + product.id,
    ].filter(Boolean).join('\n');
    openTelegramLink('https://t.me/' + target + '?text=' + encodeURIComponent(text));
  };

  return (
    <div className="min-h-screen bg-sakura-cream pb-[calc(7rem+env(safe-area-inset-bottom,0px))] text-shop-ink dark:bg-sakura-darkbg dark:text-sakura-blush">
      <div className="sticky top-0 z-30 border-b border-sakura-pink/45 bg-gradient-to-r from-sakura-light/90 via-sakura-blush/90 to-sakura-cream/95 shadow-sakura-sm backdrop-blur-md dark:border-sakura-pink/20 dark:from-sakura-darkcard/95 dark:via-sakura-darkcard/95 dark:to-sakura-darkbg/95">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-1.5">
          <button type="button" onClick={onBack} className="flex min-h-11 items-center gap-2 rounded-2xl border border-sakura-pink/45 bg-white/75 px-3 text-sm font-bold shadow-sm transition duration-200 motion-safe:active:scale-95 dark:border-sakura-pink/20 dark:bg-sakura-darkcardsoft">
            <ArrowLeft className="size-4" aria-hidden="true" /> {labels.back}
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={share} aria-label={labels.share} className="grid size-11 place-items-center rounded-2xl text-shop-rose transition hover:bg-white/65 motion-safe:active:scale-90 dark:text-sakura-pink dark:hover:bg-sakura-darkcardsoft">
              <Share2 className="size-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => { haptic.impact('light'); onToggleWishlist(product.id); }}
              aria-pressed={isWishlisted}
              aria-label={isWishlisted ? labels.unfavorite : labels.favorite}
              className={[
                'grid size-11 place-items-center rounded-2xl transition duration-200 motion-safe:active:scale-90',
                isWishlisted
                  ? 'bg-gradient-to-br from-[#ac2a5b] to-sakura-darkrose text-white shadow-sakura-sm'
                  : 'bg-white/65 text-shop-rose hover:bg-white dark:bg-sakura-darkcardsoft dark:text-sakura-pink',
              ].join(' ')}
            >
              <Heart key={String(isWishlisted)} className={['size-5', isWishlisted ? 'fill-current motion-safe:animate-heart-pop' : ''].join(' ')} />
            </button>
          </div>
        </div>
      </div>

      {shareMessage && (
        <p role="status" className="mx-auto mt-3 max-w-4xl px-4 text-sm font-bold text-shop-rose motion-safe:animate-scale-in dark:text-sakura-pink">{shareMessage}</p>
      )}

      <div className="mx-auto grid max-w-4xl gap-4 px-4 pt-4 motion-safe:animate-scale-in md:grid-cols-2 md:items-start md:gap-7 md:pt-6">
        <section aria-label={labels.photo}>
          <div className="relative overflow-hidden rounded-3xl border border-sakura-pink/45 bg-gradient-to-br from-white via-sakura-cream to-sakura-blush/80 shadow-sakura dark:border-sakura-pink/20 dark:from-sakura-darkcard dark:via-sakura-darkcard dark:to-sakura-darkcardsoft">
            <img key={photo} src={photo} alt={product.title} className="mx-auto aspect-square max-h-[52svh] w-full object-contain motion-safe:animate-scale-in" />
            {!product.in_stock && (
              <span className="absolute left-3 top-3 rounded-full bg-shop-ink px-3 py-1.5 text-xs font-bold text-white">{t.soldOut}</span>
            )}
            {photos.length > 1 && (
              <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded-full border border-sakura-pink/45 bg-white/95 px-1 text-xs font-bold tabular-nums text-shop-ink shadow-sakura-sm dark:border-sakura-pink/20 dark:bg-sakura-darkcard/95 dark:text-white">
                <button
                  type="button"
                  onClick={() => setActivePhotoIndex((activeIndex - 1 + photos.length) % photos.length)}
                  aria-label={labels.photo + ' ' + (activeIndex === 0 ? photos.length : activeIndex)}
                  className="grid size-11 place-items-center rounded-full transition hover:bg-sakura-blush/60 motion-safe:active:scale-90 dark:hover:bg-sakura-darkcardsoft"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <span aria-live="polite">{activeIndex + 1} / {photos.length}</span>
                <button
                  type="button"
                  onClick={() => setActivePhotoIndex((activeIndex + 1) % photos.length)}
                  aria-label={labels.photo + ' ' + ((activeIndex + 1) % photos.length + 1)}
                  className="grid size-11 place-items-center rounded-full transition hover:bg-sakura-blush/60 motion-safe:active:scale-90 dark:hover:bg-sakura-darkcardsoft"
                >
                  <ChevronRight className="size-4" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setDialog('photo')}
              aria-label={labels.zoom}
              className="absolute bottom-2 right-2 grid size-11 place-items-center rounded-full border border-sakura-pink/45 bg-white/95 text-shop-ink shadow-sakura-sm transition motion-safe:active:scale-90 dark:border-sakura-pink/20 dark:bg-sakura-darkcard/95 dark:text-white"
            >
              <ZoomIn className="size-5" />
            </button>
          </div>

          {photos.length > 1 && (
            <div className="mt-2 flex gap-2 overflow-x-auto px-1 py-2">
              {photos.map((thumbnail, index) => (
                <button
                  type="button"
                  key={thumbnail + index}
                  onClick={() => setActivePhotoIndex(index)}
                  aria-pressed={activeIndex === index}
                  aria-label={labels.photo + ' ' + (index + 1)}
                  className={[
                    'size-14 shrink-0 overflow-hidden rounded-2xl border-2 transition duration-200 motion-safe:active:scale-95',
                    activeIndex === index ? 'border-shop-rose shadow-sakura-sm motion-safe:scale-105' : 'border-sakura-pink/30 opacity-75 hover:opacity-100',
                  ].join(' ')}
                >
                  <img src={getMediaUrl(thumbnail)} alt="" className="size-full object-cover" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="relative isolate rounded-3xl border border-sakura-pink/45 bg-white/90 p-4 shadow-sakura-sm dark:border-sakura-pink/20 dark:bg-sakura-darkcard md:p-6">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-3xl">
            <SakuraBranchTopRight className="absolute -right-8 -top-9 h-32 w-52 opacity-[0.18] dark:opacity-[0.13]" />
          </div>
          {categoryName && <p className="mb-2 inline-flex rounded-full bg-sakura-blush/80 px-3 py-1 text-xs font-extrabold text-shop-rose dark:bg-sakura-darkcardsoft dark:text-sakura-pink">{categoryName}</p>}
          <h2 className="text-2xl font-extrabold leading-[1.12] tracking-tight dark:text-white">{product.title}</h2>
          <div className="mt-3 flex flex-wrap items-baseline gap-3 tabular-nums">
            <strong className="text-2xl font-black text-shop-rose dark:text-sakura-pink">{formatPrice(product.price)}</strong>
            {product.old_price && product.old_price > product.price && (
              <del className="text-sm text-shop-ink/65 dark:text-sakura-blush/70">{formatPrice(product.old_price)}</del>
            )}
          </div>

          {hasSpecs && (
            <dl className="mt-4 divide-y divide-sakura-pink/40 rounded-2xl border border-sakura-pink/45 bg-sakura-cream px-3 text-sm dark:divide-sakura-pink/15 dark:border-sakura-pink/20 dark:bg-sakura-darkcardsoft">
              {specifications.map(([name, value]) => value && (
                <div key={name} className="flex justify-between gap-3 py-2.5">
                  <dt className="opacity-80">{name}</dt><dd className="text-right font-bold">{value}</dd>
                </div>
              ))}
            </dl>
          )}

          {sizes.length > 0 && (
            <div className="mt-4">
              <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-2">
                <span className="font-bold">{t.selectSize}</span>
                {canUseFit && (
                  <button type="button" onClick={() => setDialog('fit')} className="flex min-h-11 items-center gap-1.5 text-sm font-bold text-shop-rose dark:text-sakura-pink">
                    <Ruler className="size-4" /> {labels.fitGuide}
                  </button>
                )}
              </div>
              <VariantPicker label={t.selectSize} selection={size} variants={sizes} onSelect={setSelectedSize} />
            </div>
          )}
          {colors.length > 0 && (
            <div className="mt-4">
              <p className="font-bold">{t.selectColor}</p>
              <VariantPicker label={t.selectColor} selection={color} variants={colors} onSelect={setSelectedColor} />
            </div>
          )}

          {product.description?.trim() && product.description.trim() !== product.title.trim() && (
            <p className="mt-5 whitespace-pre-line text-sm leading-relaxed text-shop-ink/85 dark:text-sakura-blush/85">{product.description.trim()}</p>
          )}

          <section className="mt-5 rounded-2xl border border-sakura-pink/40 bg-gradient-to-br from-sakura-blush/55 to-sakura-cream p-3.5 text-sm dark:border-sakura-pink/15 dark:from-sakura-darkcardsoft dark:to-sakura-darkcard">
            <h3 className="flex items-center gap-2 font-extrabold"><Truck className="size-4 text-shop-rose dark:text-sakura-pink" /> {labels.shipping}</h3>
            <dl className="mt-3 space-y-2">
              {getCargoOptions(settings).map((option) => (
                <div key={option.name} className="flex justify-between gap-2">
                  <dt><b>{option.name}</b>{option.delivery && <span className="ml-1.5 opacity-75">{option.delivery}</span>}</dt>
                  <dd className="text-right font-bold tabular-nums">
                    {weight ? '≈ ' + formatPrice(calculateCargo(weight, option.rate)) : formatPrice(option.rate) + ' / 100 g'}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 opacity-75">{weight ? labels.estimate + ' · ' + weight + ' g' : labels.unknownWeight}</p>
            {(settings.delivery_scope || settings.payment_terms) && (
              <p className="mt-2 opacity-80">{[settings.delivery_scope, settings.payment_terms].filter(Boolean).join(' · ')}</p>
            )}
          </section>
        </section>
      </div>

      {dialog === 'photo' && (
        <DetailDialog title={product.title} closeLabel={labels.close} onClose={() => setDialog(null)} photo>
          <img src={photo} alt={product.title} className="m-auto max-h-[88dvh] w-full object-contain" />
        </DetailDialog>
      )}
      {dialog === 'fit' && recommended && (
        <DetailDialog title={labels.fitTitle} closeLabel={labels.close} onClose={() => setDialog(null)}>
          <div className="space-y-4 p-5">
            <h3 className="max-w-[85%] text-lg font-extrabold">{labels.fitTitle}</h3>
            <p className="text-sm opacity-80">{labels.fitNotice}</p>
            <div>
              <label htmlFor="fit-height" className="block text-sm font-bold">{labels.height} · {fitHeight} cm</label>
              <input id="fit-height" type="range" min="145" max="190" value={fitHeight} onChange={(e) => setFitHeight(Number(e.target.value))} className="mt-2 w-full accent-shop-rose" />
            </div>
            <div>
              <label htmlFor="fit-weight" className="block text-sm font-bold">{labels.weight} · {fitWeight} kg</label>
              <input id="fit-weight" type="range" min="38" max="95" value={fitWeight} onChange={(e) => setFitWeight(Number(e.target.value))} className="mt-2 w-full accent-shop-rose" />
            </div>
            <p className="rounded-xl bg-sakura-blush/55 p-3 text-sm font-bold dark:bg-sakura-darkcardsoft">{labels.suggestedSize} · {recommended}</p>
            <button type="button" className="min-h-11 w-full rounded-2xl bg-gradient-to-r from-[#ac2a5b] to-sakura-darkrose px-4 font-bold text-white shadow-sakura transition duration-200 motion-safe:active:scale-[0.98]" onClick={() => { setSelectedSize(recommended); setDialog(null); haptic.selection(); }}>
              {labels.chooseSize}
            </button>
          </div>
        </DetailDialog>
      )}

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-sakura-pink/50 bg-sakura-cream/95 px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] shadow-[0_-4px_24px_rgba(231,84,128,0.12)] backdrop-blur-md dark:border-sakura-pink/20 dark:bg-sakura-darkbg/95">
        <span className="sr-only" role="status">{added ? t.addedToBag : ''}</span>
        {addError && <p role="alert" className="mx-auto mb-2 max-w-4xl text-sm font-semibold text-rose-700 dark:text-rose-300">{addError}</p>}
        <div className="mx-auto flex max-w-4xl items-center gap-2">
          <button
            type="button"
            onClick={() => void addToBag()}
            disabled={!product.in_stock || added || adding}
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#ac2a5b] to-sakura-darkrose px-3 py-2 text-sm font-extrabold leading-tight text-white shadow-sakura transition duration-200 enabled:hover:shadow-sakura-lg motion-safe:enabled:active:scale-[0.98] disabled:cursor-default disabled:opacity-70"
          >
            {added ? <Check className="size-5 shrink-0 motion-safe:animate-heart-pop" /> : <ShoppingBag className="size-5 shrink-0" />}
            {added ? t.addedToBag : adding ? labels.adding : product.in_stock ? t.addToBag : t.soldOut}
          </button>
          <button type="button" onClick={askAdmin} className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-sakura-pink/55 bg-sakura-blush/55 px-2.5 text-center text-xs font-bold leading-tight transition hover:bg-sakura-blush motion-safe:active:scale-95 dark:border-sakura-pink/25 dark:bg-sakura-darkcardsoft sm:px-4 sm:text-sm">
            <Send className="size-4 shrink-0 text-shop-rose dark:text-sakura-pink" /> {labels.ask}
          </button>
        </div>
      </div>
    </div>
  );
};
