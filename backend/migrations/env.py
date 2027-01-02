from alembic import context
from sqlalchemy import create_engine, pool

from app import settings
from app.db import Base


def run(connection):
    # render_as_batch: SQLite can only alter a table by rebuilding it.
    context.configure(connection=connection, target_metadata=Base.metadata, compare_type=True, render_as_batch=True)
    with context.begin_transaction():
        context.run_migrations()


supplied = context.config.attributes.get("connection")
if supplied is not None:  # the application, through app.migrate
    run(supplied)
else:  # the alembic command line, e.g. "alembic revision --autogenerate"
    engine = create_engine(settings.DATABASE_URL, poolclass=pool.NullPool)
    with engine.connect() as connection:
        run(connection)
    engine.dispose()
