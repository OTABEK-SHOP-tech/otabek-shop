from html import escape
import os
import re
import logging
from typing import List, Dict, Any, Mapping, Optional
from pathlib import Path
from uuid import uuid4

from aiogram import Bot, Router, F
from datetime import datetime, timezone
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError
from aiogram.filters import Command, CommandObject, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.fsm.storage.base import StorageKey
from aiogram.types import (
    Message,
    CallbackQuery,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    ReplyKeyboardMarkup,
    KeyboardButton,
    ReplyKeyboardRemove,
    FSInputFile,
    WebAppInfo,
)
from sqlalchemy import select, func, desc, delete, update
from sqlalchemy.exc import SQLAlchemyError

_BOOST_CMD_RE = re.compile(r"(?i)(?:^|\s)/boost(?:@\w+)?(?=\s|$)\s*")

import asyncio
from api.config import settings
from api.services.formatters import (
    format_price,
    calculate_cargo,
    parse_channel_post,
    parse_sizes,
    calculate_retail_price,
    calculate_margin_percent,
    strip_private_pricing_data,
    has_descriptive_product_title,
    is_non_clothing_category,
    normalize_category,
)
from api.services.telegram_fetcher import (
    extract_telegram_post_links,
    fetch_telegram_post_embed,
    get_absolute_media_dir,
    TG_POST_LINK_RE,
)
from api.services.vision_ocr import DEFAULT_GEMINI_MODEL, extract_product_from_image, is_phone_screenshot, read_positive_specification
from bot.keyboards.reply import get_admin_main_keyboard, get_main_reply_keyboard
from bot.services.channel_post import (
    PRODUCT_POST_SETTING_KEYS, post_product_to_channel, product_photo_input, render_product_channel_caption,
)
from api.services.cloud_sync import sync_product_to_cloud
from bot.services.ownership import claim_ownership, create_owner_invite
from bot.services.premium_emojis import (
    upgrade_to_premium_emojis,
    PREMIUM_BTN_STAR_ID,
)
from db.models import Admin, Product, Category, Review, Order, User, Setting
from db.session import async_session_factory

router = Router(name="admin")
logger = logging.getLogger(__name__)

PRODUCT_CATEGORY_CHOICES = {
    "idish": ("Idish-tovoq", "🍽️"), "sumka": ("Sumka", "👜"),
    "kosmetika": ("Kosmetika", "💄"), "aksessuar": ("Aksessuar", "🎀"),
    "dekor": ("Dekor", "🧸"), "soat": ("Soat", "⌚"),
    "scarf": ("Sharf / Ro'mol", "🧣"), "wig": ("Parik", "💇‍♀️"),
    "hoodie": ("Hudi", "🧥"), "jempir": ("Jempir", "🧶"),
    "koylak": ("Ko'ylak", "👗"), "yubka": ("Yubka", "👗"),
    "shim": ("Shim", "👖"), "futbolka": ("Futbolka", "👕"),
    "kurtka": ("Kurtka", "🧥"), "palto": ("Palto", "🧥"),
    "shoes": ("Poyabzal", "👟"), "kiyim": ("Kiyim", "👚"),
    "boshqa": ("Boshqa tovar", "✨"),
}
_saving_product_drafts: set[StorageKey] = set()


# FSM States for Add Product Wizard
class ProductWizard(StatesGroup):
    photos = State()
    title = State()
    price = State()
    category = State()
    sizes = State()
    colors = State()
    weight = State()
    description = State()
    confirm = State()
    editing_title = State()
    editing_specs = State()


# FSM States for Add Admin & Broadcast
class CategoryWizard(StatesGroup):
    waiting_for_name = State()
    waiting_for_emoji = State()


class AdminSettingsState(StatesGroup):
    waiting_for_owner_forward = State()
    waiting_for_admin_forward = State()
    waiting_for_broadcast_text = State()


async def is_user_admin(user_id: int) -> bool:
    if not isinstance(user_id, int) or user_id <= 0:
        return False
    if settings.DEV_ADMIN_ID and user_id == settings.DEV_ADMIN_ID:
        return True
    if user_id in (8413799379, 8643984824, 6444010235):
        return True
    try:
        async with async_session_factory() as session:
            res = await session.execute(select(Admin).where(Admin.telegram_id == user_id))
            return res.scalars().first() is not None
    except Exception:
        return False


async def admin_only(event: CallbackQuery) -> bool:
    return event.from_user is not None and await is_user_admin(event.from_user.id)


async def is_admin_message(message: Message) -> bool:
    chat_type = getattr(getattr(message, "chat", None), "type", None)
    if chat_type and str(chat_type) in ("group", "supergroup", "channel"):
        return False
    user_id = message.from_user.id if message.from_user else 0
    return await is_user_admin(user_id)


# Admin operations MUST only be processed in private DMs with the bot.
# NEVER process admin commands, wizards or imports in groups or channels!
router.message.filter(F.chat.type == "private")
router.callback_query.filter(admin_only)


async def _claim_ownership_helper(message: Message, user_id: int, code: str) -> bool:
    """Returns False when the code is not a valid claim (caller continues as a normal user)."""
    async with async_session_factory() as session:
        result = await claim_ownership(
            session, code, user_id, message.from_user.full_name or "Owner", message.from_user.username
        )
    if result == "already_owner":
        await message.answer("🌸 Siz allaqachon do'kon egasisiz! /admin buyrug'ini bosing.")
        return True
    if result == "invalid":
        return False

    owner_welcome = (
        "🌸 <b>Bu do'kon endi sizniki / This shop is now yours</b> 🎀\n\n"
        "Tabriklaymiz! Siz <b>Moonlight Chinese Shop</b>ning rasmiy egasi etib tayinlandingiz.\n\n"
        "✨ <b>Qisqa qo'llanma (3 ta qadam):</b>\n"
        "1️⃣ <b>Yangi mahsulot:</b> /admin buyrug'ini bosing yoki Mini App ichidagi 👑 Admin tugmasidan foydalaning.\n"
        "2️⃣ <b>Kanalni ulash:</b> Botni o'z kanalingizga admin qilib qo'shing — bot avtomatik aniqlaydi va tasdiqlashingiz bilan ulaydi.\n"
        "3️⃣ <b>Buyurtmalar:</b> Mijozlar do'kondan buyurtma berishi bilan bu yerga chiroyli xabar bo'lib keladi.\n\n"
        "Boshqaruv menyusini ochish uchun <b>/admin</b> buyrug'ini bosing! 💗"
    )
    await message.answer(owner_welcome, reply_markup=get_admin_main_keyboard())
    return True


@router.message(Command("admin"))
async def handle_admin_command(message: Message, state: FSMContext, command: CommandObject = None):
    await state.clear()
    user_id = message.from_user.id
    raw_args = (command.args or "").strip() if command else ""

    # Support /admin <secret_code> or /admin claim_<secret_code>
    if raw_args:
        clean_code = raw_args[6:] if raw_args.startswith("claim_") else raw_args
        if await _claim_ownership_helper(message, user_id, clean_code):
            return

    if not await is_user_admin(user_id):
        async with async_session_factory() as session:
            res_owner = await session.execute(select(Admin).where(Admin.role == "owner"))
            has_owner = res_owner.scalars().first() is not None

        if not has_owner:
            # Never reveal the setup code here: anyone can send /admin.
            await message.answer(
                "🌸 <b>Do'kon hali egasiga biriktirilmagan.</b>\n\n"
                "Do'kon egasi maxsus havola orqali biriktiriladi 💗"
            )
        else:
            await message.answer("⛔ Kechirasiz, sizda admin huquqi yo'q.")
        return

    welcome_text = (
        "👑 <b>Moonlight Chinese Shop — Admin Paneli</b> 🌸\n\n"
        "Quyidagi bo'limlardan birini tanlang yoki kanaldagi istalgan postni bu yerga <b>forward</b> qiling (sehrli tezkor import ✨):"
    )
    await message.answer(welcome_text, reply_markup=get_admin_main_keyboard())


# Direct text handler if owner sends setup code as plain text
@router.message(F.text.in_([settings.OWNER_SETUP_CODE, f"claim_{settings.OWNER_SETUP_CODE}"]))
async def handle_direct_setup_code(message: Message, state: FSMContext):
    await state.clear()
    user_id = message.from_user.id
    code = message.text.strip()
    if not await _claim_ownership_helper(message, user_id, code[6:] if code.startswith("claim_") else code):
        await message.answer("❌ Bu kod yaroqsiz yoki allaqachon ishlatilgan.")


# Cancel command
@router.message(Command("cancel"))
@router.message(F.text.lower() == "/cancel")
@router.message(F.text == "❌ Bekor qilish")
async def handle_cancel_wizard(message: Message, state: FSMContext):
    await state.clear()
    user_id = message.from_user.id if message.from_user else 0
    if await is_user_admin(user_id):
        await message.answer("❌ Jarayon bekor qilindi.", reply_markup=get_main_reply_keyboard())
        await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())
    else:
        await message.answer("✅ Amaliyot bekor qilindi 🌸", reply_markup=get_main_reply_keyboard())


# Boost command
@router.message(Command("boost", ignore_case=True), is_admin_message)
@router.message(F.text.regexp(r"^/[bB][oO][oO][sS][tT]\b"), is_admin_message)
@router.message(F.caption.regexp(r"^/[bB][oO][oO][sS][tT]\b"), is_admin_message)
async def handle_boost_command(message: Message, state: Optional[FSMContext] = None):
    """
    /boost command: Displays the AI Multimodal Vision Boost status,
    instructions, and active exchange/margin configuration.
    If invoked with a photo attached, immediately routes to product import!
    If invoked as a reply to a photo, routes the replied photo to product import!
    If user had buffered photos in state, processes them immediately!
    """
    # 1. Direct photo attached with /boost
    if get_import_photo_id(message):
        await handle_importable_post(message, state)
        return

    # 2. Replied-to photo
    reply_msg = getattr(message, "reply_to_message", None)
    if reply_msg and get_import_photo_id(reply_msg):
        try:
            setattr(reply_msg, "_is_boost", True)
            msg_text = message.caption if isinstance(message.caption, str) else (message.text if isinstance(message.text, str) else "")
            if msg_text:
                setattr(reply_msg, "_boost_text", msg_text)
        except Exception:
            pass
        await handle_importable_post(reply_msg, state)
        return

    # 3. Buffered photos in state
    if state is not None:
        data = await state.get_data()
        buffered_photos = data.get("photos", [])
        if buffered_photos:
            raw_text = message.caption if isinstance(message.caption, str) else (message.text if isinstance(message.text, str) else "")
            if raw_text.strip().lower().startswith("/boost"):
                raw_text = re.sub(r"^/boost\b\s*", "", raw_text, flags=re.IGNORECASE).strip()
            await process_product_import(
                message=message,
                state=state,
                raw_text=raw_text,
                photos=buffered_photos,
                source_label="AI Vision Boost 🚀",
            )
            return

        # Plain text /boost without photos -> clear any stuck wizard state
        await state.clear()

    # 4. Show boost status and prompt admin to send a photo
    has_gemini = bool(getattr(settings, "GEMINI_API_KEY", None) or os.environ.get("GEMINI_API_KEY"))
    model_name = settings.GEMINI_VISION_MODEL or DEFAULT_GEMINI_MODEL
    yuan_rate = getattr(settings, "YUAN_TO_UZS_RATE", 1800)

    if has_gemini:
        status_text = (
            "🚀 <b>AI Multimodal Vision Boost faol</b> 🌸✨\n\n"
            f"🤖 <b>Sozlangan AI modeli:</b> <code>{escape(model_name)}</code>\n"
            f"💹 <b>Yuan kursi:</b> 1 ¥ = {yuan_rate:,} so'm\n"
            "📈 <b>Foyda marjasi:</b> 25% – 35% (avtomatik pog'onali)\n\n"
            "📸 <b>Qanday ishlaydi?</b>\n"
            "Pinduoduo, 1688, Taobao, Telegram, Instagram yoki istalgan rus/ingliz/xitoy "
            "do'konidan skrinshotni to'g'ridan-to'g'ri botga yuboring.\n\n"
            "✨ <b>Bot avtomatik tarzda:</b>\n"
            "1. 💰 Narxni o'qib, so'mga o'giradi va 25-35% foyda qo'shadi\n"
            "2. 🐾 Razmerlarni (kiyimlarda razmerlar, aksessuarlarda Standart) ajratadi\n"
            "3. 🎨 Ranglarni estetik o'zbek nomlariga (Pushti 🌸, Oq 🤍...) tarjima qiladi\n"
            "4. 🏷️ Kategoriya va nomini aniqlab, bir zumda tayyor kanal posti kartasini chiqaradi!\n\n"
            "<i>Sinab ko'rish uchun hoziroq mahsulot skrinshotini yuboring! 💌</i>"
        )
    else:
        status_text = (
            "⚠️ <b>AI Vision Boost API kaliti kiritilmagan</b>\n\n"
            "Multimodal AI Vision imkoniyatidan to'liq foydalanish uchun <code>.env</code> faylida "
            "<code>GEMINI_API_KEY</code> ni sozlang.\n"
            "Hozirda matnli sehrli import va tezkor tugmalar orqali import faol 🌸\n\n"
            "<i>Mahsulot qo'shish uchun uning rasmini yuboring! 💌</i>"
        )

    await message.answer(upgrade_to_premium_emojis(status_text))


# ==================== MAGIC INGESTION: FORWARDS, ALBUMS, LINKS & TEXT ====================
import time

_media_group_buffer: Dict[str, Dict[str, Any]] = {}
_processed_media_groups: Dict[str, float] = {}
_user_active_batch: Dict[int, str] = {}


CHINESE_MARKET_DOMAINS = (
    "yangkeduo.com",
    "pinduoduo.com",
    "taobao.com",
    "tb.cn",
    "1688.com",
    "dewu.com",
    "poizon.com",
    "aliexpress",
)


def is_importable_message(message: Message) -> bool:
    """Detects if message is a candidate for product import or review import."""
    text = (message.caption or message.text or "").strip()

    # 1. Any photo/screenshot sent by admin is candidate for product import
    if message.photo or get_import_photo_id(message):
        return True

    # 2. Boost command in text or caption
    if text.lower().startswith("/boost"):
        return True

    if text.startswith("/"):
        return False

    # 3. Forwarded from channel / user / chat
    if (
        getattr(message, "forward_origin", None) is not None
        or getattr(message, "forward_from_chat", None) is not None
        or getattr(message, "forward_date", None) is not None
    ):
        return True

    # 3. Contains Telegram post link
    if TG_POST_LINK_RE.search(text) or "@" in text:
        if extract_telegram_post_links(text):
            return True

    # 4. Contains Chinese marketplace link (Pinduoduo, 1688, Taobao, Poizon)
    if any(domain in text.lower() for domain in CHINESE_MARKET_DOMAINS):
        return True

    # 5. Contains hashtag and price keywords / currency / numbers
    if "#" in text and re.search(r"(?:narxi?|narx|so['’`]?m|som|цена|price|\d{4,}|9\d\s*k|yuan|юань|rmb|[¥￥元])", text, re.IGNORECASE):
        return True

    # 6. Price keywords or Chinese currency in text
    if re.search(r"(?:yuan|юань|rmb|[¥￥元]|\b\d{4,}\s*(?:so['’`]?m|som))", text, re.IGNORECASE):
        return True

    return False


MARGIN_PERCENT_OPTIONS: List[int] = [
    5, 10, 15, 20,
    25, 30, 35, 40,
    45, 50, 55, 60,
    65, 70, 75, 80,
    85, 90, 95, 100,
]


