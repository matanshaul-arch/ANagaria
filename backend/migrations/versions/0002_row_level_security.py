"""Enable Row Level Security with no policies.

On Supabase this closes direct access through the public Data API. The backend connects as the table
owner, which RLS does not restrict. Other databases are left unchanged.
"""
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

TABLES = ("users", "materials", "catalog_models", "rule_sets", "configurations", "configuration_versions",
          "quotes", "orders", "professional_reviews", "customer_acceptances", "payments", "payment_events",
          "audit_events", "conversations", "alembic_version")


def _set(state: str) -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in TABLES:
        op.execute(f'ALTER TABLE "{table}" {state} ROW LEVEL SECURITY')


def upgrade() -> None:
    _set("ENABLE")


def downgrade() -> None:
    _set("DISABLE")
