import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Product } from '../types';
import { formatPrice, getMediaUrl } from '../utils/format';
import { haptic } from '../utils/telegram';

interface HeroProductProps {
  product: Product;
  onSelect: (product: Product) => void;
  titleLabel: string;
}

export const HeroProduct: React.FC<HeroProductProps> = ({ product, onSelect, titleLabel }) => (
  <button
    type="button"
    onClick={() => {
      haptic.selection();
      onSelect(product);
    }}
    className="group grid min-h-24 w-full grid-cols-[80px_minmax(0,1fr)_20px] items-center gap-3 rounded-[18px] border border-shop-line bg-shop-blush px-2 py-2 pr-3 text-left dark:border-white/10 dark:bg-sakura-darkcard sm:grid-cols-[112px_minmax(0,1fr)_24px] sm:gap-5 sm:pr-5"
  >
    <img
      src={getMediaUrl(product.photos?.[0])}
      alt=""
      decoding="async"
      className="aspect-[4/5] w-full rounded-[12px] bg-shop-paper object-cover sm:aspect-[6/5]"
    />
    <div className="min-w-0 self-center">
      <span className="block text-[11px] font-bold uppercase tracking-[0.15em] text-shop-rose dark:text-sakura-pink">
        {titleLabel}
      </span>
      <h2 className="line-clamp-2 font-logo text-xl font-bold leading-[1.05] text-shop-ink dark:text-sakura-blush sm:text-[1.65rem]">
        {product.title}
      </h2>
      <span className="mt-1 block text-sm font-extrabold tabular-nums text-shop-rose dark:text-sakura-pink">
        {product.formatted_price || formatPrice(product.price)}
      </span>
    </div>
    <ArrowUpRight className="h-4 w-4 text-shop-rose motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5 dark:text-sakura-pink" aria-hidden="true" />
  </button>
);
