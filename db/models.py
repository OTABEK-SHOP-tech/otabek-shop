from datetime import datetime, timezone
from typing import List, Optional, Any
from sqlalchemy import (
    Column,
    Integer,
    BigInteger,
    String,
    Text,
    Boolean,
    DateTime,
    ForeignKey,
    JSON,
    UniqueConstraint,
    CheckConstraint,
    Index,
    false,
)
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    telegram_id = Column(BigInteger, primary_key=True, index=True)
    name = Column(String(255), nullable=False, default="")
    username = Column(String(255), nullable=True)
    language = Column(String(10), nullable=False, default="uz")
    cashback_balance = Column(Integer, default=0, nullable=False)
    last_cart_reminder_sent = Column(DateTime(timezone=True), nullable=True)
    first_seen = Column(DateTime(timezone=True), default=utcnow)
    last_seen = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
    blocked_bot = Column(Boolean, default=False, nullable=False)


class Admin(Base):
    __tablename__ = "admins"

    telegram_id = Column(BigInteger, primary_key=True, index=True)
    name = Column(String(255), nullable=False, default="")
    username = Column(String(255), nullable=True)
    role = Column(String(50), nullable=False, default="admin")  # "owner" or "admin"
    added_at = Column(DateTime(timezone=True), default=utcnow)


class Category(Base):
    __tablename__ = "categories"

    slug = Column(String(100), primary_key=True)
    name = Column(String(255), nullable=False)
    emoji = Column(String(20), nullable=False, default="🌸")
    sort_order = Column(Integer, default=0, nullable=False)


class Product(Base):
    __tablename__ = "products"

    id = Column(Integer, primary_key=True, autoincrement=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True, default="")
    price = Column(Integer, nullable=False)  # in so'm, e.g. 99000
    old_price = Column(Integer, nullable=True)  # in so'm, e.g. 120000
    source_price = Column(Integer, nullable=True)  # supplier/original price in so'm, e.g. 95000
    category = Column(String(100), ForeignKey("categories.slug"), nullable=False, index=True)
    photos = Column(JSON, nullable=False, default=list)  # list of file_ids / local filenames
    sizes = Column(JSON, nullable=False, default=list)  # list of strings e.g. ["S", "M", "L"]
    colors = Column(JSON, nullable=False, default=list)  # list of strings e.g. ["Pushti 🌸", "Oq 🤍"]
    weight_grams = Column(Integer, nullable=True)  # e.g. 350g
    dimensions = Column(String(80), nullable=True)
    capacity_ml = Column(Integer, nullable=True)
    pieces = Column(Integer, nullable=True)
    is_draft = Column(Boolean, default=False, server_default=false(), nullable=False)
    in_stock = Column(Boolean, default=True, nullable=False, index=True)
    is_new = Column(Boolean, default=False, nullable=False, index=True)
    is_hit = Column(Boolean, default=False, nullable=False, index=True)
    views = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    channel_message_id = Column(Integer, nullable=True)

    category_rel = relationship("Category", backref="products", lazy="joined")


class Wishlist(Base):
    __tablename__ = "wishlist"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    product = relationship("Product", lazy="joined")


