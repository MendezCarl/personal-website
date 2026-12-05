"""Lightweight backup probe: do not load the API, SQLAlchemy or AWS SDK."""

import json
import os
import time
from pathlib import Path


def check():
    state = json.loads(
        Path(os.environ["JOURNAL_DATABASE_PATH"])
        .with_name("backup-status.json")
        .read_text()
    )
    age = time.time() - state["last_success"]
    if age < -60 or age > 7200:
        raise ValueError("Off-host backup is stale")


if __name__ == "__main__":
    try:
        check()
    except Exception:
        raise SystemExit(1) from None