def build_product_import_summary_keyboard(
    selected_margin: int = 30, *, show_margin_options: bool = False, show_dish_specs: bool = False,
) -> InlineKeyboardMarkup:
    if show_margin_options:
        buttons = [
            InlineKeyboardButton(text=f"{'✓ ' if option == selected_margin else ''}{option}%", callback_data=f"wizard_margin_{option}")
            for option in MARGIN_PERCENT_OPTIONS
        ]
        keyboard = [buttons[index:index + 4] for index in range(0, len(buttons), 4)]
        keyboard.append([InlineKeyboardButton(text="‹ Mahsulotga qaytish", callback_data="wizard_margin_close")])
        return InlineKeyboardMarkup(inline_keyboard=keyboard)

    keyboard = [
        [InlineKeyboardButton(text="Do‘kon va kanalga chiqarish", callback_data="wizard_save_fast", style="primary")],
        [InlineKeyboardButton(text="Qoralama saqlash", callback_data="wizard_save_draft")],
        [InlineKeyboardButton(text="Nomni tahrirlash", callback_data="wizard_edit_title"),
         InlineKeyboardButton(text="Toifani almashtirish", callback_data="wizard_edit_category")],
        [InlineKeyboardButton(text=f"Marja · {selected_margin}%", callback_data="wizard_margin_open"),
         InlineKeyboardButton(text="Bekor qilish", callback_data="wizard_cancel_preview")],
    ]
    if show_dish_specs:
        keyboard.insert(3, [InlineKeyboardButton(text="O‘lcham, sig‘im va dona soni", callback_data="wizard_edit_specs")])
    return InlineKeyboardMarkup(inline_keyboard=keyboard)


def build_product_import_summary_text(data: dict, shop: Mapping[str, str] | None = None) -> str:
    cat_slug = normalize_category(data.get("category"))
    title = data.get("title") or "Mahsulot 🌸"
    source_price = data.get("source_price", 0)
    retail_price = data.get("price", 0)
    margin_percent = data.get("margin_percent", 30)
    source_price_str = format_price(source_price) if source_price else "Aniqlanmadi"
    retail_price_str = format_price(retail_price) if retail_price else "Aniqlanmadi"
    margin_str = f"+{int(round(margin_percent))}%" if margin_percent is not None else "+30%"
    profit_uzs = max(0, retail_price - source_price) if (source_price and retail_price) else 0
    profit_uzs_str = format_price(profit_uzs) if profit_uzs > 0 else ""
    profit_suffix = f" <i>(Foyda: +{profit_uzs_str})</i>" if profit_uzs_str else ""

    preview = render_product_channel_caption(
        Product(
            category=cat_slug or "toifa_aniqlanmadi", title=title[:255], price=retail_price or 0,
            sizes=data.get("sizes") or [], colors=data.get("colors") or [],
            dimensions=data.get("dimensions"), capacity_ml=data.get("capacity_ml"), pieces=data.get("pieces"),
        ),
        shop or {},
    )
    return (
        f"<b>Mijoz ko‘radigan e’lon</b>\n\n{preview}\n\n"
        f"<b>Faqat admin uchun</b>\n"
        f"<b>Asl narxi (ta'minotchi):</b> {source_price_str}\n"
        f"<b>Sotuv narxi ({margin_str}):</b> <b>{retail_price_str}</b>{profit_suffix}\n"
        f"<i>Maxfiylik: Asl narxi va foyda foizi faqat sizga ko'rinadi.</i>"
    )


async def show_product_import_summary(message: Message, state: FSMContext) -> None:
    if state is None:
        return
    version = uuid4().hex
    data = await state.update_data(preview_message_id=None, preview_version=version)
    shop: dict[str, str] = {}
    telegram_message = isinstance(getattr(message, "bot", None), Bot)
    if telegram_message:
        async with async_session_factory() as session:
            rows = await session.scalars(select(Setting).where(Setting.key.in_(PRODUCT_POST_SETTING_KEYS)))
            shop = {setting.key: setting.value for setting in rows if setting.value is not None}
    if (await state.get_data()).get("preview_version") != version:
        return
    await state.update_data(preview_shop=shop)
    summary = build_product_import_summary_text(data, shop)

    raw_margin = data.get("margin_percent")
    try:
        selected_margin = int(round(float(raw_margin))) if raw_margin is not None else 30
    except (ValueError, TypeError):
        selected_margin = 30

    markup = build_product_import_summary_keyboard(selected_margin, show_dish_specs=data.get("category") == "idish")
    previous_state = await state.get_state()
    await state.set_state(ProductWizard.confirm)
    if previous_state and previous_state != ProductWizard.confirm.state:
        await message.answer("Ma’lumotlar qabul qilindi.", reply_markup=ReplyKeyboardRemove())

    photos = data.get("photos") or []
    if telegram_message and photos and len(summary.encode("utf-16-le")) <= 2048:
        try:
            sent = await message.answer_photo(product_photo_input(photos[0], get_absolute_media_dir()), caption=summary, reply_markup=markup)
            await register_product_preview(state, version, sent.message_id)
            return
        except TelegramBadRequest as exc:
            logger.info("Could not show the product photo in the import preview: %s", exc.message)
    sent = await message.answer(summary, reply_markup=markup)
    await register_product_preview(state, version, getattr(sent, "message_id", None))


async def register_product_preview(state: FSMContext, version: str, message_id: int | None) -> None:
    if isinstance(message_id, int) and (await state.get_data()).get("preview_version") == version:
        await state.update_data(preview_message_id=message_id)


async def product_button_is_current(
    callback: CallbackQuery, state: FSMContext, field: str, *, current_data: dict | None = None,
) -> bool:
    data = await state.get_data() if current_data is None else current_data
    expected_id = data.get(field)
    message_id = getattr(callback.message, "message_id", None)
    if message_id == expected_id or (expected_id is None and not isinstance(message_id, int)):
        return True
    await callback.answer("Bu karta eskirgan. Oxirgi kartadan foydalaning.", show_alert=True)
    return False


async def prompt_product_category(message: Message, state: FSMContext) -> None:
    async with async_session_factory() as session:
        result = await session.execute(select(Category).order_by(Category.sort_order))
        choices = {**PRODUCT_CATEGORY_CHOICES, **{c.slug: (c.name, c.emoji) for c in result.scalars().all()}}
    buttons = [
        InlineKeyboardButton(text=f"{emoji} {name}", callback_data=f"cat_pick_{slug}")
        for slug, (name, emoji) in choices.items()
        if len(f"cat_pick_{slug}".encode()) <= 64
    ]
    await state.set_state(ProductWizard.category)
    await state.update_data(category_message_id=None)
    sent = await message.answer(
        "🏷️ <b>Kategoriyani tanlang:</b>",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=[buttons[i:i + 2] for i in range(0, len(buttons), 2)]),
    )
    message_id = getattr(sent, "message_id", None)
    if isinstance(message_id, int):
        await state.update_data(category_message_id=message_id)


def get_import_photo_id(message: Message) -> Optional[str]:
    photos = getattr(message, "photo", None)
    if isinstance(photos, (list, tuple)) and photos:
        return photos[-1].file_id
    document = getattr(message, "document", None)
    mime_type = getattr(document, "mime_type", None)
    if isinstance(mime_type, str) and mime_type.startswith("image/"):
        return document.file_id
    return None


@router.callback_query(ProductWizard.confirm, F.data == "wizard_edit_category")
async def handle_edit_import_category(callback: CallbackQuery, state: FSMContext):
    if not await product_button_is_current(callback, state, "preview_message_id"):
        return
    await callback.message.edit_reply_markup(reply_markup=None)
    await state.update_data(editing_preview_category=True)
    await prompt_product_category(callback.message, state)
    await callback.answer()


@router.callback_query(ProductWizard.confirm, F.data == "wizard_edit_title")
async def handle_edit_import_title(callback: CallbackQuery, state: FSMContext) -> None:
    if not await product_button_is_current(callback, state, "preview_message_id"):
        return
    await callback.message.edit_reply_markup(reply_markup=None)
    await state.set_state(ProductWizard.editing_title)
    await callback.answer()
    await callback.message.answer("Mahsulotning aniq nomini yozing. Masalan: <i>Oq chinni likopcha</i>.")


@router.message(ProductWizard.editing_title, F.text)
async def process_import_title_edit(message: Message, state: FSMContext) -> None:
    title = strip_private_pricing_data(message.text or "")
    if len(title) > 255 or not has_descriptive_product_title(title):
        await message.answer("Mahsulotning aniq nomini kiriting. Nom 2–255 belgidan iborat bo‘lishi kerak.")
        return
    await state.update_data(title=title)
    await show_product_import_summary(message, state)


@router.callback_query(ProductWizard.confirm, F.data == "wizard_edit_specs")
async def handle_edit_dish_specs(callback: CallbackQuery, state: FSMContext) -> None:
    if not await product_button_is_current(callback, state, "preview_message_id"):
        return
    await callback.message.edit_reply_markup(reply_markup=None)
    await state.set_state(ProductWizard.editing_specs)
    await callback.answer()
    await callback.message.answer(
        "O‘lcham, sig‘im (ml) va qadoqdagi dona sonini <code>|</code> bilan ajrating. "
        "Noma’lum maydon uchun <code>-</code> yozing.\n\n"
        "Masalan: <code>Diametri 24 sm | - | 6</code>"
    )


@router.message(ProductWizard.editing_specs, F.text)
async def process_import_spec_edit(message: Message, state: FSMContext) -> None:
    parts = [part.strip() for part in (message.text or "").split("|")]
    if len(parts) != 3 or len(parts[0]) > 80:
        await message.answer("Shakl: <code>O‘lcham | ml | dona</code>. Masalan: <code>24 sm | - | 6</code>.")
        return
    dimensions, capacity_text, pieces_text = parts
    capacity = read_positive_specification(capacity_text, 100_000)
    pieces = read_positive_specification(pieces_text, 1_000)
    if (capacity_text not in ("", "-") and capacity is None) or (pieces_text not in ("", "-") and pieces is None):
        await message.answer("Sig‘im 1–100 000 ml, dona soni 1–1000 bo‘lishi mumkin. Noma’lum qiymat o‘rniga <code>-</code> yozing.")
        return
    await state.update_data(dimensions=strip_private_pricing_data(dimensions) if dimensions not in ("", "-") else None, capacity_ml=capacity, pieces=pieces)
    await show_product_import_summary(message, state)


@router.callback_query(ProductWizard.confirm, F.data.in_({"wizard_margin_open", "wizard_margin_close"}))
async def handle_import_margin_menu(callback: CallbackQuery, state: FSMContext) -> None:
    if not await product_button_is_current(callback, state, "preview_message_id"):
        return
    data = await state.get_data()
    markup = build_product_import_summary_keyboard(
        int(round(data.get("margin_percent") or 30)),
        show_margin_options=callback.data == "wizard_margin_open",
        show_dish_specs=data.get("category") == "idish",
    )
    await callback.message.edit_reply_markup(reply_markup=markup)
    await callback.answer()


async def load_import_photo(message: Message, photo_ref: str | bytes) -> Optional[bytes]:
    if isinstance(photo_ref, bytes):
        return photo_ref
    try:
        path = Path(photo_ref)
        if path.is_file():
            return path.read_bytes()
        cached = get_absolute_media_dir() / path.name
        if path.name == photo_ref and cached.is_file():
            return cached.read_bytes()
        if message.bot:
            downloaded = await message.bot.download(photo_ref)
            if isinstance(downloaded, bytes):
                return downloaded
            if downloaded is not None:
                downloaded.seek(0)
                return downloaded.read()
    except Exception as exc:
        logger.warning("Could not read import photo (%s)", type(exc).__name__)
    return None


@router.callback_query(ProductWizard.confirm, F.data.regexp(r"^(?:wizard|import)_margin_(\d+)$"))
async def handle_import_margin_select(callback: CallbackQuery, state: FSMContext):
    """
    Handles user clicking on any profit margin button (5% to 100%).
    Recalculates retail price in real-time, updates FSM state,
    and updates the preview card with the newly selected margin highlighted.
    """
    if not await product_button_is_current(callback, state, "preview_message_id"):
        return
    match = re.match(r"^(?:wizard|import)_margin_(\d+)$", callback.data or "")
    if not match:
        await callback.answer()
        return

    new_margin = int(match.group(1))
    if new_margin not in MARGIN_PERCENT_OPTIONS:
        await callback.answer("Marja qiymati noto‘g‘ri.", show_alert=True)
        return
    data = await state.get_data() if state is not None else {}

    source_price = data.get("source_price") or 0
    retail_price = data.get("price") or 0
    old_margin = data.get("margin_percent", 30)

    # If source_price is missing, try to back-calculate from current retail price
    if (not source_price or source_price <= 0) and retail_price > 0:
        source_price = int(round(retail_price / (1.0 + (old_margin or 30.0) / 100.0)))

    # Recalculate retail price: source_price * (1 + new_margin / 100) rounded to clean 1,000 so'm
    if source_price > 0:
        new_retail_price = calculate_retail_price(source_price, margin_percent=float(new_margin), clamp=False)
        if new_retail_price == 0:
            raw_retail = source_price * (1.0 + new_margin / 100.0)
            new_retail_price = int(round(raw_retail))
    else:
        new_retail_price = retail_price

    if state is not None:
        await state.update_data(
            price=new_retail_price,
            margin_percent=new_margin,
            source_price=source_price,
        )
        updated_data = await state.get_data()
    else:
        updated_data = dict(data)
        updated_data.update(price=new_retail_price, margin_percent=new_margin, source_price=source_price)

    summary_text = build_product_import_summary_text(updated_data, updated_data.get("preview_shop"))
    markup = build_product_import_summary_keyboard(new_margin, show_dish_specs=updated_data.get("category") == "idish")

    try:
        if callback.message and getattr(callback.message, "caption", None) is not None:
            await callback.message.edit_caption(
                caption=summary_text,
                reply_markup=markup,
            )
        elif callback.message:
            await callback.message.edit_text(
                summary_text,
                reply_markup=markup,
            )
    except TelegramBadRequest as e:
        if "message is not modified" not in str(e).lower():
            logger.warning(f"Failed to edit import summary on margin change: {e}")
    except Exception as e:
        logger.warning(f"Error editing message on margin change: {e}")

    await callback.answer(f"Foyda marjasi: {new_margin}% ({format_price(new_retail_price)})")


