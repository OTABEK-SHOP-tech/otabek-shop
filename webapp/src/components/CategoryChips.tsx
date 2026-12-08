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
    { slug: null, label: allLabel },
    ...visibleCategories.map(({ slug, name }) => ({ slug, label: getCategoryName(slug, language, name) })),
  ];

  return (
    <nav aria-label={navigationLabel} className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 py-2.5 sm:px-6">
      {choices.map(({ slug, label }) => {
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
            className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-bold ${
              isSelected
                ? 'border-shop-ink bg-shop-ink text-white dark:border-sakura-blush dark:bg-sakura-blush dark:text-shop-ink'
                : 'border-shop-line bg-white text-shop-muted hover:border-shop-rose hover:text-shop-rose dark:border-white/15 dark:bg-sakura-darkcard dark:text-sakura-blush/80'
            }`}
          >
            {label}
          </button>
        );
      })}
    </nav>
  );
};
