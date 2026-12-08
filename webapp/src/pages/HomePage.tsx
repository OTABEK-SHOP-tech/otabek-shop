import React, { useId } from 'react';
import { ArrowUpRight, Flower2, Gift, MessageCircle } from 'lucide-react';
import { Product, Category } from '../types';
import { CategoryChips } from '../components/CategoryChips';
import { HeroProduct } from '../components/HeroProduct';
import { Carousel } from '../components/Carousel';
import { ProductCard } from '../components/ProductCard';
import { EmptyState } from '../components/EmptyState';
import { Language, Translations } from '../i18n';
import { getCategoryName } from '../utils/categoryNames';

const pageSize = 12;
const collectionSize = 4;

interface HomePageProps {
  products: Product[];
  categories: Category[];
  heroProduct: Product | null;
  wishlistIds: number[];
  onToggleWishlist: (productId: number) => void;
  onSelectProduct: (product: Product) => void;
  searchQuery: string;
  selectedCategory: string | null;
  onSelectCategory: (slug: string | null) => void;
  onClearSearch: () => void;
  onOpenContest: () => void;
  onOpenReviews: () => void;
  onRetry: () => void;
  language: Language;
  t: Translations;
  loading: boolean;
  catalogUnavailable: boolean;
  visibleCount: number;
  onShowMore: () => void;
  reducedMotion?: boolean;
}

interface CatalogGridProps {
  products: Product[];
  wishlistIds: number[];
  onToggleWishlist: (productId: number) => void;
  onSelectProduct: (product: Product) => void;
  getCategoryLabel: (slug: string) => string;
  t: Translations;
  visibleCount: number;
  onShowMore: () => void;
  reducedMotion: boolean;
}

function CatalogGrid({
  products, wishlistIds, onToggleWishlist, onSelectProduct, getCategoryLabel, t, visibleCount, onShowMore, reducedMotion,
}: CatalogGridProps) {
  const gridId = useId();

  return (
    <>
      <div id={gridId} className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
        {products.slice(0, visibleCount).map((product, index) => (
          <ProductCard
            key={product.id}
            product={product}
            isWishlisted={wishlistIds.includes(product.id)}
            onToggleWishlist={onToggleWishlist}
            onSelect={onSelectProduct}
            soldOutLabel={t.soldOut}
            newLabel={t.newBadge}
            hitLabel={t.hitBadge}
            wishlistLabel={t.wishlist}
            categoryLabel={getCategoryLabel(product.category)}
            priority={index < 2}
            index={index}
            reducedMotion={reducedMotion}
          />
        ))}
      </div>
      {visibleCount < products.length && (
        <button
          type="button"
          aria-controls={gridId}
          onClick={onShowMore}
          className="mx-auto mt-5 flex min-h-11 items-center rounded-full border border-sakura-pink/60 bg-white/95 px-6 text-sm font-extrabold text-shop-rose shadow-sakura-sm hover:border-shop-rose motion-safe:transition-transform motion-safe:active:scale-95 dark:border-sakura-pink/25 dark:bg-sakura-darkcard dark:text-sakura-pink"
        >
          {t.showMore}
        </button>
      )}
    </>
  );
}