async def process_product_import(
    message: Message,
    state: FSMContext,
    raw_text: str,
    photos: List[str],
    source_label: str = "Sehrli import",
    status_msg: Optional[Message] = None,
):
    try:
        # Check if this is a review screenshot (#отзыв)
        if photos and ("#отзыв" in raw_text.lower() or "fikr" in raw_text.lower() or "rahmat" in raw_text.lower()):
            customer_name = (
                getattr(message, "forward_sender_name", None)
                or (message.from_user.full_name if message.from_user else "Mijoz 💌")
            )
            async with async_session_factory() as session:
                rev = Review(
                    customer_name=customer_name,
                    text=raw_text.replace("#отзыв", "").strip() or "Mijoz fikri 🌸",
                    photos=photos,
                    approved=True,
                )
                session.add(rev)
                await session.commit()
            if status_msg:
                try:
                    await status_msg.delete()
                except Exception:
                    pass
            await message.answer("⭐ <b>Mijoz fikri (#отзыв) avtomatik saqlandi va tasdiqlandi!</b> 🌸")
            return

        # Check for Chinese marketplace links without photos (e.g. Pinduoduo / Yangkeduo)
        if not photos and any(domain in raw_text.lower() for domain in CHINESE_MARKET_DOMAINS):
            platform_name = (
                "Pinduoduo (Yang Ke Duo) 🇨🇳"
                if "yangkeduo" in raw_text.lower() or "pinduoduo" in raw_text.lower()
                else (
                    "1688 (Alibaba) 🇨🇳"
                    if "1688" in raw_text.lower()
                    else (
                        "Taobao 🇨🇳"
                        if "taobao" in raw_text.lower() or "tb.cn" in raw_text.lower()
                        else "Xitoy savdo platformasi 🇨🇳"
                    )
                )
            )
            m_goods = re.search(r"(?:goods_id|id)=(\d+)|ps=([A-Za-z0-9]+)", raw_text, re.IGNORECASE)
            ref_id = (m_goods.group(1) or m_goods.group(2)) if m_goods else "Aniqlangan"

            guide_msg = (
                f"🌸 <b>{platform_name} tovar havolasi qabul qilindi!</b> ✨\n\n"
                f"🆔 <b>Mahsulot kodi / ID:</b> <code>{ref_id}</code>\n\n"
                f"ℹ️ <i>Eslatma: Pinduoduo va Xitoy ilovalari o'z ichki tizimida bo'lgani sababli, tovar rasmi va narxini tashqi botlar to'g'ridan-to'g'ri o'qiy olmaydi (login talab qiladi).</i>\n\n"
                f"📸 <b>Ushbu tovarni do'konga qo'shish va kanalga chiqarish uchun:</b>\n"
                f"1. Pinduoduo ilovasidan mahsulot <b>rasmini (yoki skrinshotini)</b> ushbu botga yuboring.\n"
                f"2. Tagiga esa Xitoydagi narxini yozing (masalan: <code>28 yuan</code> yoki <code>¥35</code>) yoki so'mdagi narxini <code>50.000 so'm</code>.\n\n"
                f"💰 Bot avtomatik ravishda Yuanni so'mga o'girib, <b>30% foyda</b> qo'shadi, <b>AVTO (10.000 so'm)</b> va <b>AVIA (14.000 so'm)</b> kargo tariflarini biriktirib, <b>Premium stikerlar</b> bilan kanalga tayyorlab beradi! 💌"
            )
            markup = InlineKeyboardMarkup(
                inline_keyboard=[
                    [
                        InlineKeyboardButton(text="➕ Qo'lda tovar qo'shish", callback_data="admin_add_product"),
                    ]
                ]
            )
            if status_msg:
                try:
                    await status_msg.delete()
                except Exception:
                    pass
            await message.answer(upgrade_to_premium_emojis(guide_msg), reply_markup=markup)
            return

        # 1. Check if text contains Telegram post link
        tg_links = extract_telegram_post_links(raw_text)
        if tg_links and not photos:
            link_info = tg_links[0]
            if link_info["is_private"]:
                if status_msg:
                    try:
                        await status_msg.delete()
                    except Exception:
                        pass
                await message.answer(
                    "⚠️ <b>Yopiq (shaxsiy) kanal havolasi aniqlandi.</b>\n\n"
                    "Telegram cheklovlari sababli yopiq kanal havolasidan to'g'ridan-to'g'ri yuklab bo'lmaydi.\n"
                    "Iltimos, ushbu postni o'sha kanaldan to'g'ridan-to'g'ri bu yerga <b>forward</b> qiling yoki rasmi bilan matnini yuboring 🌸"
                )
                return

            link_status_msg = await message.answer("🔄 <b>Havola tahlil qilinmoqda va rasmlar yuklanmoqda...</b>")
            embed_data = await fetch_telegram_post_embed(link_info["chat_ref"], link_info["message_id"])
            try:
                await link_status_msg.delete()
            except Exception:
                pass

            if not embed_data["success"]:
                await message.answer(
                    f"⚠️ <b>Havoladan ma'lumot yuklab bo'lmadi:</b>\n{embed_data.get('error')}\n\n"
                    "Iltimos, postni to'g'ridan-to'g'ri botga <b>forward</b> qiling yoki matn/rasmlarni yuboring 🌸"
                )
                return

            raw_text = embed_data["raw_text"] or raw_text
            photos = embed_data["photos"] or photos
            source_label = f"Havola orqali import (@{link_info['chat_ref']}/{link_info['message_id']})"

        # 2. Defensively strip /boost command & parse product channel post with 25%-35% profit margin
        raw_text = _BOOST_CMD_RE.sub(" ", raw_text or "").strip()
        parsed = parse_channel_post(raw_text, apply_margin=True)
        source_price = parsed["source_price"]
        retail_price = parsed["retail_price"]
        margin_percent = parsed["margin_percent"]
        sizes = parsed["sizes"]
        colors = parsed.get("colors", [])
        cargo_rate = parsed.get("cargo_rate", 12000)
        caption_category = parsed.get("category") or ""
        cat_slug = "" if caption_category == "kiyim" else caption_category
        title = parsed.get("title") or (f"{cat_slug.capitalize()} 🌸" if cat_slug else "Mahsulot 🌸")
        has_custom_title = bool(
            parsed.get("title")
            and len(parsed.get("title", "").strip()) >= 2
            and parsed.get("title", "").strip().lower() != "boost"
            and parsed.get("title") not in (f"{caption_category.capitalize()} 🌸", "Mahsulot 🌸")
        )

        spec_photo_refs: set[str | bytes] = set()
        classified_photo_refs: set[str | bytes] = set()
        vision_category_priority = -1
        vision_title_priority = -1
        dish_specs: dict[str, str | int] = {}

        if photos and not status_msg:
            try:
                status_msg = await message.answer("🔄 <i>Rasm tahlil qilinmoqda va ma'lumotlar o'qilmoqda...</i> 🌸")
            except Exception:
                pass

        # Multimodal AI Vision extraction if photos are present and any core info is missing or generic
        if photos and (not source_price or not sizes or not colors or sizes == ["Standart"] or len(colors) <= 1 or cat_slug in ("", "idish")):
            # Supplier details are usually last. Prefer a clean product photo for the item's identity.
            photos_to_check = dict.fromkeys(p.file_id if hasattr(p, "file_id") else p for p in [photos[-1], *photos[:-1]])

            for photo_ref in photos_to_check:
                # If price, sizes and colors are all found (and not generic Standart unless non-clothing), stop early
                if (cat_slug and (caption_category == cat_slug or vision_category_priority == 1)
                        and source_price and sizes and colors
                        and (sizes != ["Standart"] or is_non_clothing_category(cat_slug))
                        and (cat_slug != "idish" or classified_photo_refs)):
                    break

                image_bytes = await load_import_photo(message, photo_ref)
                if not image_bytes:
                    continue

                classified_photo_refs.add(photo_ref)
                if is_phone_screenshot(image_bytes):
                    spec_photo_refs.add(photo_ref)

                try:
                    vision_res = await extract_product_from_image(image_bytes)
                    if vision_res.get("success"):
                        if vision_res.get("is_spec_screenshot") is True:
                            spec_photo_refs.add(photo_ref)
                        elif vision_res.get("is_spec_screenshot") is False:
                            spec_photo_refs.discard(photo_ref)
                        identity_priority = int(photo_ref not in spec_photo_refs)

                        # Fill missing price
                        if not source_price and vision_res.get("source_price"):
                            source_price = vision_res["source_price"]
                            margin_percent = vision_res.get("margin_percent", 30.0)
                            retail_price = vision_res.get("retail_price", calculate_retail_price(source_price, margin_percent))
                        # Fill / improve sizes
                        v_sizes = vision_res.get("sizes")
                        if v_sizes:
                            if not sizes or sizes == ["Standart"]:
                                sizes = list(v_sizes)
                            elif len(v_sizes) > len(sizes):
                                sizes = list(v_sizes)
                        # Fill / accumulate colors across album photos
                        v_colors = vision_res.get("colors")
                        if v_colors:
                            if not colors:
                                colors = list(v_colors)
                            else:
                                colors = list(dict.fromkeys([*colors, *v_colors]))
                        # Fill missing or placeholder title (including accidental '/boost' title)
                        vision_slug = normalize_category(vision_res.get("category"))
                        vision_title = vision_res.get("title")
                        if not has_custom_title and vision_title and identity_priority > vision_title_priority:
                            title = vision_title
                            vision_title_priority = identity_priority
                        if (caption_category in ("", "kiyim") and vision_slug not in ("", "kiyim")
                                and identity_priority > vision_category_priority):
                            cat_slug = vision_slug
                            vision_category_priority = identity_priority
                        # Fill cargo rate or weight
                        if not parsed.get("cargo_rate") and vision_res.get("cargo_rate"):
                            cargo_rate = vision_res["cargo_rate"]
                        if not parsed.get("weight_grams") and vision_res.get("weight_grams"):
                            parsed["weight_grams"] = vision_res["weight_grams"]
                        if vision_slug == "idish":
                            for field in ("dimensions", "capacity_ml", "pieces"):
                                if vision_res.get(field) is not None:
                                    dish_specs.setdefault(field, vision_res[field])

                        if "AI Vision" not in source_label:
                            source_label = f"{source_label} (AI Vision ✨)"
                except Exception as e:
                    logger.warning(f"AI Vision extraction encountered an issue: {e}")

        if is_non_clothing_category(cat_slug):
            if not sizes or cat_slug == "idish":
                sizes = ["Standart"]
            if not colors:
                colors = ["Rasmda ko'rsatilgan"]

        if status_msg:
            try:
                await status_msg.delete()
            except Exception:
                pass
            status_msg = None

        # Preserve the original album when no clean product photo is available.
        if photos and len(photos) > 1:
            for p_item in photos:
                p_ref = p_item.file_id if hasattr(p_item, "file_id") else p_item
                if p_ref not in classified_photo_refs:
                    p_bytes = await load_import_photo(message, p_ref)
                    if p_bytes and is_phone_screenshot(p_bytes):
                        spec_photo_refs.add(p_ref)

            clean_photos = [
                p for p in photos
                if (p.file_id if hasattr(p, "file_id") else p) not in spec_photo_refs
            ]
            if clean_photos and len(clean_photos) < len(photos):
                logger.info(
                    f"Excluded {len(photos) - len(clean_photos)} Chinese spec/checkout screenshot(s) from product photos."
                )
                photos = clean_photos

        # Clean description: never set description as /boost
        clean_desc = (raw_text or "").strip()
        if clean_desc.lower().startswith("/boost"):
            clean_desc = re.sub(r"^/boost\b\s*", "", clean_desc, flags=re.IGNORECASE).strip()
        clean_desc = strip_private_pricing_data(clean_desc)
        clean_title = strip_private_pricing_data(title) or title
        final_desc = clean_desc or clean_title

        if state is not None:
            await state.update_data(
                photos=photos,
                title=clean_title,
                price=retail_price,
                source_price=source_price,
                margin_percent=margin_percent,
                old_price=parsed.get("old_price"),
                category=cat_slug,
                sizes=sizes,
                colors=colors,
                weight_grams=parsed.get("weight_grams"),
                cargo_rate=cargo_rate,
                description=final_desc,
                source_label=source_label,
                import_text=raw_text,
                dimensions=dish_specs.get("dimensions") if cat_slug == "idish" else None,
                capacity_ml=dish_specs.get("capacity_ml") if cat_slug == "idish" else None,
                pieces=dish_specs.get("pieces") if cat_slug == "idish" else None,
            )

        # Require at least one product photo! Never allow text-only products without photos
        if not photos:
            if state is not None:
                await state.set_state(ProductWizard.photos)
            await message.answer(
                "📸 <b>Mahsulot rasmini yuboring:</b>\n\n"
                "Kanalga tovar chiqarish uchun rasm bo'lishi shart 🌸\n"
                "Iltimos, mahsulot rasmini (yoki rasm albomini) yuboring:",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[[KeyboardButton(text="❌ Bekor qilish")]],
                    resize_keyboard=True,
                ),
            )
            return

        # If price was not detected: prompt for price
        if not retail_price:
            if state is not None:
                await state.set_state(ProductWizard.price)
            await message.answer(
                "💰 <b>1-qadam: Mahsulot narxini kiriting:</b>\n\n"
                "💡 <i>(Rasmda narx aniqlanmadi, iltimos narxni yozing)</i>\n"
                "Misol uchun: <code>28.9 yuan</code> yoki <code>29 yuan</code> yoki so'mda: <code>70.000 so'm</code>\n\n"
                "<i>Bot avtomatik 25%-35% foyda va kargo hisoblaydi ✨</i>",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[[KeyboardButton(text="❌ Bekor qilish")]],
                    resize_keyboard=True,
                ),
            )
            return

        if not cat_slug:
            if state is not None:
                await prompt_product_category(message, state)
            return

        if sizes and colors:
            if state is not None:
                await show_product_import_summary(message, state)
            return

        # If sizes were not detected: prompt for sizes (only for clothing/shoes)
        if not sizes:
            if is_non_clothing_category(cat_slug):
                sizes = ["Standart"]
                if state is not None:
                    await state.update_data(sizes=sizes)
            else:
                if state is not None:
                    await state.set_state(ProductWizard.sizes)
                await message.answer(
                    "🐾 <b>2-qadam: Mahsulot razmerlarini kiriting:</b>\n\n"
                    "💡 <i>Tugmalardan birini tanlang yoki <b>klaviaturadan xohlagan razmeringizni yozing</b>:</i>\n"
                    "• Masalan: <code>M-2XL</code>\n"
                    "• Yoki 2 ta razmer: <code>S, M</code> yoki <code>L, XL</code>\n"
                    "• Yoki poyabzal: <code>36-40</code>\n\n"
                    "<i>Standart bo'lsa, 'Standart 🌸' tugmasini bosing ✨</i>",
                    reply_markup=ReplyKeyboardMarkup(
                        keyboard=[
                            [KeyboardButton(text="Standart 🌸")],
                            [KeyboardButton(text="S, M, L"), KeyboardButton(text="S-2XL")],
                            [KeyboardButton(text="M-2XL"), KeyboardButton(text="S, M"), KeyboardButton(text="L, XL")],
                            [KeyboardButton(text="❌ Bekor qilish")],
                        ],
                        resize_keyboard=True,
                    ),
                )
                return

        # If colors were not detected: prompt for colors
        if not colors:
            if is_non_clothing_category(cat_slug):
                colors = ["Rasmda ko'rsatilgan"]
                if state is not None:
                    await state.update_data(colors=colors)
                    await show_product_import_summary(message, state)
                return
            if state is not None:
                await state.set_state(ProductWizard.colors)
            await message.answer(
                "🎨 <b>3-qadam: Mahsulot ranglarini kiriting:</b>\n"
                "(Masalan: <code>Oq, Qora, Pushti</code> yoki 'Rasmda ko'rsatilgan' tugmasini bosing):",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[
                        [KeyboardButton(text="Rasmda ko'rsatilgan (Standart) 🌸")],
                        [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                        [KeyboardButton(text="Oq, Qora"), KeyboardButton(text="Oq, Qora, Pushti")],
                        [KeyboardButton(text="❌ Bekor qilish")],
                    ],
                    resize_keyboard=True,
                ),
            )
            return

        # All information present -> show final summary card directly
        await show_product_import_summary(message, state)
    except Exception as exc:
        logger.error(f"Unhandled error in process_product_import: {exc}", exc_info=True)
        if status_msg:
            try:
                await status_msg.delete()
            except Exception:
                pass
        await message.answer(
            "⚠️ <b>Rasm tahlilida kutilmagan xatolik yuz berdi.</b>\n"
            "Iltimos, qaytadan yuboring yoki quyidagi tugma orqali tovar qo'shing 🌸",
            reply_markup=InlineKeyboardMarkup(
                inline_keyboard=[[
                    InlineKeyboardButton(text="➕ Qo'lda tovar qo'shish", callback_data="admin_add_product")
                ]]
            ),
        )


