import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import URL, create_engine, event
from sqlalchemy.engine import Engine

API_ROOT = Path(__file__).resolve().parents[2]


def configured_path() -> Path:
    value = os.environ.get("JOURNAL_DATABASE_PATH")
    if not value or not Path(value).is_absolute():
        raise ValueError("Set JOURNAL_DATABASE_PATH to an absolute SQLite file path")
    return Path(value)


def make_engine(path: Path) -> Engine:
    if not path.is_absolute() or not path.parent.is_dir():
        raise ValueError("Database requires an absolute path in an existing directory")
    engine = create_engine(
        URL.create("sqlite", database=str(path)),
        connect_args={"check_same_thread": False, "timeout": 5},
    )

    @event.listens_for(engine, "connect")
    def configure_connection(connection, _record):
        # Explicit transaction control avoids sqlite3's legacy DDL behavior.
        connection.isolation_level = None
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")
        connection.execute("PRAGMA synchronous=FULL")

    @event.listens_for(engine, "begin")
    def begin(connection):
        connection.exec_driver_sql("BEGIN")

    return engine


def migrate(path: Path) -> None:
    engine = make_engine(path)
    try:
        with engine.connect() as connection:
            # WAL mode persists. Set outside the migration transaction.
            connection.connection.driver_connection.execute("PRAGMA journal_mode=WAL")
            config = Config(str(API_ROOT / "alembic.ini"))
            config.set_main_option("script_location", str(API_ROOT / "migrations"))
            config.attributes["connection"] = connection
            command.upgrade(config, "head")
    finally:
        engine.dispose()
