import os
import uuid
import logging
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Any, Optional
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Query, status, BackgroundTasks
from sqlalchemy import select, func, desc, update, delete, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import require_admin, TelegramUser
from api.config import settings
from api.routes.products import (
    FEATURED_PRODUCT_KEY,
    can_feature_product,
    enrich_product_out,
    get_cargo_rate,
    get_featured_product_id,
)
from api.schemas import (
    FeaturedProductSelection,
    ProductCreate,
    ProductUpdate,
    ProductOut,
    CategoryCreate,
    CategoryOut,
    OrderStatusUpdate,
    OrderOut,
    ReviewOut,
    AdminStatsOut,
    BroadcastCreate,
)
from api.services.formatters import build_channel_caption, format_price, format_cargo_stage, has_descriptive_product_title, strip_private_pricing_data
from bot.loader import bot
from bot.services.broadcaster import run_broadcast
from bot.services.channel_post import post_product_to_channel
from db.models import Product, Category, Order, Review, User, Admin, Wishlist, Setting, Referral, ReferralCoupon, PromoCode
from db.session import get_db

router = APIRouter(prefix="/admin", tags=["admin"])
logger = logging.getLogger(__name__)

PROTECTED_OWNER_SETTING_KEYS = {"owner_invite_code", "owner_claimed_at"}
NUMERIC_SETTING_KEYS = {"cargo_rate", "cargo_rate_avia", "cargo_rate_avto", "yuan_rate", "usd_rate", "rub_rate"}


def _order_to_out(o: Order) -> OrderOut:
    return OrderOut(
        id=o.id,
        user_id=o.user_id,
        customer_name=o.customer_name,
        customer_username=o.customer_username,
        items_snapshot=o.items_snapshot,
        total=o.total,
        formatted_total=format_price(o.total),
        estimated_cargo=o.estimated_cargo,
        formatted_cargo=format_price(o.estimated_cargo),
        status=o.status,
        receipt_photo_id=o.receipt_photo_id,
        promo_code=o.promo_code,
        discount_amount=o.discount_amount or 0,
        formatted_discount_amount=format_price(o.discount_amount) if o.discount_amount else "",
        cashback_used=o.cashback_used or 0,
        formatted_cashback_used=format_price(o.cashback_used or 0),
        cargo_stage=o.cargo_stage or "china_warehouse",
        formatted_cargo_stage=format_cargo_stage(o.cargo_stage or "china_warehouse"),
        created_at=o.created_at,
    )


# ==================== PRODUCTS ====================
def _validate_product_title(title: str, *, is_draft: bool) -> str:
    clean_title = strip_private_pricing_data(title)
    if len(clean_title) < 2 or (not is_draft and not has_descriptive_product_title(clean_title)):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="To'liq mahsulot nomini kiriting")
    return clean_title


def _validate_catalog_publication(price: int, photos: list[str]) -> None:
    if not photos or price <= 0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="E'lon qilish uchun rasm va narxni kiriting")


async def _resolve_product_category(db: AsyncSession, category: str) -> str:
    slug = category.strip().removeprefix("#").lower()
    if slug and await db.get(Category, slug) is not None:
        return slug
    if slug == "idish":
        await db.execute(text(
            "INSERT INTO categories (slug, name, emoji, sort_order) "
            "VALUES (:slug, :name, :emoji, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories)) "
            "ON CONFLICT (slug) DO NOTHING"
        ), {"slug": slug, "name": "Idish-tovoq", "emoji": "🍽️"})
        return slug
    raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Mahsulot kategoriyasi topilmadi")


