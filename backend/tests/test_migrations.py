import pytest
from sqlalchemy import create_engine, inspect

from app.db import Base
from app import migrate


def test_fresh_schema_and_repeated_upgrade(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'fresh.db'}")
    monkeypatch.setattr(migrate, "engine", engine)
    try:
        migrate.manage("upgrade")
        migrate.manage("check")
        migrate.manage("upgrade")
        assert set(Base.metadata.tables) <= set(inspect(engine).get_table_names())
    finally:
        engine.dispose()


def test_legacy_requires_verified_adoption(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    monkeypatch.setattr(migrate, "engine", engine)
    try:
        migrate.baseline_metadata().create_all(engine)  # Simulate the former create_all schema.
        with pytest.raises(RuntimeError, match="Unversioned"):
            migrate.manage("upgrade")
        migrate.manage("adopt")
        migrate.manage("check")
        migrate.manage("upgrade")
    finally:
        engine.dispose()


def test_drifted_legacy_schema_is_not_stamped(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'drift.db'}")
    monkeypatch.setattr(migrate, "engine", engine)
    try:
        migrate.baseline_metadata().create_all(engine)
        with engine.begin() as connection:
            connection.exec_driver_sql("ALTER TABLE users ADD COLUMN unexpected TEXT")
        with pytest.raises(RuntimeError, match="differs"):
            migrate.manage("adopt")
        assert "alembic_version" not in inspect(engine).get_table_names()
    finally:
        engine.dispose()