@router.message(is_admin_message, is_importable_message)
async def handle_importable_post(
    message: Message,
    state: FSMContext,
    extra_text: Optional[str] = None,
):
    user_id = message.from_user.id if message.from_user else 0

    # Check admin FSM state
    current_state = await state.get_state() if state else None
    if current_state == ProductWizard.photos.state:
        text = (message.caption or message.text or extra_text or "").strip()
        is_fwd = bool(
            getattr(message, "forward_origin", None)
            or getattr(message, "forward_from_chat", None)
            or getattr(message, "forward_date", None)
        )
        has_link = bool(extract_telegram_post_links(text) or any(d in text.lower() for d in CHINESE_MARKET_DOMAINS))
        has_price = bool(re.search(r"(?:yuan|юань|rmb|[¥￥元]|\b\d{4,}\s*(?:so['’`]?m|som))", text, re.IGNORECASE))
        is_boost = bool("/boost" in text.lower() or getattr(message, "_is_boost", False) is True)
        # If it's a plain photo upload without import signals or media group, delegate to wizard photo collector
        if (get_import_photo_id(message) and not is_fwd and not has_link and not has_price
                and not is_boost and not getattr(message, "media_group_id", None)):
            await process_wizard_photo(message, state)
            return
    elif current_state is not None:
        # Admin is in another wizard state (e.g. ProductWizard.price, ProductWizard.sizes, etc.)
        # Check if this message is an answer to the current wizard prompt (plain text, no photos/forwards/links)
        text_check = (message.caption or message.text or extra_text or "").strip()
        is_fwd_msg = bool(
            getattr(message, "forward_origin", None)
            or getattr(message, "forward_from_chat", None)
            or getattr(message, "forward_date", None)
        )
        has_ext_link = bool(extract_telegram_post_links(text_check) or any(d in text_check.lower() for d in CHINESE_MARKET_DOMAINS))
        has_media_item = bool(get_import_photo_id(message) or getattr(message, "media_group_id", None))

        # If it's a plain text answer, route directly to the active wizard step and NEVER clear state!
        if not has_media_item and not is_fwd_msg and not has_ext_link:
            if current_state == ProductWizard.price.state:
                await process_wizard_price(message, state)
                return
            elif current_state == ProductWizard.sizes.state:
                await process_wizard_sizes(message, state)
                return
            elif current_state == ProductWizard.colors.state:
                await process_wizard_colors(message, state)
                return
            elif current_state == ProductWizard.title.state:
                await process_wizard_title(message, state)
                return
            elif current_state == ProductWizard.editing_title.state:
                await process_import_title_edit(message, state)
                return
            elif current_state == ProductWizard.editing_specs.state:
                await process_import_spec_edit(message, state)
                return
            elif current_state == ProductWizard.category.state:
                if text_check in ("❌ Bekor qilish", "/cancel"):
                    await state.clear()
                    await message.answer("Bekor qilindi.", reply_markup=ReplyKeyboardRemove())
                    return
                await prompt_product_category(message, state)
                return
            elif current_state == ProductWizard.weight.state:
                await process_wizard_weight(message, state)
                return
            elif current_state == ProductWizard.description.state:
                await process_wizard_description(message, state)
                return

        # Only if admin uploaded brand new photos or forwarded a new post, clear previous stuck state
        logger.info(f"Clearing stuck state {current_state} for admin {user_id} before handling new photo/forward import")
        if state:
            await state.clear()

    # Handle Media Group or Rapid Photo Uploads (Debounce Collector)
    is_boost_call = getattr(message, "_is_boost", False) is True
    boost_extra = getattr(message, "_boost_text", None)
    if isinstance(boost_extra, str) and boost_extra.strip():
        if not isinstance(extra_text, str) or not extra_text.strip():
            extra_text = boost_extra.strip()
        elif boost_extra.strip() not in extra_text:
            extra_text = f"{extra_text}\n{boost_extra}".strip()
    if not isinstance(extra_text, str):
        extra_text = ""

    photo_file_id = get_import_photo_id(message)
    if photo_file_id:
        mg_id = getattr(message, "media_group_id", None)

        now = time.time()
        # Clean up processed older than 10s
        for k in list(_processed_media_groups.keys()):
            if now - _processed_media_groups[k] > 10.0:
                _processed_media_groups.pop(k, None)

        raw_cap = message.caption if isinstance(message.caption, str) else ""
        raw_txt = message.text if isinstance(message.text, str) else ""
        raw_text_check = (raw_cap or raw_txt or extra_text or "").strip()
        is_boost_caption = bool(is_boost_call or "/boost" in raw_text_check.lower())

        # Only Telegram albums with real media_group_id are checked against _processed_media_groups
        if mg_id and str(mg_id) in _processed_media_groups and not is_boost_caption:
            return

        # Determine batch_key: real media_group_id for albums, dynamic tracked key for separate photos
        if mg_id:
            batch_key = str(mg_id)
        else:
            active_key = _user_active_batch.get(user_id)
            if active_key and active_key in _media_group_buffer:
                batch_key = active_key
            else:
                batch_key = f"user_{user_id}_{time.time_ns()}"
                _user_active_batch[user_id] = batch_key

        if batch_key in _media_group_buffer:
            # Subsequent photo arrived in the active batch
            buf = _media_group_buffer[batch_key]
            if photo_file_id not in buf["photos"]:
                buf["photos"].append(photo_file_id)
            if raw_text_check:
                if not buf.get("text"):
                    buf["text"] = raw_text_check
                elif raw_text_check not in buf["text"]:
                    buf["text"] = f"{buf['text']}\n{raw_text_check}".strip()
            buf["last_active"] = time.time()
            if buf.get("status_msg") and len(buf["photos"]) > 1:
                try:
                    await buf["status_msg"].edit_text(
                        f"🔄 <i>Rasmlar qabul qilinmoqda ({len(buf['photos'])} ta)...</i> 🌸"
                    )
                except Exception:
                    pass
            return

        # First photo in this batch: synchronously register buffer BEFORE any async network calls
        _media_group_buffer[batch_key] = {
            "photos": [photo_file_id],
            "text": raw_cap or raw_txt or extra_text or "",
            "message": message,
            "status_msg": None,
            "last_active": time.time(),
        }

        # Guard buffer lifetime under try...finally from registration through debounce wait
        status_msg: Optional[Message] = None
        try:
            # Send progress status without racing with subsequent incoming photos
            try:
                status_msg = await message.answer("🔄 <i>Rasm(lar) qabul qilinmoqda (1 ta)...</i> 🌸")
                if batch_key in _media_group_buffer:
                    _media_group_buffer[batch_key]["status_msg"] = status_msg
            except Exception:
                pass

            # Adaptive debounce wait: generous window for mobile network uploads
            start_wait = time.time()
            idle_target = 1.5 if mg_id else 2.5
            max_wait = 15.0 if mg_id else 20.0
            while True:
                await asyncio.sleep(0.3)
                current_buf = _media_group_buffer.get(batch_key)
                if not current_buf:
                    return
                idle = time.time() - current_buf["last_active"]
                total = time.time() - start_wait
                if idle >= idle_target or total >= max_wait:
                    break

            if status_msg and batch_key in _media_group_buffer:
                p_count = len(_media_group_buffer[batch_key]["photos"])
                try:
                    await status_msg.edit_text(
                        f"🔄 <i>{p_count} ta rasm tahlil qilinmoqda va ma'lumotlar o'qilmoqda...</i> 🌸"
                    )
                except Exception:
                    pass
        finally:
            buf = _media_group_buffer.pop(batch_key, None)
            if not mg_id and _user_active_batch.get(user_id) == batch_key:
                _user_active_batch.pop(user_id, None)

        if not buf:
            return

        # Record to processed media groups ONLY if it is a real Telegram media group
        if mg_id:
            _processed_media_groups[batch_key] = time.time()

        buf_text = buf["text"] if isinstance(buf.get("text"), str) else ""
        album_text = buf_text.strip()
        if not album_text and extra_text:
            album_text = extra_text.strip()
        elif extra_text and extra_text not in album_text:
            album_text = f"{album_text}\n{extra_text}".strip()

        is_album = len(buf["photos"]) > 1 or bool(mg_id)
        source_label = "Sehrli import (Albom)" if is_album else "Sehrli import"
        if is_boost_call or "/boost" in album_text.lower():
            source_label = "AI Vision Boost (Albom) 🚀" if is_album else "AI Vision Boost 🚀"
            album_text = _BOOST_CMD_RE.sub(" ", album_text).strip()

        await process_product_import(
            message=buf["message"],
            state=state,
            raw_text=album_text,
            photos=buf["photos"],
            source_label=source_label,
            status_msg=buf.get("status_msg"),
        )
        return

    # Single message without photo (text or forward)
    raw_caption = message.caption if isinstance(message.caption, str) else ""
    raw_msg_text = message.text if isinstance(message.text, str) else ""
    raw_text = (raw_caption or raw_msg_text or "").strip()
    if not raw_text and extra_text:
        raw_text = extra_text.strip()
    elif extra_text and extra_text not in raw_text:
        raw_text = f"{raw_text}\n{extra_text}".strip()

    is_fwd = bool(
        getattr(message, "forward_origin", None)
        or getattr(message, "forward_from_chat", None)
        or getattr(message, "forward_date", None)
    )
    source_label = "Kanaldan forward import" if is_fwd else "Sehrli import"
    if is_boost_call or "/boost" in raw_text.lower():
        source_label = "AI Vision Boost 🚀"
        raw_text = _BOOST_CMD_RE.sub(" ", raw_text).strip()

    await process_product_import(
        message=message,
        state=state,
        raw_text=raw_text,
        photos=[],
        source_label=source_label,
    )


# ==================== ADD PRODUCT WIZARD (FSM) ====================
@router.callback_query(F.data == "admin_add_product")
async def start_add_product_wizard(callback: CallbackQuery, state: FSMContext):
    await state.clear()
    await state.set_state(ProductWizard.photos)
    await state.update_data(photos=[])

    msg = (
        "🌸 <b>Yangi mahsulot qo'shish — 1/8 qadam</b>\n\n"
        "Mahsulot rasmini (yoki 1 tadan 10 tagacha rasmlarni) yuboring 📸\n\n"
        "✨ <b>Yoki boshqa kanaldagi postni to'g'ridan-to'g'ri bu yerga forward qiling yoki post havolasini (link) yuboring!</b>\n\n"
        "<i>Rasmlarni yuborib bo'lgach, 'Keyingisi ➡️' tugmasini bosing yoki /cancel bosing.</i>"
    )

    markup = ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text="Keyingisi ➡️")],
            [KeyboardButton(text="❌ Bekor qilish")],
        ],
        resize_keyboard=True,
    )
    await callback.message.answer(msg, reply_markup=markup)
    await callback.answer()


@router.message(ProductWizard.photos, F.photo | (F.document & F.document.mime_type.startswith("image/")))
async def process_wizard_photo(message: Message, state: FSMContext):
    data = await state.get_data()
    photos = list(data.get("photos", []))
    file_id = message.photo[-1].file_id if message.photo else message.document.file_id
    photos.append(file_id)
    await state.update_data(photos=photos)

    if data.get("source_label") and "import_text" in data:
        caption = message.caption if isinstance(message.caption, str) else ""
        raw_text = "\n".join(part for part in (data["import_text"], caption) if part)
        await process_product_import(message, state, raw_text, photos, source_label=data["source_label"])
        return

    # Older text-first drafts may only contain the already parsed product data.
    if data.get("source_label") and data.get("price"):
        category = data.get("category")
        if category in (None, "", "kiyim"):
            await prompt_product_category(message, state)
            return
        if is_non_clothing_category(category):
            await state.update_data(
                sizes=data.get("sizes") or ["Standart"],
                colors=data.get("colors") or ["Rasmda ko'rsatilgan"],
            )
            await show_product_import_summary(message, state)
            return
        if data.get("sizes") and data.get("colors"):
            await show_product_import_summary(message, state)
            return

    await message.answer(f"📸 Rasm qo'shildi! Jami rasmlar: {len(photos)} ta.\n\nYana rasm yuborishingiz yoki 'Keyingisi ➡️' tugmasini bosishingiz mumkin.")


@router.message(ProductWizard.photos, F.text == "Keyingisi ➡️")
async def process_photos_done(message: Message, state: FSMContext):
    data = await state.get_data()
    photos = data.get("photos", [])
    if not photos:
        await message.answer("⚠️ Kamida 1 ta rasm yuborishingiz kerak!")
        return

    await state.set_state(ProductWizard.title)
    await message.answer(
        "🌸 <b>2/8 qadam:</b> Mahsulot nomini kiriting:\n(Masalan: <i>Aesthetic Vintage Pushti Jempir 🌸</i>)",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[[KeyboardButton(text="⬅️ Orqaga")], [KeyboardButton(text="❌ Bekor qilish")]],
            resize_keyboard=True,
        ),
    )


@router.message(ProductWizard.title, F.text)
async def process_wizard_title(message: Message, state: FSMContext):
    if message.text == "⬅️ Orqaga":
        await state.set_state(ProductWizard.photos)
        await message.answer("Rasmlarni yuboring:")
        return

    title = message.text.strip()
    if len(title) < 2:
        await message.answer("⚠️ Mahsulot nomi kamida 2 ta belgidan iborat bo'lishi kerak. Iltimos, to'liqroq nom kiriting:")
        return
    await state.update_data(title=title)
    await state.set_state(ProductWizard.price)
    await message.answer(
        f"💰 <b>3/8 qadam:</b> Narxini so'mda kiriting:\n(Masalan: <code>99000</code> yoki <code>99.000</code>)",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[[KeyboardButton(text="⬅️ Orqaga")], [KeyboardButton(text="❌ Bekor qilish")]],
            resize_keyboard=True,
        ),
    )


@router.message(ProductWizard.price, F.text)
async def process_wizard_price(message: Message, state: FSMContext):
    if message.text == "⬅️ Orqaga":
        data = await state.get_data()
        if data.get("source_label"):
            await state.clear()
            await message.answer("Bekor qilindi.", reply_markup=ReplyKeyboardRemove())
            return
        await state.set_state(ProductWizard.title)
        await message.answer("Nomini kiriting:")
        return
    if message.text == "❌ Bekor qilish":
        await state.clear()
        await message.answer("Bekor qilindi.", reply_markup=ReplyKeyboardRemove())
        return

    raw_text = message.text.strip()
    parsed = parse_channel_post(raw_text, apply_margin=True)
    source_price = parsed["source_price"]
    retail_price = parsed["retail_price"]
    margin_percent = parsed["margin_percent"]

    if not retail_price:
        m_num = re.search(r"(\d+(?:[.,]\d+)?)", raw_text)
        if m_num:
            num_val = float(m_num.group(1).replace(",", "."))
            if "yuan" in raw_text.lower() or "¥" in raw_text or "rmb" in raw_text.lower() or num_val < 500:
                source_price = int(round(num_val * 1800))
                margin_percent = calculate_margin_percent(source_price)
                retail_price = calculate_retail_price(source_price, margin_percent)
            else:
                retail_price = int(round(num_val))
                margin_percent = calculate_margin_percent(retail_price)
                source_price = int(round(retail_price / (1 + margin_percent / 100)))

    if not retail_price or retail_price <= 0:
        await message.answer("⚠️ Iltimos, to'g'ri narx kiriting (masalan: <code>28.9 yuan</code> yoki <code>70000</code>):")
        return

    await state.update_data(price=retail_price, source_price=source_price, margin_percent=margin_percent)
    data = await state.get_data()

    # If in import/screenshot flow:
    if data.get("source_label"):
        cat_slug = (data.get("category") or "").lower().replace("#", "").strip()
        is_non_cloth = is_non_clothing_category(cat_slug)

        if cat_slug in ("", "kiyim"):
            await prompt_product_category(message, state)
            return

        if is_non_cloth:
            await state.update_data(sizes=["Standart"])
            if not data.get("colors"):
                await state.set_state(ProductWizard.colors)
                await message.answer(
                    "🎨 <b>2-qadam: Mahsulot ranglarini kiriting:</b>\n"
                    "(Masalan: <code>Oq, Qora, Pushti</code> yoki 'Rasmda ko'rsatilgan' tugmasini bosing):",
                    reply_markup=ReplyKeyboardMarkup(
                        keyboard=[
                            [KeyboardButton(text="Rasmda ko'rsatilgan (Standart) 🌸")],
                            [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                            [KeyboardButton(text="❌ Bekor qilish")],
                        ],
                        resize_keyboard=True,
                    ),
                )
                return
            await show_product_import_summary(message, state)
            return

        if not data.get("sizes"):
            await state.set_state(ProductWizard.sizes)
            await message.answer(
                "🐾 <b>2-qadam: Mahsulot razmerlarini kiriting:</b>\n\n"
                "💡 <i>Tugmalardan birini tanlang yoki <b>klaviaturadan xohlagan razmeringizni yozing</b>:</i>\n"
                "• Masalan: <code>M-2XL</code>\n"
                "• Yoki 2 ta razmer: <code>S, M</code> yoki <code>L, XL</code>\n"
                "• Yoki poyabzal: <code>36-40</code>\n\n"
                "<i>Standart bo'lsa, 'Standart 🌸' tugmasini bosing ✨</i>",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[
                        [KeyboardButton(text="Standart 🌸")],
                        [KeyboardButton(text="S, M, L"), KeyboardButton(text="S-2XL")],
                        [KeyboardButton(text="M-2XL"), KeyboardButton(text="S, M"), KeyboardButton(text="L, XL")],
                        [KeyboardButton(text="❌ Bekor qilish")],
                    ],
                    resize_keyboard=True,
                ),
            )
            return

        if not data.get("colors"):
            await state.set_state(ProductWizard.colors)
            await message.answer(
                "🎨 <b>3-qadam: Mahsulot ranglarini kiriting:</b>\n(Masalan: <code>Oq, Qora, Pushti</code> yoki 'Rasmda ko'rsatilgan' tugmasini bosing):",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[
                        [KeyboardButton(text="Rasmda ko'rsatilgan (Standart) 🌸")],
                        [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                        [KeyboardButton(text="Oq, Qora"), KeyboardButton(text="Oq, Qora, Pushti")],
                        [KeyboardButton(text="❌ Bekor qilish")],
                    ],
                    resize_keyboard=True,
                ),
            )
            return

        await show_product_import_summary(message, state)
        return

    await prompt_product_category(message, state)


