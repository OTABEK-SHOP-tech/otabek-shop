import React from 'react';
import { Flame, Heart, ImageOff, Sparkles } from 'lucide-react';
import { Product } from '../types';
import { formatPrice, getMediaUrl } from '../utils/format';
import { haptic } from '../utils/telegram';
import { useScrollReveal } from '../utils/useScrollReveal';

export interface ProductCardProps {
  product: Product;
  isWishlisted: boolean;
  onToggleWishlist: (productId: number) => void;
  onSelect: (product: Product) => void;
  soldOutLabel: string;
  newLabel: string;
  hitLabel: string;
  wishlistLabel: string;
  categoryLabel?: string;
  priority?: boolean;
  index?: number;
  reducedMotion?: boolean;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  isWishlisted,
  onToggleWishlist,
  onSelect,
  soldOutLabel,
  newLabel,
  hitLabel,
  wishlistLabel,
  categoryLabel,
  priority = false,
  index = 0,
  reducedMotion = false,
}) => {
  const { ref, isVisible, isSettled, handleTransitionEnd } = useScrollReveal({ once: true, disabled: reducedMotion });
  const badge = !product.in_stock
    ? { label: soldOutLabel, tone: 'bg-sakura-darkbg/90', icon: null }
    : product.is_new
      ? { label: newLabel, tone: 'bg-shop-rose', icon: Sparkles }
      : product.is_hit
        ? { label: hitLabel, tone: 'bg-[#98501a]', icon: Flame }
        : null;
  const BadgeIcon = badge?.icon;
  const previousPrice = product.old_price && product.old_price > product.price ? product.old_price : null;
  const photo = product.photos?.[0];
  const entranceStyle = { '--product-stagger': `${(index % 4) * 65}ms` } as React.CSSProperties;

  return (
    <div ref={ref} onTransitionEnd={handleTransitionEnd} style={entranceStyle} className={`product-card-reveal h-full min-w-0 rounded-3xl ${isVisible ? 'is-visible' : ''} ${isSettled ? 'is-settled' : ''}`}>
      <article className="group relative isolate flex h-full min-w-0 flex-col rounded-3xl border border-sakura-pink/35 bg-white/95 p-2 shadow-sakura-sm hover:shadow-sakura dark:border-sakura-pink/15 dark:bg-sakura-darkcard sm:p-2.5">
        <div className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-sakura-blush/60 dark:bg-sakura-darkcardsoft">
          {photo ? (
            <img
              src={getMediaUrl(photo)}
              alt=""
              loading={priority ? 'eager' : 'lazy'}
              decoding="async"
              fetchPriority={priority ? 'high' : 'auto'}
              className={`h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105 ${
                product.in_stock ? '' : 'opacity-65'
              }`}
              onError={(event) => {
                const fallbackUrl = getMediaUrl();
                if (event.currentTarget.getAttribute('src') !== fallbackUrl) {
                  event.currentTarget.src = fallbackUrl;
                }
              }}
            />
          ) : (
            <span className="grid h-full place-items-center text-shop-muted/60 dark:text-sakura-blush/50" aria-hidden="true">
              <ImageOff className="h-8 w-8" strokeWidth={1.3} />
            </span>
          )}
          {badge && (
            <span className={`absolute left-2 top-2 flex max-w-[calc(100%-50px)] items-center gap-1 rounded-full px-2 py-1 text-[10px] font-black leading-tight text-white shadow-sm ${badge.tone}`}>
              {BadgeIcon && <BadgeIcon className="h-3 w-3 shrink-0" aria-hidden="true" />}
              <span className="truncate">{badge.label}</span>
            </span>
          )}
        </div>

        <div className="flex w-full flex-1 flex-col px-1 pb-1.5 pt-2.5 sm:px-1.5">
          {categoryLabel && (
            <span className="mb-1 truncate text-[11px] font-extrabold tracking-wide text-shop-rose dark:text-sakura-pink/90">
              {categoryLabel}
            </span>
          )}
          <h3 className="min-h-[2.5em] text-sm font-bold leading-[1.25] text-shop-ink dark:text-sakura-blush sm:text-base">
            <button
              type="button"
              onClick={() => {
                haptic.selection();
                onSelect(product);
              }}
              className="block w-full text-left after:absolute after:inset-0 after:z-[1] after:rounded-3xl focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-shop-rose dark:focus-visible:after:outline-sakura-pink"
            >
              <span className="line-clamp-2">{product.title}</span>
            </button>
          </h3>
          <div className="mt-auto flex flex-wrap items-baseline gap-x-2 gap-y-0.5 pt-2.5">
            <span className="whitespace-nowrap text-[16px] font-black leading-tight tabular-nums text-shop-rose dark:text-sakura-pink sm:text-[17px]">
              {product.formatted_price || formatPrice(product.price)}
            </span>
            {previousPrice && (
              <s className="whitespace-nowrap text-[11px] font-semibold text-shop-muted dark:text-sakura-blush/65">
                {product.formatted_old_price || formatPrice(previousPrice)}
              </s>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            haptic.impact('light');
            onToggleWishlist(product.id);
          }}
          aria-label={`${wishlistLabel} · ${product.title}`}
          aria-pressed={isWishlisted}
          className={`absolute right-1.5 top-1.5 z-10 grid min-h-11 min-w-11 place-items-center rounded-full motion-safe:transition-transform motion-safe:active:scale-90 ${
            isWishlisted ? 'text-shop-rose' : 'text-shop-ink hover:text-shop-rose'
          }`}
        >
          <span className={`grid h-8 w-8 place-items-center rounded-full border shadow-sm ${isWishlisted ? 'border-shop-rose bg-shop-rose text-white motion-safe:animate-heart-pop' : 'border-white/75 bg-white/90 backdrop-blur-sm dark:border-sakura-pink/25 dark:bg-sakura-darkcard dark:text-sakura-blush'}`}>
            <Heart className={`h-4 w-4 ${isWishlisted ? 'fill-current' : ''}`} aria-hidden="true" />
          </span>
        </button>
      </article>
    </div>
  );
};
