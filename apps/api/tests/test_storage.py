import copy
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from uuid import uuid4

import pytest
import sqlalchemy as sa
from sqlalchemy.exc import IntegrityError

from app.journal import validate_document
from app.storage.backup import copy_database
from app.storage.database import make_engine, migrate
from app.storage.journal import (
    ConflictError,
    create_entry,
    publish,
    published_entry,
    save_draft,
    timestamp,
    trash,
    unpublish,
)
from app.storage.tables import assets, entries, revision_assets, revisions


@pytest.fixture
def database(tmp_path):
    path = tmp_path / "journal.sqlite3"
    migrate(path)
    engine = make_engine(path)
    yield engine, path
    engine.dispose()


@pytest.fixture
def document():
    element_id = str(uuid4())
    placement = {"x": 20, "y": 20, "width": 300, "height": 100, "rotation": 8}
    return {
        "schema_version": 1,
        "elements": [
            {
                "id": element_id,
                "type": "text",
                "document": {
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [{"type": "text", "text": "Hello!"}],
                        }
                    ],
                },
            }
        ],
        "desktop": {
            "canvas_width": 1200,
            "min_height": 800,
            "placements": {element_id: placement},
        },
        "mobile": {
            "canvas_width": 390,
            "min_height": 800,
            "placements": {element_id: placement},
        },
        "reading_order": [element_id],
    }


def test_drafts_publish_and_optimistic_conflicts(database, document):
    engine, path = database
    entry = create_entry(engine, "hackprinceton-2026")
    first = save_draft(engine, entry, 0, "Original title", document)
    assert published_entry(engine, "hackprinceton-2026") is None
    publish(engine, entry, 1)
    original = published_entry(engine, "hackprinceton-2026")
    assert original["revision_id"] == first
    modified = copy.deepcopy(document)
    modified["background"] = {"color": "#123456"}
    second = save_draft(engine, entry, 2, "New title", modified)
    assert second != first
    assert published_entry(engine, "hackprinceton-2026") == original
    with pytest.raises(ConflictError):
        save_draft(engine, entry, 2, "Stale edit", document)
    with pytest.raises(ConflictError):
        publish(engine, entry, 2)
    publish(engine, entry, 3)
    assert published_entry(engine, "hackprinceton-2026")["title"] == "New title"
    engine.dispose()
    reopened = make_engine(path)
    try:
        assert published_entry(reopened, "hackprinceton-2026")["revision_id"] == second
        unpublish(reopened, entry, 4)
        assert published_entry(reopened, "hackprinceton-2026") is None
        publish(reopened, entry, 5)
        trash(reopened, entry, 6)
        assert published_entry(reopened, "hackprinceton-2026") is None
        with pytest.raises(ConflictError):
            publish(reopened, entry, 7)
    finally:
        reopened.dispose()


def test_migration_repeatable_and_database_constraints(database, document):
    engine, path = database
    first = create_entry(engine, "first")
    first_revision = save_draft(engine, first, 0, "First", document)
    second = create_entry(engine, "second")
    migrate(path)
    with pytest.raises(IntegrityError), engine.begin() as connection:
        connection.execute(
            entries.update()
            .where(entries.c.id == second)
            .values(
                draft_revision_id=first_revision,
            )
        )
    with pytest.raises(IntegrityError), engine.begin() as connection:
        connection.execute(revisions.update().values(title="Mutated"))
    with pytest.raises(IntegrityError), engine.begin() as connection:
        connection.execute(revisions.delete())
    with pytest.raises(IntegrityError):
        create_entry(engine, "first")
    with engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
        assert connection.exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
        assert connection.execute(sa.select(revisions.c.title)).scalar() == "First"


def test_assets_references_and_failed_publish_are_atomic(database, document):
    engine, _ = database
    entry = create_entry(engine, "photos")
    asset_id = str(uuid4())
    document["background"] = {"asset_id": asset_id}
    with pytest.raises(ValueError, match="unknown asset"):
        save_draft(engine, entry, 0, "Photos", document)
    with engine.begin() as connection:
        connection.execute(
            assets.insert().values(
                id=asset_id,
                object_key=f"assets/{asset_id}/original.webp",
                object_version="s3-version",
                mime_type="image/webp",
                byte_size=100,
                width=100,
                height=100,
                sha256="a" * 64,
                state="pending",
                created_at=timestamp(),
            )
        )
    revision = save_draft(engine, entry, 0, "Photos", document)
    with pytest.raises(ValueError, match="ready"):
        publish(engine, entry, 1)
    with engine.begin() as connection:
        assert connection.execute(sa.select(entries.c.version)).scalar() == 1
        assert (
            connection.execute(sa.select(revision_assets.c.revision_id)).scalar()
            == revision
        )
        connection.execute(assets.update().values(state="ready"))
    publish(engine, entry, 1)
    with pytest.raises(IntegrityError), engine.begin() as connection:
        connection.execute(assets.delete())
    assert published_entry(engine, "photos") is not None


