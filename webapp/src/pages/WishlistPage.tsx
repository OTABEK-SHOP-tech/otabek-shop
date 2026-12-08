import React from 'react';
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
}

export const WishlistPage: React.FC<WishlistPageProps> = ({
  products,
  wishlistIds,
  onToggleWishlist,
  onSelectProduct,
  onExplore,
  language,
  t,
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
        <h2 className="font-logo text-3xl font-bold text-shop-ink dark:text-sakura-blush">{t.wishlist}</h2>
        <span className="text-sm font-bold text-shop-muted dark:text-sakura-blush/70">{wishlistedProducts.length.toLocaleString(language)}</span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
        {wishlistedProducts.map((p) => (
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
          />
        ))}
      </div>
    </div>
  );
};
