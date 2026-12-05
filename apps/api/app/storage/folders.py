"""Private storage primitives; folder operations are not HTTP endpoints."""

from uuid import uuid4

import sqlalchemy as sa
from sqlalchemy.engine import Connection, Engine

from app.storage.tables import folders


def folder_path(connection: Connection, folder_id: str | None) -> list[dict]:
    path = []
    seen = set()
    while folder_id is not None:
        if folder_id in seen or len(path) >= 16:
            raise ValueError("Folder cycle or depth exceeds 16")
        seen.add(folder_id)
        row = (
            connection.execute(sa.select(folders).where(folders.c.id == folder_id))
            .mappings()
            .first()
        )
        if row is None:
            raise ValueError("Unknown folder")
        path.append({"id": row["id"], "name": row["name"]})
        folder_id = row["parent_id"]
    return list(reversed(path))


def create_folder(engine: Engine, name: str, parent_id: str | None = None) -> str:
    name = name.strip()
    if not 1 <= len(name) <= 100:
        raise ValueError("Folder name must contain 1–100 characters")
    folder_id = str(uuid4())
    with engine.begin() as connection:
        if len(folder_path(connection, parent_id)) >= 16:
            raise ValueError("Folder depth exceeds 16")
        connection.execute(
            folders.insert().values(id=folder_id, name=name, parent_id=parent_id)
        )
    return folder_id


def move_folder(engine: Engine, folder_id: str, parent_id: str | None) -> None:
    with engine.begin() as connection:
        folder_path(connection, folder_id)
        if folder_id in {part["id"] for part in folder_path(connection, parent_id)}:
            raise ValueError("Cannot move a folder into itself or a descendant")
        connection.execute(
            folders.update()
            .where(folders.c.id == folder_id)
            .values(parent_id=parent_id)
        )
        # Validate descendants too; rollback if the moved subtree is too deep.
        for child_id in connection.execute(sa.select(folders.c.id)).scalars():
            folder_path(connection, child_id)
