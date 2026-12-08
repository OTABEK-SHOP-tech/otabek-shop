import React from 'react';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { Product } from '../types';
import { formatPrice, getMediaUrl } from '../utils/format';
import { haptic } from '../utils/telegram';
import { SakuraBranchTopRight } from './SakuraBranches';

interface HeroProductProps {
  product: Product;
  onSelect: (product: Product) => void;
  titleLabel: string;
}

export const HeroProduct: React.FC<HeroProductProps> = ({ product, onSelect, titleLabel }) => (
  <article className="group relative isolate overflow-hidden rounded-3xl border border-sakura-pink/60 bg-gradient-to-br from-sakura-blush via-[#fff9f9] to-sakura-pink/40 p-3 shadow-sakura motion-safe:animate-scale-in dark:border-sakura-pink/20 dark:from-sakura-darkcard dark:via-sakura-darkcard dark:to-sakura-darkcardsoft sm:p-4">
    <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden="true">
      <SakuraBranchTopRight className="absolute -right-9 -top-9 h-36 w-56 opacity-45 sm:-right-5 sm:w-72 sm:opacity-55" />
    </div>
    <div className="mb-3 flex items-center">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-shop-rose to-sakura-darkrose px-3 py-1.5 text-[11px] font-black leading-none tracking-wide text-white shadow-sakura-sm dark:from-sakura-pink dark:to-sakura-light dark:text-sakura-darkbg">
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        {titleLabel}
      </span>
    </div>
    <div className="grid grid-cols-[86px_minmax(0,1fr)_28px] items-center gap-3 sm:grid-cols-[104px_minmax(0,1fr)_40px] sm:gap-4">
      <div className="aspect-square overflow-hidden rounded-2xl border border-white/70 bg-sakura-blush shadow-sakura-sm dark:border-sakura-pink/15 dark:bg-sakura-darkcardsoft">
        <img src={getMediaUrl(product.photos?.[0])} alt="" decoding="async" className="h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105" />
      </div>
      <div className="min-w-0">
        <h2 className="text-base font-black leading-tight text-shop-ink dark:text-sakura-blush sm:text-xl">
          <button
            type="button"
            onClick={() => {
              haptic.selection();
              onSelect(product);
            }}
            className="text-left after:absolute after:inset-0 after:rounded-3xl focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-shop-rose dark:focus-visible:after:outline-sakura-pink"
          >
            <span className="line-clamp-2">{product.title}</span>
          </button>
        </h2>
        <span className="mt-1.5 block text-[17px] font-black leading-tight tabular-nums text-shop-rose dark:text-sakura-pink sm:text-lg">
          {product.formatted_price || formatPrice(product.price)}
        </span>
      </div>
      <span className="grid aspect-square place-items-center rounded-full border border-white/70 bg-white/80 text-shop-rose shadow-sakura-sm motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5 dark:border-sakura-pink/20 dark:bg-sakura-darkbg/70 dark:text-sakura-pink" aria-hidden="true">
        <ArrowUpRight className="h-4 w-4 sm:h-5 sm:w-5" />
      </span>
    </div>
  </article>
);