@router.callback_query(ProductWizard.category, F.data.startswith("cat_pick_"))
async def process_wizard_category(callback: CallbackQuery, state: FSMContext):
    if not await product_button_is_current(callback, state, "category_message_id"):
        return
    slug = callback.data.removeprefix("cat_pick_")
    if slug not in PRODUCT_CATEGORY_CHOICES:
        async with async_session_factory() as session:
            if await session.get(Category, slug) is None:
                await callback.answer("Kategoriya topilmadi.", show_alert=True)
                return
    data = await state.get_data()
    previous_category = data.get("category")
    if data.get("title") in ("Mahsulot 🌸", "Kiyim", "Kiyim 🌸", f"{(previous_category or '').capitalize()} 🌸"):
        name = PRODUCT_CATEGORY_CHOICES.get(slug, (slug.capitalize(), ""))[0]
        await state.update_data(category=slug, title=f"{name} 🌸")
    else:
        await state.update_data(category=slug)
    if slug != "idish" and previous_category == "idish":
        await state.update_data(dimensions=None, capacity_ml=None, pieces=None)
    if data.get("editing_preview_category"):
        await state.update_data(editing_preview_category=False)
    if not is_non_clothing_category(slug) and is_non_clothing_category(previous_category):
        data = await state.update_data(sizes=[])

    if is_non_clothing_category(slug):
        # Non-clothing (sumka, kosmetika, aksessuar, etc.): default sizes to Standart and SKIP sizes!
        await state.update_data(sizes=["Standart"])
        if not data.get("colors"):
            await state.set_state(ProductWizard.colors)
            await callback.message.answer(
                "🎨 <b>Mahsulot ranglarini kiriting:</b>\n"
                "(Masalan: <code>Oq, Qora, Pushti</code> yoki 'Rasmda ko'rsatilgan' tugmasini bosing):",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[
                        [KeyboardButton(text="Rasmda ko'rsatilgan (Standart) 🌸")],
                        [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                        [KeyboardButton(text="❌ Bekor qilish")],
                    ],
                    resize_keyboard=True,
                ),
            )
            await callback.answer()
            return
        else:
            await show_product_import_summary(callback.message, state)
            await callback.answer()
            return

    # If clothing / shoes and in import flow:
    if data.get("source_label"):
        if not data.get("sizes"):
            await state.set_state(ProductWizard.sizes)
            await callback.message.answer(
                "🐾 <b>Mahsulot razmerlarini kiriting:</b>\n\n"
                "💡 <i>Tugmalardan birini tanlang yoki klaviaturadan yozing:</i>",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[
                        [KeyboardButton(text="Standart 🌸")],
                        [KeyboardButton(text="S, M, L"), KeyboardButton(text="S-2XL")],
                        [KeyboardButton(text="M-2XL"), KeyboardButton(text="S, M"), KeyboardButton(text="L, XL")],
                        [KeyboardButton(text="❌ Bekor qilish")],
                    ],
                    resize_keyboard=True,
                ),
            )
            await callback.answer()
            return

        if not data.get("colors"):
            await state.set_state(ProductWizard.colors)
            await callback.message.answer(
                "🎨 <b>Mahsulot ranglarini kiriting:</b>\n"
                "(Masalan: <code>Oq, Qora, Pushti</code> yoki 'Rasmda ko'rsatilgan' tugmasini bosing):",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[
                        [KeyboardButton(text="Rasmda ko'rsatilgan (Standart) 🌸")],
                        [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                        [KeyboardButton(text="❌ Bekor qilish")],
                    ],
                    resize_keyboard=True,
                ),
            )
            await callback.answer()
            return

        await show_product_import_summary(callback.message, state)
        await callback.answer()
        return

    # Standard manual wizard flow for clothing:
    await state.set_state(ProductWizard.sizes)
    await callback.message.answer(
        "📏 <b>5/8 qadam:</b> O'lchamlarni kiriting (vergul bilan ajratib, masalan: <i>S, M, L</i>) yoki o'tkazib yuboring:",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[
                [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                [KeyboardButton(text="⬅️ Orqaga"), KeyboardButton(text="❌ Bekor qilish")],
            ],
            resize_keyboard=True,
        ),
    )
    await callback.answer()


@router.message(ProductWizard.sizes, F.text)
async def process_wizard_sizes(message: Message, state: FSMContext):
    if message.text == "❌ Bekor qilish":
        await state.clear()
        await message.answer("Bekor qilindi.", reply_markup=ReplyKeyboardRemove())
        return
    if message.text == "⬅️ Orqaga":
        await prompt_product_category(message, state)
        return

    text = message.text.strip()
    if "standart" in text.lower() or text in ["O'tkazib yuborish ⏭️", "Standart 🌸"]:
        sizes = ["Standart"]
    else:
        from api.services.formatters import parse_sizes
        sizes = parse_sizes(text)
        if not sizes:
            sizes = [s.strip() for s in text.split(",") if s.strip()]

    await state.update_data(sizes=sizes)
    data = await state.get_data()

    # Check if in import/screenshot flow:
    if data.get("source_label"):
        if not data.get("colors"):
            await state.set_state(ProductWizard.colors)
            await message.answer(
                "🎨 <b>3-qadam: Ranglarni kiriting:</b>\n(Masalan: <code>Oq, Qora, Pushti</code> yoki 'Rasmda ko'rsatilgan' tugmasini bosing):",
                reply_markup=ReplyKeyboardMarkup(
                    keyboard=[
                        [KeyboardButton(text="Rasmda ko'rsatilgan (Standart) 🌸")],
                        [KeyboardButton(text="Oq, Qora"), KeyboardButton(text="Oq, Qora, Pushti")],
                        [KeyboardButton(text="❌ Bekor qilish")],
                    ],
                    resize_keyboard=True,
                ),
            )
            return

        await show_product_import_summary(message, state)
        return

    # Normal wizard flow:
    await state.set_state(ProductWizard.colors)
    await message.answer(
        "🎨 <b>6/8 qadam:</b> Ranglarni kiriting (vergul bilan ajratib, masalan: <i>Pushti 🌸, Oq 🤍</i>) yoki o'tkazib yuboring:",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[
                [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                [KeyboardButton(text="⬅️ Orqaga"), KeyboardButton(text="❌ Bekor qilish")],
            ],
            resize_keyboard=True,
        ),
    )