@router.get("/products", response_model=list[ProductOut])
async def admin_list_products(
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[ProductOut]:
    cargo_rate = await get_cargo_rate(db)
    products = await db.scalars(select(Product).order_by(desc(Product.created_at), desc(Product.id)).offset(offset).limit(limit))
    return [enrich_product_out(product, cargo_rate, is_admin=True) for product in products]


@router.get("/products/featured", response_model=FeaturedProductSelection)
async def admin_get_featured_product(
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> FeaturedProductSelection:
    return FeaturedProductSelection(product_id=await get_featured_product_id(db))


@router.put("/products/featured", response_model=FeaturedProductSelection)
async def admin_set_featured_product(
    payload: FeaturedProductSelection,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> FeaturedProductSelection:
    if payload.product_id is not None:
        product = await db.get(Product, payload.product_id)
        if product is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mahsulot topilmadi")
        if not can_feature_product(product):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Katalogda mavjud, nomi, narxi va rasmi bor mahsulotni tanlang",
            )

    value = str(payload.product_id) if payload.product_id is not None else ""
    setting = await db.get(Setting, FEATURED_PRODUCT_KEY)
    if setting is None:
        db.add(Setting(key=FEATURED_PRODUCT_KEY, value=value))
        try:
            await db.commit()
        except IntegrityError:
            # Concurrent first selection can create the key after our lookup.
            await db.rollback()
            await db.execute(update(Setting).where(Setting.key == FEATURED_PRODUCT_KEY).values(value=value))
            await db.commit()
    else:
        setting.value = value
        await db.commit()
    return payload


@router.post("/products", response_model=ProductOut)
async def admin_create_product(
    payload: ProductCreate,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    cargo_rate = await get_cargo_rate(db)
    clean_title = _validate_product_title(payload.title, is_draft=payload.is_draft)
    if not payload.is_draft:
        _validate_catalog_publication(payload.price, payload.photos)
    clean_desc = strip_private_pricing_data(payload.description or "")
    category = await _resolve_product_category(db, payload.category)
    from api.services.vision_ocr import normalize_colors
    clean_colors = normalize_colors(payload.colors) if payload.colors else []
    prod = Product(
        title=clean_title,
        description=clean_desc,
        price=payload.price,
        old_price=payload.old_price,
        source_price=payload.source_price,
        category=category,
        photos=payload.photos,
        sizes=payload.sizes,
        colors=clean_colors,
        weight_grams=payload.weight_grams,
        dimensions=strip_private_pricing_data(payload.dimensions) or None,
        capacity_ml=payload.capacity_ml,
        pieces=payload.pieces,
        in_stock=payload.in_stock,
        is_new=payload.is_new,
        is_hit=payload.is_hit,
        is_draft=payload.is_draft,
    )
    db.add(prod)
    await db.commit()
    await db.refresh(prod)
    return enrich_product_out(prod, cargo_rate, is_admin=True)


@router.put("/products/{product_id}", response_model=ProductOut)
async def admin_update_product(
    product_id: int,
    payload: ProductUpdate,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    cargo_rate = await get_cargo_rate(db)
    res = await db.execute(select(Product).where(Product.id == product_id))
    prod = res.scalars().first()
    if not prod:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mahsulot topilmadi")

    update_data = payload.model_dump(exclude_unset=True)
    if "title" in update_data:
        update_data["title"] = _validate_product_title(update_data["title"], is_draft=update_data.get("is_draft", prod.is_draft))
    if "description" in update_data and update_data["description"]:
        update_data["description"] = strip_private_pricing_data(update_data["description"])
    if "colors" in update_data and update_data["colors"]:
        from api.services.vision_ocr import normalize_colors
        update_data["colors"] = normalize_colors(update_data["colors"])
    if "category" in update_data:
        update_data["category"] = await _resolve_product_category(db, update_data["category"])
    if "dimensions" in update_data:
        update_data["dimensions"] = strip_private_pricing_data(update_data["dimensions"]) or None
    if prod.is_draft and update_data.get("is_draft") is False:
        combined_title = update_data.get("title", prod.title)
        _validate_catalog_publication(update_data.get("price", prod.price), update_data.get("photos", prod.photos))
        _validate_product_title(combined_title, is_draft=False)
    for key, value in update_data.items():
        setattr(prod, key, value)

    await db.commit()
    await db.refresh(prod)
    return enrich_product_out(prod, cargo_rate, is_admin=True)


@router.delete("/products/{product_id}", response_model=Dict[str, Any])
async def admin_delete_product(
    product_id: int,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Product).where(Product.id == product_id))
    prod = res.scalars().first()
    if not prod:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mahsulot topilmadi")

    await db.execute(update(Setting).where(Setting.key == FEATURED_PRODUCT_KEY, Setting.value == str(product_id)).values(value=""))
    await db.delete(prod)
    await db.commit()
    return {"success": True, "deleted_id": product_id}


@router.post("/products/{product_id}/post-to-channel", response_model=Dict[str, Any])
async def admin_post_product_to_channel(
    product_id: int,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Product).where(Product.id == product_id))
    prod = res.scalars().first()
    if not prod:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mahsulot topilmadi")
    if prod.is_draft:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Kanalga yuborishdan oldin qoralamani katalogda e'lon qiling")

    result = await post_product_to_channel(prod)
    return result


# ==================== PHOTO UPLOAD (PHONE GALLERY TO TELEGRAM FILE_ID) ====================
@router.post("/upload-photo", response_model=Dict[str, str])
async def admin_upload_photo(
    file: UploadFile = File(...),
    admin: TelegramUser = Depends(require_admin),
):
    """
    Ingenious Telegram photo upload:
    Sends uploaded file to admin's private chat via bot, extracts file_id,
    immediately deletes message from chat, and caches file locally.
    Zero external storage costs!
    """
    content = await file.read()
    if len(content) > 10 * 1024 * 1024:  # 10MB limit
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Rasm hajmi 10MB dan oshmasligi kerak")

    # Generate filename
    ext = Path(file.filename or "upload.jpg").suffix or ".jpg"
    unique_name = f"upload_{uuid.uuid4().hex}{ext}"
    media_dir = Path(settings.MEDIA_CACHE_DIR)
    media_dir.mkdir(parents=True, exist_ok=True)
    local_path = media_dir / unique_name

    with open(local_path, "wb") as f:
        f.write(content)

    file_id = unique_name

    if bot and admin.id:
        try:
            from aiogram.types import FSInputFile
            input_file = FSInputFile(str(local_path))
            msg = await bot.send_photo(
                chat_id=admin.id,
                photo=input_file,
                caption="🌸 Rasm yuklandi (avtomatik tozalanadi)",
            )
            if msg.photo:
                file_id = msg.photo[-1].file_id
            # Delete message so it doesn't clutter chat
            await bot.delete_message(chat_id=admin.id, message_id=msg.message_id)
        except Exception as e:
            logger.warning(f"Failed to proxy upload to Telegram chat: {e}. Using local cache.")

    return {
        "file_id": file_id,
        "url": f"/api/media/{file_id}",
    }


# ==================== CATEGORIES ====================
@router.post("/categories", response_model=CategoryOut)
async def admin_create_category(
    payload: CategoryCreate,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    clean_slug = payload.slug.replace("#", "").strip().lower()
    existing = await db.execute(select(Category).where(Category.slug == clean_slug))
    if existing.scalars().first():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Bu kategoriya allaqachon mavjud")

    cat = Category(
        slug=clean_slug,
        name=payload.name,
        emoji=payload.emoji or "🌸",
        sort_order=payload.sort_order,
    )
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    return CategoryOut(slug=cat.slug, name=cat.name, emoji=cat.emoji, sort_order=cat.sort_order, product_count=0)


@router.delete("/categories/{slug}", response_model=Dict[str, Any])
async def admin_delete_category(
    slug: str,
    force: bool = Query(False),
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    clean_slug = slug.replace("#", "").strip().lower()
    res = await db.execute(select(Category).where(Category.slug == clean_slug))
    cat = res.scalars().first()
    if not cat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Kategoriya topilmadi")

    # Check if products exist in category
    prod_check = await db.execute(select(func.count(Product.id)).where(Product.category == clean_slug))
    count = prod_check.scalar() or 0
    if count > 0 and not force:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Kategoriyada {count} ta mahsulot bor. O'chirish uchun 'force' parametrini yuboring yoki mahsulotlarni o'chiring."
        )

    if count > 0 and force:
        await db.execute(delete(Product).where(Product.category == clean_slug))

    await db.delete(cat)
    await db.commit()
    return {"success": True, "deleted_slug": clean_slug, "deleted_products_count": count if force else 0}


# ==================== ORDERS ====================
@router.get("/orders", response_model=List[OrderOut])
async def admin_list_orders(
    status_filter: Optional[str] = Query(None, alias="status"),
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    query = select(Order)
    if status_filter:
        query = query.where(Order.status == status_filter)
    query = query.order_by(desc(Order.created_at))

    res = await db.execute(query)
    orders = res.scalars().all()
    return [_order_to_out(o) for o in orders]


@router.patch("/orders/{order_id}/status", response_model=OrderOut)
async def admin_update_order_status(
    order_id: int,
    payload: OrderStatusUpdate,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Order).where(Order.id == order_id))
    order = res.scalars().first()
    if not order:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buyurtma topilmadi")

    old_status = order.status
    if old_status == "accepted" and payload.status != "accepted":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Qabul qilingan buyurtma holatini o'zgartirib bo'lmaydi",
        )
    if old_status == "cancelled" and payload.status != "cancelled":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bekor qilingan buyurtma holatini o'zgartirib bo'lmaydi",
        )
    order.status = payload.status

    earned_cashback = 0
    new_balance = 0

    if payload.status == "accepted" and old_status != "accepted":
        # Award 2% cashback to customer
        earned_cashback = int(order.total * 0.02)
        res_u = await db.execute(select(User).where(User.telegram_id == order.user_id))
        u_obj = res_u.scalars().first()
        if u_obj:
            u_obj.cashback_balance += earned_cashback
            new_balance = u_obj.cashback_balance

        await db.commit()
        await db.refresh(order)

        # Broadcast live purchase proof receipt to @moonlight_shop_otzv
        if bot:
            try:
                from bot.services.order_notifier import broadcast_live_order_proof
                await broadcast_live_order_proof(bot, order)
            except Exception as e:
                logger.warning(f"Failed to broadcast live order proof: {e}")

        # Notify customer with acceptance, cashback, and contact button
        if bot and order.user_id:
            try:
                from aiogram.types import InlineKeyboardMarkup, InlineKeyboardButton
                from bot.services.premium_emojis import upgrade_to_premium_emojis, PREMIUM_BTN_STAR_ID
                res_contact = await db.execute(select(Setting).where(Setting.key == "contact_username"))
                contact_s = res_contact.scalars().first()
                contact_user = contact_s.value.lstrip("@") if contact_s and contact_s.value else "MOONLIGHT_ADMINNN"
                clean_contact = contact_user.replace("@", "")

                cashback_info = (
                    f"\n\n💰 <b>Keshbek:</b> Ushbu xaridingiz uchun hisobingizga <b>+{format_price(earned_cashback)}</b> qo'shildi!\n"
                    f"Jami balansingiz: <b>{format_price(new_balance)}</b> (keyingi buyurtmada 20% gacha chegirma qilib ishlatishingiz mumkin) ✨"
                )
                customer_markup = InlineKeyboardMarkup(
                    inline_keyboard=[
                        [
                            InlineKeyboardButton(
                                text="💌 Moonlight Shop Adminga bog'lanish",
                                url=f"https://t.me/{clean_contact}",
                                icon_custom_emoji_id=PREMIUM_BTN_STAR_ID,
                                style="primary",
                            )
                        ]
                    ]
                )
                msg_text = (
                    f"🌙 <b>Buyurtmangiz (#{order.id}) qabul qilindi va to'lovingiz tasdiqlandi!</b> ✅\n\n"
                    f"To'lovingiz muvaffaqiyatli qabul qilindi. Mahsulotlaringiz tez orada Xitoy omboridan jo'natilishga tayyorlanadi 🌸"
                    f"{cashback_info}\n\n"
                    f"Savollaringiz bo'lsa Moonlight Shop adminga bog'lanishingiz mumkin 💌"
                )
                try:
                    await bot.send_message(
                        chat_id=order.user_id,
                        text=upgrade_to_premium_emojis(msg_text),
                        reply_markup=customer_markup,
                        parse_mode="HTML",
                    )
                except Exception:
                    fallback_markup = InlineKeyboardMarkup(
                        inline_keyboard=[
                            [InlineKeyboardButton(text="💌 Moonlight Shop Adminga bog'lanish", url=f"https://t.me/{clean_contact}")]
                        ]
                    )
                    await bot.send_message(
                        chat_id=order.user_id,
                        text=msg_text,
                        reply_markup=fallback_markup,
                        parse_mode="HTML",
                    )
            except Exception as e:
                logger.warning(f"Could not notify customer {order.user_id}: {e}")

    elif payload.status == "cancelled" and old_status != "cancelled":
        # Refund used cashback if applicable
        if order.cashback_used and order.cashback_used > 0:
            res_u = await db.execute(select(User).where(User.telegram_id == order.user_id))
            u_obj = res_u.scalars().first()
            if u_obj:
                u_obj.cashback_balance += order.cashback_used

        # Reactivate/refund referral coupon if used on this cancelled order
        if order.promo_code:
            rc_res = await db.execute(
                select(ReferralCoupon).where(
                    (ReferralCoupon.order_id == order.id)
                    | ((ReferralCoupon.code == order.promo_code) & (ReferralCoupon.user_id == order.user_id))
                )
            )
            rc_obj = rc_res.scalars().first()
            should_reactivate_promo = True
            if rc_obj:
                rc_obj.is_used = False
                rc_obj.used_at = None
                rc_obj.order_id = None
                rc_obj.product_id = None
                rc_obj.discount_amount = 0

                confirmed_cnt = (
                    await db.execute(
                        select(func.count(Referral.id)).where(
                            Referral.referrer_id == rc_obj.user_id,
                            Referral.status == "confirmed",
                        )
                    )
                ).scalar() or 0
                should_reactivate_promo = confirmed_cnt >= rc_obj.milestone

            # Also update PromoCode
            pr_res = await db.execute(select(PromoCode).where(PromoCode.code == order.promo_code))
            pr_obj = pr_res.scalars().first()
            if pr_obj:
                pr_obj.used_count = max(0, pr_obj.used_count - 1)
                if should_reactivate_promo and (not pr_obj.max_uses or pr_obj.used_count < pr_obj.max_uses):
                    pr_obj.is_active = True

        await db.commit()
        await db.refresh(order)

        if bot and order.user_id:
            try:
                from aiogram.types import InlineKeyboardMarkup, InlineKeyboardButton
                from bot.services.premium_emojis import upgrade_to_premium_emojis
                res_contact = await db.execute(select(Setting).where(Setting.key == "contact_username"))
                contact_s = res_contact.scalars().first()
                contact_user = contact_s.value.lstrip("@") if contact_s and contact_s.value else "MOONLIGHT_ADMINNN"
                clean_contact = contact_user.replace("@", "")

                cancel_markup = InlineKeyboardMarkup(
                    inline_keyboard=[
                        [
                            InlineKeyboardButton(
                                text="💌 Moonlight Shop Adminga bog'lanish",
                                url=f"https://t.me/{clean_contact}",
                                style="danger",
                            )
                        ]
                    ]
                )
                cancel_text = (
                    f"🌙 <b>Buyurtmangiz (#{order.id}) to'lovi tasdiqlanmadi va bekor qilindi.</b> ❌\n\n"
                    f"Iltimos, to'lov cheki yoki ma'lumotlarni aniqlashtirish uchun Moonlight Shop admini bilan bog'laning 💌"
                )
                try:
                    await bot.send_message(
                        chat_id=order.user_id,
                        text=upgrade_to_premium_emojis(cancel_text),
                        reply_markup=cancel_markup,
                        parse_mode="HTML",
                    )
                except Exception:
                    fallback_cancel_markup = InlineKeyboardMarkup(
                        inline_keyboard=[
                            [InlineKeyboardButton(text="💌 Moonlight Shop Adminga bog'lanish", url=f"https://t.me/{clean_contact}")]
                        ]
                    )
                    await bot.send_message(
                        chat_id=order.user_id,
                        text=cancel_text,
                        reply_markup=fallback_cancel_markup,
                        parse_mode="HTML",
                    )
            except Exception as e:
                logger.warning(f"Could not notify customer {order.user_id}: {e}")

    else:
        await db.commit()
        await db.refresh(order)

    return _order_to_out(order)


# ==================== REVIEWS ====================
@router.get("/reviews", response_model=List[ReviewOut])
async def admin_list_reviews(
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Review).order_by(desc(Review.created_at)))
    return res.scalars().all()


