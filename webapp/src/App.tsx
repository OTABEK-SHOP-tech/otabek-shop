import React, { useState, useEffect, useRef } from 'react';
import { Product, Category, CartItem, CartSummary, ShopSettings, Review, TelegramUser } from './types';
import { Header } from './components/Header';
import { BottomNav, TabType } from './components/BottomNav';
import { HomePage } from './pages/HomePage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { BagPage } from './pages/BagPage';
import { WishlistPage } from './pages/WishlistPage';
import { ReviewsPage } from './pages/ReviewsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminPage } from './pages/AdminPage';
import { ContestPage } from './pages/ContestPage';
import { Language, translations } from './i18n';
import { getTelegramWebApp, initTelegramApp } from './utils/telegram';
import { getCategoryName } from './utils/categoryNames';
import { formatPrice } from './utils/format';

const catalogPageSize = 100;
const initialVisibleCount = 12;
const petalsPreferenceKey = 'moonlight_sakura_petals';
const reduceMotionQuery = '(prefers-reduced-motion: reduce)';
const validTabs = new Set<TabType>(['home', 'wishlist', 'bag', 'settings', 'contest', 'reviews', 'admin']);

async function fetchCatalogProducts(): Promise<Product[] | null> {
  const products = new Map<number, Product>();
  let offset = 0;

  try {
    for (;;) {
      const response = await fetch(`/api/products?limit=${catalogPageSize}&offset=${offset}`);
      if (!response.ok) return null;

      const page: Product[] = await response.json();
      if (!Array.isArray(page)) return null;

      const previousCount = products.size;
      for (const product of page) products.set(product.id, product);
      if (page.length < catalogPageSize || products.size === previousCount) return [...products.values()];
      offset += page.length;
    }
  } catch {
    return null;
  }
}

function readDisplayPreference(key: string, fallback = false): boolean {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === 'true';
  } catch {
    return fallback;
  }
}

function previewCart(items: CartItem[]): CartSummary {
  const subtotal = items.reduce((total, item) => total + item.item_total, 0);
  return {
    items,
    total_items: items.reduce((total, item) => total + item.qty, 0),
    subtotal,
    formatted_subtotal: formatPrice(subtotal),
    estimated_cargo: 0,
    formatted_estimated_cargo: '',
    grand_total: subtotal,
    formatted_grand_total: formatPrice(subtotal),
  };
}

