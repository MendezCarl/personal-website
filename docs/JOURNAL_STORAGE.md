# Journal storage foundation

## Authenticated draft workflow

Owner-only draft APIs now use this storage layer; see [Journal authentication](JOURNAL_AUTH.md).
Migration `0003_auth` adds sessions and pending logins. Production deployment, S3,
uploads and content migration remain pending.

## Status and scope

This is local application storage, not a deployed CMS. Owner-only authentication
and draft HTTP APIs are implemented; uploads and production services are pending.
Existing Markdown and photos stay
unchanged; no import runs at startup or during deployment. S3 is the agreed asset
and off-host backup destination, but no bucket, IAM changes, or cloud resources
are provisioned here. Do not mark the editing or production milestones complete.

## Content and editing decision

Entries will be decorated journal pages: rich-text blocks, overlapping photos,
stickers, shapes, custom backgrounds, rotation, and layer ordering. Store the
canonical document as versioned JSON in SQLite, not HTML or Markdown files in S3.
Store image bytes in private S3 and refer to assets by immutable UUIDs rather than
URLs. A browser page builder and renderer will consume this contract later.
The server contract is independent of the editor vendor. The local Tiptap preview
uses an explicit adapter with round-trip tests for the supported subset. It is
not native Tiptap JSON: heading levels and link URLs are normalized fields. See
[the editor preview](JOURNAL_EDITOR.md) for its local-only scope and limitations.

`app/journal.py` defines version 1:

- Background color/optional asset, accent color, and a bounded font preset.
- Text elements with a validated rich-text tree: paragraphs, headings, lists,
  quotes, code blocks, links, and inline formatting.
- Photo/sticker elements with asset IDs, caption, alt text/decorative semantics,
  and normalized focal points; decorative shapes with a bounded color palette
  syntax. Free HTML, CSS, JavaScript, external image URLs, and embeds are absent.
- Stable element UUIDs, explicit reading order, and separate desktop/mobile
  canvas widths, minimum heights, and placements (x/y, size, rotation, layer).
- At most 200 elements, 1 MB serialized document size, bounded nesting and node
  counts, finite numbers, and matching element references in both layouts.

Coordinates are canvas units; overlap is intentional and negative x permits
bleed. The future renderer must scale the canvas appropriately, expand text
frames, and provide keyboard/screen-reader access using reading order. Those
behaviors are not implemented by this schema. Automatic mobile arrangements,
undo/redo, autosave, crop UI, responsive overflow handling, and visual round-trip
tests belong to the editor/renderer work. Captions and text must be rendered as
text or through the approved rich-text renderer, never injected as raw HTML.
Backend structural validation is not an HTML sanitizer.

## Relational model

| Table | Role |
| --- | --- |
| `categories` | Stable ID, unique slug, display name and order. |
| `entries` | UUID, unique stable slug, optimistic version, draft/published revision pointers, UTC timestamps, trash marker. |
| `entry_revisions` | Immutable title, category, complete document/layout snapshot, revision number and timestamp. |
| `assets` | UUID, unique S3 key, optional object version, MIME, dimensions, bytes, SHA-256, pending/ready/rejected state. |
| `revision_assets` | Every referenced image/background, deduplicated per revision; prevents deleting referenced assets. |

Saving a draft claims the expected entry version and creates a new immutable
revision in one transaction. Publishing switches the published pointer only
when every referenced asset is ready. Public storage reads join exclusively to
that pointer. New drafts cannot change the published title, layout, or content.
Unpublishing clears the public pointer; trash retains history and reserves the
slug. Revision numbers are increasing entry versions and can have gaps after
publishing/unpublishing. Layout changes and content changes share one revision.

Composite foreign keys prohibit pointing an entry at another entry's revision.
Foreign keys are enabled for every SQLAlchemy connection. Database triggers block
revision updates/deletion. Unique slugs and revision numbers, JSON validity, and
asset metadata checks are enforced in SQLite too. The query metadata is not a
migration generator; author and review Alembic migrations explicitly. Permanent
purging, trash restoration, category management, slug redirects, asset upload
validation, gallery publishing, and authors/audit events are later work. The storage layer is trusted internal code, not an authorization
boundary; all admin routes authenticate and authorize callers separately.

## Native local use

From `apps/api`, install the documented pinned Python/uv environment first:

```bash
uv sync --locked --no-build
mkdir -p .journal-data
chmod 700 .journal-data
export JOURNAL_DATABASE_PATH="$PWD/.journal-data/journal.sqlite3"
uv run --locked --no-build python -m app.storage migrate
uv run --locked --no-build python -m app.storage backup "$PWD/.journal-data/snapshot.sqlite3"
uv run --locked --no-build python -m app.storage restore \
  "$PWD/.journal-data/snapshot.sqlite3" "$PWD/.journal-data/restored.sqlite3"
```

The database path must be absolute and its parent must already exist. Operator
commands set a private umask. Mutable data and snapshots are ignored by Git and
excluded from Docker build inputs. Migration commands are explicit and idempotent;
application startup does not create/migrate a database. Never run migrations
concurrently with a deployment or another migration. SQLAlchemy uses explicit
transactions, WAL, full synchronization, and a five-second lock timeout.

