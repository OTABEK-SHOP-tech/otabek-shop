import React from 'react';
import { Heart, ImageOff } from 'lucide-react';
import { Product } from '../types';
import { formatPrice, getMediaUrl } from '../utils/format';
import { haptic } from '../utils/telegram';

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
}) => {
  const badge = !product.in_stock ? soldOutLabel : product.is_new ? newLabel : product.is_hit ? hitLabel : null;
  const previousPrice = product.old_price && product.old_price > product.price ? product.old_price : null;
  const photo = product.photos?.[0];

  return (
    <article className="group relative isolate flex h-full min-w-0 flex-col rounded-[18px] border border-shop-line bg-white dark:border-white/10 dark:bg-sakura-darkcard">
      <div className="relative aspect-[4/5] w-full overflow-hidden rounded-t-[17px] bg-shop-blush dark:bg-sakura-darkcardsoft">
        {photo ? (
          <img
            src={getMediaUrl(photo)}
            alt=""
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={priority ? 'high' : 'auto'}
            className={`h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.025] ${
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
          <span className="absolute left-2 top-2 max-w-[calc(100%-56px)] truncate rounded-md bg-white px-2 py-1 text-[11px] font-bold leading-tight text-shop-ink shadow-sm dark:bg-sakura-darkbg dark:text-sakura-blush">
            {badge}
          </span>
        )}
      </div>

      <div className="flex w-full flex-1 flex-col px-2.5 pb-3 pt-2.5 sm:px-3">
        {categoryLabel && (
          <span className="mb-1 truncate text-[11px] font-semibold text-shop-muted dark:text-sakura-blush/70">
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
            className="block w-full text-left after:absolute after:inset-0 after:z-[1] after:rounded-[17px] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-shop-rose dark:focus-visible:after:outline-sakura-pink"
          >
            <span className="line-clamp-2">{product.title}</span>
          </button>
        </h3>
        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 gap-y-0.5 pt-2.5">
          <span className="whitespace-nowrap text-[15px] font-extrabold leading-tight tabular-nums text-shop-rose dark:text-sakura-pink">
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
        className={`absolute right-0 top-0 z-10 grid min-h-11 min-w-11 place-items-center rounded-full ${
          isWishlisted ? 'text-shop-rose' : 'text-shop-ink hover:text-shop-rose'
        }`}
      >
        <span className="grid h-8 w-8 place-items-center rounded-full bg-white shadow-sm">
          <Heart className={`h-4 w-4 ${isWishlisted ? 'fill-current' : ''}`} aria-hidden="true" />
        </span>
      </button>
    </article>
  );
};
