"""Add logical folders and revision-specific location snapshots."""

from alembic import op

revision = "0002_folders"
down_revision = "0001_journal"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE folders (
        id TEXT PRIMARY KEY NOT NULL,
        parent_id TEXT REFERENCES folders(id),
        name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
        CHECK(parent_id IS NULL OR parent_id != id)
    )""")
    op.execute(
        "CREATE UNIQUE INDEX ix_folder_siblings ON folders(COALESCE(parent_id, "
        "''), name COLLATE NOCASE)"
    )
    op.execute("""CREATE TRIGGER folder_cycle BEFORE UPDATE OF parent_id ON folders
        WHEN NEW.parent_id IS NOT NULL BEGIN
        SELECT RAISE(ABORT, 'Folder cycle') WHERE NEW.parent_id IN (
            WITH RECURSIVE descendants(id) AS (
                SELECT OLD.id UNION SELECT folders.id FROM folders
                JOIN descendants ON folders.parent_id = descendants.id
            ) SELECT id FROM descendants
        ); END""")
    op.execute(
        "ALTER TABLE entry_revisions ADD COLUMN folder_id TEXT REFERENCES folders(id)"
    )
    op.execute(
        "ALTER TABLE entry_revisions ADD COLUMN folder_path JSON NOT NULL "
        "DEFAULT '[]' CHECK(json_valid(folder_path) AND json_type(folder_path) = "
        "'array')"
    )
    op.execute("CREATE INDEX ix_revisions_folder ON entry_revisions(folder_id)")


def downgrade():
    raise RuntimeError(
        "Destructive downgrade is disabled. Restore a verified backup instead."
    )