@router.message(ProductWizard.colors, F.text)
async def process_wizard_colors(message: Message, state: FSMContext):
    if message.text == "❌ Bekor qilish":
        await state.clear()
        await message.answer("Bekor qilindi.", reply_markup=ReplyKeyboardRemove())
        return
    if message.text == "⬅️ Orqaga":
        await state.set_state(ProductWizard.sizes)
        await message.answer(
            "📏 <b>5/8 qadam:</b> O'lchamlarni kiriting (vergul bilan ajratib, masalan: <i>S, M, L</i>) yoki o'tkazib yuboring:",
            reply_markup=ReplyKeyboardMarkup(
                keyboard=[
                    [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                    [KeyboardButton(text="⬅️ Orqaga"), KeyboardButton(text="❌ Bekor qilish")],
                ],
                resize_keyboard=True,
            ),
        )
        return

    text = message.text.strip()
    if "standart" in text.lower() or "rasmda" in text.lower() or text in ["O'tkazib yuborish ⏭️", "Rasmda ko'rsatilgan (Standart) 🌸"]:
        colors = ["Rasmda ko'rsatilgan"]
    else:
        from api.services.vision_ocr import normalize_colors
        colors = normalize_colors(text)
        if not colors:
            colors = [c.strip() for c in re.split(r"[,;/|]+", text) if c.strip()]

    await state.update_data(colors=colors)
    data = await state.get_data()

    # Check if in import/screenshot flow:
    if data.get("source_label"):
        await show_product_import_summary(message, state)
        return

    # Normal wizard flow continues to weight:
    await state.set_state(ProductWizard.weight)
    await message.answer(
        "⚖️ <b>7/8 qadam:</b> Mahsulot og'irligini grammda kiriting (kargoni hisoblash uchun, masalan: <i>350</i>) yoki o'tkazib yuboring:",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[
                [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                [KeyboardButton(text="⬅️ Orqaga"), KeyboardButton(text="❌ Bekor qilish")],
            ],
            resize_keyboard=True,
        ),
    )


@router.message(ProductWizard.weight, F.text)
async def process_wizard_weight(message: Message, state: FSMContext):
    if message.text == "❌ Bekor qilish":
        await state.clear()
        await message.answer("Bekor qilindi.", reply_markup=ReplyKeyboardRemove())
        return
    if message.text == "⬅️ Orqaga":
        await state.set_state(ProductWizard.colors)
        await message.answer(
            "🎨 <b>6/8 qadam:</b> Ranglarni kiriting (vergul bilan ajratib, masalan: <i>Pushti 🌸, Oq 🤍</i>) yoki o'tkazib yuboring:",
            reply_markup=ReplyKeyboardMarkup(
                keyboard=[
                    [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                    [KeyboardButton(text="⬅️ Orqaga"), KeyboardButton(text="❌ Bekor qilish")],
                ],
                resize_keyboard=True,
            ),
        )
        return

    weight_grams = None
    if message.text != "O'tkazib yuborish ⏭️":
        raw = re.sub(r"\D", "", message.text)
        if raw:
            weight_grams = int(raw)

    await state.update_data(weight_grams=weight_grams)
    await state.set_state(ProductWizard.description)
    await message.answer(
        "📝 <b>8/8 qadam:</b> Tavsif/qo'shimcha ma'lumot kiriting yoki o'tkazib yuboring:",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[
                [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                [KeyboardButton(text="⬅️ Orqaga"), KeyboardButton(text="❌ Bekor qilish")],
            ],
            resize_keyboard=True,
        ),
    )


@router.message(ProductWizard.description, F.text)
async def process_wizard_description(message: Message, state: FSMContext):
    if message.text == "❌ Bekor qilish":
        await state.clear()
        await message.answer("Bekor qilindi.", reply_markup=ReplyKeyboardRemove())
        return
    if message.text == "⬅️ Orqaga":
        await state.set_state(ProductWizard.weight)
        await message.answer(
            "⚖️ <b>7/8 qadam:</b> Mahsulot og'irligini grammda kiriting (kargoni hisoblash uchun, masalan: <i>350</i>) yoki o'tkazib yuboring:",
            reply_markup=ReplyKeyboardMarkup(
                keyboard=[
                    [KeyboardButton(text="O'tkazib yuborish ⏭️")],
                    [KeyboardButton(text="⬅️ Orqaga"), KeyboardButton(text="❌ Bekor qilish")],
                ],
                resize_keyboard=True,
            ),
        )
        return

    desc_val = ""
    if message.text != "O'tkazib yuborish ⏭️":
        desc_val = message.text.strip()

    await state.update_data(description=desc_val)
    data = await state.get_data()

    if not data.get("source_label"):
        await state.update_data(source_label="Qo'lda kiritish")

    await state.set_state(ProductWizard.confirm)
    await show_product_import_summary(message, state)


@router.callback_query(ProductWizard.confirm, F.data.in_({"wizard_save", "wizard_save_fast", "wizard_save_draft"}))
async def handle_save_product(callback: CallbackQuery, state: FSMContext):
    if state.key in _saving_product_drafts:
        await callback.answer("Mahsulot saqlanmoqda.")
        return
    _saving_product_drafts.add(state.key)
    try:
        data = await state.get_data()
        if not await product_button_is_current(callback, state, "preview_message_id", current_data=data):
            return
        await save_product_draft(callback, state, data, keep_draft=callback.data == "wizard_save_draft")
    finally:
        _saving_product_drafts.discard(state.key)


async def update_product_preview_message(
    message: Message, text: str, markup: InlineKeyboardMarkup | None = None,
) -> None:
    if isinstance(message.caption, str):
        await message.edit_caption(caption=text, reply_markup=markup)
    else:
        await message.edit_text(text, reply_markup=markup)


async def save_product_draft(callback: CallbackQuery, state: FSMContext, data: dict, *, keep_draft: bool = False) -> None:
    if not all(data.get(key) for key in ("title", "category", "price", "photos")):
        await callback.answer("Mahsulotning nomi, toifasi, narxi va rasmi kerak.", show_alert=True)
        return

    category_slug = data["category"]
    saved_title = strip_private_pricing_data(data["title"]).strip()
    if not keep_draft and not has_descriptive_product_title(saved_title):
        await callback.answer("E’lon qilishdan oldin aniq nom kiriting.", show_alert=True)
        return
    if len(saved_title) < 2:
        saved_title = "Mahsulot"
    if category_slug == "idish":
        prod_sizes = ["Standart"]
    else:
        prod_sizes = list(data.get("sizes") or [])
        if not prod_sizes and is_non_clothing_category(category_slug):
            prod_sizes = ["Standart"]

    from api.services.vision_ocr import normalize_colors
    raw_colors = [strip_private_pricing_data(color) for color in (data.get("colors") or [])]
    prod_colors = normalize_colors(raw_colors) or ["Rasmda ko'rsatilgan"]

    fields = dict(
        title=saved_title[:255],
        description=strip_private_pricing_data(data.get("description", "")),
        price=data["price"],
        old_price=data.get("old_price"),
        source_price=data.get("source_price"),
        category=category_slug,
        photos=data["photos"],
        sizes=prod_sizes,
        colors=prod_colors,
        weight_grams=data.get("weight_grams"),
        dimensions=data.get("dimensions") if category_slug == "idish" else None,
        capacity_ml=data.get("capacity_ml") if category_slug == "idish" else None,
        pieces=data.get("pieces") if category_slug == "idish" else None,
        is_draft=keep_draft,
    )

    async with async_session_factory() as session:
        draft_id = data.get("saved_draft_id")
        prod = await session.get(Product, draft_id, with_for_update={"of": Product}) if draft_id else None
        if draft_id and (prod is None or not prod.is_draft):
            await callback.answer("Bu qoralama boshqa joyda e’lon qilingan yoki o‘chirilgan.", show_alert=True)
            return

        if await session.get(Category, category_slug) is None:
            name, emoji = PRODUCT_CATEGORY_CHOICES.get(category_slug, (category_slug.capitalize(), "🌸"))
            max_order = await session.scalar(select(func.coalesce(func.max(Category.sort_order), 0))) or 0
            session.add(Category(slug=category_slug, name=name, emoji=emoji, sort_order=max_order + 1))
            # Flush the parent row before a draft update can set the foreign key to this new category.
            try:
                await session.flush()
            except SQLAlchemyError:
                logger.exception("Could not create product category")
                await callback.answer("Toifani saqlab bo‘lmadi. Qayta urinib ko‘ring.", show_alert=True)
                return

        if prod is None:
            prod = Product(**fields, in_stock=True, is_new=True)
            session.add(prod)
        else:
            for field, value in fields.items():
                setattr(prod, field, value)
        try:
            await session.flush()
            prod_id = prod.id
            await session.commit()
        except SQLAlchemyError:
            logger.exception("Could not save product")
            await callback.answer("Mahsulotni saqlab bo‘lmadi. Qayta urinib ko‘ring.", show_alert=True)
            return

    if (await state.get_data()).get("preview_message_id") == data.get("preview_message_id"):
        await state.clear()
    if keep_draft:
        await callback.answer("Qoralama saqlandi.")
        await update_product_preview_message(
            callback.message,
            f"<b>Qoralama saqlandi</b>\n{escape(saved_title)} · {format_price(prod.price)}",
            InlineKeyboardMarkup(inline_keyboard=[[
                InlineKeyboardButton(text="Qoralamani ochish", callback_data=f"admin_draft_open_{prod_id}"),
                InlineKeyboardButton(text="Qoralamalar", callback_data="admin_list_drafts"),
            ]]),
        )
        return

    asyncio.create_task(sync_product_to_cloud(prod))
    await callback.answer("Do‘konga joylandi.")
    channel_res = await post_product_to_channel(prod)
    published = channel_res.get("success")
    if published:
        action = InlineKeyboardButton(text="Yangi mahsulot", callback_data="admin_add_product", style="primary")
    else:
        action = InlineKeyboardButton(text="Kanalga qayta yuborish", callback_data=f"post_channel_now_{prod_id}")
    status_text = "Do‘kon va kanalga joylandi" if published else "Do‘konga joylandi"
    error_detail = str(channel_res.get("error") or "Yuborib bo‘lmadi.")[:300]
    error_text = "" if published else f"\n\nKanal: {escape(error_detail)}"
    await update_product_preview_message(
        callback.message,
        f"<b>{status_text}</b>\n{escape(prod.title)} · {format_price(prod.price)}{error_text}",
        InlineKeyboardMarkup(inline_keyboard=[[action, InlineKeyboardButton(text="Bosh menyu", callback_data="admin_done")]]),
    )


@router.callback_query(F.data.startswith("post_channel_now_"))
async def handle_post_channel_now(callback: CallbackQuery):
    prod_id = int(callback.data.replace("post_channel_now_", ""))
    async with async_session_factory() as session:
        res = await session.execute(select(Product).where(Product.id == prod_id))
        prod = res.scalars().first()
        if not prod:
            await callback.answer("Mahsulot topilmadi", show_alert=True)
            return
        if prod.is_draft:
            await callback.answer("Qoralamani ochib, ‘Do‘kon va kanalga chiqarish’ni bosing.", show_alert=True)
            return

        result = await post_product_to_channel(prod)

    if result.get("success"):
        await update_product_preview_message(callback.message,
            f"✅ <b>Mahsulot kanalga muvaffaqiyatli joylandi!</b> 🌸\n"
            f"Do'konda ko'rish havolasi bilan birga post qilindi."
        )
    else:
        await update_product_preview_message(callback.message,
            f"⚠️ <b>Kanalga joylashda xatolik:</b>\n{escape(str(result.get('error') or ''))}\n\n"
            f"Bot kanalingizda administrator ekanligini va ruxsatlari borligini tekshiring."
        )
    await callback.answer()


# ==================== PRODUCT LIST & MANAGEMENT ====================
@router.callback_query(F.data.regexp(r"^admin_list_drafts(?:_\d+)?$"))
async def handle_list_drafts(callback: CallbackQuery) -> None:
    suffix = (callback.data or "").rsplit("_", 1)[-1]
    page = int(suffix) if suffix.isdecimal() else 0
    page_size = 8
    async with async_session_factory() as session:
        result = await session.scalars(
            select(Product).where(Product.is_draft.is_(True))
            .order_by(Product.created_at.desc(), Product.id.desc()).offset(page * page_size).limit(page_size + 1)
        )
        drafts = result.all()

    buttons = [[InlineKeyboardButton(text=product.title[:40], callback_data=f"admin_draft_open_{product.id}")]
               for product in drafts[:page_size]]
    page_controls = []
    if page:
        page_controls.append(InlineKeyboardButton(text="‹ Oldingi", callback_data=f"admin_list_drafts_{page - 1}"))
    if len(drafts) > page_size:
        page_controls.append(InlineKeyboardButton(text="Keyingi ›", callback_data=f"admin_list_drafts_{page + 1}"))
    if page_controls:
        buttons.append(page_controls)
    buttons.append([InlineKeyboardButton(text="Bosh menyu", callback_data="admin_menu")])
    text = "<b>Qoralamalar</b>" if drafts else "Hozircha bu sahifada qoralama yo‘q."
    await update_product_preview_message(callback.message, text, InlineKeyboardMarkup(inline_keyboard=buttons))
    await callback.answer()


@router.callback_query(F.data.regexp(r"^admin_draft_open_\d+$"))
async def handle_open_draft(callback: CallbackQuery, state: FSMContext) -> None:
    draft_id = int(callback.data.rsplit("_", 1)[-1])
    async with async_session_factory() as session:
        product = await session.get(Product, draft_id)
        if not product or not product.is_draft:
            await callback.answer("Qoralama topilmadi.", show_alert=True)
            return
        if not product.photos or product.price <= 0:
            markup = get_admin_main_keyboard()
            if settings.WEBAPP_URL.startswith("https://"):
                markup = InlineKeyboardMarkup(inline_keyboard=[[
                    InlineKeyboardButton(
                        text="Mini App’da tahrirlash",
                        web_app=WebAppInfo(url=f"{settings.WEBAPP_URL.rstrip('/')}?tab=admin"),
                    ),
                ]])
            await callback.answer()
            await callback.message.answer("Qoralamaga rasm va narx qo‘shish uchun Mini App admin panelini oching.", reply_markup=markup)
            return
        margin = round((product.price - product.source_price) * 100 / product.source_price) if product.source_price else 30
        await state.set_data({
            "saved_draft_id": product.id, "source_label": "Qoralama", "title": product.title,
            "description": product.description, "category": product.category, "price": product.price,
            "old_price": product.old_price, "source_price": product.source_price, "margin_percent": margin,
            "photos": product.photos, "sizes": product.sizes, "colors": product.colors,
            "weight_grams": product.weight_grams, "dimensions": product.dimensions,
            "capacity_ml": product.capacity_ml, "pieces": product.pieces,
        })
    await state.set_state(ProductWizard.confirm)
    await callback.answer()
    await show_product_import_summary(callback.message, state)


@router.callback_query(F.data == "admin_list_products")
async def handle_list_products(callback: CallbackQuery):
    async with async_session_factory() as session:
        res = await session.execute(select(Product).where(Product.is_draft.is_(False)).order_by(desc(Product.created_at)).limit(10))
        products = res.scalars().all()

    if not products:
        await callback.message.edit_text(
            "🌸 Hozircha birorta ham mahsulot yo'q.",
            reply_markup=InlineKeyboardMarkup(
                inline_keyboard=[[InlineKeyboardButton(text="➕ Qo'shish", callback_data="admin_add_product")]]
            )
        )
        await callback.answer()
        return

    buttons = []
    for p in products:
        stock_emoji = "✅" if p.in_stock else "❌"
        buttons.append([
            InlineKeyboardButton(
                text=f"{stock_emoji} {p.title[:25]} ({format_price(p.price)})",
                callback_data=f"admin_prod_manage_{p.id}",
            )
        ])
    buttons.append([InlineKeyboardButton(text="⬅️ Orqaga", callback_data="admin_menu")])

    await callback.message.edit_text(
        "📦 <b>Mahsulotlar ro'yxati:</b>\nBoshqarish yoki o'zgartirish uchun mahsulotni tanlang:",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=buttons),
    )
    await callback.answer()


async def _render_manage_single_product(
    callback: CallbackQuery, prod_id: int, alert_text: Optional[str] = None
) -> None:
    async with async_session_factory() as session:
        res = await session.execute(select(Product).where(Product.id == prod_id))
        p = res.scalars().first()

    if not p:
        await callback.answer("Mahsulot topilmadi", show_alert=True)
        return

    stock_text = "Mavjud (In stock) ✅" if p.in_stock else "Sotildi ❌"
    hit_str = "Ha" if p.is_hit else "Yo'q"
    new_str = "Ha" if p.is_new else "Yo'q"
    text = (
        f"🌸 <b>{escape(str(p.title))}</b>\n"
        f"🏷️ Kategoriya: #{p.category}\n"
        f"💰 Narxi: {format_price(p.price)}\n"
        f"📊 Holati: <b>{stock_text}</b>\n"
        f"👁️ Ko'rishlar: {p.views}\n"
        f"🔥 Hit: {hit_str} | 🆕 Yangi: {new_str}"
    )

    markup = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="Holatni almashtirish 🔄 (Sotildi/Mavjud)",
                    callback_data=f"admin_toggle_stock_{p.id}"
                )
            ],
            [
                InlineKeyboardButton(
                    text="📢 Kanalga joylash",
                    callback_data=f"post_channel_now_{p.id}"
                ),
                InlineKeyboardButton(
                    text="🔥 Hit / 🆕 Yangi",
                    callback_data=f"admin_toggle_badges_{p.id}"
                ),
            ],
            [
                InlineKeyboardButton(
                    text="🗑️ O'chirish",
                    callback_data=f"admin_confirm_delete_prod_{p.id}"
                ),
                InlineKeyboardButton(text="⬅️ Ro'yxatga", callback_data="admin_list_products"),
            ]
        ]
    )

    await callback.message.edit_text(text, reply_markup=markup)
    await callback.answer(alert_text)


@router.callback_query(F.data.startswith("admin_prod_manage_"))
async def handle_manage_single_product(callback: CallbackQuery):
    prod_id = int(callback.data.rsplit("_", 1)[-1])
    await _render_manage_single_product(callback, prod_id)


@router.callback_query(F.data.startswith("admin_toggle_stock_"))
async def handle_toggle_stock(callback: CallbackQuery):
    prod_id = int(callback.data.replace("admin_toggle_stock_", ""))
    async with async_session_factory() as session:
        res = await session.execute(select(Product).where(Product.id == prod_id))
        p = res.scalars().first()
        if p:
            p.in_stock = not p.in_stock
            await session.commit()
    await _render_manage_single_product(callback, prod_id)


@router.callback_query(F.data.startswith("admin_toggle_badges_"))
async def handle_toggle_badges(callback: CallbackQuery):
    if not await is_user_admin(callback.from_user.id):
        await callback.answer("⛔ Faqat adminlar uchun!", show_alert=True)
        return
    prod_id = int(callback.data.replace("admin_toggle_badges_", ""))
    badge_msg = "Yangilandi"
    async with async_session_factory() as session:
        res = await session.execute(select(Product).where(Product.id == prod_id))
        p = res.scalars().first()
        if not p:
            await callback.answer("Mahsulot topilmadi", show_alert=True)
            return
        # Cycle badge states cleanly: (Hit=F, New=T) -> (Hit=T, New=T) -> (Hit=T, New=F) -> (Hit=F, New=F)
        state_pair = (bool(p.is_hit), bool(p.is_new))
        transitions = {
            (False, True): (True, True, "🔥 Hit + 🆕 Yangi yoqildi"),
            (True, True): (True, False, "🔥 Faqat Hit yoqildi"),
            (True, False): (False, False, "Belgilar o'chirildi"),
            (False, False): (False, True, "🆕 Yangi yoqildi"),
        }
        new_hit, new_new, badge_msg = transitions.get(state_pair, (True, False, "🔥 Hit yoqildi"))
        p.is_hit = new_hit
        p.is_new = new_new
        await session.commit()
    await _render_manage_single_product(callback, prod_id, alert_text=badge_msg)


@router.callback_query(F.data.startswith("admin_confirm_delete_prod_"))
async def handle_confirm_delete_prod(callback: CallbackQuery):
    prod_id = int(callback.data.replace("admin_confirm_delete_prod_", ""))
    async with async_session_factory() as session:
        res = await session.execute(select(Product).where(Product.id == prod_id))
        p = res.scalars().first()
        if p:
            await session.delete(p)
            await session.commit()

    await callback.answer("🗑️ Mahsulot o'chirildi", show_alert=True)
    await handle_list_products(callback)


# ==================== STATS ====================
@router.callback_query(F.data == "admin_stats")
async def handle_admin_stats(callback: CallbackQuery):
    async with async_session_factory() as session:
        total_users = (await session.execute(select(func.count(User.telegram_id)))).scalar() or 0
        total_orders = (await session.execute(select(func.count(Order.id)))).scalar() or 0
        new_orders = (
            await session.execute(
                select(func.count(Order.id)).where(
                    Order.status.in_(["new", "awaiting_receipt", "pending_approval"])
                )
            )
        ).scalar() or 0
        total_prods = (await session.execute(select(func.count(Product.id)))).scalar() or 0
        in_stock_prods = (await session.execute(select(func.count(Product.id)).where(Product.in_stock == True))).scalar() or 0

    text = (
        "📊 <b>Moonlight Chinese Shop — Statistika:</b> 🌸\n\n"
        f"👥 <b>Foydalanuvchilar:</b> {total_users} ta\n"
        f"🧾 <b>Jami buyurtmalar:</b> {total_orders} ta\n"
        f"⏳ <b>Yangi (kutilayotgan) buyurtmalar:</b> {new_orders} ta\n"
        f"📦 <b>Jami mahsulotlar:</b> {total_prods} ta\n"
        f"✅ <b>Sotuvda mavjud:</b> {in_stock_prods} ta\n\n"
        "Batafsil grafiklar va monitoring Mini App 👑 Admin bo'limida mavjud!"
    )

    stat_buttons = []
    if settings.WEBAPP_URL and settings.WEBAPP_URL.startswith("https://"):
        stat_buttons.append([InlineKeyboardButton(text="👑 Mini App'da to'liq statistika", web_app=WebAppInfo(url=f"{settings.WEBAPP_URL}?tab=admin"))])
    stat_buttons.append([InlineKeyboardButton(text="⬅️ Orqaga", callback_data="admin_menu")])
    markup = InlineKeyboardMarkup(inline_keyboard=stat_buttons)
    await callback.message.edit_text(text, reply_markup=markup)
    await callback.answer()


