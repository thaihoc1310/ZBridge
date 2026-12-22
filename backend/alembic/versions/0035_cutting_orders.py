"""Cutting orders: materials, orders, lines, files and the append-only history.

Permissions are not inserted here: `sync_rbac` creates them on boot and hands
them to ADMIN.

Revision ID: 0035_cutting_orders
Revises: 0034_payment_ai_confirmation
"""

import sqlalchemy as sa

from alembic import op

revision = "0035_cutting_orders"
down_revision = "0034_payment_ai_confirmation"
branch_labels = None
depends_on = None


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def _user_fk(name: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"))


def upgrade() -> None:
    op.create_table(
        "cutting_materials",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("name_key", sa.String(100), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("name_key"),
    )
    op.create_table(
        "cutting_orders",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("client_token", sa.Uuid()),
        sa.Column(
            "customer_id",
            sa.Uuid(),
            sa.ForeignKey("customers.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("customer_name", sa.String(255), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("content_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("next_line_no", sa.Integer(), server_default="1", nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True)),
        _user_fk("created_by_user_id"),
        sa.Column("created_by_name", sa.String(255), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.Column("recalled_at", sa.DateTime(timezone=True)),
        _user_fk("recalled_by_user_id"),
        sa.Column("recalled_by_name", sa.String(255)),
        sa.Column("recall_reason", sa.Text()),
        *_timestamps(),
        sa.UniqueConstraint("number"),
        sa.UniqueConstraint("client_token"),
    )
    op.create_index("ix_cutting_orders_status_due", "cutting_orders", ["status", "due_at"])
    op.create_index(
        "ix_cutting_orders_status_completed", "cutting_orders", ["status", "completed_at"]
    )
    op.create_index(
        "ix_cutting_orders_status_recalled", "cutting_orders", ["status", "recalled_at"]
    )
    op.create_index("ix_cutting_orders_customer_id", "cutting_orders", ["customer_id"])
    op.create_table(
        "cutting_lines",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "order_id",
            sa.Uuid(),
            sa.ForeignKey("cutting_orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("no", sa.Integer(), nullable=False),
        sa.Column(
            "material_id",
            sa.Uuid(),
            sa.ForeignKey("cutting_materials.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("material_name", sa.String(100), nullable=False),
        sa.Column("thickness_mm", sa.Numeric(7, 3), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("note", sa.Text()),
        sa.Column("status", sa.String(16), nullable=False),
        _user_fk("claimed_by_user_id"),
        sa.Column("claimed_by_name", sa.String(255)),
        sa.Column("claimed_at", sa.DateTime(timezone=True)),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.Column("recall_acknowledged_at", sa.DateTime(timezone=True)),
        *_timestamps(),
        sa.UniqueConstraint("order_id", "no", name="uq_cutting_lines_order_no"),
        sa.CheckConstraint("thickness_mm > 0", name="ck_cutting_lines_thickness"),
        sa.CheckConstraint("quantity > 0", name="ck_cutting_lines_quantity"),
    )
    op.create_index("ix_cutting_lines_order_id", "cutting_lines", ["order_id"])
    op.create_index(
        "ix_cutting_lines_claimed_status", "cutting_lines", ["claimed_by_user_id", "status"]
    )
    op.create_index(
        "ix_cutting_lines_spec_status", "cutting_lines", ["material_id", "thickness_mm", "status"]
    )
    op.create_table(
        "cutting_files",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("order_id", sa.Uuid(), sa.ForeignKey("cutting_orders.id", ondelete="CASCADE")),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("storage_key", sa.String(255), nullable=False),
        _user_fk("uploaded_by_user_id"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_cutting_files_order_id", "cutting_files", ["order_id"])
    op.create_table(
        "cutting_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "order_id",
            sa.Uuid(),
            sa.ForeignKey("cutting_orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("line_no", sa.Integer()),
        _user_fk("actor_user_id"),
        sa.Column("actor_name", sa.String(255), nullable=False),
        sa.Column("type", sa.String(40), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_cutting_events_order_created", "cutting_events", ["order_id", "created_at"])


def downgrade() -> None:
    for table in ("cutting_events", "cutting_files", "cutting_lines", "cutting_orders"):
        op.drop_table(table)
    op.drop_table("cutting_materials")
