import React from 'react';
import { Globe2, Moon, Search, X } from 'lucide-react';
import { PetalCanvas } from './PetalCanvas';
import { SakuraBranchTopRight } from './SakuraBranches';
import { Language, translations } from '../i18n';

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

  return (
    <header className="relative isolate border-b border-shop-line bg-shop-paper dark:border-white/10 dark:bg-sakura-darkbg">
      <div className="relative mx-auto max-w-5xl px-4 sm:px-6">
        <div className="relative isolate flex min-h-[64px] items-center justify-between gap-3 overflow-hidden py-2">
          <div className="pointer-events-none absolute inset-0 -z-10 hidden sm:block" aria-hidden="true">
            <SakuraBranchTopRight className="absolute -right-3 -top-10 h-28 w-52 opacity-20" />
          </div>
          {petalsEnabled && (
            <div className="pointer-events-none absolute inset-0 -z-10 motion-reduce:hidden" aria-hidden="true">
              <PetalCanvas enabled />
            </div>
          )}
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-shop-blush text-shop-rose dark:bg-sakura-darkcardsoft dark:text-sakura-pink" aria-hidden="true">
              <Moon className="h-[17px] w-[17px]" strokeWidth={1.65} />
            </span>
            <h1 className="font-logo text-[1.525rem] font-bold leading-none tracking-tight text-shop-ink dark:text-sakura-blush sm:text-3xl">
              {t.shopName}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => onLanguageChange(nextLanguage[lang])}
            aria-label={`${t.languageSelect} (${lang.toUpperCase()})`}
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-2 text-xs font-bold uppercase text-shop-muted hover:text-shop-rose dark:text-sakura-blush/75 dark:hover:text-sakura-pink"
          >
            <Globe2 className="h-4 w-4" aria-hidden="true" /> {lang}
          </button>
        </div>

        {showSearch && (
          <div role="search" className="relative flex items-center pb-3">
            <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-shop-muted dark:text-sakura-blush/65" aria-hidden="true" />
            <input
              type="search"
              aria-label={t.searchPlaceholder}
              value={searchQuery}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={t.searchPlaceholder}
              className="shop-search min-h-11 w-full rounded-xl border border-shop-line bg-white py-2.5 pl-10 pr-12 text-base text-shop-ink placeholder:text-shop-muted dark:border-white/15 dark:bg-sakura-darkcard dark:text-sakura-blush dark:placeholder:text-sakura-blush/65"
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
