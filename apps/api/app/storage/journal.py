"""Transactional storage operations, intentionally not HTTP endpoints."""

import re
from contextlib import nullcontext
from datetime import UTC, datetime
from uuid import uuid4

import sqlalchemy as sa
from sqlalchemy.engine import Connection, Engine

from app.journal import validate_document
from app.storage.folders import folder_path
from app.storage.tables import assets, entries, revision_assets, revisions


class ConflictError(ValueError):
    """Entry was changed, deleted, or does not exist. Reload before retrying."""


def timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


def create_entry(
    engine: Engine | Connection, slug: str, entry_id: str | None = None
) -> str:
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) or len(slug) > 100:
        raise ValueError("Slug must use lowercase words separated by hyphens")
    entry_id = entry_id or str(uuid4())
    now = timestamp()
    with (
        nullcontext(engine) if isinstance(engine, Connection) else engine.begin()
    ) as connection:
        connection.execute(
            entries.insert().values(
                id=entry_id,
                slug=slug,
                version=0,
                created_at=now,
                updated_at=now,
            )
        )
    return entry_id


def claim(connection: Connection, entry_id: str, expected_version: int):
    result = connection.execute(
        entries.update()
        .where(
            entries.c.id == entry_id,
            entries.c.version == expected_version,
            entries.c.deleted_at.is_(None),
        )
        .values(version=entries.c.version + 1, updated_at=timestamp())
    )
    if result.rowcount != 1:
        raise ConflictError("Entry changed or is unavailable")
    return (
        connection.execute(sa.select(entries).where(entries.c.id == entry_id))
        .mappings()
        .one()
    )


def save_draft(
    engine: Engine | Connection,
    entry_id: str,
    expected_version: int,
    title: str,
    document: dict,
    category_id: str | None = None,
    folder_id: str | None = None,
) -> str:
    if not title.strip() or len(title) > 200:
        raise ValueError("Title must contain between 1 and 200 characters")
    journal = validate_document(document)
    asset_ids = journal.asset_ids()
    revision_id = str(uuid4())
    with (
        nullcontext(engine) if isinstance(engine, Connection) else engine.begin()
    ) as connection:
        entry = claim(connection, entry_id, expected_version)
        location = folder_path(connection, folder_id)
        found = (
            set(
                connection.execute(
                    sa.select(assets.c.id).where(assets.c.id.in_(asset_ids))
                ).scalars()
            )
            if asset_ids
            else set()
        )
        if found != asset_ids:
            raise ValueError("Document references an unknown asset")
        connection.execute(
            revisions.insert().values(
                id=revision_id,
                entry_id=entry_id,
                number=entry["version"],
                title=title,
                category_id=category_id,
                folder_id=folder_id,
                folder_path=location,
                document=journal.model_dump(mode="json"),
                created_at=timestamp(),
            )
        )
        if asset_ids:
            connection.execute(
                revision_assets.insert(),
                [
                    {"revision_id": revision_id, "asset_id": asset_id}
                    for asset_id in sorted(asset_ids)
                ],
            )
        connection.execute(
            entries.update()
            .where(entries.c.id == entry_id)
            .values(
                draft_revision_id=revision_id,
            )
        )
    return revision_id


def publish(engine: Engine, entry_id: str, expected_version: int) -> None:
    with engine.begin() as connection:
        entry = claim(connection, entry_id, expected_version)
        revision_id = entry["draft_revision_id"]
        if revision_id is None:
            raise ValueError("Save a draft before publishing")
        incomplete = connection.execute(
            sa.select(assets.c.id)
            .join(
                revision_assets,
                revision_assets.c.asset_id == assets.c.id,
            )
            .where(
                revision_assets.c.revision_id == revision_id,
                assets.c.state != "ready",
            )
        ).first()
        if incomplete:
            raise ValueError("All referenced assets must be ready before publishing")
        connection.execute(
            entries.update()
            .where(entries.c.id == entry_id)
            .values(
                published_revision_id=revision_id,
                published_at=timestamp(),
            )
        )


def unpublish(engine: Engine, entry_id: str, expected_version: int) -> None:
    with engine.begin() as connection:
        claim(connection, entry_id, expected_version)
        connection.execute(
            entries.update()
            .where(entries.c.id == entry_id)
            .values(
                published_revision_id=None,
                published_at=None,
            )
        )


def trash(engine: Engine, entry_id: str, expected_version: int) -> None:
    with engine.begin() as connection:
        claim(connection, entry_id, expected_version)
        connection.execute(
            entries.update()
            .where(entries.c.id == entry_id)
            .values(
                deleted_at=timestamp(),
                published_revision_id=None,
                published_at=None,
            )
        )


def published_entry(engine: Engine, slug: str) -> dict | None:
    with engine.connect() as connection:
        row = (
            connection.execute(
                sa.select(
                    entries.c.id,
                    entries.c.slug,
                    entries.c.published_at,
                    revisions.c.id.label("revision_id"),
                    revisions.c.title,
                    revisions.c.category_id,
                    revisions.c.folder_id,
                    revisions.c.folder_path,
                    revisions.c.document,
                )
                .join(
                    revisions,
                    sa.and_(
                        revisions.c.id == entries.c.published_revision_id,
                        revisions.c.entry_id == entries.c.id,
                    ),
                )
                .where(entries.c.slug == slug, entries.c.deleted_at.is_(None))
            )
            .mappings()
            .first()
        )
        return dict(row) if row else None
