from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select, or_, desc
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import get_current_user_optional, TelegramUser
from api.schemas import ProductOut
from api.services.formatters import format_price, calculate_cargo, has_descriptive_product_title, strip_private_pricing_data
from db.models import Product, Setting
from db.session import get_db

router = APIRouter(prefix="/products", tags=["products"])
FEATURED_PRODUCT_KEY = "featured_product_id"


def enrich_product_out(product: Product, cargo_rate: int = 12000, is_admin: bool = False) -> ProductOut:
    cargo = calculate_cargo(product.weight_grams, cargo_rate)
    raw_title = (product.title or "").strip()
    safe_title = raw_title if is_admin else strip_private_pricing_data(raw_title)
    if not safe_title:
        cat_disp = strip_private_pricing_data(product.category)
        safe_title = f"{cat_disp.capitalize()} 🌸" if cat_disp else "Mahsulot 🌸"
    return ProductOut(
        id=product.id,
        title=safe_title,
        description=(product.description or "") if is_admin else strip_private_pricing_data(product.description or ""),
        price=product.price or 0,
        old_price=product.old_price,
        source_price=getattr(product, "source_price", None) if is_admin else None,
        category=product.category or "kiyim",
        photos=product.photos or [],
        sizes=product.sizes or [],
        colors=product.colors or [],
        weight_grams=product.weight_grams,
        dimensions=strip_private_pricing_data(product.dimensions) or None,
        capacity_ml=product.capacity_ml,
        pieces=product.pieces,
        in_stock=product.in_stock,
        is_new=product.is_new,
        is_hit=product.is_hit,
        is_draft=bool(product.is_draft),
        views=product.views or 0,
        created_at=product.created_at,
        formatted_price=format_price(product.price),
        formatted_old_price=format_price(product.old_price) if product.old_price else None,
        formatted_source_price=format_price(product.source_price) if (is_admin and getattr(product, "source_price", None)) else None,
        cargo_estimate=cargo,
        formatted_cargo_estimate=format_price(cargo) if cargo > 0 else "10.000 / 14.000 so'm (100g)",
    )


async def get_cargo_rate(db: AsyncSession) -> int:
    res = await db.execute(select(Setting).where(Setting.key == "cargo_rate"))
    setting = res.scalars().first()
    if setting and setting.value.isdigit():
        return int(setting.value)
    return 12000


async def get_featured_product_id(db: AsyncSession) -> int | None:
    setting = await db.get(Setting, FEATURED_PRODUCT_KEY)
    if setting and setting.value.isascii() and setting.value.isdecimal() and len(setting.value) <= 10:
        product_id = int(setting.value)
        if 0 < product_id <= 2_147_483_647:
            return product_id
    return None


def can_feature_product(product: Product) -> bool:
    return bool(
        not product.is_draft and product.in_stock and product.photos and product.price > 0
        and has_descriptive_product_title(strip_private_pricing_data(product.title))
    )


@router.get("", response_model=List[ProductOut])
async def list_products(
    category: Optional[str] = Query(None, description="Category slug"),
    search: Optional[str] = Query(None, description="Search term in title/description"),
    is_new: Optional[bool] = Query(None),
    is_hit: Optional[bool] = Query(None),
    in_stock_only: Optional[bool] = Query(False),
    limit: int = Query(50, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    user: Optional[TelegramUser] = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db),
):
    cargo_rate = await get_cargo_rate(db)
    is_admin = bool(user and user.is_admin)
    query = select(Product).where(Product.is_draft.is_(False))

    if category and isinstance(category, str):
        clean_cat = category.replace("#", "").strip()
        query = query.where(Product.category == clean_cat)

    if search and isinstance(search, str):
        term = f"%{search.strip()}%"
        query = query.where(or_(Product.title.ilike(term), Product.description.ilike(term)))

    if isinstance(is_new, bool):
        query = query.where(Product.is_new == is_new)

    if isinstance(is_hit, bool):
        query = query.where(Product.is_hit == is_hit)

    if in_stock_only is True:
        query = query.where(Product.in_stock == True)

    limit_val = limit if isinstance(limit, int) else 50
    offset_val = offset if isinstance(offset, int) else 0
    query = query.order_by(desc(Product.in_stock), desc(Product.created_at), desc(Product.id)).offset(offset_val).limit(limit_val)
    res = await db.execute(query)
    products = res.scalars().all()

    return [enrich_product_out(p, cargo_rate, is_admin=is_admin) for p in products]


@router.get("/hero", response_model=Optional[ProductOut])
async def get_hero_product(db: AsyncSession = Depends(get_db)):
    """Return the product selected by an admin when it remains available."""
    product_id = await get_featured_product_id(db)
    if product_id is None:
        return None
    product = await db.get(Product, product_id)
    if product is None or not can_feature_product(product):
        return None
    return enrich_product_out(product, await get_cargo_rate(db))


@router.get("/{product_id}", response_model=ProductOut)
async def get_product_detail(
    product_id: int,
    user: Optional[TelegramUser] = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db),
):
    cargo_rate = await get_cargo_rate(db)
    res = await db.execute(select(Product).where(Product.id == product_id, Product.is_draft.is_(False)))
    product = res.scalars().first()
    if not product:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mahsulot topilmadi")

    # Increment view count
    product.views += 1
    await db.commit()
    await db.refresh(product)

    is_admin = bool(user and user.is_admin)
    return enrich_product_out(product, cargo_rate, is_admin=is_admin)
