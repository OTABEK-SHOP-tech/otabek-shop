import React from 'react';
import { Heart } from 'lucide-react';
import { Product } from '../types';
import { ProductCard } from '../components/ProductCard';
import { EmptyState } from '../components/EmptyState';
import { Language, Translations } from '../i18n';
import { getCategoryName } from '../utils/categoryNames';

interface WishlistPageProps {
  products: Product[];
  wishlistIds: number[];
  onToggleWishlist: (productId: number) => void;
  onSelectProduct: (product: Product) => void;
  onExplore: () => void;
  language: Language;
  t: Translations;
  reducedMotion?: boolean;
}

export const WishlistPage: React.FC<WishlistPageProps> = ({
  products,
  wishlistIds,
  onToggleWishlist,
  onSelectProduct,
  onExplore,
  language,
  t,
  reducedMotion = false,
}) => {
  const wishlistedProducts = products.filter((p) => wishlistIds.includes(p.id));

  if (wishlistedProducts.length === 0) {
    return (
      <EmptyState
        title={t.emptyWishlist}
        subtitle={t.emptyWishlistSubtitle}
        actionButton={{
          text: t.continueShopping,
          onClick: onExplore,
        }}
      />
    );
  }

  return (
    <div className="px-4 pb-[calc(var(--shop-nav-height)+24px)] sm:px-6">
      <div className="flex items-center justify-between py-4">
        <h2 className="flex items-center gap-2 text-xl font-black text-shop-ink dark:text-sakura-blush sm:text-2xl">
          <Heart className="h-5 w-5 text-shop-rose dark:text-sakura-pink" aria-hidden="true" /> {t.wishlist}
        </h2>
        <span className="rounded-full border border-sakura-pink/35 bg-sakura-blush/75 px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-shop-rose dark:border-sakura-pink/20 dark:bg-sakura-darkcardsoft dark:text-sakura-pink">{wishlistedProducts.length.toLocaleString(language)}</span>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
        {wishlistedProducts.map((p, index) => (
          <ProductCard
            key={p.id}
            product={p}
            isWishlisted={true}
            onToggleWishlist={onToggleWishlist}
            onSelect={onSelectProduct}
            soldOutLabel={t.soldOut}
            newLabel={t.newBadge}
            hitLabel={t.hitBadge}
            wishlistLabel={t.wishlist}
            categoryLabel={getCategoryName(p.category, language)}
            index={index}
            reducedMotion={reducedMotion}
          />
        ))}
      </div>
    </div>
  );
};
