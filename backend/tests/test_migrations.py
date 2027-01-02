"""Task 16: the first migration runs on an empty database and on one that create_all built."""
import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine, inspect, text

from app import migrate
from app.db import Base


@pytest.fixture
def db(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'schema.db'}")
    monkeypatch.setattr(migrate, "engine", engine)
    yield engine
    engine.dispose()


def differences(engine):
    with engine.connect() as connection:
        return compare_metadata(MigrationContext.configure(connection, opts={"compare_type": True}), Base.metadata)


def test_empty_database_gets_the_models_schema_and_upgrading_again_is_harmless(db):
    with pytest.raises(RuntimeError, match="not current"):
        migrate.manage("check")
    migrate.manage("upgrade")
    migrate.manage("upgrade")
    migrate.manage("check")
    # Also the guard for the future: a model changed without a migration fails here.
    assert differences(db) == []


def test_existing_database_keeps_its_rows(db):
    Base.metadata.create_all(db)  # what the app did before migrations
    with db.begin() as connection:
        connection.execute(text("INSERT INTO materials VALUES ('oak', 'אלון', '#000', '#111', 1, 0)"))
    migrate.manage("upgrade")
    migrate.manage("check")
    with db.connect() as connection:
        assert connection.execute(text("SELECT code FROM materials")).scalars().all() == ["oak"]


def test_existing_database_from_an_older_version_gets_the_missing_tables(db):
    Base.metadata.create_all(db, tables=[t for t in Base.metadata.sorted_tables if t.name != "reactions"])
    migrate.manage("upgrade")
    assert differences(db) == []


def test_existing_table_with_other_columns_is_left_untouched(db):
    Base.metadata.create_all(db, tables=[t for t in Base.metadata.sorted_tables if t.name != "reactions"])
    with db.begin() as connection:
        connection.exec_driver_sql("ALTER TABLE users ADD COLUMN unexpected TEXT")
    with pytest.raises(RuntimeError, match="users"):
        migrate.manage("upgrade")
    assert not {"alembic_version", "reactions"} & set(inspect(db).get_table_names())
