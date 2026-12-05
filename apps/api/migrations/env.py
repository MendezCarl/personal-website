from alembic import context

from app.storage.database import configured_path, make_engine


def run(connection):
    context.configure(connection=connection, render_as_batch=True)
    with context.begin_transaction():
        context.run_migrations()


connection = context.config.attributes.get("connection")
if connection is not None:
    run(connection)
else:
    engine = make_engine(configured_path())
    try:
        with engine.connect() as connection:
            run(connection)
    finally:
        engine.dispose()