def test_backup_restores_committed_wal_and_retains_drafts(database, document, tmp_path):
    engine, path = database
    entry = create_entry(engine, "journal")
    save_draft(engine, entry, 0, "Published", document)
    publish(engine, entry, 1)
    save_draft(engine, entry, 2, "Private draft", document)
    snapshot, restored = tmp_path / "backup.sqlite3", tmp_path / "restored.sqlite3"
    # Keep a connection open and disable automatic checkpointing to exercise WAL.
    with closing(sqlite3.connect(path)) as connection:
        connection.execute("PRAGMA wal_autocheckpoint=0")
        connection.execute("UPDATE entries SET updated_at='wal-marker'")
        connection.commit()
        assert path.with_name(path.name + "-wal").stat().st_size > 0
        copy_database(path, snapshot)
    copy_database(snapshot, restored)
    assert snapshot.stat().st_mode & 0o777 == 0o600
    fresh = make_engine(restored)
    try:
        assert published_entry(fresh, "journal")["title"] == "Published"
        with fresh.connect() as connection:
            assert (
                connection.execute(sa.select(entries.c.updated_at)).scalar()
                == "wal-marker"
            )
            assert (
                connection.execute(
                    sa.select(sa.func.count()).select_from(revisions)
                ).scalar()
                == 2
            )
    finally:
        fresh.dispose()
    before = snapshot.read_bytes()
    with pytest.raises(FileExistsError):
        copy_database(path, snapshot)
    assert snapshot.read_bytes() == before
    with pytest.raises(sqlite3.OperationalError):
        copy_database(tmp_path / "missing.sqlite3", tmp_path / "bad.sqlite3")
    assert not (tmp_path / "bad.sqlite3").exists()


def test_invalid_backup_is_removed(database, tmp_path):
    _, path = database
    destination = tmp_path / "bad-snapshot.sqlite3"
    with closing(sqlite3.connect(path)) as connection:
        connection.execute("UPDATE alembic_version SET version_num='future-version'")
        connection.commit()
    with pytest.raises(ValueError, match="schema"):
        copy_database(path, destination)
    assert not destination.exists()


@pytest.mark.parametrize(
    "change",
    [
        lambda d: d.update(schema_version=2),
        lambda d: d.update(raw_html="<script>alert(1)</script>"),
        lambda d: d["mobile"].update(placements={}),
        lambda d: d.update(reading_order=[]),
        lambda d: d["elements"].append(copy.deepcopy(d["elements"][0])),
        lambda d: d["desktop"]["placements"][d["reading_order"][0]].update(
            x=float("nan")
        ),
        lambda d: d["elements"][0]["document"].update(type="script"),
        lambda d: d["elements"][0]["document"]["content"][0]["content"][0].update(
            marks=[{"type": "link", "href": "javascript:alert(1)"}],
        ),
        lambda d: d["elements"][0]["document"].update(
            content=[{"type": "text", "text": "bad nesting"}]
        ),
        lambda d: d.update(background={"color": "url(https://example.com/tracker)"}),
        lambda d: d["elements"][0]["document"]["content"][0]["content"][0].update(
            text="x" * 1_000_001
        ),
    ],
)
def test_document_rejects_unsafe_or_inconsistent_content(document, change):
    change(document)
    with pytest.raises(ValueError):
        validate_document(document)


def test_document_round_trip_and_image_accessibility(document):
    asset_id = str(uuid4())
    element = document["elements"][0]
    element_id = element["id"]
    document["elements"] = [
        {
            "id": element_id,
            "type": "sticker",
            "asset_id": asset_id,
            "alt": "",
        }
    ]
    with pytest.raises(ValueError, match="alt text"):
        validate_document(document)
    document["elements"][0]["decorative"] = True
    validated = validate_document(document)
    assert validated.asset_ids() == {asset_id}
    assert validate_document(validated.model_dump(mode="json")) == validated


def test_new_health_app_does_not_create_database(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import create_app

    path = tmp_path / "not-created.sqlite3"
    monkeypatch.setenv("JOURNAL_DATABASE_PATH", str(path))
    with TestClient(create_app()) as client:
        assert client.get("/api/health").status_code == 200
        assert client.post("/api/entries", json={}).status_code == 404
    assert not path.exists()


def test_two_writers_cannot_overwrite_each_other(database, document):
    engine, _ = database
    entry = create_entry(engine, "two-writers")

    def write(title):
        try:
            return save_draft(engine, entry, 0, title, document)
        except ConflictError:
            return None

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(write, ["First editor", "Second editor"]))
    assert sum(result is not None for result in results) == 1
    with engine.connect() as connection:
        assert connection.execute(sa.select(entries.c.version)).scalar() == 1
        assert (
            connection.execute(
                sa.select(sa.func.count()).select_from(revisions)
            ).scalar()
            == 1
        )
