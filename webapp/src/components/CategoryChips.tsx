import React from 'react';
import type { Language } from '../i18n';
import { Category } from '../types';
import { getCategoryName } from '../utils/categoryNames';
import { haptic } from '../utils/telegram';

interface CategoryChipsProps {
  categories: Category[];
  selectedCategory: string | null;
  onSelectCategory: (slug: string | null) => void;
  allLabel: string;
  navigationLabel: string;
  language: Language;
}

export const CategoryChips: React.FC<CategoryChipsProps> = ({
  categories,
  selectedCategory,
  onSelectCategory,
  allLabel,
  navigationLabel,
  language,
}) => {
  const visibleCategories = categories.filter((category) => category.product_count > 0 || category.slug === selectedCategory);
  const choices = [
    { slug: null, label: allLabel, emoji: '🌸' },
    ...visibleCategories.map(({ slug, name, emoji }) => ({ slug, label: getCategoryName(slug, language, name), emoji: emoji || '🌸' })),
  ];

  return (
    <nav aria-label={navigationLabel} className="no-scrollbar flex snap-x snap-proximity items-center gap-2 overflow-x-auto scroll-px-4 px-4 py-3 sm:scroll-px-6 sm:px-6">
      {choices.map(({ slug, label, emoji }) => {
        const isSelected = selectedCategory === slug;
        return (
          <button
            key={slug || 'all'}
            type="button"
            aria-pressed={isSelected}
            onClick={() => {
              haptic.selection();
              onSelectCategory(slug);
            }}
            className={`flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-2xl border px-3.5 text-sm font-extrabold motion-safe:transition-[transform,background-color,box-shadow] motion-safe:active:scale-95 ${
              isSelected
                ? 'border-sakura-darkrose/25 bg-gradient-to-r from-shop-rose to-sakura-darkrose text-white shadow-sakura dark:from-sakura-pink dark:to-sakura-light dark:text-sakura-darkbg'
                : 'border-sakura-pink/45 bg-white/90 text-shop-ink shadow-sakura-sm hover:border-shop-rose hover:text-shop-rose dark:border-sakura-pink/20 dark:bg-sakura-darkcard dark:text-sakura-blush/85'
            }`}
          >
            <span aria-hidden="true">{emoji}</span>
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
};
