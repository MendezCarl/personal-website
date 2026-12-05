import copy
import json
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy.exc import IntegrityError

from app.journal import convert_to_v2, validate_document
from app.storage.database import API_ROOT, make_engine, migrate
from app.storage.folders import create_folder, move_folder
from app.storage.journal import create_entry, publish, published_entry, save_draft
from app.storage.tables import folders


@pytest.fixture
def database(tmp_path):
    path = tmp_path / "folders.sqlite3"
    migrate(path)
    engine = make_engine(path)
    yield engine
    engine.dispose()


@pytest.fixture
def canvas():
    return json.loads(
        (
            Path(__file__).resolve().parents[3]
            / "tests/contracts/journal-editor-v2.json"
        ).read_text()
    )


def test_v2_storage_and_folder_draft_isolation(database, canvas):
    first = create_folder(database, "Notes")
    second = create_folder(database, "Trips", first)
    entry = create_entry(database, "permanent-url")
    save_draft(database, entry, 0, "First title", canvas, folder_id=second)
    publish(database, entry, 1)
    original = published_entry(database, "permanent-url")
    assert [part["name"] for part in original["folder_path"]] == ["Notes", "Trips"]
    assert validate_document(original["document"]).schema_version == 2
    move_folder(database, second, None)
    with database.begin() as connection:
        connection.execute(
            folders.update().where(folders.c.id == second).values(name="Travel")
        )
    assert published_entry(database, "permanent-url") == original
    save_draft(database, entry, 2, "Different title", canvas, folder_id=second)
    assert published_entry(database, "permanent-url") == original
    publish(database, entry, 3)
    assert published_entry(database, "permanent-url")["folder_path"] == [
        {"id": second, "name": "Travel"}
    ]
    with pytest.raises(ValueError, match="Unknown folder"):
        save_draft(database, entry, 4, "Invalid move", canvas, folder_id=str(uuid4()))
    save_draft(database, entry, 4, "Root", canvas)
    publish(database, entry, 5)
    assert published_entry(database, "permanent-url")["folder_path"] == []


def test_folder_cycles_duplicates_missing_parents_and_depth(database):
    root = create_folder(database, "Root")
    child = create_folder(database, "Child", root)
    with pytest.raises(ValueError):
        move_folder(database, root, child)
    with pytest.raises(IntegrityError):
        with database.begin() as connection:
            connection.execute(
                folders.update().where(folders.c.id == root).values(parent_id=child)
            )
    with pytest.raises(IntegrityError):
        create_folder(database, "root")
    with pytest.raises(ValueError):
        create_folder(database, "No parent", str(uuid4()))
    parent = child
    for i in range(14):
        parent = create_folder(database, str(i), parent)
    with pytest.raises(ValueError, match="depth"):
        create_folder(database, "Too deep", parent)


def test_frame_validation_and_background_asset_references(canvas):
    validated = validate_document(canvas)
    frame, text = [element["id"] for element in canvas["elements"]]
    for patch in [
        {"parent_id": frame},
        {"parent_id": text},
        {"parent_id": str(uuid4())},
    ]:
        bad = copy.deepcopy(canvas)
        bad["desktop"]["placements"][frame].update(patch)
        with pytest.raises(ValueError):
            validate_document(bad)
    for patch in [{"flow": False}, {"rotation": 1}, {"width": float("inf")}]:
        bad = copy.deepcopy(canvas)
        bad["desktop"]["placements"][text].update(patch)
        with pytest.raises(ValueError):
            validate_document(bad)
    asset_id = str(uuid4())
    canvas["elements"][0]["background"]["asset_id"] = asset_id
    assert validate_document(canvas).asset_ids() == {asset_id}
    assert validated.schema_version == 2


def test_v1_conversion_is_explicit_and_does_not_mutate_source():
    path = (
        Path(__file__).resolve().parents[3] / "tests/contracts/journal-editor-v1.json"
    )
    old = json.loads(path.read_text())
    old["desktop"]["placements"][old["reading_order"][0]]["rotation"] = 15
    original = copy.deepcopy(old)
    new = convert_to_v2(old)
    assert old == original
    assert validate_document(old).schema_version == 1
    assert new["desktop"]["placements"][old["reading_order"][0]]["rotation"] == 0
    assert new["schema_version"] == 2
    assert new["mobile"] == validate_document(old).model_dump(mode="json")["mobile"]
    assert convert_to_v2(new) == new


def test_upgrade_preserves_old_published_revisions(tmp_path):
    path = tmp_path / "old.sqlite3"
    fixture = (
        Path(__file__).resolve().parents[3] / "tests/contracts/journal-editor-v1.json"
    )
    original = json.loads(fixture.read_text())
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "migrations"))
    engine = make_engine(path)
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "0001_journal")
        connection.exec_driver_sql(
            "INSERT INTO entries(id, slug, version, created_at, updated_at) VALUES "
            "('entry', 'old-entry', 1, 'now', 'now')"
        )
        connection.exec_driver_sql(
            "INSERT INTO entry_revisions(id, entry_id, number, title, document, "
            "created_at) VALUES ('revision', 'entry', 1, 'Old title', ?, 'now')",
            (json.dumps(original),),
        )
        connection.exec_driver_sql(
            "UPDATE entries SET draft_revision_id='revision', "
            "published_revision_id='revision', published_at='now' WHERE id='entry'"
        )
    engine.dispose()
    migrate(path)
    engine = make_engine(path)
    try:
        old = published_entry(engine, "old-entry")
        assert old["title"] == "Old title"
        assert old["document"] == original
        assert validate_document(old["document"]).schema_version == 1
        assert old["folder_path"] == []
        assert old["folder_id"] is None
        with engine.begin() as connection:
            with pytest.raises(IntegrityError):
                connection.exec_driver_sql(
                    "UPDATE entry_revisions SET folder_path='[]'"
                )
    finally:
        engine.dispose()


def test_frame_depth_and_contiguous_reading_order(canvas):
    frame = canvas["elements"][0]["id"]
    text = canvas["elements"][1]["id"]
    parent = frame
    for _ in range(4):
        child = str(uuid4())
        canvas["elements"].append({"id": child, "type": "frame"})
        canvas["desktop"]["placements"][child] = {
            "x": 0,
            "y": 0,
            "width": 300,
            "height": 200,
            "parent_id": parent,
            "flow": True,
        }
        canvas["reading_order"].insert(-1, child)
        parent = child
    canvas["desktop"]["placements"][text]["parent_id"] = parent
    with pytest.raises(ValueError, match="nesting"):
        validate_document(canvas)
    canvas["desktop"]["placements"][text]["parent_id"] = frame
    # Five frames are valid, but children cannot precede their parent in reading order.
    canvas["reading_order"] = [text] + [i for i in canvas["reading_order"] if i != text]
    with pytest.raises(ValueError, match="Reading order"):
        validate_document(canvas)