function normalizeSearch(value: string): string {
  return value.toLocaleLowerCase().normalize('NFKC').replace(/[‘’ʻʼ`]/g, "'").trim();
}

export const HomePage: React.FC<HomePageProps> = ({
  products,
  categories,
  heroProduct,
  wishlistIds,
  onToggleWishlist,
  onSelectProduct,
  searchQuery,
  selectedCategory,
  onSelectCategory,
  onClearSearch,
  onOpenContest,
  onOpenReviews,
  onRetry,
  language,
  t,
  loading,
  catalogUnavailable,
  visibleCount,
  onShowMore,
  reducedMotion = false,
}) => {
  const categoryNames = new Map(categories.map(({ slug, name }) => [slug, name]));
  const getCategoryLabel = (slug: string) => getCategoryName(slug, language, categoryNames.get(slug));
  const searchText = searchQuery.trim();
  const normalizedSearch = normalizeSearch(searchText);
  const filteredProducts = products.filter((product) => {
    if (selectedCategory && product.category !== selectedCategory) return false;
    if (!normalizedSearch) return true;
    const searchFields = [product.title, product.description, getCategoryLabel(product.category), product.category];
    return searchFields.some((field) => field && normalizeSearch(field).includes(normalizedSearch));
  });

  const isDefaultView = !searchText && !selectedCategory;
  const title = selectedCategory
    ? getCategoryLabel(selectedCategory)
    : searchText
      ? t.searchResults
      : t.catalogTitle;
  const featured = isDefaultView && heroProduct?.in_stock && heroProduct.photos?.length ? heroProduct : null;
  const secondaryProducts = isDefaultView ? products.slice(pageSize).filter(({ in_stock }) => in_stock) : [];
  const latest = secondaryProducts.filter(({ is_new }) => is_new).slice(0, collectionSize);
  const latestIds = new Set(latest.map(({ id }) => id));
  const popular = secondaryProducts
    .filter(({ id, is_hit }) => is_hit && !latestIds.has(id))
    .slice(0, collectionSize);

  return (
    <div className="pb-[calc(var(--shop-nav-height)+24px)]">
      <CategoryChips
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={onSelectCategory}
        allLabel={t.allCategories}
        navigationLabel={t.categoryNavigation}
        language={language}
      />

      <div className="px-4 sm:px-6">
        {featured && (
          <div className="mb-4 mt-1">
            <HeroProduct product={featured} onSelect={onSelectProduct} titleLabel={t.productOfTheDay} />
          </div>
        )}

        <section aria-busy={loading} aria-labelledby="catalog-title">
          <div className="mb-3 mt-3 flex items-center justify-between gap-3">
            <h2 id="catalog-title" className="flex min-w-0 items-center gap-2 text-xl font-black leading-tight text-shop-ink dark:text-sakura-blush sm:text-2xl">
              <Flower2 className="h-5 w-5 shrink-0 text-shop-rose dark:text-sakura-pink" aria-hidden="true" />
              <span>{title}</span>
            </h2>
            {!loading && !catalogUnavailable && (
              <span className="shrink-0 rounded-full border border-sakura-pink/35 bg-sakura-blush/75 px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-shop-rose dark:border-sakura-pink/20 dark:bg-sakura-darkcardsoft dark:text-sakura-pink" aria-live="polite">
                {filteredProducts.length.toLocaleString(language)}
              </span>
            )}
          </div>

          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4" aria-hidden="true">
              {[0, 1, 2, 3].map((index) => (
                <div key={index} className="rounded-3xl border border-sakura-pink/35 bg-white/90 p-2 shadow-sakura-sm motion-safe:animate-pulse dark:border-sakura-pink/15 dark:bg-sakura-darkcard sm:p-2.5">
                  <div className="aspect-[4/5] rounded-2xl bg-sakura-blush/65 dark:bg-sakura-darkcardsoft" />
                  <div className="space-y-2 px-1 py-4">
                    <div className="h-3 w-2/3 rounded bg-sakura-blush/80 dark:bg-sakura-darkcardsoft" />
                    <div className="h-3 w-1/2 rounded bg-sakura-blush/80 dark:bg-sakura-darkcardsoft" />
                  </div>
                </div>
              ))}
            </div>
          ) : catalogUnavailable ? (
            <EmptyState
              title={t.catalogUnavailable}
              actionButton={{ text: t.tryAgain, onClick: onRetry }}
            />
          ) : filteredProducts.length === 0 ? (
            <EmptyState
              title={t.noProductsFound}
              subtitle={t.searchAgainHint}
              actionButton={{
                text: t.allCategories,
                onClick: () => {
                  onSelectCategory(null);
                  onClearSearch();
                },
              }}
            />
          ) : (
            <CatalogGrid
              products={filteredProducts}
              wishlistIds={wishlistIds}
              onToggleWishlist={onToggleWishlist}
              onSelectProduct={onSelectProduct}
              getCategoryLabel={getCategoryLabel}
              t={t}
              visibleCount={visibleCount}
              onShowMore={onShowMore}
              reducedMotion={reducedMotion}
            />
          )}
        </section>

        {isDefaultView && !loading && !catalogUnavailable && (
          <>
            <Carousel
              title={t.newArrivals}
              products={latest}
              wishlistIds={wishlistIds}
              onToggleWishlist={onToggleWishlist}
              onSelect={onSelectProduct}
              getCategoryLabel={getCategoryLabel}
              t={t}
              reducedMotion={reducedMotion}
            />
            <Carousel
              title={t.hitProducts}
              products={popular}
              wishlistIds={wishlistIds}
              onToggleWishlist={onToggleWishlist}
              onSelect={onSelectProduct}
              getCategoryLabel={getCategoryLabel}
              t={t}
              reducedMotion={reducedMotion}
              popular
            />
            <div className="mt-7 grid grid-cols-2 gap-2.5 sm:gap-4">
              <button
                type="button"
                onClick={onOpenContest}
                className="flex min-h-12 items-center gap-2 rounded-2xl border border-sakura-pink/45 bg-gradient-to-br from-sakura-blush/70 to-white px-2.5 text-left text-sm font-extrabold text-shop-ink shadow-sakura-sm hover:border-shop-rose motion-safe:transition-transform motion-safe:active:scale-[0.98] dark:border-sakura-pink/20 dark:from-sakura-darkcardsoft dark:to-sakura-darkcard dark:text-sakura-blush sm:px-3.5"
              >
                <Gift className="h-4 w-4 shrink-0 text-shop-rose dark:text-sakura-pink" aria-hidden="true" />
                {t.contest}
                <ArrowUpRight className="ml-auto h-4 w-4 shrink-0 text-shop-muted dark:text-sakura-blush/65" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenReviews}
                className="flex min-h-12 items-center gap-2 rounded-2xl border border-sakura-pink/45 bg-gradient-to-br from-sakura-blush/70 to-white px-2.5 text-left text-sm font-extrabold text-shop-ink shadow-sakura-sm hover:border-shop-rose motion-safe:transition-transform motion-safe:active:scale-[0.98] dark:border-sakura-pink/20 dark:from-sakura-darkcardsoft dark:to-sakura-darkcard dark:text-sakura-blush sm:px-3.5"
              >
                <MessageCircle className="h-4 w-4 shrink-0 text-shop-rose dark:text-sakura-pink" aria-hidden="true" />
                {t.reviews}
                <ArrowUpRight className="ml-auto h-4 w-4 shrink-0 text-shop-muted dark:text-sakura-blush/65" aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