class CartItem(Base):
    __tablename__ = "cart_items"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    size = Column(String(100), nullable=True)
    color = Column(String(100), nullable=True)
    qty = Column(Integer, default=1, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    product = relationship("Product", lazy="joined")


class Order(Base):
    __tablename__ = "orders"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, nullable=False, index=True)
    customer_name = Column(String(255), nullable=False)
    customer_username = Column(String(255), nullable=True)
    items_snapshot = Column(JSON, nullable=False)  # [{product_id, title, price, size, color, qty, photo}]
    total = Column(Integer, nullable=False)
    estimated_cargo = Column(Integer, nullable=False, default=0)
    status = Column(String(50), default="awaiting_receipt", nullable=False)  # awaiting_receipt, pending_approval, accepted, cancelled, new
    receipt_photo_id = Column(String(255), nullable=True)
    promo_code = Column(String(50), nullable=True)
    discount_amount = Column(Integer, default=0, nullable=False)
    cashback_used = Column(Integer, default=0, nullable=False)
    cargo_stage = Column(String(50), default="china_warehouse", nullable=False)  # china_warehouse, in_transit_border, customs_clearance, tashkent_hub, delivering
    tracking_code = Column(String(100), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class Review(Base):
    __tablename__ = "reviews"

    id = Column(Integer, primary_key=True, autoincrement=True)
    photos = Column(JSON, nullable=False, default=list)  # list of file_ids / filenames
    text = Column(Text, nullable=True, default="")
    customer_name = Column(String(255), nullable=False)
    approved = Column(Boolean, default=False, nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class Setting(Base):
    __tablename__ = "settings"

    key = Column(String(100), primary_key=True)
    value = Column(Text, nullable=False)


MAX_CONTEST_PRIZES = 7


class Contest(Base):
    __tablename__ = "contests"

    id = Column(Integer, primary_key=True, autoincrement=True)
    prize_1 = Column(String(255), nullable=False)
    prize_2 = Column(String(255), nullable=False)
    prize_3 = Column(String(255), nullable=False)
    # Places 4..MAX_CONTEST_PRIZES, in order; NULL on contests created before this column existed.
    extra_prizes = Column(JSON, nullable=True)
    photo_file_id = Column(String(255), nullable=True)
    channel_message_id = Column(BigInteger, nullable=True)
    status = Column(String(50), default="active", nullable=False, index=True)  # active, pending_approval, completed, cancelled
    only_new_subscribers = Column(Boolean, default=True, nullable=False)
    disqualified_user_ids = Column(JSON, default=list, nullable=False)
    winners_snapshot = Column(JSON, nullable=True)
    total_subscribers_gained = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    ends_at = Column(DateTime(timezone=True), nullable=False, index=True)

    referrals = relationship("ContestReferral", back_populates="contest", cascade="all, delete-orphan")

    @property
    def prizes(self) -> list:
        """Prize text for every awarded place, index 0 = 1st place."""
        return [self.prize_1, self.prize_2, self.prize_3, *(self.extra_prizes or [])]


class ContestReferral(Base):
    __tablename__ = "contest_referrals"

    id = Column(Integer, primary_key=True, autoincrement=True)
    contest_id = Column(Integer, ForeignKey("contests.id", ondelete="CASCADE"), nullable=False, index=True)
    invitee_id = Column(BigInteger, nullable=False, index=True)
    referrer_id = Column(BigInteger, nullable=False, index=True)
    status = Column(String(50), default="pending", nullable=False, index=True)  # pending, confirmed, revoked
    was_member_before = Column(Boolean, default=False, nullable=False)
    started_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    confirmed_at = Column(DateTime(timezone=True), nullable=True, index=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)
    reminder_sent = Column(Boolean, default=False, nullable=False)

    contest = relationship("Contest", back_populates="referrals")

    __table_args__ = (
        UniqueConstraint("contest_id", "invitee_id", name="uq_contest_invitee"),
        CheckConstraint("invitee_id != referrer_id", name="ck_no_self_referral"),
        Index("ix_contest_referrer_status", "contest_id", "referrer_id", "status"),
        Index("ix_contest_status", "contest_id", "status"),
    )


class ContestReferralAudit(Base):
    __tablename__ = "contest_referral_audits"

    id = Column(Integer, primary_key=True, autoincrement=True)
    contest_id = Column(Integer, nullable=False, index=True)
    referral_id = Column(Integer, nullable=True, index=True)
    invitee_id = Column(BigInteger, nullable=False, index=True)
    referrer_id = Column(BigInteger, nullable=False, index=True)
    action = Column(String(50), nullable=False)  # created_pending, confirmed, revoked_left_channel, reconfirmed, disqualified, recheck_revoked
    reason = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class CargoTracking(Base):
    """
    Cargo Tracking model for tracking delivery status via tracking code (trek-kod).
    Status values: registered, departed_china, in_transit, customs, arrived_tashkent, delivered
    """
    __tablename__ = "cargo_trackings"

    id = Column(Integer, primary_key=True, autoincrement=True)
    tracking_code = Column(String(100), unique=True, nullable=False, index=True)
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(BigInteger, nullable=True, index=True)
    status = Column(String(50), default="registered", nullable=False)
    current_location = Column(String(255), nullable=True, default="")
    status_description = Column(Text, nullable=True, default="")
    weight_grams = Column(Integer, nullable=True)
    estimated_delivery = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    order = relationship("Order", backref="cargo_tracking", lazy="joined")


class PromoCode(Base):
    """
    PromoCode model for coupon and discount system.
    Supports both percentage discounts (e.g. 10%) and fixed amount discounts (e.g. 20.000 so'm).
    """
    __tablename__ = "promo_codes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    code = Column(String(50), unique=True, nullable=False, index=True)
    discount_percent = Column(Integer, nullable=True)
    discount_amount = Column(Integer, nullable=True)
    min_order_amount = Column(Integer, default=0, nullable=False)
    max_uses = Column(Integer, nullable=True)  # NULL for unlimited uses
    used_count = Column(Integer, default=0, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False, index=True)
    valid_from = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    valid_until = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class Referral(Base):
    """
    Referral model for tracking friend invitations to the channel/shop.
    Status values: pending, confirmed, revoked
    """
    __tablename__ = "referrals"

    id = Column(Integer, primary_key=True, autoincrement=True)
    referrer_id = Column(BigInteger, ForeignKey("users.telegram_id", ondelete="CASCADE"), nullable=False, index=True)
    invitee_id = Column(BigInteger, ForeignKey("users.telegram_id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    status = Column(String(50), default="pending", nullable=False, index=True)  # pending, confirmed, revoked
    was_member_before = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    confirmed_at = Column(DateTime(timezone=True), nullable=True, index=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)

    referrer = relationship("User", foreign_keys=[referrer_id], backref="referrals_sent")
    invitee = relationship("User", foreign_keys=[invitee_id], backref="referral_received")

    __table_args__ = (
        CheckConstraint("invitee_id != referrer_id", name="ck_referral_no_self"),
        Index("ix_referral_referrer_status", "referrer_id", "status"),
    )


class ReferralCoupon(Base):
    """
    Referral Coupon model for 20% discount vouchers earned via referrals.
    Every 5 verified referrals earns 1 single-use 20% coupon for 1 product.
    Milestones: 5, 10, 15, 20, etc.
    """
    __tablename__ = "referral_coupons"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("users.telegram_id", ondelete="CASCADE"), nullable=False, index=True)
    code = Column(String(50), unique=True, nullable=False, index=True)
    discount_percent = Column(Integer, default=20, nullable=False)
    milestone = Column(Integer, nullable=False)  # 5, 10, 15, 20...
    is_used = Column(Boolean, default=False, nullable=False, index=True)
    used_at = Column(DateTime(timezone=True), nullable=True)
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="SET NULL"), nullable=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="SET NULL"), nullable=True)
    discount_amount = Column(Integer, default=0, nullable=False)  # Amount discounted in so'm
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    user = relationship("User", backref="referral_coupons")
    order = relationship("Order", backref="referral_coupon")
    product = relationship("Product")

    __table_args__ = (
        UniqueConstraint("user_id", "milestone", name="uq_user_milestone_coupon"),
        Index("ix_referral_coupon_user_used", "user_id", "is_used"),
    )


