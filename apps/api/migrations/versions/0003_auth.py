"""Persist revocable owner sessions and one-use OAuth attempts."""

from alembic import op

revision = "0003_auth"
down_revision = "0002_folders"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE owner_sessions (
        token_hash TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        csrf_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL
    )""")
    op.execute("CREATE INDEX ix_sessions_expiry ON owner_sessions(expires_at)")
    op.execute("""CREATE TABLE oauth_attempts (
        state_hash TEXT PRIMARY KEY NOT NULL,
        verifier TEXT NOT NULL,
        consumed INTEGER NOT NULL DEFAULT 0 CHECK(consumed IN (0, 1)),
        expires_at INTEGER NOT NULL
    )""")


def downgrade():
    raise RuntimeError("Restore a verified backup instead of downgrading.")
