"""Explicit schema management. Legacy databases must be verified before adoption."""
import argparse
from pathlib import Path

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import MetaData, inspect

from .db import Base, engine


# Tables and indexes added after baseline 0001. A legacy database is compared with the baseline only.
LATER_TABLES = {"customer_profiles", "crm_notes", "crm_tasks", "crm_interactions"}
LATER_INDEXES = {"ux_payments_one_pending", "ix_payment_events_provider_ref"}


def baseline_metadata() -> MetaData:
    baseline = MetaData()
    for table in Base.metadata.sorted_tables:
        if table.name not in LATER_TABLES:
            copy = table.to_metadata(baseline)
            copy.indexes = {index for index in copy.indexes if index.name not in LATER_INDEXES}
    return baseline


def config(connection):
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.attributes["connection"] = connection
    return cfg


def manage(action):
    with engine.begin() as connection:
        cfg = config(connection)
        scripts = ScriptDirectory.from_config(cfg)
        context = MigrationContext.configure(connection, opts={"compare_type": True})
        tables = set(inspect(connection).get_table_names())
        revision = context.get_current_revision()
        legacy = bool(tables - {"alembic_version"}) and revision is None
        if action == "adopt":
            if not legacy:
                raise RuntimeError("Adoption requires an unversioned database matching baseline 0001.")
            differences = compare_metadata(context, baseline_metadata())
            if differences:
                raise RuntimeError(f"Legacy schema differs from baseline: {differences!r}")
            command.stamp(cfg, "0001")
            command.upgrade(cfg, "head")
        elif action == "upgrade":
            if legacy:
                raise RuntimeError("Unversioned database. Back up and verify it with 'python -m app.migrate adopt'.")
            command.upgrade(cfg, "head")
        elif action == "check":
            if revision != scripts.get_current_head():
                raise RuntimeError("Database migrations are not current. Run python -m app.migrate upgrade.")
        else:
            raise ValueError(action)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["upgrade", "adopt", "check"])
    manage(parser.parse_args().action)