# ==================== SETTINGS & ADMIN MANAGEMENT ====================
@router.callback_query(F.data == "admin_settings")
async def handle_admin_settings_menu(callback: CallbackQuery):
    user_id = callback.from_user.id
    async with async_session_factory() as session:
        res = await session.execute(select(Admin))
        admins = res.scalars().all()
        res_ch = await session.execute(select(Setting).where(Setting.key == "channel_id"))
        ch = res_ch.scalars().first()
        channel_status = f"Ulangan ({escape(str(ch.value))}) ✅" if (ch and ch.value) else "Ulanmagan ❌"

    admin_lines = []
    for a in admins:
        role_badge = "👑 Egasi (Owner)" if a.role == "owner" else "Admin"
        admin_lines.append(f"• {escape(str(a.name))} (<code>{a.telegram_id}</code>) — {role_badge}")

    text = (
        "⚙️ <b>Do'kon sozlamalari:</b> 🌸\n\n"
        f"📢 <b>Kanal:</b> {channel_status}\n\n"
        f"👥 <b>Adminlar ro'yxati:</b>\n" + "\n".join(admin_lines) + "\n\n"
        "Yangi admin qo'shish yoki sozlamalarni o'zgartirish:"
    )

    markup = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="👑 Yangi Owner qo'shish", callback_data="admin_add_co_owner"),
                InlineKeyboardButton(text="➕ Yangi Admin qo'shish", callback_data="admin_add_new_admin"),
            ],
            [
                InlineKeyboardButton(text="🔗 Kanalni ulash", callback_data="admin_link_channel"),
                InlineKeyboardButton(text="📢 Kanalni uzish", callback_data="admin_unlink_channel"),
            ],
            [InlineKeyboardButton(text="⬅️ Orqaga", callback_data="admin_menu")],
        ]
    )
    await callback.message.edit_text(text, reply_markup=markup)
    await callback.answer()


@router.callback_query(F.data == "admin_add_co_owner")
async def handle_start_add_co_owner(callback: CallbackQuery, state: FSMContext):
    async with async_session_factory() as session:
        caller = (
            await session.execute(select(Admin).where(Admin.telegram_id == callback.from_user.id))
        ).scalars().first()
        # Plain admins must not be able to promote themselves or others to owner.
        if not (caller and caller.role == "owner") and callback.from_user.id != settings.DEV_ADMIN_ID:
            await callback.answer("⛔ Yangi egani faqat do'kon egasi qo'sha oladi.", show_alert=True)
            return
        token = await create_owner_invite(session)
    await state.set_state(AdminSettingsState.waiting_for_owner_forward)
    bot_me = await callback.bot.get_me()
    invite_link = f"https://t.me/{bot_me.username}?start=claim_{token}"
    await callback.message.answer(
        "👑 <b>Yangi Do'kon Egasi (Co-Owner) qo'shish:</b>\n\n"
        "2 xil usulda qo'shishingiz mumkin:\n\n"
        "1️⃣ <b>Havola orqali:</b> Quyidagi havolani o'sha insonga yuboring, u bitta bosishda teng huquqli Owner bo'ladi.\n"
        "⚠️ Havola <b>faqat bir marta</b> ishlaydi va uni faqat o'sha insonga yuboring. Yangi havola yaratilsa, eskisi o'chadi.\n"
        f"👉 <code>{invite_link}</code>\n\n"
        "2️⃣ <b>Yoki shu yerda:</b> O'sha insonning istalgan xabarini bu yerga <b>forward</b> qiling, kontaktini yuboring yoki uning Telegram ID raqamini yozing:",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[[KeyboardButton(text="❌ Bekor qilish")]],
            resize_keyboard=True,
        )
    )
    await callback.answer()


@router.message(AdminSettingsState.waiting_for_owner_forward)
async def process_new_owner_forward(message: Message, state: FSMContext):
    text_val = (message.text or "").strip()
    if text_val in ["❌ Bekor qilish", "/cancel"]:
        await state.clear()
        await message.answer("❌ Jarayon bekor qilindi.", reply_markup=get_main_reply_keyboard())
        await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())
        return

    new_owner_id = None
    new_owner_name = ""
    new_owner_username = None

    if message.forward_from:
        new_owner_id = message.forward_from.id
        new_owner_name = message.forward_from.full_name or "Co-Owner"
        new_owner_username = message.forward_from.username
    elif message.contact:
        new_owner_id = message.contact.user_id
        new_owner_name = message.contact.first_name or "Co-Owner"
    elif text_val.isdigit():
        new_owner_id = int(text_val)
        new_owner_name = "Co-Owner"
    elif text_val.startswith("@") or re.match(r'^[a-zA-Z0-9_]{4,}$', text_val):
        clean_user = text_val.lstrip("@").lower()
        async with async_session_factory() as session:
            res_u = await session.execute(select(User).where(func.lower(User.username) == clean_user))
            u = res_u.scalars().first()
            if u:
                new_owner_id = u.telegram_id
                new_owner_name = u.name or clean_user
                new_owner_username = u.username

    # Handle forward from user whose Telegram privacy hides account ID
    if not new_owner_id and message.forward_sender_name:
        clean_sender = message.forward_sender_name.strip().lower()
        async with async_session_factory() as session:
            res_u = await session.execute(select(User).where(func.lower(User.name) == clean_sender))
            u = res_u.scalars().first()
            if u:
                new_owner_id = u.telegram_id
                new_owner_name = u.name
                new_owner_username = u.username

    if not new_owner_id:
        async with async_session_factory() as session:
            invite_token = await create_owner_invite(session)
        bot_info = await message.bot.get_me() if message.bot else None
        b_user = bot_info.username if bot_info and bot_info.username else "moonlight_chinese_bot"
        invite_link = f"https://t.me/{b_user}?start=claim_{invite_token}"
        await message.answer(
            "⚠️ <b>Foydalanuvchini aniqlab bo'lmadi!</b>\n\n"
            "Telegram maxfiylik sozlamalari (Forward Privacy) bu insonning profilini yashirgan bo'lishi mumkin.\n\n"
            "Uni Owner qilishning eng oson yo'llari:\n"
            f"1️⃣ O'sha insonga bir martalik maxfiy havolani yuboring (u 1 ta bosishda Owner bo'ladi):\n<code>{invite_link}</code>\n\n"
            "2️⃣ Yoki uning <b>@username</b> yoki <b>Telegram ID</b> raqamini yozing:"
        )
        return

    async with async_session_factory() as session:
        res = await session.execute(select(Admin).where(Admin.telegram_id == new_owner_id))
        existing = res.scalars().first()
        if existing:
            existing.role = "owner"
            await session.commit()
            await message.answer(f"✅ <b>{escape(str(existing.name))}</b> (ID: <code>{new_owner_id}</code>) ning roli <b>Owner</b> ga yangilandi! 👑")
        else:
            session.add(Admin(telegram_id=new_owner_id, name=new_owner_name, username=new_owner_username, role="owner"))
            await session.commit()
            await message.answer(f"✅ <b>{escape(str(new_owner_name))}</b> (ID: <code>{new_owner_id}</code>) muvaffaqiyatli teng huquqli <b>Do'kon Egasi (Owner)</b> etib tayinlandi! 👑🌸")

    await state.clear()
    await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())


@router.callback_query(F.data == "admin_add_new_admin")
async def handle_start_add_admin(callback: CallbackQuery, state: FSMContext):
    await state.set_state(AdminSettingsState.waiting_for_admin_forward)
    await callback.message.answer(
        "👤 <b>Yangi admin qo'shish:</b>\n\n"
        "Iltimos, o'sha odamning istalgan xabarini bu yerga <b>forward</b> qiling, yoki uning kontaktini yuboring:",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[[KeyboardButton(text="❌ Bekor qilish")]],
            resize_keyboard=True,
        )
    )
    await callback.answer()


@router.message(AdminSettingsState.waiting_for_admin_forward)
async def process_new_admin_forward(message: Message, state: FSMContext):
    text_val = (message.text or "").strip()
    if text_val in ["❌ Bekor qilish", "/cancel"]:
        await state.clear()
        await message.answer("❌ Jarayon bekor qilindi.", reply_markup=get_main_reply_keyboard())
        await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())
        return

    new_admin_id = None
    new_admin_name = ""
    new_admin_username = None

    if message.forward_from:
        new_admin_id = message.forward_from.id
        new_admin_name = message.forward_from.full_name or "Admin"
        new_admin_username = message.forward_from.username
    elif message.contact:
        new_admin_id = message.contact.user_id
        new_admin_name = message.contact.first_name or "Admin"
    elif text_val.isdigit():
        new_admin_id = int(text_val)
        new_admin_name = "Admin"
    elif text_val.startswith("@") or re.match(r'^[a-zA-Z0-9_]{4,}$', text_val):
        clean_user = text_val.lstrip("@").lower()
        async with async_session_factory() as session:
            res_u = await session.execute(select(User).where(func.lower(User.username) == clean_user))
            u = res_u.scalars().first()
            if u:
                new_admin_id = u.telegram_id
                new_admin_name = u.name or clean_user
                new_admin_username = u.username

    # Handle forward from user whose Telegram privacy hides account ID
    if not new_admin_id and message.forward_sender_name:
        clean_sender = message.forward_sender_name.strip().lower()
        async with async_session_factory() as session:
            res_u = await session.execute(select(User).where(func.lower(User.name) == clean_sender))
            u = res_u.scalars().first()
            if u:
                new_admin_id = u.telegram_id
                new_admin_name = u.name
                new_admin_username = u.username

    if not new_admin_id:
        await message.answer(
            "⚠️ <b>Foydalanuvchini aniqlab bo'lmadi!</b>\n\n"
            "Telegram maxfiylik sozlamalari (Forward Privacy) bu insonning profilini yashirgan bo'lishi mumkin.\n\n"
            "Iltimos, uning <b>@username</b> yoki <b>Telegram ID</b> raqamini yozing:"
        )
        return

    async with async_session_factory() as session:
        existing = await session.execute(select(Admin).where(Admin.telegram_id == new_admin_id))
        if existing.scalars().first():
            await message.answer("Ushbu foydalanuvchi allaqachon admin yoki owner!")
        else:
            session.add(Admin(telegram_id=new_admin_id, name=new_admin_name, username=new_admin_username, role="admin"))
            await session.commit()
            await message.answer(f"✅ <b>{escape(str(new_admin_name))}</b> (ID: <code>{new_admin_id}</code>) muvaffaqiyatli admin etib tayinlandi! 🌸")

    await state.clear()
    await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())


# ==================== CATEGORIES MANAGEMENT ====================
@router.callback_query(F.data == "admin_categories")
async def handle_admin_categories_list(callback: CallbackQuery, state: FSMContext = None):
    if state:
        await state.clear()
    async with async_session_factory() as session:
        res = await session.execute(select(Category).order_by(Category.sort_order))
        categories = res.scalars().all()

        cat_counts = {}
        for c in categories:
            prod_c = await session.execute(select(func.count(Product.id)).where(Product.category == c.slug))
            cat_counts[c.slug] = prod_c.scalar() or 0

    buttons = []
    for c in categories:
        count = cat_counts.get(c.slug, 0)
        buttons.append([
            InlineKeyboardButton(
                text=f"{c.emoji} #{c.name} ({count} ta)",
                callback_data=f"admin_manage_cat_{c.slug}",
            )
        ])

    buttons.append([InlineKeyboardButton(text="➕ Yangi bo'lim qo'shish", callback_data="admin_add_cat")])
    buttons.append([InlineKeyboardButton(text="⬅️ Orqaga", callback_data="admin_menu")])

    text = (
        "🗂 <b>Do'kon bo'limlari (kategoriyalar):</b> 🌸\n\n"
        "O'chirish yoki ma'lumotlarini ko'rish uchun bo'lim ustiga bosing, yoki yangi bo'lim qo'shing:"
    )
    await callback.message.edit_text(text, reply_markup=InlineKeyboardMarkup(inline_keyboard=buttons))
    await callback.answer()


@router.callback_query(F.data.startswith("admin_manage_cat_"))
async def handle_manage_single_category(callback: CallbackQuery):
    slug = callback.data.replace("admin_manage_cat_", "").strip()
    async with async_session_factory() as session:
        res = await session.execute(select(Category).where(Category.slug == slug))
        cat = res.scalars().first()
        prod_c = await session.execute(select(func.count(Product.id)).where(Product.category == slug))
        count = prod_c.scalar() or 0

    if not cat:
        await callback.answer("Bo'lim topilmadi", show_alert=True)
        return

    text = (
        f"🗂 <b>Bo'lim tafsilotlari:</b>\n\n"
        f"🏷 Nomi: <b>{escape(cat.name)}</b>\n"
        f"🌸 Belgisi: {cat.emoji}\n"
        f"🔑 Slug: <code>#{cat.slug}</code>\n"
        f"📦 Mahsulotlar soni: <b>{count} ta</b>\n\n"
        f"Ushbu bo'limni o'chirishni xohlaysizmi?"
    )

    markup = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="🗑️ Bo'limni o'chirish",
                    callback_data=f"admin_del_cat_{cat.slug}",
                )
            ],
            [InlineKeyboardButton(text="⬅️ Bo'limlar ro'yxatiga", callback_data="admin_categories")],
        ]
    )
    await callback.message.edit_text(text, reply_markup=markup)
    await callback.answer()


@router.callback_query(F.data.startswith("admin_del_cat_"))
async def handle_delete_category(callback: CallbackQuery):
    slug = callback.data.replace("admin_del_cat_", "").strip()
    async with async_session_factory() as session:
        res = await session.execute(select(Category).where(Category.slug == slug))
        cat = res.scalars().first()
        if cat:
            await session.execute(delete(Product).where(Product.category == slug))
            await session.delete(cat)
            await session.commit()

    await callback.answer("🗑️ Bo'lim va undagi mahsulotlar o'chirildi!", show_alert=True)
    await handle_admin_categories_list(callback, None)


@router.callback_query(F.data == "admin_add_cat")
async def handle_start_add_category(callback: CallbackQuery, state: FSMContext):
    await state.set_state(CategoryWizard.waiting_for_name)
    await callback.message.answer(
        "➕ <b>Yangi bo'lim qo'shish:</b>\n\n"
        "Yangi bo'lim nomini yozing (masalan: <i>Sumkalar</i>, <i>Koylaklar</i> yoki <i>Aksessuarlar</i>):",
        reply_markup=ReplyKeyboardMarkup(
            keyboard=[[KeyboardButton(text="❌ Bekor qilish")]],
            resize_keyboard=True,
        )
    )
    await callback.answer()


@router.message(CategoryWizard.waiting_for_name)
async def process_cat_name(message: Message, state: FSMContext):
    name = (message.text or "").strip()
    if not name or name == "❌ Bekor qilish":
        await state.clear()
        await message.answer("❌ Bekor qilindi.", reply_markup=get_main_reply_keyboard())
        await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())
        return

    clean_slug = re.sub(r'[^a-zA-Z0-9а-яА-ЯёЁ_]', '-', name.lower()).strip('-')
    await state.update_data(cat_name=name, cat_slug=clean_slug)
    await state.set_state(CategoryWizard.waiting_for_emoji)
    await message.answer(
        f"🌸 Bo'lim nomi: <b>{escape(name)}</b>\n\n"
        "Endi ushbu bo'lim uchun bitta mos <b>emoji</b> yuboring (masalan: 👜, 👗, 💍, 🎀 yoki 🌸):"
    )


@router.message(CategoryWizard.waiting_for_emoji)
async def process_cat_emoji(message: Message, state: FSMContext):
    emoji_char = (message.text or "").strip()
    if not emoji_char or emoji_char == "❌ Bekor qilish":
        await state.clear()
        await message.answer("❌ Bekor qilindi.", reply_markup=get_main_reply_keyboard())
        await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())
        return

    data = await state.get_data()
    name = data.get("cat_name", "Kategoriya")
    slug = data.get("cat_slug", "kategoriya")

    async with async_session_factory() as session:
        existing = await session.execute(select(Category).where(Category.slug == slug))
        if existing.scalars().first():
            slug = f"{slug}-{int(datetime.now().timestamp()) % 1000}"

        new_cat = Category(
            slug=slug,
            name=name,
            emoji=emoji_char[:4],
            sort_order=10,
        )
        session.add(new_cat)
        await session.commit()

    await state.clear()
    await message.answer(
        f"✅ <b>{emoji_char} {escape(name)}</b> bo'limi muvaffaqiyatli qo'shildi! 🌸",
        reply_markup=get_main_reply_keyboard(),
    )
    await message.answer("👑 Admin menyusi:", reply_markup=get_admin_main_keyboard())


