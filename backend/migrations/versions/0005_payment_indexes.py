"""One open payment link per order, and a quick lookup of payment events by reference.

If an existing database already holds two open links for one order, the upgrade stops: close the older one first.
"""
from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    pending = sa.text("status = 'pending'")
    op.create_index("ux_payments_one_pending", "payments", ["order_id"], unique=True, sqlite_where=pending, postgresql_where=pending)
    op.create_index("ix_payment_events_provider_ref", "payment_events", ["provider_ref"])


def downgrade() -> None:
    op.drop_index("ix_payment_events_provider_ref", table_name="payment_events")
    op.drop_index("ux_payments_one_pending", table_name="payments")