function changePreviewQuantity(item: CartItem, quantity: number): CartItem {
  const itemTotal = item.product_price * quantity;
  return { ...item, qty: quantity, item_total: itemTotal, formatted_item_total: formatPrice(itemTotal) };
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<Language>('uz');
  const [currentTab, setCurrentTab] = useState<TabType>('home');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const previousScrollTop = useRef(0);

  // Shop Data
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [heroProduct, setHeroProduct] = useState<Product | null>(null);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [wishlistIds, setWishlistIds] = useState<number[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [shopSettings, setShopSettings] = useState<ShopSettings>({
    cargo_rate: 10000,
    cargo_rate_avia: 14000,
    cargo_rate_avto: 10000,
    delivery_days_avia: '7–9 kun',
    delivery_days_avto: '14–18 kun',
    delivery_days: '7–18 kun',
    delivery_scope: "O'zbekiston bo'ylab",
    payment_terms: "100% oldindan to'lov",
    payment_card: "9860 3501 4255 8658 (Humo, Ma'rufjonova Gulmira)",
    location: 'Toshkent',
    contact_username: 'MOONLIGHT_ADMINNN',
    channel_url: 'https://t.me/moonlight_chinese_shop',
    has_linked_channel: false,
    welcome_text: 'Moonlight Chinese Shop ga xush kelibsiz! 🌸',
  });

  // User State
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);
  const [initData, setInitData] = useState<string>('');
  const [isAdmin, setIsAdmin] = useState(false);

  // Filters & Visuals
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(initialVisibleCount);
  const [petalsEnabled, setPetalsEnabled] = useState(() => readDisplayPreference(petalsPreferenceKey, true));
  const [reducedMotion, setReducedMotion] = useState(() => readDisplayPreference('moonlight_reduce_motion'));
  const [systemReducedMotion, setSystemReducedMotion] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(reduceMotionQuery).matches);
  const motionReduced = reducedMotion || systemReducedMotion;
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(petalsPreferenceKey, String(petalsEnabled));
      localStorage.setItem('moonlight_reduce_motion', String(reducedMotion));
    } catch {}
  }, [petalsEnabled, reducedMotion]);

  useEffect(() => {
    const preference = window.matchMedia?.(reduceMotionQuery);
    const update = () => setSystemReducedMotion(preference?.matches ?? false);
    update();
    preference?.addEventListener?.('change', update);
    return () => preference?.removeEventListener?.('change', update);
  }, []);

  const t = translations[lang];

  const changeTab = (tab: TabType) => {
    if (tab === currentTab) return;
    setCurrentTab(tab);
    window.scrollTo(0, 0);
  };

  const openProduct = (product: Product) => {
    previousScrollTop.current = window.scrollY;
    setSelectedProduct(product);
    window.scrollTo(0, 0);
  };

  const closeProduct = () => {
    setSelectedProduct(null);
    requestAnimationFrame(() => window.scrollTo(0, previousScrollTop.current));
  };

  const changeSearch = (query: string) => {
    setVisibleCount(initialVisibleCount);
    setSearchQuery(query);
  };

  const changeCategory = (slug: string | null) => {
    setVisibleCount(initialVisibleCount);
    setSelectedCategory(slug);
  };

  // Instant 0ms cache hydration so Mini App opens with zero blank/loading delay
  useEffect(() => {
    try {
      const cachedProds = localStorage.getItem('moonlight_cached_products');
      if (cachedProds) {
        const parsed = JSON.parse(cachedProds);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setProducts(parsed);
          setLoading(false);
        }
      }
      const cachedCats = localStorage.getItem('moonlight_cached_categories');
      if (cachedCats) {
        const parsed = JSON.parse(cachedCats);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setCategories(parsed);
        }
      }
      const cachedSettings = localStorage.getItem('moonlight_cached_settings');
      if (cachedSettings) {
        setShopSettings(JSON.parse(cachedSettings));
      }
    } catch (e) {
      // ignore storage access issues
    }
  }, []);

  // Initialize Telegram WebApp
  useEffect(() => {
    initTelegramApp();
    const tg = getTelegramWebApp();
    let rawInitData = tg?.initData || '';
    if (!rawInitData && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      rawInitData = 'dev_browser_mode';
    }
    setInitData(rawInitData);

    if (tg?.initDataUnsafe?.user) {
      const u = tg.initDataUnsafe.user;
      setTelegramUser({
        id: u.id,
        first_name: u.first_name,
        last_name: u.last_name,
        username: u.username,
        language_code: u.language_code || 'uz',
      });
      if (['uz', 'ru', 'en'].includes(u.language_code)) {
        setLang(u.language_code as Language);
      }
    } else if (rawInitData === 'dev_browser_mode') {
      setTelegramUser({
        id: 8643984824,
        first_name: 'Otabek',
        last_name: 'Admin',
        username: 'obidjonovic2',
        language_code: 'uz',
      });
    }

    // Handle deep links in URL query (e.g. ?product=1 or ?tab=admin or startapp=product_1) or Telegram start_param
    const urlParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const tgStartParam = tg?.initDataUnsafe?.start_param;
    const prodParam =
      urlParams.get('product') ||
      urlParams.get('startapp') ||
      urlParams.get('tgWebAppStartParam') ||
      hashParams.get('tgWebAppStartParam') ||
      tgStartParam;
    const tabParam = urlParams.get('tab') as TabType;

    if (tabParam && validTabs.has(tabParam)) {
      setCurrentTab(tabParam);
    }

    fetchInitialData(rawInitData, prodParam);
  }, []);

  // Telegram BackButton management
  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg?.BackButton) return;

    if (selectedProduct) {
      tg.BackButton.show();
      tg.BackButton.onClick(closeProduct);
      return () => {
        tg.BackButton.offClick(closeProduct);
        tg.BackButton.hide();
      };
    } else {
      tg.BackButton.hide();
    }
  }, [selectedProduct]);

  const fetchInitialData = async (rawInitData: string, initialProductParam?: string | null) => {
    // If we have cached products, keep UI interactive immediately; otherwise show subtle skeleton
    setLoading((prev) => (products.length > 0 ? false : prev));

    const authHeaders: Record<string, string> = rawInitData
      ? { 'X-Telegram-Init-Data': rawInitData }
      : {};

    const safeFetch = async <T,>(url: string, headers?: Record<string, string>): Promise<T | null> => {
      try {
        const res = await fetch(url, headers ? { headers } : undefined);
        if (res.ok) {
          return await res.json();
        }
      } catch (err) {
        console.warn(`Parallel fetch error for ${url}:`, err);
      }
      return null;
    };

    try {
      // 🚀 High-speed parallel fetching: fire all independent requests at once
      const [
        settingsData,
        catData,
        prodData,
        heroData,
        revData,
        cartData,
        wishData,
        adminData,
      ] = await Promise.all([
        safeFetch<ShopSettings>('/api/settings'),
        safeFetch<Category[]>('/api/categories'),
        fetchCatalogProducts(),
        safeFetch<Product>('/api/products/hero'),
        safeFetch<Review[]>('/api/reviews'),
        rawInitData ? safeFetch<CartSummary>('/api/cart', authHeaders) : Promise.resolve(null),
        rawInitData ? safeFetch<number[]>('/api/wishlist/ids', authHeaders) : Promise.resolve(null),
        rawInitData ? safeFetch<unknown>('/api/admin/stats', authHeaders) : Promise.resolve(null),
      ]);

      setCatalogError(prodData === null);

      if (settingsData) {
        setShopSettings(settingsData);
        try { localStorage.setItem('moonlight_cached_settings', JSON.stringify(settingsData)); } catch {}
      }

      if (catData && Array.isArray(catData)) {
        setCategories(catData);
        try { localStorage.setItem('moonlight_cached_categories', JSON.stringify(catData)); } catch {}
      }

      if (prodData && Array.isArray(prodData)) {
        setProducts(prodData);
        try { localStorage.setItem('moonlight_cached_products', JSON.stringify(prodData)); } catch {}

        if (initialProductParam) {
          const numId = parseInt(String(initialProductParam).replace(/^product_/, ''), 10);
          if (!isNaN(numId) && numId > 0) {
            const target = prodData.find((p: Product) => p.id === numId);
            if (target) {
              setSelectedProduct(target);
            } else {
              try {
                const res = await fetch(`/api/products/${numId}`);
                if (res.ok) {
                  const singleProd = await res.json();
                  if (singleProd && singleProd.id) {
                    setSelectedProduct(singleProd);
                  }
                }
              } catch (err) {
                console.error('Failed to fetch deep-linked product:', err);
              }
            }
          }
        }
      } else if (initialProductParam) {
        const numId = parseInt(String(initialProductParam).replace(/^product_/, ''), 10);
        if (!isNaN(numId) && numId > 0) {
          try {
            const res = await fetch(`/api/products/${numId}`);
            if (res.ok) {
              const singleProd = await res.json();
              if (singleProd && singleProd.id) {
                setSelectedProduct(singleProd);
              }
            }
          } catch (err) {
            console.error('Failed to fetch deep-linked product:', err);
          }
        }
      }

      setHeroProduct(heroData);

      if (revData && Array.isArray(revData)) {
        setReviews(revData);
      }

      if (cartData) {
        setCart(cartData);
      }

      if (wishData && Array.isArray(wishData)) {
        setWishlistIds(wishData);
      }

      if (adminData) {
        setIsAdmin(true);
      }
    } catch (e) {
      console.error('Error fetching initial data:', e);
    } finally {
      setLoading(false);
    }
  };

  const refreshHero = async () => {
    try {
      const response = await fetch('/api/products/hero');
      if (response.ok) setHeroProduct(await response.json());
    } catch (e) {
      console.error(e);
    }
  };

  const refreshProducts = async () => {
    if (!products.length) setLoading(true);
    try {
      const [catalog] = await Promise.all([fetchCatalogProducts(), refreshHero(), refreshCategories()]);
      setCatalogError(catalog === null);
      if (catalog) {
        setProducts(catalog);
        try { localStorage.setItem('moonlight_cached_products', JSON.stringify(catalog)); } catch {}
      }
    } finally {
      setLoading(false);
    }
  };

  const refreshCategories = async () => {
    try {
      const catResp = await fetch('/api/categories');
      if (catResp.ok) {
        setCategories(await catResp.json());
      }
    } catch (e) {
      console.error(e);
    }
  };

  const refreshReviews = async () => {
    try {
      const revResp = await fetch('/api/reviews');
      if (revResp.ok) {
        setReviews(await revResp.json());
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleWishlist = async (productId: number) => {
    if (!initData) {
      // Offline/demo fallback toggle
      setWishlistIds((prev) =>
        prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
      );
      return;
    }

    try {
      const resp = await fetch('/api/wishlist/toggle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({ product_id: productId }),
      });
      if (resp.ok) {
        const data = await resp.json();
        setWishlistIds((prev) =>
          data.is_wishlisted ? [...prev, productId] : prev.filter((id) => id !== productId)
        );
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleAddToCart = async (product: Product, size?: string, color?: string): Promise<boolean> => {
    if (!initData) {
      if (!product.in_stock) return false;
      setCart((previous) => {
        const items = previous?.items || [];
        const existing = items.find((item) => item.product_id === product.id && item.size === size && item.color === color);
        if (existing) {
          return previewCart(items.map((item) => item.id === existing.id ? changePreviewQuantity(item, item.qty + 1) : item));
        }
        const newItem: CartItem = {
          id: Math.max(0, ...items.map(({ id }) => id)) + 1,
          product_id: product.id,
          product_title: product.title,
          product_price: product.price,
          product_photo: product.photos?.[0],
          size,
          color,
          qty: 1,
          weight_grams: product.weight_grams,
          item_total: product.price,
          formatted_item_total: formatPrice(product.price),
        };
        return previewCart([...items, newItem]);
      });
      return true;
    }

    try {
      const resp = await fetch('/api/cart', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({
          product_id: product.id,
          size: size || null,
          color: color || null,
          qty: 1,
        }),
      });
      if (resp.ok) {
        setCart(await resp.json());
        return true;
      }
    } catch (e) {
      console.error(e);
    }
    return false;
  };

  const handleUpdateCartQty = async (itemId: number, newQty: number) => {
    if (!initData) {
      setCart((prev) => {
        if (!prev) return null;
        const items = prev.items.map((item) => item.id === itemId ? changePreviewQuantity(item, newQty) : item);
        return previewCart(items);
      });
      return;
    }

    try {
      const resp = await fetch(`/api/cart/${itemId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({ qty: newQty }),
      });
      if (resp.ok) {
        setCart(await resp.json());
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleRemoveCartItem = async (itemId: number) => {
    if (!initData) {
      setCart((prev) => {
        if (!prev) return null;
        return previewCart(prev.items.filter((item) => item.id !== itemId));
      });
      return;
    }

    try {
      const resp = await fetch(`/api/cart/${itemId}`, {
        method: 'DELETE',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        setCart(await resp.json());
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleClearCart = async () => {
    if (!initData) {
      setCart(null);
      return;
    }
    try {
      const resp = await fetch('/api/cart', {
        method: 'DELETE',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        setCart(await resp.json());
      }
    } catch (e) {
      console.error(e);
    }
  };

  const contentWidth = selectedProduct
    ? 'max-w-4xl'
    : currentTab === 'home' || currentTab === 'wishlist'
      ? 'max-w-4xl'
      : currentTab === 'bag'
        ? 'max-w-2xl'
        : 'max-w-md';

  return (
    <div className={`moonlight-surface min-h-screen bg-shop-paper text-shop-ink dark:bg-sakura-darkbg dark:text-sakura-blush ${motionReduced ? 'motion-reduce' : ''}`}>
      {/* Main Top Header */}
      {!selectedProduct && (
        <Header
          lang={lang}
          onLanguageChange={setLang}
          searchQuery={searchQuery}
          onSearchChange={changeSearch}
          showSearch={currentTab === 'home'}
          petalsEnabled={petalsEnabled && !motionReduced}
        />
      )}

      {/* Main Content Router */}
      <main key={selectedProduct ? `product-${selectedProduct.id}` : currentTab} className={`moonlight-page mx-auto ${contentWidth}`}>
        {selectedProduct ? (
          <ProductDetailPage
            product={selectedProduct}
            settings={shopSettings}
            isWishlisted={wishlistIds.includes(selectedProduct.id)}
            onToggleWishlist={handleToggleWishlist}
            onAddToCart={handleAddToCart}
            onBack={closeProduct}
            language={lang}
            petalEffects={petalsEnabled && !motionReduced}
            categoryName={getCategoryName(selectedProduct.category, lang, categories.find(({ slug }) => slug === selectedProduct.category)?.name)}
            t={t}
          />
        ) : (
          <>
            {currentTab === 'home' && (
              <HomePage
                products={products}
                categories={categories}
                heroProduct={heroProduct}
                wishlistIds={wishlistIds}
                onToggleWishlist={handleToggleWishlist}
                onSelectProduct={openProduct}
                searchQuery={searchQuery}
                selectedCategory={selectedCategory}
                onSelectCategory={changeCategory}
                onClearSearch={() => changeSearch('')}
                onOpenContest={() => changeTab('contest')}
                onOpenReviews={() => changeTab('reviews')}
                onRetry={() => void refreshProducts()}
                language={lang}
                visibleCount={visibleCount}
                onShowMore={() => setVisibleCount((count) => count + initialVisibleCount)}
                catalogUnavailable={catalogError && !products.length}
                reducedMotion={motionReduced}
                t={t}
                loading={loading}
              />
            )}

            {currentTab === 'contest' && (
              <ContestPage
                initData={initData}
                t={t}
                onExploreProducts={() => changeTab('home')}
              />
            )}

            {currentTab === 'wishlist' && (
              <WishlistPage
                products={products}
                wishlistIds={wishlistIds}
                onToggleWishlist={handleToggleWishlist}
                onSelectProduct={openProduct}
                onExplore={() => changeTab('home')}
                language={lang}
                reducedMotion={motionReduced}
                t={t}
              />
            )}

            {currentTab === 'bag' && (
              <BagPage
                cart={cart}
                settings={shopSettings}
                onUpdateQty={handleUpdateCartQty}
                onRemoveItem={handleRemoveCartItem}
                onClearCart={handleClearCart}
                onOrderSuccess={() => {
                  setCart(null);
                }}
                onContinueShopping={() => changeTab('home')}
                language={lang}
                petalEffects={petalsEnabled && !motionReduced}
                t={t}
                initData={initData}
              />
            )}

            {currentTab === 'reviews' && (
              <ReviewsPage
                reviews={reviews}
                onReviewSubmitted={(rev) => {
                  if (rev.approved) {
                    setReviews((prev) => [rev, ...prev]);
                  }
                }}
                t={t}
                initData={initData}
              />
            )}

            {currentTab === 'settings' && (
              <SettingsPage
                settings={shopSettings}
                currentLang={lang}
                onLanguageChange={setLang}
                petalsEnabled={petalsEnabled}
                onTogglePetals={() => setPetalsEnabled(!petalsEnabled)}
                reducedMotion={reducedMotion}
                onToggleReducedMotion={() => setReducedMotion(!reducedMotion)}
                customerName={telegramUser?.first_name}
                onOpenContest={() => changeTab('contest')}
                onOpenReviews={() => changeTab('reviews')}
                onOpenAdmin={isAdmin ? () => changeTab('admin') : undefined}
                t={t}
                initData={initData}
              />
            )}

            {currentTab === 'admin' && (
              <AdminPage
                products={products}
                categories={categories}
                initData={initData}
                onRefreshProducts={refreshProducts}
                onRefreshCategories={refreshCategories}
                onRefreshReviews={refreshReviews}
                t={t}
              />
            )}
          </>
        )}
      </main>

      {/* Floating Bottom Navigation */}
      {!selectedProduct && (
        <BottomNav
          currentTab={currentTab}
          onTabChange={changeTab}
          cartCount={cart?.total_items || 0}
          wishlistCount={wishlistIds.length}
          navigationLabel={t.navigation}
          labels={{
            home: t.home,
            wishlist: t.wishlist,
            bag: t.bag,
            settings: t.profile,
          }}
        />
      )}
    </div>
  );
};
