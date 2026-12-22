"""Cutting: when a holder last dismissed the "order was edited" notice.

Revision ID: 0036_cutting_change_notices
Revises: 0035_cutting_orders
"""

import sqlalchemy as sa

from alembic import op

revision = "0036_cutting_change_notices"
down_revision = "0035_cutting_orders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "cutting_lines", sa.Column("changes_seen_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("cutting_lines", "changes_seen_at")
