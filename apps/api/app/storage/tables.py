"""Query metadata; schema changes are applied only through Alembic migrations."""

import sqlalchemy as sa

metadata = sa.MetaData()
categories = sa.Table(
    "categories",
    metadata,
    sa.Column("id", sa.Text, primary_key=True),
    sa.Column("slug", sa.Text, nullable=False, unique=True),
    sa.Column("name", sa.Text, nullable=False),
    sa.Column("sort_order", sa.Integer, nullable=False),
)
folders = sa.Table(
    "folders",
    metadata,
    sa.Column("id", sa.Text, primary_key=True),
    sa.Column("parent_id", sa.Text),
    sa.Column("name", sa.Text, nullable=False),
)
entries = sa.Table(
    "entries",
    metadata,
    sa.Column("id", sa.Text, primary_key=True),
    sa.Column("slug", sa.Text, nullable=False, unique=True),
    sa.Column("version", sa.Integer, nullable=False),
    sa.Column("draft_revision_id", sa.Text),
    sa.Column("published_revision_id", sa.Text),
    sa.Column("created_at", sa.Text, nullable=False),
    sa.Column("updated_at", sa.Text, nullable=False),
    sa.Column("published_at", sa.Text),
    sa.Column("deleted_at", sa.Text),
)
revisions = sa.Table(
    "entry_revisions",
    metadata,
    sa.Column("id", sa.Text, primary_key=True),
    sa.Column("entry_id", sa.Text, nullable=False),
    sa.Column("number", sa.Integer, nullable=False),
    sa.Column("title", sa.Text, nullable=False),
    sa.Column("category_id", sa.Text),
    sa.Column("document", sa.JSON, nullable=False),
    sa.Column("folder_id", sa.Text),
    sa.Column("folder_path", sa.JSON, nullable=False),
    sa.Column("created_at", sa.Text, nullable=False),
)
assets = sa.Table(
    "assets",
    metadata,
    sa.Column("id", sa.Text, primary_key=True),
    sa.Column("object_key", sa.Text, nullable=False, unique=True),
    sa.Column("object_version", sa.Text),
    sa.Column("mime_type", sa.Text, nullable=False),
    sa.Column("byte_size", sa.Integer, nullable=False),
    sa.Column("width", sa.Integer, nullable=False),
    sa.Column("height", sa.Integer, nullable=False),
    sa.Column("sha256", sa.Text, nullable=False),
    sa.Column("state", sa.Text, nullable=False),
    sa.Column("created_at", sa.Text, nullable=False),
)
revision_assets = sa.Table(
    "revision_assets",
    metadata,
    sa.Column("revision_id", sa.Text, primary_key=True),
    sa.Column("asset_id", sa.Text, primary_key=True),
)
