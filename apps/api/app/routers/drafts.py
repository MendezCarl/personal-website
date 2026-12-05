"""Owner-only draft APIs. No publishing or public-content cutover."""

import hashlib
import json
from uuid import UUID, uuid4

import sqlalchemy as sa
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import IntegrityError, OperationalError

from app.auth import require_owner, services
from app.journal import validate_document
from app.storage.folders import folder_path
from app.storage.journal import ConflictError, create_entry, save_draft
from app.storage.tables import entries, folders, revisions

router = APIRouter(prefix="/editor", dependencies=[Depends(require_owner)])


class FolderInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    parent_id: UUID | None
    name: str = Field(min_length=1, max_length=100)


class DraftInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    create_id: UUID | None = None
    expected_version: int = Field(ge=0, strict=True)
    title: str = Field(min_length=1, max_length=200)
    document: dict
    folder_id: UUID | None = None
    folders: list[FolderInput] = Field(max_length=500)
    folders_etag: str = Field(max_length=64)


def folder_state(connection):
    tree = [
        dict(row)
        for row in connection.execute(
            sa.select(folders).order_by(folders.c.id)
        ).mappings()
    ]
    etag = hashlib.sha256(json.dumps(tree, sort_keys=True).encode()).hexdigest()
    return {"folders": tree, "folders_etag": etag}


def apply_folders(connection, payload):
    current = folder_state(connection)
    if current["folders_etag"] != payload.folders_etag:
        raise ConflictError(
            "Folders changed in another tab. Reopen the saved draft before retrying."
        )
    desired = {
        str(f.id): {
            "id": str(f.id),
            "parent_id": str(f.parent_id) if f.parent_id else None,
            "name": f.name.strip(),
        }
        for f in payload.folders
    }
    if len(desired) != len(payload.folders):
        raise ValueError("Duplicate folder IDs")
    previous = {f["id"]: f for f in current["folders"]}
    if not previous.keys() <= desired.keys():
        raise ValueError("Folder deletion is not supported")
    for item in desired.values():
        if not item["name"]:
            raise ValueError("Folder name is required")
        seen = {item["id"]}
        parent = item["parent_id"]
        while parent is not None:
            if parent in seen or parent not in desired or len(seen) >= 16:
                raise ValueError("Invalid folder parent, cycle, or depth")
            seen.add(parent)
            parent = desired[parent]["parent_id"]
    # Insert new folders in parent-first order. Validate the whole desired tree
    # before changing anything; moves and the revision share this transaction.
    pending = {key: value for key, value in desired.items() if key not in previous}
    known = set(previous)
    while pending:
        for key, item in list(pending.items()):
            if item["parent_id"] is None or item["parent_id"] in known:
                connection.execute(folders.insert().values(**item))
                known.add(key)
                del pending[key]
    # Temporary names avoid sibling collisions while detaching changed nodes.
    # Intermediate locations are never visible outside this save transaction.
    changed = [
        item
        for key, item in desired.items()
        if key in previous and item != previous[key]
    ]
    for item in changed:
        connection.execute(
            folders.update()
            .where(folders.c.id == item["id"])
            .values(parent_id=None, name=f"moving-{uuid4()}")
        )
    for item in changed:
        connection.execute(
            folders.update().where(folders.c.id == item["id"]).values(**item)
        )
    for key in desired:
        folder_path(connection, key)


