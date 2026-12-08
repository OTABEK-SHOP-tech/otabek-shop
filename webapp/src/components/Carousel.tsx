import React from 'react';
import { Flame, Sparkles } from 'lucide-react';
import type { Translations } from '../i18n';
import { Product } from '../types';
import { ProductCard } from './ProductCard';

interface CarouselProps {
  title: string;
  products: Product[];
  wishlistIds: number[];
  onToggleWishlist: (productId: number) => void;
  onSelect: (product: Product) => void;
  getCategoryLabel: (slug: string) => string;
  t: Translations;
  reducedMotion: boolean;
  popular?: boolean;
}

export const Carousel: React.FC<CarouselProps> = ({
  title,
  products,
  wishlistIds,
  onToggleWishlist,
  onSelect,
  getCategoryLabel,
  t,
  reducedMotion,
  popular = false,
}) => {
  if (!products.length) return null;
  const Icon = popular ? Flame : Sparkles;

  return (
    <section className="mt-7">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-black leading-tight text-shop-ink dark:text-sakura-blush sm:text-xl">
        <Icon className="h-[18px] w-[18px] text-shop-rose dark:text-sakura-pink" aria-hidden="true" />
        {title}
      </h2>
      <ul className="no-scrollbar -mx-1 flex snap-x snap-proximity items-stretch gap-3 overflow-x-auto px-1 pb-2">
        {products.map((product, index) => (
          <li key={product.id} className="w-[46%] max-w-[220px] flex-none snap-start sm:w-[29%]">
            <ProductCard
              product={product}
              isWishlisted={wishlistIds.includes(product.id)}
              onToggleWishlist={onToggleWishlist}
              onSelect={onSelect}
              soldOutLabel={t.soldOut}
              newLabel={t.newBadge}
              hitLabel={t.hitBadge}
              wishlistLabel={t.wishlist}
              categoryLabel={getCategoryLabel(product.category)}
              index={index}
              reducedMotion={reducedMotion}
            />
          </li>
        ))}
      </ul>
    </section>
  );
};
