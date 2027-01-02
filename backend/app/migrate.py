"""Schema migrations (task 16). The app upgrades at startup; by hand: python -m app.migrate upgrade | check."""
import argparse
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, inspect

from .db import engine

BASELINE = "0001"


def _config(connection) -> Config:
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.attributes["connection"] = connection
    return cfg


def _columns(connection) -> dict[str, set[str]]:
    inspector = inspect(connection)
    return {t: {c["name"] for c in inspector.get_columns(t)} for t in inspector.get_table_names()}


def _check_adoptable(connection) -> None:
    """A database from the create_all days has tables and no revision. The baseline may add the tables it
    lacks, but never repairs an existing one, so each of those must already have exactly the baseline's columns."""
    have = _columns(connection)
    memory = create_engine("sqlite://")
    with memory.begin() as scratch:
        command.upgrade(_config(scratch), BASELINE)
        want = _columns(scratch)
    memory.dispose()
    want.pop("alembic_version")
    wrong = sorted(t for t in want.keys() & have.keys() if want[t] != have[t])
    if wrong:
        raise RuntimeError("The existing database does not match the first migration, nothing was changed. "
                           f"Back it up and compare these tables: {', '.join(wrong)}")


def manage(action: str = "upgrade") -> None:
    with engine.begin() as connection:
        revision = MigrationContext.configure(connection).get_current_revision()
        cfg = _config(connection)
        if action == "check":
            if revision != ScriptDirectory.from_config(cfg).get_current_head():
                raise RuntimeError("Database migrations are not current. Run: python -m app.migrate upgrade")
            return
        if revision is None:
            _check_adoptable(connection)
        command.upgrade(cfg, "head")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["upgrade", "check"])
    manage(parser.parse_args().action)
