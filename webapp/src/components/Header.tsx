import React from 'react';
import { Globe2, Search, Smartphone, X } from 'lucide-react';
import { PetalCanvas } from './PetalCanvas';
import { SakuraBranchTopRight } from './SakuraBranches';
import { Language, translations } from '../i18n';
import { addToHomeScreen, getTelegramWebApp, haptic, playBoutiqueSound } from '../utils/telegram';

interface HeaderProps {
  lang: Language;
  onLanguageChange: (lang: Language) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  showSearch: boolean;
  petalsEnabled: boolean;
}

const nextLanguage: Record<Language, Language> = { uz: 'ru', ru: 'en', en: 'uz' };

export const Header: React.FC<HeaderProps> = ({
  lang,
  onLanguageChange,
  searchQuery,
  onSearchChange,
  showSearch,
  petalsEnabled,
}) => {
  const t = translations[lang];
  const telegram = getTelegramWebApp();
  const canInstall = Boolean(telegram?.initData && telegram?.addToHomeScreen);

  return (
    <header className="relative isolate overflow-hidden border-b border-sakura-pink/35 bg-gradient-to-b from-sakura-blush via-[#ffedf2] to-sakura-cream shadow-sakura-sm dark:border-sakura-pink/15 dark:from-sakura-darkcard dark:via-sakura-darkcard dark:to-sakura-darkbg">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <SakuraBranchTopRight className="absolute -right-14 -top-7 h-32 w-64 opacity-60 sm:-right-4 sm:h-40 sm:w-80 sm:opacity-75" />
        {petalsEnabled && <PetalCanvas enabled />}
      </div>
      <div className="relative z-10 mx-auto max-w-5xl px-4 sm:px-6">
        <div className="flex min-h-[70px] items-center justify-between gap-2 py-2 sm:gap-4">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <span className="shrink-0 text-[1.4rem] drop-shadow-sm motion-safe:animate-pulse sm:text-2xl" aria-hidden="true">🌙</span>
            <div className="min-w-0">
              <h1 className="pb-1 font-logo text-[clamp(1.2rem,5.1vw,1.8rem)] font-normal leading-[1.2] tracking-tight text-sakura-darkrose dark:text-sakura-pink">
                {t.shopName}
              </h1>
              <p className="text-[11px] font-bold leading-tight text-shop-muted dark:text-sakura-blush/80 sm:text-xs">{t.tagline}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {canInstall && (
              <button
                type="button"
                onClick={() => {
                  haptic.selection();
                  playBoutiqueSound('chime');
                  addToHomeScreen();
                }}
                aria-label={t.installApp}
                className="hidden min-h-11 items-center gap-1.5 rounded-full border border-sakura-pink/50 bg-white/85 px-3 text-xs font-extrabold text-shop-ink shadow-sakura-sm motion-safe:transition-transform motion-safe:active:scale-95 dark:border-sakura-pink/20 dark:bg-sakura-darkcardsoft dark:text-sakura-blush sm:flex"
              >
                <Smartphone className="h-4 w-4 text-shop-rose dark:text-sakura-pink" aria-hidden="true" /> {t.installApp}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                haptic.selection();
                onLanguageChange(nextLanguage[lang]);
              }}
              aria-label={`${t.languageSelect} (${lang.toUpperCase()})`}
              className="flex min-h-11 items-center gap-1.5 rounded-full border border-sakura-pink/50 bg-white/85 px-3 text-xs font-extrabold uppercase text-shop-ink shadow-sakura-sm hover:text-shop-rose motion-safe:transition-transform motion-safe:active:scale-95 dark:border-sakura-pink/20 dark:bg-sakura-darkcardsoft dark:text-sakura-blush"
            >
              <Globe2 className="h-4 w-4 text-shop-rose dark:text-sakura-pink" aria-hidden="true" /> {lang}
            </button>
          </div>
        </div>

        {showSearch && (
          <div role="search" className="relative flex items-center pb-3.5">
            <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-shop-rose dark:text-sakura-pink" aria-hidden="true" />
            <input
              type="search"
              aria-label={t.searchPlaceholder}
              value={searchQuery}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={t.searchPlaceholder}
              className="shop-search min-h-11 w-full rounded-2xl border border-sakura-pink/55 bg-white/95 py-2.5 pl-10 pr-12 text-base text-shop-ink shadow-sakura-sm placeholder:text-shop-muted dark:border-sakura-pink/25 dark:bg-sakura-darkcard dark:text-sakura-blush dark:placeholder:text-sakura-blush/65"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label={t.clearSearch}
                className="absolute right-0 grid min-h-11 min-w-11 place-items-center rounded-xl text-shop-muted hover:text-shop-rose dark:text-sakura-blush/70"
              >
                <X className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
};