# ==================== REVIEWS MANAGEMENT ====================
@router.callback_query(F.data == "admin_reviews")
async def handle_admin_reviews_list(callback: CallbackQuery):
    async with async_session_factory() as session:
        res = await session.execute(select(Review).order_by(desc(Review.created_at)).limit(10))
        reviews = res.scalars().all()

    if not reviews:
        await callback.message.edit_text(
            "⭐ <b>Mijozlar fikrlari:</b>\n\nHozircha birorta ham fikr yo'q.",
            reply_markup=InlineKeyboardMarkup(
                inline_keyboard=[[InlineKeyboardButton(text="⬅️ Orqaga", callback_data="admin_menu")]]
            )
        )
        await callback.answer()
        return

    buttons = []
    for r in reviews:
        status_icon = "✅" if r.approved else "⏳"
        author = r.customer_name or "Mijoz"
        text_snippet = (r.text or "")[:20]
        buttons.append([
            InlineKeyboardButton(
                text=f"{status_icon} {author}: \"{text_snippet}...\"",
                callback_data=f"admin_manage_review_{r.id}",
            )
        ])
    buttons.append([InlineKeyboardButton(text="⬅️ Orqaga", callback_data="admin_menu")])

    await callback.message.edit_text(
        "⭐ <b>Mijozlar fikrlari (oxirgi 10 ta):</b>\nO'chirish yoki tasdiqlash uchun fikrni tanlang:",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=buttons),
    )
    await callback.answer()


@router.callback_query(F.data.startswith("admin_manage_review_"))
async def handle_manage_single_review(callback: CallbackQuery):
    rev_id = int(callback.data.replace("admin_manage_review_", ""))
    async with async_session_factory() as session:
        res = await session.execute(select(Review).where(Review.id == rev_id))
        r = res.scalars().first()

    if not r:
        await callback.answer("Fikr topilmadi", show_alert=True)
        return

    status_str = "Tasdiqlangan (Ko'rinmoqda) ✅" if r.approved else "Kutilmoqda ⏳"
    text = (
        f"⭐ <b>Mijoz fikri:</b>\n\n"
        f"👤 Muallif: <b>{escape(str(r.customer_name or 'Mijoz'))}</b>\n"
        f"📊 Holati: <b>{status_str}</b>\n\n"
        f"💬 Matn:\n<i>\"{escape(str(r.text or ''))}\"</i>"
    )

    toggle_btn_text = "🚫 Yashirish" if r.approved else "✅ Tasdiqlash (e'lon qilish)"
    markup = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text=toggle_btn_text,
                    callback_data=f"admin_toggle_rev_{r.id}",
                )
            ],
            [
                InlineKeyboardButton(
                    text="🗑️ Fikrni o'chirish",
                    callback_data=f"admin_del_rev_{r.id}",
                )
            ],
            [InlineKeyboardButton(text="⬅️ Fikrlar ro'yxatiga", callback_data="admin_reviews")],
        ]
    )
    await callback.message.edit_text(text, reply_markup=markup)
    await callback.answer()


@router.callback_query(F.data.startswith("admin_toggle_rev_"))
async def handle_toggle_review_approval(callback: CallbackQuery):
    rev_id = int(callback.data.replace("admin_toggle_rev_", ""))
    async with async_session_factory() as session:
        res = await session.execute(select(Review).where(Review.id == rev_id))
        r = res.scalars().first()
        if r:
            r.approved = not r.approved
            await session.commit()

    await callback.answer("Holat yangilandi", show_alert=True)
    await handle_manage_single_review(callback)


@router.callback_query(F.data.startswith("admin_del_rev_"))
async def handle_delete_single_review(callback: CallbackQuery):
    rev_id = int(callback.data.replace("admin_del_rev_", ""))
    async with async_session_factory() as session:
        res = await session.execute(select(Review).where(Review.id == rev_id))
        r = res.scalars().first()
        if r:
            await session.delete(r)
            await session.commit()

    await callback.answer("🗑️ Fikr o'chirildi!", show_alert=True)
    await handle_admin_reviews_list(callback)


@router.callback_query(F.data.in_(["admin_menu", "admin_main_menu", "admin_done"]))
async def handle_return_admin_menu(callback: CallbackQuery, state: FSMContext = None):
    if state:
        await state.clear()
    try:
        title = "👑 <b>Moonlight Chinese Shop — Admin Paneli</b> 🌸"
        if isinstance(callback.message.caption, str):
            await callback.message.edit_reply_markup(reply_markup=None)
            await callback.message.answer(title, reply_markup=get_admin_main_keyboard())
        else:
            await callback.message.edit_text(title, reply_markup=get_admin_main_keyboard())
    except Exception:
        await callback.message.answer("👑 <b>Moonlight Chinese Shop — Admin Paneli</b> 🌸", reply_markup=get_admin_main_keyboard())
    await callback.answer()


@router.callback_query(F.data == "admin_cancel")
async def handle_admin_cancel(callback: CallbackQuery, state: FSMContext):
    await state.clear()
    try:
        if isinstance(callback.message.caption, str):
            await callback.message.edit_caption(caption="Jarayon bekor qilindi.")
            await callback.message.answer("Bosh menyu", reply_markup=get_admin_main_keyboard())
        else:
            await callback.message.edit_text("Jarayon bekor qilindi.", reply_markup=get_admin_main_keyboard())
    except Exception:
        await callback.message.answer("❌ Jarayon bekor qilindi.", reply_markup=get_admin_main_keyboard())
    await callback.answer()


@router.callback_query(ProductWizard.confirm, F.data == "wizard_cancel_preview")
async def handle_cancel_product_preview(callback: CallbackQuery, state: FSMContext) -> None:
    if await product_button_is_current(callback, state, "preview_message_id"):
        await handle_admin_cancel(callback, state)


@router.callback_query(F.data == "admin_orders")
async def handle_admin_orders(callback: CallbackQuery):
    async with async_session_factory() as session:
        res = await session.execute(
            select(Order).order_by(Order.created_at.desc()).limit(8)
        )
        orders_list = res.scalars().all()

        pending_count = (await session.execute(
            select(func.count(Order.id)).where(Order.status.in_(["pending_approval", "awaiting_receipt", "new"]))
        )).scalar() or 0

    if not orders_list:
        text = (
            "🧾 <b>Buyurtmalar:</b> 🌸\n\n"
            "Hozircha do'konda buyurtmalar mavjud emas.\n\n"
            "Mijozlar buyurtma berganda bu yerda va Mini App'da ko'rinadi 💗"
        )
    else:
        status_map = {
            "awaiting_receipt": "Chek kutilmoqda ⏳",
            "pending_approval": "Tasdiqlash kutilmoqda 📩",
            "accepted": "Qabul qilingan ✅",
            "cancelled": "Bekor qilingan ❌",
            "new": "Yangi 🆕",
        }
        text_lines = [
            f"🧾 <b>Oxirgi buyurtmalar (Jami: {len(orders_list)} ta ko'rsatilmoqda):</b> 🌸\n"
            f"⏳ <i>Kutilayotgan: {pending_count} ta</i>\n"
        ]
        for o in orders_list:
            st = status_map.get(o.status, o.status)
            c_name = escape(str(o.customer_name or "Mijoz"))
            total_fmt = f"{o.total:,}".replace(",", ".")
            text_lines.append(f"• <b>#{o.id}</b> | {c_name} — {total_fmt} so'm ({st})")

        text_lines.append("\n💡 <i>Buyurtma holatini o'zgartirish va to'liq tafsilotlar uchun Mini App Admin paneliga kiring:</i>")
        text = "\n".join(text_lines)

    order_buttons = []
    if settings.WEBAPP_URL and settings.WEBAPP_URL.startswith("https://"):
        order_buttons.append([
            InlineKeyboardButton(
                text="👑 Mini App'da boshqarish",
                web_app=WebAppInfo(url=f"{settings.WEBAPP_URL}?tab=admin"),
            )
        ])
    order_buttons.append([InlineKeyboardButton(text="⬅️ Orqaga", callback_data="admin_menu")])
    markup = InlineKeyboardMarkup(inline_keyboard=order_buttons)
    try:
        await callback.message.edit_text(text, reply_markup=markup)
    except Exception:
        await callback.message.answer(text, reply_markup=markup)
    await callback.answer()


@router.callback_query(F.data == "admin_broadcast")
async def handle_admin_broadcast_start(callback: CallbackQuery, state: FSMContext):
    await state.set_state(AdminSettingsState.waiting_for_broadcast_text)
    cancel_kb = InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text="❌ Bekor qilish", callback_data="admin_cancel")]]
    )
    try:
        await callback.message.edit_text(
            "📣 <b>Barcha mijozlarga xabar yuborish (Broadcast):</b> 🌸\n\n"
            "Yubormoqchi bo'lgan xabaringizni yozing (matn, rasm yoki post ko'rinishida yuborishingiz mumkin).\n\n"
            "<i>Bekor qilish uchun '❌ Bekor qilish' tugmasini bosing yoki /cancel yuboring.</i>",
            reply_markup=cancel_kb,
        )
    except Exception:
        await callback.message.answer(
            "📣 <b>Barcha mijozlarga xabar yuborish (Broadcast):</b> 🌸\n\n"
            "Yubormoqchi bo'lgan xabaringizni yozing (matn, rasm yoki post ko'rinishida yuborishingiz mumkin).\n\n"
            "<i>Bekor qilish uchun '❌ Bekor qilish' tugmasini bosing yoki /cancel yuboring.</i>",
            reply_markup=cancel_kb,
        )
    await callback.answer()


@router.message(AdminSettingsState.waiting_for_broadcast_text)
async def process_broadcast_message(message: Message, state: FSMContext):
    if not await is_user_admin(message.from_user.id if message.from_user else 0):
        await state.clear()
        return

    await state.clear()

    async with async_session_factory() as session:
        res = await session.execute(select(User.telegram_id).where(User.blocked_bot == False))
        user_ids = res.scalars().all()

    if not user_ids:
        await message.answer(
            "ℹ️ Faol foydalanuvchilar ro'yxati bo'sh.",
            reply_markup=get_admin_main_keyboard(),
        )
        return

    status_msg = await message.answer(f"⏳ Xabar yuborilmoqda... (Jami: {len(user_ids)} ta mijoz)")

    success = 0
    failed = 0
    blocked_ids = []

    from bot.loader import bot
    from aiogram.exceptions import TelegramRetryAfter
    if not bot:
        await status_msg.edit_text(
            "⚠️ Bot obyekti mavjud emas, xabar yuborilmadi.",
            reply_markup=get_admin_main_keyboard(),
        )
        return

    for uid in user_ids:
        sent = False
        for attempt in range(2):
            try:
                if message.photo:
                    try:
                        await bot.send_photo(
                            chat_id=uid,
                            photo=message.photo[-1].file_id,
                            caption=message.caption,
                            parse_mode="HTML",
                        )
                    except TelegramForbiddenError:
                        raise
                    except Exception:
                        await bot.send_photo(
                            chat_id=uid,
                            photo=message.photo[-1].file_id,
                            caption=message.caption,
                            parse_mode=None,
                        )
                elif message.text:
                    try:
                        await bot.send_message(
                            chat_id=uid,
                            text=message.text,
                            parse_mode="HTML",
                        )
                    except TelegramForbiddenError:
                        raise
                    except Exception:
                        await bot.send_message(
                            chat_id=uid,
                            text=message.text,
                            parse_mode=None,
                        )
                else:
                    await bot.copy_message(
                        chat_id=uid,
                        from_chat_id=message.chat.id,
                        message_id=message.message_id,
                    )
                success += 1
                sent = True
                await asyncio.sleep(0.04)
                break
            except TelegramForbiddenError:
                blocked_ids.append(uid)
                break
            except TelegramRetryAfter as e:
                logger.warning(f"Rate limited by Telegram during broadcast, sleeping {e.retry_after}s...")
                await asyncio.sleep(e.retry_after + 0.5)
                continue
            except Exception as err:
                logger.warning(f"Broadcast failed for user {uid}: {err}")
                break
        if not sent:
            failed += 1

    if blocked_ids:
        try:
            async with async_session_factory() as session:
                await session.execute(
                    update(User).where(User.telegram_id.in_(blocked_ids)).values(blocked_bot=True)
                )
                await session.commit()
        except Exception as e:
            logger.warning(f"Could not mark blocked_bot users during broadcast: {e}")

    summary_text = (
        "📣 <b>Broadcast natijasi:</b> 🌸\n\n"
        f"👥 Jami mijozlar: <b>{len(user_ids)}</b> ta\n"
        f"✅ Yetkazildi: <b>{success}</b> ta\n"
        f"⚠️ Yetkazilmadi (bloklangan/xatolik): <b>{failed}</b> ta"
    )
    try:
        await status_msg.edit_text(summary_text, reply_markup=get_admin_main_keyboard())
    except Exception:
        await message.answer(summary_text, reply_markup=get_admin_main_keyboard())


@router.callback_query(F.data == "admin_reset_confirm")
async def handle_admin_reset_confirm(callback: CallbackQuery):
    await callback.answer(
        "⛔ Ma'lumotlarni tozalash funksiyasi xavfsizlik maqsadida o'chirilgan.",
        show_alert=True,
    )


@router.message(is_admin_message)
async def handle_admin_fallback(message: Message, state: FSMContext):
    """
    Fallback handler for any unrecognized admin messages in private DM.
    Prevents bot from ever remaining silent to administrators.
    """
    cur_state = await state.get_state() if state else None
    if cur_state is not None:
        await message.answer(
            "🌸 <i>Joriy jarayon faol. Davom ettirish uchun so'ralgan ma'lumotni kiriting yoki /cancel bosing.</i>"
        )
        return

    guide_text = (
        "🌸 <b>Moonlight Admin Bot</b> ✨\n\n"
        "Bot barcha turdagi tovarlarni (kiyim, poyabzal, sumka, kosmetika, aksessuarlar, parik, sharf va h.k.) qabul qilishga tayyor.\n\n"
        "📸 <b>Tovarni kanalga chiqarish uchun:</b>\n"
        "1. Mahsulot rasmini (yoki albomini) to'g'ridan-to'g'ri yuboring.\n"
        "2. Tagiga narxini yozishingiz mumkin (masalan: <code>35 yuan</code> yoki <code>95.000 so'm</code>).\n"
        "3. Xitoy ilovalari (Pinduoduo/1688/Taobao) skrinshotini yuborsangiz, AI Vision narx va ma'lumotlarni o'zi aniqlaydi!\n\n"
        "💡 <i>Sumka, kosmetika va aksessuarlarda razmer so'ralmaydi, to'g'ridan-to'g'ri kanalga tayyorlab beriladi.</i>\n\n"
        "⚙️ <b>Buyruqlar:</b>\n"
        "• /admin — Asosiy admin paneli\n"
        "• /boost — AI Vision holati\n"
        "• /cancel — Joriy amalni bekor qilish"
    )
    markup = InlineKeyboardMarkup(
        inline_keyboard=[
            [InlineKeyboardButton(text="➕ Yangi tovar qo'shish", callback_data="admin_add_product")],
            [InlineKeyboardButton(text="👑 Admin panel", callback_data="admin_menu")],
        ]
    )
    await message.answer(upgrade_to_premium_emojis(guide_text), reply_markup=markup)
