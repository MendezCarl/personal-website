"""The frontend's round-trip fixture must also be accepted by backend storage."""

import json
from pathlib import Path

from app.journal import validate_document
from app.storage.database import make_engine, migrate
from app.storage.journal import create_entry, publish, published_entry, save_draft


def test_editor_snapshot_can_be_stored_and_published(tmp_path):
    fixture = (
        Path(__file__).resolve().parents[3] / "tests/contracts/journal-editor-v1.json"
    )
    document = json.loads(fixture.read_text())
    validated = validate_document(document)
    assert validated.schema_version == 1
    path = tmp_path / "editor.sqlite3"
    migrate(path)
    engine = make_engine(path)
    try:
        entry = create_entry(engine, "editor-contract")
        save_draft(engine, entry, 0, "Editor contract", document)
        publish(engine, entry, 1)
        loaded = published_entry(engine, "editor-contract")
        assert validate_document(loaded["document"]) == validated
    finally:
        engine.dispose()
