"""Cutting: order day, day-only due, priority, order note, walk-in customers, who pressed Xong.

Revision ID: 0037_cutting_order_details
Revises: 0036_cutting_change_notices
"""

import sqlalchemy as sa

from alembic import op

revision = "0037_cutting_order_details"
down_revision = "0036_cutting_change_notices"
branch_labels = None
depends_on = None

VN = "'Asia/Ho_Chi_Minh'"


def upgrade() -> None:
    op.add_column("cutting_orders", sa.Column("ordered_on", sa.Date(), nullable=True))
    op.execute(f"UPDATE cutting_orders SET ordered_on = (created_at AT TIME ZONE {VN})::date")
    op.alter_column("cutting_orders", "ordered_on", nullable=False)

    op.add_column("cutting_orders", sa.Column("due_on", sa.Date(), nullable=True))
    op.execute(f"UPDATE cutting_orders SET due_on = (due_at AT TIME ZONE {VN})::date")
    op.drop_index("ix_cutting_orders_status_due", table_name="cutting_orders")
    op.drop_column("cutting_orders", "due_at")
    op.create_index("ix_cutting_orders_status_due", "cutting_orders", ["status", "due_on"])

    op.add_column(
        "cutting_orders",
        sa.Column("priority", sa.SmallInteger(), server_default="0", nullable=False),
    )
    op.create_check_constraint(
        "ck_cutting_orders_priority", "cutting_orders", "priority BETWEEN 0 AND 2"
    )
    op.add_column("cutting_orders", sa.Column("note", sa.Text(), nullable=True))
    op.alter_column("cutting_orders", "customer_id", nullable=True)

    op.add_column(
        "cutting_lines",
        sa.Column(
            "completed_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")
        ),
    )
    op.add_column("cutting_lines", sa.Column("completed_by_name", sa.String(255)))
    op.execute(
        "UPDATE cutting_lines SET completed_by_user_id = claimed_by_user_id, "
        "completed_by_name = claimed_by_name WHERE status = 'DONE'"
    )


def downgrade() -> None:
    op.drop_column("cutting_lines", "completed_by_name")
    op.drop_column("cutting_lines", "completed_by_user_id")
    # Fails while walk-in orders (no customer row) exist: deal with them by hand first.
    op.alter_column("cutting_orders", "customer_id", nullable=False)
    op.drop_column("cutting_orders", "note")
    op.drop_constraint("ck_cutting_orders_priority", "cutting_orders", type_="check")
    op.drop_column("cutting_orders", "priority")
    op.add_column("cutting_orders", sa.Column("due_at", sa.DateTime(timezone=True)))
    op.execute(f"UPDATE cutting_orders SET due_at = (due_on + time '17:00') AT TIME ZONE {VN}")
    op.drop_index("ix_cutting_orders_status_due", table_name="cutting_orders")
    op.drop_column("cutting_orders", "due_on")
    op.create_index("ix_cutting_orders_status_due", "cutting_orders", ["status", "due_at"])
    op.drop_column("cutting_orders", "ordered_on")
