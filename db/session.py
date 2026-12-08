from typing import AsyncGenerator
from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from api.config import settings
from db.models import Base

# Normalize database URL if needed
db_url = settings.DATABASE_URL
if db_url.startswith("sqlite:///"):
    db_url = db_url.replace("sqlite:///", "sqlite+aiosqlite:///")
elif db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql+asyncpg://")
elif db_url.startswith("postgresql://") and not db_url.startswith("postgresql+asyncpg://"):
    db_url = db_url.replace("postgresql://", "postgresql+asyncpg://")

# Handle SSL parameter and Neon pooling for asyncpg
if "postgresql" in db_url:
    if "sslmode=require" in db_url:
        db_url = db_url.replace("sslmode=require", "ssl=require")
    # Neon direct connection optimization
    if "neon.tech" in db_url:
        db_url = db_url.replace("-pooler.", ".")
        db_url = db_url.replace("&channel_binding=require", "").replace("channel_binding=require&", "").replace("channel_binding=require", "")

# Neon suspends idle compute (~5 min) and drops pooled connections; ping before use and
# recycle old ones so the first request after a quiet period doesn't fail.
pool_options = {"pool_pre_ping": True, "pool_recycle": 240} if "postgresql" in db_url else {}

engine = create_async_engine(
    db_url,
    echo=False,
    future=True,
    **pool_options,
)

async_session_factory = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with async_session_factory() as session:
        try:
            yield session
        finally:
            await session.close()


def _add_missing_columns(sync_conn) -> None:
    # create_all never alters existing tables; add columns introduced after the first deploy.
    insp = inspect(sync_conn)
    if insp.has_table("contests"):
        existing_contests = {col["name"] for col in insp.get_columns("contests")}
        if "extra_prizes" not in existing_contests:
            sync_conn.execute(text("ALTER TABLE contests ADD COLUMN extra_prizes JSON"))

    if insp.has_table("users"):
        existing_users = {col["name"] for col in insp.get_columns("users")}
        if "cashback_balance" not in existing_users:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN cashback_balance INTEGER DEFAULT 0 NOT NULL"))
        if "last_cart_reminder_sent" not in existing_users:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN last_cart_reminder_sent TIMESTAMP WITH TIME ZONE NULL" if sync_conn.dialect.name == "postgresql" else "ALTER TABLE users ADD COLUMN last_cart_reminder_sent DATETIME NULL"))

    if insp.has_table("orders"):
        existing_orders = {col["name"] for col in insp.get_columns("orders")}
        if "cashback_used" not in existing_orders:
            sync_conn.execute(text("ALTER TABLE orders ADD COLUMN cashback_used INTEGER DEFAULT 0 NOT NULL"))
        if "cargo_stage" not in existing_orders:
            sync_conn.execute(text("ALTER TABLE orders ADD COLUMN cargo_stage VARCHAR(50) DEFAULT 'china_warehouse' NOT NULL"))
        if "receipt_photo_id" not in existing_orders:
            sync_conn.execute(text("ALTER TABLE orders ADD COLUMN receipt_photo_id VARCHAR(255) NULL"))

    if insp.has_table("products"):
        existing_products = {col["name"] for col in insp.get_columns("products")}
        product_columns = {
            "source_price": "INTEGER NULL",
            "dimensions": "VARCHAR(80) NULL",
            "capacity_ml": "INTEGER NULL",
            "pieces": "INTEGER NULL",
            "is_draft": "BOOLEAN DEFAULT FALSE NOT NULL",
        }
        add_column = "ADD COLUMN IF NOT EXISTS" if sync_conn.dialect.name == "postgresql" else "ADD COLUMN"
        for name, definition in product_columns.items():
            if name not in existing_products:
                sync_conn.execute(text(f"ALTER TABLE products {add_column} {name} {definition}"))


async def init_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_add_missing_columns)
