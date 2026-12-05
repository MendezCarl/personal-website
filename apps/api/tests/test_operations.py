import io
import json
import sqlite3
import time

import pytest
from botocore.exceptions import ClientError

from app import operations
from app.auth import AuthSettings
from app.storage.database import make_engine, migrate
from app.storage.journal import create_entry


class S3:
    def __init__(self):
        self.objects = {}
        self.corrupt = False
        self.versioned = True

    def put_object(self, **request):
        key = request["Key"]
        assert request["ServerSideEncryption"] == "AES256"
        assert request["Bucket"] == "private-backups"
        if request.get("IfNoneMatch") == "*" and key in self.objects:
            raise ClientError({"Error": {"Code": "PreconditionFailed"}}, "PutObject")
        self.objects[key] = request["Body"].read()
        return {"VersionId": "v1"} if self.versioned else {}

    def get_object(self, **request):
        assert request["VersionId"] == "v1"
        data = self.objects[request["Key"]]
        return {"Body": io.BytesIO(b"corrupted" if self.corrupt else data)}


class SSM:
    def get_parameter(self, **request):
        assert request == {"Name": "/website/secret", "WithDecryption": True}
        return {"Parameter": {"Value": "private-github-secret", "Type": "SecureString"}}


@pytest.fixture
def configured(tmp_path, monkeypatch):
    path = tmp_path / "journal.sqlite3"
    secret_dir = tmp_path / "secrets"
    secret_dir.mkdir(mode=0o700)
    for key, value in {
        "JOURNAL_DATABASE_PATH": str(path),
        "JOURNAL_BACKUP_BUCKET": "private-backups",
        "JOURNAL_SECRET_PARAMETER": "/website/secret",
        "GITHUB_CLIENT_SECRET_FILE": str(secret_dir / "github-client-secret"),
    }.items():
        monkeypatch.setenv(key, value)
    return path, secret_dir / "github-client-secret"


def test_prepare_fetches_secret_migrates_and_verifies_off_host_restore(
    configured, monkeypatch, capsys
):
    path, secret = configured
    s3 = S3()
    monkeypatch.setattr(
        operations, "aws_client", lambda service: SSM() if service == "ssm" else s3
    )
    operations.prepare()
    assert secret.read_text() == "private-github-secret"
    assert secret.stat().st_mode & 0o777 == 0o400
    assert "private-github-secret" not in capsys.readouterr().out
    operations.check()
    assert set(key.split("/")[0] for key in s3.objects) == {
        "hourly",
        "daily",
        "monthly",
    }
    with sqlite3.connect(path) as connection:
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    # Repeating a preparation takes an off-host snapshot before migrating.
    operations.prepare()
    assert any(key.startswith("predeploy/") for key in s3.objects)
    assert len([key for key in s3.objects if key.startswith("daily/")]) == 1


def test_backup_preserves_committed_content_and_refuses_corrupt_download(configured):
    path, _ = configured
    migrate(path)
    engine = make_engine(path)
    create_entry(engine, "recover-me")
    engine.dispose()
    s3 = S3()
    operations.backup(s3)
    state_path = path.parent / "backup-status.json"
    original = state_path.read_bytes()
    content = next(
        value for key, value in s3.objects.items() if key.startswith("hourly/")
    )
    restored = path.parent / "restore-test.sqlite3"
    restored.write_bytes(content)
    with sqlite3.connect(restored) as connection:
        assert connection.execute("SELECT slug FROM entries").fetchall() == [
            ("recover-me",)
        ]
    s3.corrupt = True
    with pytest.raises(ValueError, match="checksum"):
        operations.backup(s3)
    assert state_path.read_bytes() == original
    assert not [p for p in path.parent.glob("backup-*") if p.is_dir()]


def test_missing_versioning_or_stale_backup_fails_closed(configured):
    path, _ = configured
    migrate(path)
    s3 = S3()
    s3.versioned = False
    with pytest.raises(ValueError, match="versioning"):
        operations.backup(s3)
    status = path.parent / "backup-status.json"
    assert not status.exists()
    status.write_text(json.dumps({"last_success": time.time() - 7201}))
    with pytest.raises(ValueError, match="stale"):
        operations.check()


def test_secret_file_auth_configuration_and_no_ambiguous_source(
    configured, monkeypatch
):
    _, path = configured
    operations.fetch_secret(SSM())
    monkeypatch.setenv("JOURNAL_ORIGIN", "https://carlmen.dev")
    monkeypatch.setenv("GITHUB_CLIENT_ID", "public-client")
    monkeypatch.setenv("JOURNAL_OWNER_GITHUB_ID", "196239342")
    monkeypatch.delenv("GITHUB_CLIENT_SECRET", raising=False)
    settings = AuthSettings.from_env()
    assert settings.client_secret == path.read_text()
    assert settings.client_secret not in repr(settings)
    monkeypatch.setenv("GITHUB_CLIENT_SECRET", "conflicting-value")
    with pytest.raises(ValueError, match="not both"):
        AuthSettings.from_env()
