"""Non-listening Docker jobs for runtime secrets, migrations and S3 recovery."""

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
import time
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import boto3
from alembic.config import Config
from alembic.script import ScriptDirectory
from botocore.config import Config as AWSConfig
from botocore.exceptions import ClientError

from app.storage.backup import copy_database, verify
from app.storage.database import API_ROOT, configured_path, migrate


def aws_client(service):
    return boto3.client(
        service,
        region_name=os.environ.get("AWS_REGION", "us-east-2"),
        config=AWSConfig(
            connect_timeout=5,
            read_timeout=30,
            retries={"max_attempts": 3, "mode": "standard"},
        ),
    )


def atomic_write(path: Path, data: bytes, mode=0o600):
    descriptor, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as output:
            os.fchmod(output.fileno(), mode)
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def fetch_secret(ssm):
    parameter = ssm.get_parameter(
        Name=os.environ["JOURNAL_SECRET_PARAMETER"], WithDecryption=True
    )["Parameter"]
    secret = parameter["Value"]
    if (
        parameter.get("Type") != "SecureString"
        or not secret
        or len(secret) > 4096
        or any(c.isspace() for c in secret)
    ):
        raise ValueError("Expected a nonempty SecureString client secret")
    path = Path(os.environ["GITHUB_CLIENT_SECRET_FILE"])
    atomic_write(path, secret.encode(), 0o400)


def compatible_snapshot(source: Path, target: Path):
    """Verify the pre-migration schema belongs to this code's migration history."""
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "migrations"))
    supported = {
        revision.revision
        for revision in ScriptDirectory.from_config(config).walk_revisions()
    }
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original:
        descriptor = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(descriptor)
        with closing(sqlite3.connect(target)) as snapshot:
            original.backup(snapshot)
            if (
                snapshot.execute("PRAGMA integrity_check").fetchall() != [("ok",)]
                or snapshot.execute("PRAGMA foreign_key_check").fetchone()
            ):
                raise ValueError("Pre-migration snapshot integrity check failed")
            versions = snapshot.execute(
                "SELECT version_num FROM alembic_version"
            ).fetchall()
            if len(versions) != 1 or versions[0][0] not in supported:
                raise ValueError(
                    "Database schema is not a supported migration ancestor"
                )


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as data:
        for chunk in iter(lambda: data.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def upload_verified(
    s3,
    snapshot: Path,
    key: str,
    directory: Path,
    *,
    restore_check=False,
    if_absent=False,
):
    bucket = os.environ["JOURNAL_BACKUP_BUCKET"]
    digest = sha256(snapshot)
    try:
        with snapshot.open("rb") as body:
            uploaded = s3.put_object(
                Bucket=bucket,
                Key=key,
                Body=body,
                ContentType="application/vnd.sqlite3",
                ServerSideEncryption="AES256",
                Metadata={"sha256": digest},
                **({"IfNoneMatch": "*"} if if_absent else {}),
            )
    except ClientError as error:
        if if_absent and error.response["Error"]["Code"] in {
            "PreconditionFailed",
            "412",
        }:
            return None
        raise
    version = uploaded.get("VersionId")
    if not version or version == "null":
        raise ValueError("Backup bucket must have versioning enabled")
    downloaded = directory / "download.sqlite3"
    response = s3.get_object(Bucket=bucket, Key=key, VersionId=version)
    with closing(response["Body"]) as body, downloaded.open("wb") as output:
        while chunk := body.read(1024 * 1024):
            output.write(chunk)
    if sha256(downloaded) != digest:
        raise ValueError("Off-host backup checksum mismatch")
    if restore_check:
        # Exercise the same verified restore primitive in a fresh directory.
        restored = directory / "restore.sqlite3"
        copy_database(downloaded, restored)
        with closing(sqlite3.connect(restored)) as connection:
            verify(connection)
    downloaded.unlink()
    return {"key": key, "version_id": version, "sha256": digest}


def backup(s3, *, before_migration=False):
    source = configured_path()
    now = datetime.now(UTC)
    stamp = now.strftime("%Y%m%dT%H%M%S%fZ")
    with tempfile.TemporaryDirectory(prefix="backup-", dir=source.parent) as work:
        directory = Path(work)
        snapshot = directory / "snapshot.sqlite3"
        if before_migration:
            compatible_snapshot(source, snapshot)
        else:
            copy_database(source, snapshot)
        prefix = "predeploy" if before_migration else "hourly"
        record = upload_verified(
            s3,
            snapshot,
            f"{prefix}/{stamp}.sqlite3",
            directory,
            restore_check=not before_migration,
        )
        if not before_migration:
            # Repeated daily/monthly keys intentionally create object versions.
            for prefix, key in (
                ("daily", now.strftime("%Y%m%d")),
                ("monthly", now.strftime("%Y%m")),
            ):
                upload_verified(
                    s3, snapshot, f"{prefix}/{key}.sqlite3", directory, if_absent=True
                )
            atomic_write(
                source.parent / "backup-status.json",
                json.dumps(
                    {
                        "last_success": time.time(),
                        "snapshot": record,
                    }
                ).encode(),
            )
    return record


def prepare():
    os.umask(0o077)
    fetch_secret(aws_client("ssm"))
    s3 = aws_client("s3")
    source = configured_path()
    if source.exists():
        backup(s3, before_migration=True)
    # The deployment script stops editing before this explicit migration job.
    migrate(source)
    backup(s3)
    print("Runtime secret loaded; migrations and off-host restore verification passed.")


def check():
    state = json.loads((configured_path().parent / "backup-status.json").read_text())
    age = time.time() - state["last_success"]
    if age < -60 or age > 7200:
        raise ValueError("Off-host backup is stale")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["prepare", "backup", "daemon", "check"])
    command = parser.parse_args().command
    os.umask(0o077)
    try:
        if command == "prepare":
            prepare()
        elif command == "backup":
            backup(aws_client("s3"))
        elif command == "check":
            check()
        else:
            while True:
                try:
                    backup(aws_client("s3"))
                    print("Verified off-host backup completed.", flush=True)
                except Exception:
                    print(
                        "Off-host backup failed; retrying in five minutes.",
                        file=sys.stderr,
                        flush=True,
                    )
                    time.sleep(300)
                    continue
                time.sleep(3600)
    except Exception:
        # SDK exceptions can include request details. Never echo secrets/values.
        print(
            "Journal operations failed; check IAM, parameter configuration, "
            "backup access and database health.",
            file=sys.stderr,
        )
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