def draft_row(connection, entry_id):
    row = (
        connection.execute(
            sa.select(
                entries.c.id,
                entries.c.slug,
                entries.c.version,
                entries.c.updated_at,
                revisions.c.title,
                revisions.c.document,
                revisions.c.folder_id,
            )
            .outerjoin(revisions, entries.c.draft_revision_id == revisions.c.id)
            .where(
                entries.c.id == entry_id,
                entries.c.deleted_at.is_(None),
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise HTTPException(404, "Draft not found.")
    return dict(row) | folder_state(connection)


@router.get("/entries")
def list_entries(request: Request):
    _, engine = services(request)
    with engine.connect() as connection:
        rows = connection.execute(
            sa.select(
                entries.c.id,
                entries.c.slug,
                entries.c.version,
                revisions.c.title,
            )
            .outerjoin(revisions, entries.c.draft_revision_id == revisions.c.id)
            .where(
                entries.c.deleted_at.is_(None),
            )
            .order_by(entries.c.updated_at.desc())
        ).mappings()
        return {"entries": [dict(row) for row in rows]} | folder_state(connection)


@router.get("/entries/{entry_id}")
def open_draft(request: Request, entry_id: UUID):
    _, engine = services(request)
    with engine.connect() as connection:
        return draft_row(connection, str(entry_id))


def write_draft(request, payload, entry_id=None):
    _, engine = services(request)
    try:
        with engine.begin() as connection:
            if entry_id is None:
                if payload.expected_version != 0:
                    raise ValueError("New entries start at version zero")
                if payload.create_id is None:
                    raise ValueError("New entries require a stable creation ID")
                entry_id = str(payload.create_id)
                # Serialize retries before checking for a create whose response
                # was lost. A creation ID can never produce duplicate entries.
                connection.execute(
                    entries.update()
                    .where(entries.c.id == entry_id)
                    .values(version=entries.c.version)
                )
                existing = connection.scalar(
                    sa.select(entries.c.id).where(entries.c.id == entry_id)
                )
                if existing:
                    saved = draft_row(connection, entry_id)
                    desired_folders = sorted(
                        [
                            f.model_dump(mode="json") | {"name": f.name.strip()}
                            for f in payload.folders
                        ],
                        key=lambda f: f["id"],
                    )
                    if (
                        saved["version"] == 1
                        and saved["title"] == payload.title
                        and saved["document"]
                        == validate_document(payload.document).model_dump(mode="json")
                        and saved["folder_id"]
                        == (str(payload.folder_id) if payload.folder_id else None)
                        and saved["folders"] == desired_folders
                    ):
                        return saved
                    raise ConflictError(
                        "Entry already exists. Review the saved draft in another tab."
                    )
                create_entry(connection, f"entry-{entry_id}", entry_id)
            else:
                # Acquire the writer lock before reads to avoid WAL read-to-write
                # upgrades. The revision helper still claims the expected version.
                locked = connection.execute(
                    entries.update()
                    .where(
                        entries.c.id == entry_id,
                        entries.c.version == payload.expected_version,
                        entries.c.deleted_at.is_(None),
                    )
                    .values(version=entries.c.version)
                )
                if locked.rowcount != 1:
                    raise ConflictError(
                        "Entry changed in another tab. Your edits have been kept."
                    )
            category_id = connection.scalar(
                sa.select(revisions.c.category_id)
                .join(entries, entries.c.draft_revision_id == revisions.c.id)
                .where(entries.c.id == entry_id)
            )
            apply_folders(connection, payload)
            save_draft(
                connection,
                entry_id,
                payload.expected_version,
                payload.title,
                payload.document,
                category_id=category_id,
                folder_id=str(payload.folder_id) if payload.folder_id else None,
            )
            return draft_row(connection, entry_id)
    except ConflictError as error:
        raise HTTPException(409, str(error)) from error
    except (ValueError, IntegrityError) as error:
        raise HTTPException(
            422, "Invalid draft, folder, or asset reference."
        ) from error
    except OperationalError as error:
        raise HTTPException(
            503, "Storage unavailable. Your edits have been kept; retry saving."
        ) from error


@router.post("/entries", status_code=201)
def new_draft(request: Request, payload: DraftInput):
    return write_draft(request, payload)


@router.put("/entries/{entry_id}")
def update_draft(request: Request, entry_id: UUID, payload: DraftInput):
    return write_draft(request, payload, str(entry_id))
