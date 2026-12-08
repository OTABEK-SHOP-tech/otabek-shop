import type { Language } from '../i18n';
import type { CartItem, ShopSettings } from '../types';

export const getCargoOptions = (settings: ShopSettings) => [
  { name: 'AVTO', rate: settings.cargo_rate_avto ?? 10000, delivery: settings.delivery_days_avto },
  { name: 'AVIA', rate: settings.cargo_rate_avia ?? 14000, delivery: settings.delivery_days_avia },
];

export function getCartWeight(items: Pick<CartItem, 'qty' | 'weight_grams'>[]): number | null {
  if (items.length === 0) return null;

  let weight = 0;
  for (const item of items) {
    if (!item.weight_grams || item.weight_grams <= 0 || !Number.isFinite(item.weight_grams)
        || !Number.isSafeInteger(item.qty) || item.qty < 1) {
      return null;
    }
    weight += item.weight_grams * item.qty;
  }
  return weight > 0 && Number.isFinite(weight) ? weight : null;
}

const nonApparel = new Set([
  'idish', 'boshqa', 'sumka', 'aksessuar', 'kosmetika', 'wig', 'scarf', 'soat', 'dekor',
]);
const apparelSizes = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'];

export function hasRegularApparelSizes(category: string, sizes: string[]): boolean {
  return category !== 'shoes' && !nonApparel.has(category)
    && sizes.some((size) => apparelSizes.includes(size));
}

export function nearestApparelSize(recommendation: string, sizes: string[]): string | undefined {
  const target = apparelSizes.indexOf(recommendation);
  const available = sizes.filter((size) => apparelSizes.includes(size));
  return available.reduce<string | undefined>((best, size) => {
    if (!best) return size;
    const distance = Math.abs(apparelSizes.indexOf(size) - target);
    const bestDistance = Math.abs(apparelSizes.indexOf(best) - target);
    return distance < bestDistance ? size : best;
  }, undefined);
}