@router.patch("/reviews/{review_id}/approve", response_model=ReviewOut)
async def admin_approve_review(
    review_id: int,
    approved: bool = Query(...),
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Review).where(Review.id == review_id))
    rev = res.scalars().first()
    if not rev:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Fikr topilmadi")

    rev.approved = approved
    await db.commit()
    await db.refresh(rev)
    return rev


@router.delete("/reviews/{review_id}", response_model=Dict[str, Any])
async def admin_delete_review(
    review_id: int,
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Review).where(Review.id == review_id))
    rev = res.scalars().first()
    if not rev:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Fikr topilmadi")

    await db.delete(rev)
    await db.commit()
    return {"success": True, "deleted_id": review_id}


# ==================== STATS DASHBOARD ====================
@router.get("/stats", response_model=AdminStatsOut)
async def admin_get_stats(
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    cargo_rate = await get_cargo_rate(db)
    now = datetime.now(timezone.utc)
    week_ago = now - timedelta(days=7)

    # User counts
    total_users = (await db.execute(select(func.count(User.telegram_id)))).scalar() or 0
    new_users_this_week = (
        await db.execute(select(func.count(User.telegram_id)).where(User.first_seen >= week_ago))
    ).scalar() or 0

    # Orders counts
    total_orders = (await db.execute(select(func.count(Order.id)))).scalar() or 0
    new_orders = (
        await db.execute(
            select(func.count(Order.id)).where(
                Order.status.in_(["new", "awaiting_receipt", "pending_approval"])
            )
        )
    ).scalar() or 0
    accepted_orders = (await db.execute(select(func.count(Order.id)).where(Order.status == "accepted"))).scalar() or 0

    # Products counts
    total_products = (await db.execute(select(func.count(Product.id)))).scalar() or 0
    in_stock_products = (await db.execute(select(func.count(Product.id)).where(Product.in_stock == True))).scalar() or 0

    # Top viewed products
    res_top = await db.execute(
        select(Product).order_by(desc(Product.views)).limit(5)
    )
    top_viewed = [enrich_product_out(p, cargo_rate, is_admin=True) for p in res_top.scalars().all()]

    # Most wishlisted
    res_wish = await db.execute(
        select(Wishlist.product_id, func.count(Wishlist.id).label("count"))
        .group_by(Wishlist.product_id)
        .order_by(desc("count"))
        .limit(5)
    )
    wish_rows = res_wish.all()
    wishlisted_list = []
    for pid, wcount in wish_rows:
        p_res = await db.execute(select(Product).where(Product.id == pid))
        p_obj = p_res.scalars().first()
        if p_obj:
            wishlisted_list.append({
                "product_id": pid,
                "title": p_obj.title,
                "wishlist_count": wcount,
                "price": p_obj.price,
                "formatted_price": format_price(p_obj.price),
                "photo": p_obj.photos[0] if p_obj.photos else "",
            })

    # Orders per day (last 7 days)
    orders_per_day = []
    for day_offset in range(6, -1, -1):
        target_day = (now - timedelta(days=day_offset)).date()
        start_day = datetime(target_day.year, target_day.month, target_day.day, tzinfo=timezone.utc)
        end_day = start_day + timedelta(days=1)

        day_count = (
            await db.execute(
                select(func.count(Order.id)).where(Order.created_at >= start_day, Order.created_at < end_day)
            )
        ).scalar() or 0

        orders_per_day.append({
            "date": target_day.strftime("%d.%m"),
            "count": day_count,
        })

    return AdminStatsOut(
        total_users=total_users,
        new_users_this_week=new_users_this_week,
        total_orders=total_orders,
        new_orders=new_orders,
        accepted_orders=accepted_orders,
        total_products=total_products,
        in_stock_products=in_stock_products,
        top_viewed_products=top_viewed,
        most_wishlisted_products=wishlisted_list,
        orders_per_day=orders_per_day,
    )


# ==================== BROADCAST ====================
@router.post("/broadcast", response_model=Dict[str, Any])
async def admin_broadcast(
    payload: BroadcastCreate,
    background_tasks: BackgroundTasks,
    admin: TelegramUser = Depends(require_admin),
):
    background_tasks.add_task(
        run_broadcast,
        text=payload.text,
        photo_url=payload.photo_url,
        admin_id=admin.id,
    )
    return {
        "status": "started",
        "message": "Xabar tarqatish boshlandi 📣 Live progress botda ko'rsatiladi.",
    }


# ==================== SETTINGS ====================
@router.get("/settings", response_model=Dict[str, Any])
async def admin_get_all_settings(
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Setting))
    return {s.key: s.value for s in res.scalars().all() if s.key not in PROTECTED_OWNER_SETTING_KEYS}


