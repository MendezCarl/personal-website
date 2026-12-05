#!/usr/bin/env bash
# Non-root/read-only image test against a disposable persistent volume.
set -euo pipefail
image="${API_IMAGE:-personal-website-api:local}"
volume=$(docker volume create)
trap 'docker volume rm "$volume" >/dev/null' EXIT

run_storage() {
  docker run --rm --network none --read-only \
    --cap-drop ALL --security-opt no-new-privileges:true \
    --tmpfs /tmp:size=16m \
    --mount "type=volume,src=$volume,dst=/var/lib/personal-website" \
    --env JOURNAL_DATABASE_PATH=/var/lib/personal-website/journal.sqlite3 \
    "$image" "$@"
}

run_storage python -m app.storage migrate
run_storage python -c '
import os
from app.storage.database import configured_path, make_engine
from app.storage.journal import create_entry
assert os.getuid() == 65534
engine = make_engine(configured_path())
create_entry(engine, "persistent-container-entry")
engine.dispose()
'
run_storage python -m app.storage backup /var/lib/personal-website/snapshot.sqlite3
run_storage python -m app.storage restore \
  /var/lib/personal-website/snapshot.sqlite3 /var/lib/personal-website/restored.sqlite3
run_storage python -c '
import sqlite3
from pathlib import Path
path = Path("/var/lib/personal-website/restored.sqlite3")
with sqlite3.connect(path) as connection:
    assert connection.execute("SELECT slug FROM entries").fetchall() == [
        ("persistent-container-entry",)
    ]
assert path.stat().st_mode & 0o777 == 0o600
'
printf 'API migration, container recreation, snapshot and restore passed.\n'
