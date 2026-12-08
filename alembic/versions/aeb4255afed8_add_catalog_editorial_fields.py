"""Add product specifications and draft status.

Revision ID: aeb4255afed8
Revises: 4921adba9912
"""

from alembic import context, op
import sqlalchemy as sa


revision = "aeb4255afed8"
down_revision = "4921adba9912"
branch_labels = None
depends_on = None


def upgrade() -> None:
    existing = set()
    if not context.is_offline_mode():
        inspector = sa.inspect(op.get_bind())
        if not inspector.has_table("products"):
            # The runtime bootstrap creates this table from the current model on a fresh database.
            return
        existing = {column["name"] for column in inspector.get_columns("products")}
    for column in (
        sa.Column("dimensions", sa.String(length=80), nullable=True),
        sa.Column("capacity_ml", sa.Integer(), nullable=True),
        sa.Column("pieces", sa.Integer(), nullable=True),
        sa.Column("is_draft", sa.Boolean(), server_default=sa.false(), nullable=False),
    ):
        if column.name not in existing:
            op.add_column("products", column)


def downgrade() -> None:
    if not context.is_offline_mode() and not sa.inspect(op.get_bind()).has_table("products"):
        return
    with op.batch_alter_table("products") as batch:
        for name in ("is_draft", "pieces", "capacity_ml", "dimensions"):
            batch.drop_column(name)