@router.post("/settings", response_model=Dict[str, Any])
async def admin_update_settings(
    payload: Dict[str, Any],
    admin: TelegramUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    for k in payload:
        if k in PROTECTED_OWNER_SETTING_KEYS:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bu tizim sozlamasini o'zgartirish taqiqlangan",
            )

    if "channel_id" in payload:
        caller = (await db.execute(select(Admin).where(Admin.telegram_id == admin.id))).scalars().first()
        is_owner = (caller is not None and caller.role == "owner") or (
            settings.DEV_ADMIN_ID and admin.id == settings.DEV_ADMIN_ID
        )
        if not is_owner:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Faqat do'kon egasi kanal ID sini o'zgartira oladi",
            )
        new_ch_val = str(payload["channel_id"] or "").strip()
        chat_row = (await db.execute(select(Setting).where(Setting.key == "chat_id"))).scalars().first()
        current_chat = (chat_row.value or "").strip() if chat_row else "-1003565030513"
        if new_ch_val and (new_ch_val == current_chat or new_ch_val == "-1003565030513"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Guruh ID sini kanal sifatida saqlab bo'lmaydi",
            )

    for k, v in payload.items():
        if k in NUMERIC_SETTING_KEYS:
            try:
                num = int(str(v).strip())
                if num <= 0:
                    raise ValueError("must be positive")
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"'{k}' uchun musbat raqam kiriting",
                )

        res = await db.execute(select(Setting).where(Setting.key == k))
        setting = res.scalars().first()
        if setting:
            setting.value = str(v)
        else:
            db.add(Setting(key=k, value=str(v)))

    await db.commit()
    return {"success": True, "updated": list(payload.keys())}