const copy = {
  uz: {
    back: 'Orqaga', ask: 'Adminga yozish', dimensions: "O‘lchami", capacity: "Sig‘imi", pieces: 'To‘plam', count: 'dona',
    shipping: 'Kargo alohida to‘lanadi', estimate: 'Taxminiy kargo', unknownWeight: "Aniq narx tortilgandan keyin ma’lum bo‘ladi.",
    fitGuide: 'Razmerni aniqlash', fitTitle: 'Razmer bo‘yicha yordam', height: 'Bo‘y', weight: 'Vazn',
    fitNotice: "Taxminiy razmerni bo‘y va vazningizga qarab ko‘rsatamiz.", suggestedSize: 'Mavjud razmerlardan tavsiya', chooseSize: 'Razmerni tanlash',
    zoom: 'Rasmni kattalashtirish', photo: 'Rasm', close: 'Yopish', share: 'Stories’ga ulashish',
    shareSuccess: 'Stories’ga ulashildi.', shareUnavailable: 'Stories’ga ulashish Telegram mobil ilovasida ishlaydi.',
    favorite: 'Sevimlilarga qo‘shish', unfavorite: 'Sevimlilardan olish', payNow: 'Hozir to‘lanadi',
    adding: 'Qo‘shilmoqda…', addError: 'Mahsulot savatga qo‘shilmadi. Qayta urinib ko‘ring.',
    checkout: 'Buyurtma berish', submitting: 'Buyurtma yuborilmoqda…', discounts: 'Kupon va keshbek',
    clear: 'Savatni tozalash', openTelegram: 'Buyurtma berish uchun do‘konni Telegram orqali oching.',
    orderError: 'Buyurtma yuborilmadi. Qaytadan urinib ko‘ring.', subtotal: 'Mahsulotlar jami',
    addOne: 'Bittaga oshirish', removeOne: 'Bittaga kamaytirish', remove: 'Olib tashlash', telegram: 'Telegram’da ochish',
    coupon: 'Kupon', couponCode: 'Kupon kodi', apply: 'Qo‘llash', applied: 'Qo‘llandi', couponTarget: 'Chegirma qo‘llanadigan mahsulot',
    couponError: 'Kuponni tekshirib bo‘lmadi.', couponPending: 'Davom etishdan avval kuponni qo‘llang yoki kodni olib tashlang.',
    cashback: 'Keshbek', cashbackBalance: 'Balans', useCashback: 'Keshbekdan foydalanish',
    receipt: 'Botga chek yuborish', receiptHelp: 'To‘lovdan keyin chekni botga yuboring. Admin buyurtmani shundan so‘ng ko‘rib chiqadi.',
    card: 'Karta raqami', cardUnavailable: 'To‘lov ma’lumotlarini botdan oling.', receiptPending: 'Chek kutilmoqda',
    tracking: 'Kargo holati', orderDetails: 'Buyurtma tafsilotlari', copyError: 'Nusxalab bo‘lmadi.',
  },
  ru: {
    back: 'Назад', ask: 'Написать', dimensions: 'Размеры', capacity: 'Объём', pieces: 'Комплект', count: 'шт.',
    shipping: 'Доставка оплачивается отдельно', estimate: 'Примерная стоимость доставки', unknownWeight: 'Точная стоимость станет известна после взвешивания.',
    fitGuide: 'Подобрать размер', fitTitle: 'Подбор размера', height: 'Рост', weight: 'Вес',
    fitNotice: 'Подскажем примерный размер по вашему росту и весу.', suggestedSize: 'Рекомендуемый размер из доступных', chooseSize: 'Выбрать размер',
    zoom: 'Увеличить фото', photo: 'Фото', close: 'Закрыть', share: 'Поделиться в Stories',
    shareSuccess: 'Опубликовано в Stories.', shareUnavailable: 'Истории доступны в мобильном приложении Telegram.',
    favorite: 'В избранное', unfavorite: 'Убрать из избранного', payNow: 'К оплате сейчас',
    adding: 'Добавляем…', addError: 'Не удалось добавить товар в корзину. Попробуйте снова.',
    checkout: 'Оформить заказ', submitting: 'Отправляем заказ…', discounts: 'Купон и кешбэк',
    clear: 'Очистить корзину', openTelegram: 'Откройте магазин в Telegram, чтобы сделать заказ.',
    orderError: 'Заказ не отправлен. Попробуйте снова.', subtotal: 'Стоимость товаров',
    addOne: 'Добавить один', removeOne: 'Убрать один', remove: 'Удалить', telegram: 'Открыть в Telegram',
    coupon: 'Купон', couponCode: 'Код купона', apply: 'Применить', applied: 'Применено', couponTarget: 'Товар со скидкой',
    couponError: 'Не удалось проверить купон.', couponPending: 'Примените купон или удалите код перед оформлением.',
    cashback: 'Кешбэк', cashbackBalance: 'Баланс', useCashback: 'Использовать кешбэк',
    receipt: 'Отправить чек боту', receiptHelp: 'После оплаты отправьте чек боту. Затем администратор проверит заказ.',
    card: 'Номер карты', cardUnavailable: 'Реквизиты для оплаты доступны в боте.', receiptPending: 'Ожидаем чек',
    tracking: 'Статус доставки', orderDetails: 'Детали заказа', copyError: 'Не удалось скопировать.',
  },
  en: {
    back: 'Back', ask: 'Message us', dimensions: 'Dimensions', capacity: 'Capacity', pieces: 'Set', count: 'pcs',
    shipping: 'Shipping is paid separately', estimate: 'Estimated shipping', unknownWeight: 'The exact fee is set after weighing.',
    fitGuide: 'Find my size', fitTitle: 'Size guide', height: 'Height', weight: 'Weight',
    fitNotice: 'Get an approximate recommendation based on your height and weight.', suggestedSize: 'Recommended available size', chooseSize: 'Choose size',
    zoom: 'Enlarge image', photo: 'Photo', close: 'Close', share: 'Share to Stories',
    shareSuccess: 'Shared to Stories.', shareUnavailable: 'Sharing to Stories is available in the Telegram mobile app.',
    favorite: 'Add to favorites', unfavorite: 'Remove from favorites', payNow: 'Pay now',
    adding: 'Adding…', addError: 'Could not add the item to your bag. Please try again.',
    checkout: 'Place order', submitting: 'Placing order…', discounts: 'Coupon and cashback',
    clear: 'Clear cart', openTelegram: 'Open the shop in Telegram to place your order.',
    orderError: 'The order could not be sent. Please try again.', subtotal: 'Item subtotal',
    addOne: 'Increase quantity', removeOne: 'Decrease quantity', remove: 'Remove', telegram: 'Open in Telegram',
    coupon: 'Coupon', couponCode: 'Coupon code', apply: 'Apply', applied: 'Applied', couponTarget: 'Item to discount',
    couponError: 'Could not verify the coupon.', couponPending: 'Apply the coupon or remove the code before placing your order.',
    cashback: 'Cashback', cashbackBalance: 'Balance', useCashback: 'Use cashback',
    receipt: 'Send receipt to bot', receiptHelp: 'After paying, send your receipt to the bot so the shop can review your order.',
    card: 'Card number', cardUnavailable: 'Get the payment details from the bot.', receiptPending: 'Awaiting receipt',
    tracking: 'Delivery status', orderDetails: 'Order details', copyError: 'Could not copy.',
  },
};

export const commerceCopy = (language: Language) => copy[language];

export const cargoStages = [
  { key: 'china_warehouse', uz: 'Xitoy ombori', ru: 'Склад в Китае', en: 'Warehouse in China' },
  { key: 'in_transit_border', uz: 'Chegara', ru: 'На границе', en: 'At the border' },
  { key: 'customs_clearance', uz: 'Bojxona', ru: 'Таможня', en: 'Customs clearance' },
  { key: 'tashkent_hub', uz: 'Toshkent ombori', ru: 'Склад в Ташкенте', en: 'Warehouse in Tashkent' },
  { key: 'delivering', uz: 'Yetkazilmoqda', ru: 'Доставляется', en: 'Out for delivery' },
];
