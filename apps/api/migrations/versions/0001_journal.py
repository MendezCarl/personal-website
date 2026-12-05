"""Initial journal schema. Deliberately frozen independently of query metadata."""

from alembic import op

revision = "0001_journal"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    statements = [
        """CREATE TABLE categories (
            id TEXT PRIMARY KEY NOT NULL,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
            sort_order INTEGER NOT NULL DEFAULT 0
        )""",
        """CREATE TABLE entries (
            id TEXT PRIMARY KEY NOT NULL,
            slug TEXT NOT NULL UNIQUE CHECK(length(slug) BETWEEN 1 AND 100),
            version INTEGER NOT NULL DEFAULT 0 CHECK(version >= 0),
            draft_revision_id TEXT,
            published_revision_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            published_at TEXT,
            deleted_at TEXT,
            FOREIGN KEY(id, draft_revision_id)
                REFERENCES entry_revisions(entry_id, id),
            FOREIGN KEY(id, published_revision_id)
                REFERENCES entry_revisions(entry_id, id),
            CHECK((published_revision_id IS NULL) = (published_at IS NULL))
        )""",
        """CREATE TABLE entry_revisions (
            id TEXT PRIMARY KEY NOT NULL,
            entry_id TEXT NOT NULL REFERENCES entries(id),
            number INTEGER NOT NULL CHECK(number > 0),
            title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
            category_id TEXT REFERENCES categories(id),
            document JSON NOT NULL CHECK(json_valid(document)),
            created_at TEXT NOT NULL,
            UNIQUE(entry_id, id),
            UNIQUE(entry_id, number)
        )""",
        """CREATE TABLE assets (
            id TEXT PRIMARY KEY NOT NULL,
            object_key TEXT NOT NULL UNIQUE,
            object_version TEXT,
            mime_type TEXT NOT NULL CHECK(mime_type IN (
                'image/jpeg', 'image/png', 'image/webp')),
            byte_size INTEGER NOT NULL CHECK(byte_size > 0),
            width INTEGER NOT NULL CHECK(width > 0),
            height INTEGER NOT NULL CHECK(height > 0),
            sha256 TEXT NOT NULL CHECK(length(sha256) = 64
                AND sha256 NOT GLOB '*[^0-9a-f]*'),
            state TEXT NOT NULL CHECK(state IN ('pending', 'ready', 'rejected')),
            created_at TEXT NOT NULL
        )""",
        """CREATE TABLE revision_assets (
            revision_id TEXT NOT NULL REFERENCES entry_revisions(id),
            asset_id TEXT NOT NULL REFERENCES assets(id),
            PRIMARY KEY(revision_id, asset_id)
        )""",
        "CREATE INDEX ix_revision_assets_asset ON revision_assets(asset_id)",
        "CREATE INDEX ix_revisions_category ON entry_revisions(category_id)",
        """CREATE TRIGGER immutable_revision_update BEFORE UPDATE ON entry_revisions
            BEGIN SELECT RAISE(ABORT, 'Revisions are immutable'); END""",
        """CREATE TRIGGER immutable_revision_delete BEFORE DELETE ON entry_revisions
            BEGIN SELECT RAISE(ABORT, 'Revisions are immutable'); END""",
    ]
    for statement in statements:
        op.execute(statement)


def downgrade():
    raise RuntimeError(
        "Destructive downgrade is disabled. Restore a verified backup instead."
    )
