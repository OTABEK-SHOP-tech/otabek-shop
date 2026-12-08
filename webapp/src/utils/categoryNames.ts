import type { Language } from '../i18n';

const localCategoryNames: Record<string, Record<Language, string>> = {
  kiyim: { uz: 'Kiyimlar', ru: 'Одежда', en: 'Clothing' },
  idish: { uz: 'Idish-tovoq', ru: 'Посуда', en: 'Tableware' },
  jempir: { uz: 'Jempirlar', ru: 'Джемперы', en: 'Knitwear' },
  wig: { uz: 'Pariklar', ru: 'Парики', en: 'Wigs' },
  scarf: { uz: 'Ro‘mollar', ru: 'Шарфы', en: 'Scarves' },
  sumka: { uz: 'Sumkalar', ru: 'Сумки', en: 'Bags' },
  aksessuar: { uz: 'Aksessuarlar', ru: 'Аксессуары', en: 'Accessories' },
  kurtka: { uz: 'Kurtkalar', ru: 'Куртки', en: 'Jackets' },
  palto: { uz: 'Paltolar', ru: 'Пальто', en: 'Coats' },
  dekor: { uz: 'Dekor', ru: 'Декор', en: 'Decor' },
  kosmetika: { uz: 'Kosmetika', ru: 'Косметика', en: 'Beauty' },
  soat: { uz: 'Soatlar', ru: 'Часы', en: 'Watches' },
  hoodie: { uz: 'Hudilar', ru: 'Худи', en: 'Hoodies' },
  koylak: { uz: 'Ko‘ylaklar', ru: 'Платья', en: 'Dresses' },
  yubka: { uz: 'Yubkalar', ru: 'Юбки', en: 'Skirts' },
  shim: { uz: 'Shimlar', ru: 'Брюки', en: 'Trousers' },
  futbolka: { uz: 'Futbolkalar', ru: 'Футболки', en: 'T-shirts' },
  shoes: { uz: 'Poyabzal', ru: 'Обувь', en: 'Shoes' },
  boshqa: { uz: 'Boshqa', ru: 'Другое', en: 'Other' },
};

export function getCategoryName(slug: string, language: Language, name?: string): string {
  const normalizedSlug = slug.replace(/^#/, '').trim().toLowerCase();
  const customName = name?.trim().replace(/^#\s*/, '');
  return localCategoryNames[normalizedSlug]?.[language] || customName || normalizedSlug.replace(/[_-]+/g, ' ');
}