## Optional local Docker persistence

From the repository root:

```bash
docker compose -f compose.yaml -f compose.storage.yaml --profile api build api
docker compose -f compose.yaml -f compose.storage.yaml --profile api \
  run --rm --no-deps api python -m app.storage migrate
docker compose -f compose.yaml -f compose.storage.yaml --profile api \
  up --detach --no-build --wait api
```

The named volume mounts `/var/lib/personal-website`; the image creates that
location owned by the non-root runtime user with mode 0700. The container root
filesystem stays read-only. Ordinary container recreation and `compose down`
retain the volume. **`compose down --volumes` destroys the local database.**
This override is not included in production archives. Production will use an
explicit host data directory outside releases, after capacity/IAM/deployment
review; it must not inherit a temporary Compose project volume accidentally.

## Snapshot and recovery behavior

Both backup and restore use SQLite's online backup API, including committed WAL
changes. Never copy only the live `.sqlite3` file. The destination must be a fresh
path with no existing database or WAL/SHM sidecars; existing files are never
replaced. Output is mode 0600 and checked for database integrity, foreign-key
consistency, and the exact Alembic head supported by this application version.
A failed verification removes the incomplete output. Restore older snapshots
with matching application tooling, then apply explicitly reviewed upgrades.

Local backup commands do not provide off-host protection. Before production:

1. Provision separate private/versioned asset and backup buckets, reviewed
   least-privilege roles, retention policies, and HTTPS-only access. Do not reuse
   the deployment bucket's release-expiration policy for content.
2. Resolve how the non-root API obtains scoped AWS credentials. The current host
   enforces IMDSv2 with hop limit 1; container role access must be tested and
   reviewed. Never bake AWS credentials into images or Vite settings.
3. Automate hourly snapshots, retain 48 hourly/30 daily/12 monthly copies, and
   alert on failures/stale backups. Keep referenced S3 object versions for the
   entire recovery window and test restoring the image manifest too.
4. Before migrations, stop editing, take and verify an off-host snapshot, then
   migrate once. Use additive changes compatible with application rollback;
   never automatically downgrade the database when a container rolls back.
5. Restore into a new private directory, verify documents/assets with matching
   tooling, stop the writer, and switch the configured database path. Preserve
   the old directory and SQLite sidecars together until recovery is verified.

Initial recovery targets are at most one hour of data loss and four hours to
restore, subject to a production recovery drill. An on-instance snapshot does
not survive loss of that instance's disk. The existing root disk is disposable
on instance termination. No production migration, resize, disk replacement, or
Elastic IP change is authorized by this foundation.

## Verification and remaining delivery

`uv run --locked --no-build pytest` exercises draft isolation, stale edits,
publication gating, immutable revisions, database constraints, persistence across
connections, unsafe document rejection, and WAL snapshot/restore. Ruff and
pip-audit remain required by API CI. The API container smoke test still checks
health without a database. `bash tests/deployment/test-api-storage.sh` also
checks the built image as a non-root user with a read-only filesystem, using a
disposable volume across migration, container recreation, snapshot and restore.
Production frontend deployment stays unchanged.

Next focused PRs: public entry APIs; validated S3 upload/asset APIs; content import; renderer and mobile page builder;
and finally production capacity, backups, routing, and deployment. Each needs its
own behavior and integration tests. Existing entries remain the public source
until a verified import and explicit cutover.

## Desktop folders and version 2

Migration `0002_folders` adds logical `folders` with stable UUIDs, parent references
and sibling-name uniqueness, plus `folder_id` and a `folder_path` JSON snapshot on
each immutable entry revision. Existing revisions default to root; no Markdown
files or historical revisions are rewritten. Category references remain intact
for compatibility. Storage folder helpers enforce depth <=16 and reject unknown
parents/cycles; a SQLite trigger also rejects cyclic parent updates.

`save_draft(..., folder_id=...)` captures the chosen folder's ancestry and names
inside the revision transaction. `published_entry` reads that revision's location
snapshot. Draft moves and later folder moves/renames cannot change a published
entry's location. Publish still switches the published revision pointer; it does
not write to the repository. Folders are an authoring organization structure;
changing public navigation requires publishing updated entry revisions. Folder
deletion and folder-wide publication are not implemented.

Version 2 adds frames, relative `parent_id` placement, optional clipping and
explicit `flow`. Text must flow without its own rotation. The y value is a gap
before flow items; their height is a minimum. Frames can rotate as a group and
retain child dimensions on resize. Frame ancestry is limited to four; reading
order is a depth-first sequence with each frame's descendants contiguous. Layers
remain independent and scoped to each parent. Frame background assets participate
in revision asset references and publication gating.

New v2 documents need only a desktop layout. An optional v1 mobile layout is
retained during explicit conversion, but mobile authoring is deferred. Call
`convert_to_v2` deliberately to produce a new copy; v1 validation and immutable
stored documents remain supported. Text rotation/overlap may change during this
flow conversion and should be reviewed before publishing. The authenticated browser editor connects to these functions through owner-only
draft APIs; the development-only preview remains memory-only. See [the desktop editor](JOURNAL_EDITOR.md).
