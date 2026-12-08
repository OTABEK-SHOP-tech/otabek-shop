import React from 'react';
import { Heart, House, ShoppingBag, UserRound } from 'lucide-react';
import { haptic } from '../utils/telegram';

const shopTabs = ['home', 'wishlist', 'bag', 'settings'] as const;
type ShopTab = typeof shopTabs[number];
export type TabType = ShopTab | 'contest' | 'reviews' | 'admin';

const tabIcons = { home: House, wishlist: Heart, bag: ShoppingBag, settings: UserRound };

interface BottomNavProps {
  currentTab: TabType;
  onTabChange: (tab: TabType) => void;
  cartCount: number;
  wishlistCount: number;
  navigationLabel: string;
  labels: Record<ShopTab, string>;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  currentTab,
  onTabChange,
  cartCount,
  wishlistCount,
  navigationLabel,
  labels,
}) => {
  const activeTab = currentTab === 'contest' || currentTab === 'reviews' || currentTab === 'admin'
    ? 'settings'
    : currentTab;

  return (
    <nav
      aria-label={navigationLabel}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-sakura-pink/45 bg-white/95 pb-[env(safe-area-inset-bottom,0px)] shadow-sakura-lg backdrop-blur-md dark:border-sakura-pink/20 dark:bg-sakura-darkcard/95"
    >
      <div className="mx-auto grid h-[63px] max-w-md grid-cols-4 gap-1 px-2">
        {shopTabs.map((tab) => {
          const Icon = tabIcons[tab];
          const isActive = activeTab === tab;
          const count = tab === 'bag' ? cartCount : tab === 'wishlist' ? wishlistCount : 0;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => {
                haptic.selection();
                onTabChange(tab);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-extrabold leading-tight motion-safe:transition-[transform,color] motion-safe:active:scale-90 sm:text-xs ${
                isActive ? 'text-shop-rose dark:text-sakura-pink' : 'text-shop-muted hover:text-shop-rose dark:text-sakura-blush/75'
              }`}
            >
              <span className={`relative grid min-h-8 min-w-11 place-items-center rounded-xl motion-safe:transition-[transform,background-color] ${isActive ? 'bg-sakura-blush shadow-sakura-sm motion-safe:-translate-y-0.5 dark:bg-sakura-darkcardsoft' : ''}`}>
                <Icon className="h-5 w-5" strokeWidth={isActive ? 2.15 : 1.8} aria-hidden="true" />
                {count > 0 && (
                  <span key={count} className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-shop-rose px-1 text-[10px] leading-4 text-white shadow-sm motion-safe:animate-scale-in">
                    {count > 99 ? '99+' : count}
                  </span>
                )}
              </span>
              <span>{labels[tab]}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
