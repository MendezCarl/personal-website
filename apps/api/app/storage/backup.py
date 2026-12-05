"""Consistent local snapshots. S3 scheduling and production recovery come later."""

import os
import sqlite3
from contextlib import closing
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

from app.storage.database import API_ROOT


def verify(connection: sqlite3.Connection) -> None:
    if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite integrity check failed")
    if connection.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("SQLite foreign key check failed")
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "migrations"))
    expected = ScriptDirectory.from_config(config).get_current_head()
    versions = connection.execute("SELECT version_num FROM alembic_version").fetchall()
    if versions != [(expected,)]:
        raise ValueError("Snapshot schema does not match this application version")


def copy_database(source: Path, destination: Path) -> None:
    """Backup or restore into a NEW path; never replace an existing database."""
    source, destination = source.absolute(), destination.absolute()
    if source == destination:
        raise ValueError("Source and destination must be different")
    if any(Path(str(destination) + suffix).exists() for suffix in ("-wal", "-shm")):
        raise ValueError("Destination has SQLite sidecar files; use a fresh path")
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original:
        descriptor = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(descriptor)
        try:
            with closing(sqlite3.connect(destination)) as copied:
                original.backup(copied, pages=256)
                verify(copied)
            with closing(sqlite3.connect(destination)) as copied:
                copied.execute("PRAGMA journal_mode=DELETE")
            descriptor = os.open(destination, os.O_RDONLY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)
        except BaseException:
            for suffix in ("", "-wal", "-shm", "-journal"):
                Path(str(destination) + suffix).unlink(missing_ok=True)
            raise
