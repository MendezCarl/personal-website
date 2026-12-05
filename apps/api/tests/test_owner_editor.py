"""Authorization boundaries and real SQLite persistence through HTTP."""

import copy
import json
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
import sqlalchemy as sa
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.auth import attempts, digest, sessions
from app.main import create_app
from app.storage.database import migrate
from app.storage.journal import publish, published_entry
from app.storage.tables import entries, folders

OWNER = "196239342"
ORIGIN = "https://carlmen.dev"


class Identity:
    identity = OWNER
    calls = 0
    fail = False

    def user_id(self, code, verifier):
        assert code == "test-code"
        assert len(verifier) >= 43
        self.calls += 1
        if self.fail:
            raise HTTPException(502, "GitHub unavailable")
        return self.identity


@pytest.fixture
def configured(tmp_path, monkeypatch):
    path = tmp_path / "journal.sqlite3"
    migrate(path)
    for key, value in {
        "JOURNAL_DATABASE_PATH": str(path),
        "JOURNAL_ORIGIN": ORIGIN,
        "GITHUB_CLIENT_ID": "test-client",
        "GITHUB_CLIENT_SECRET": "test-secret",
        "JOURNAL_OWNER_GITHUB_ID": OWNER,
    }.items():
        monkeypatch.setenv(key, value)
    app = create_app()
    app.state.github = Identity()
    with TestClient(app, base_url=ORIGIN, follow_redirects=False) as client:
        yield app, client, path


def begin_login(client):
    response = client.get("/api/auth/github/login")
    assert response.status_code == 302
    query = parse_qs(urlsplit(response.headers["location"]).query)
    assert query["redirect_uri"] == [ORIGIN + "/api/auth/github/callback"]
    assert query["code_challenge_method"] == ["S256"]
    assert len(query["code_challenge"][0]) == 43
    assert "repo" not in response.headers["location"]
    assert "HttpOnly" in response.headers["set-cookie"]
    assert "Secure" in response.headers["set-cookie"]
    return query["state"][0]


def sign_in(client):
    state = begin_login(client)
    response = client.get(
        "/api/auth/github/callback", params={"state": state, "code": "test-code"}
    )
    assert response.status_code == 303
    assert response.headers["location"] == ORIGIN + "/frontend"
    assert "SameSite=lax" in response.headers["set-cookie"]
    session = client.get("/api/auth/session")
    assert session.headers["cache-control"] == "no-store"
    return {"Origin": ORIGIN, "X-CSRF-Token": session.json()["csrf_token"]}


def draft_payload(client):
    index = client.get("/api/editor/entries").json()
    fixture = (
        Path(__file__).resolve().parents[3] / "tests/contracts/journal-editor-v2.json"
    )
    document = json.loads(fixture.read_text())
    if "document" in document:
        document = document["document"]
    return {
        "create_id": str(uuid4()),
        "expected_version": 0,
        "title": "Saved journal",
        "folder_id": None,
        "folders": index["folders"],
        "folders_etag": index["folders_etag"],
        "document": document,
    }


def test_owner_only(configured):
    app, client, _ = configured
    for method, url in [
        ("GET", "/api/auth/session"),
        ("POST", "/api/auth/logout"),
        ("GET", "/api/editor/entries"),
        ("POST", "/api/editor/entries"),
        ("GET", f"/api/editor/entries/{uuid4()}"),
        ("PUT", f"/api/editor/entries/{uuid4()}"),
    ]:
        assert client.request(method, url, json={}).status_code == 401
    app.state.github.identity = "999999"
    state = begin_login(client)
    assert (
        client.get(
            "/api/auth/github/callback", params={"state": state, "code": "test-code"}
        ).status_code
        == 403
    )
    assert client.get("/api/editor/entries").status_code == 401
    with app.state.engine.connect() as connection:
        assert connection.scalar(sa.select(sa.func.count()).select_from(sessions)) == 0


def test_state_browser_binding_one_use_and_expiry(configured):
    app, client, _ = configured
    state = begin_login(client)
    with TestClient(app, base_url=ORIGIN) as other:
        assert (
            other.get(
                "/api/auth/github/callback",
                params={"state": state, "code": "test-code"},
            ).status_code
            == 400
        )
    assert (
        client.get(
            "/api/auth/github/callback", params={"state": "é", "code": "test-code"}
        ).status_code
        == 400
    )
    assert app.state.github.calls == 0
    assert (
        client.get(
            "/api/auth/github/callback", params={"state": state, "code": "test-code"}
        ).status_code
        == 303
    )
    assert (
        client.get(
            "/api/auth/github/callback", params={"state": state, "code": "test-code"}
        ).status_code
        == 400
    )
    state = begin_login(client)
    with app.state.engine.begin() as connection:
        connection.execute(attempts.update().values(expires_at=0))
    assert (
        client.get(
            "/api/auth/github/callback", params={"state": state, "code": "test-code"}
        ).status_code
        == 400
    )


def test_cancelled_or_failed_provider_never_creates_session(configured):
    app, client, _ = configured
    state = begin_login(client)
    assert (
        client.get(
            "/api/auth/github/callback",
            params={"state": state, "error": "access_denied"},
        ).status_code
        == 400
    )
    state = begin_login(client)
    app.state.github.fail = True
    assert (
        client.get(
            "/api/auth/github/callback", params={"state": state, "code": "test-code"}
        ).status_code
        == 502
    )
    assert client.get("/api/auth/session").status_code == 401


def test_csrf_expiry_and_logout_revocation(configured):
    app, client, _ = configured
    headers = sign_in(client)
    for invalid in (
        {},
        {"Origin": ORIGIN},
        {"X-CSRF-Token": headers["X-CSRF-Token"]},
        headers | {"Origin": "https://attacker.example"},
    ):
        assert client.post("/api/auth/logout", headers=invalid).status_code == 403
    token = client.cookies.get("__Host-journal-session")
    with app.state.engine.connect() as connection:
        row = connection.execute(sa.select(sessions)).mappings().one()
        assert row["token_hash"] == digest(token)
        assert token not in str(row)
        assert 8 * 3600 - 5 <= row["expires_at"] - int(time.time()) <= 8 * 3600
    assert client.post("/api/auth/logout", headers=headers).status_code == 204
    client.cookies.set("__Host-journal-session", token)
    assert client.get("/api/auth/session").status_code == 401
    client.cookies.clear()
    headers = sign_in(client)
    with app.state.engine.begin() as connection:
        connection.execute(sessions.update().values(expires_at=0))
    assert client.post("/api/auth/logout", headers=headers).status_code == 401


def test_round_trip_restart_conflicts_and_published_isolation(configured):
    app, client, _ = configured
    headers = sign_in(client)
    payload = draft_payload(client)
    parent = {"id": str(uuid4()), "parent_id": None, "name": "Journal"}
    child = {"id": str(uuid4()), "parent_id": parent["id"], "name": "Travel"}
    payload.update(folders=[child, parent], folder_id=child["id"])
    result = client.post("/api/editor/entries", headers=headers, json=payload)
    assert result.status_code == 201, result.text
    saved = result.json()
    assert saved["id"] == payload["create_id"]
    assert saved["version"] == 1
    assert saved["document"]["desktop"] == payload["document"]["desktop"]
    assert saved["folder_id"] == child["id"]
    assert (
        client.post("/api/editor/entries", headers=headers, json=payload).json()["id"]
        == saved["id"]
    )
    assert len(client.get("/api/editor/entries").json()["entries"]) == 1
    publish(app.state.engine, saved["id"], 1)
    original = published_entry(app.state.engine, saved["slug"])
    changed = payload | {
        "expected_version": 2,
        "title": "Later draft",
        "folders_etag": saved["folders_etag"],
    }
    updated = client.put(
        f"/api/editor/entries/{saved['id']}", headers=headers, json=changed
    )
    assert updated.status_code == 200, updated.text
    assert published_entry(app.state.engine, saved["slug"]) == original
    assert (
        client.put(
            f"/api/editor/entries/{saved['id']}", headers=headers, json=changed
        ).status_code
        == 409
    )
    restarted = create_app()
    with TestClient(restarted, base_url=ORIGIN, cookies=client.cookies) as reopened:
        loaded = reopened.get(f"/api/editor/entries/{saved['id']}").json()
        assert loaded["title"] == "Later draft"
        assert loaded["version"] == 3
        assert loaded["slug"] == saved["slug"]
        assert loaded["document"] == updated.json()["document"]


def test_bad_document_and_stale_folders_roll_back(configured):
    app, client, _ = configured
    headers = sign_in(client)
    payload = draft_payload(client)
    bad = copy.deepcopy(payload)
    bad["document"]["elements"][0]["type"] = "script"
    bad["folders"] = [
        {"id": str(uuid4()), "name": "Should roll back", "parent_id": None}
    ]
    assert (
        client.post("/api/editor/entries", headers=headers, json=bad).status_code == 422
    )
    with app.state.engine.connect() as connection:
        assert connection.scalar(sa.select(sa.func.count()).select_from(entries)) == 0
        assert connection.scalar(sa.select(sa.func.count()).select_from(folders)) == 0
    saved = client.post("/api/editor/entries", headers=headers, json=payload).json()
    changed = payload | {
        "expected_version": 1,
        "folders_etag": "stale",
        "title": "Must not save",
    }
    assert (
        client.put(
            f"/api/editor/entries/{saved['id']}", headers=headers, json=changed
        ).status_code
        == 409
    )
    assert (
        client.get(f"/api/editor/entries/{saved['id']}").json()["title"]
        == payload["title"]
    )
    assert (
        client.put(f"/api/editor/entries/{saved['id']}", json=changed).status_code
        == 403
    )
    assert (
        client.post(
            "/api/editor/entries", headers=headers, content=b"x" * 1_100_001
        ).status_code
        == 413
    )


def test_owner_configuration_change_invalidates_sessions(configured):
    from dataclasses import replace

    app, client, _ = configured
    sign_in(client)
    app.state.auth_settings = replace(app.state.auth_settings, owner_id="999999")
    assert client.get("/api/editor/entries").status_code == 401


def test_operator_revocation_and_restore_clear_auth_records(configured, tmp_path):
    import sys
    from unittest.mock import patch

    from app.storage.__main__ import main, revoke_sessions
    from app.storage.backup import copy_database
    from app.storage.database import make_engine

    app, client, path = configured
    sign_in(client)
    begin_login(client)
    backup = tmp_path / "backup.sqlite3"
    restored = tmp_path / "restored.sqlite3"
    copy_database(path, backup)
    with patch.object(sys, "argv", ["storage", "restore", str(backup), str(restored)]):
        main()
    engine = make_engine(restored)
    try:
        with engine.connect() as connection:
            assert (
                connection.scalar(sa.select(sa.func.count()).select_from(sessions)) == 0
            )
            assert (
                connection.scalar(sa.select(sa.func.count()).select_from(attempts)) == 0
            )
    finally:
        engine.dispose()
    revoke_sessions(path)
    assert client.get("/api/auth/session").status_code == 401


def test_disabled_or_partial_configuration_fails_closed(monkeypatch):
    for key in (
        "JOURNAL_ORIGIN",
        "GITHUB_CLIENT_ID",
        "GITHUB_CLIENT_SECRET",
        "JOURNAL_OWNER_GITHUB_ID",
    ):
        monkeypatch.delenv(key, raising=False)
    with TestClient(create_app()) as client:
        assert client.get("/api/editor/entries").status_code == 503
        assert client.get("/api/auth/github/login").status_code == 503
        assert client.get("/docs").status_code == 404
    monkeypatch.setenv("GITHUB_CLIENT_ID", "only-one-setting")
    with pytest.raises(ValueError):
        create_app()


def test_github_adapter_verifies_identity_and_keeps_tokens_server_side(
    configured, monkeypatch
):
    import httpx

    import app.auth as authentication

    app, client, _ = configured
    requests = []
    real_client = httpx.Client

    def transport(request):
        requests.append(request)
        if request.url.host == "github.com":
            assert b"code_verifier=" in request.content
            assert b"client_secret=" in request.content
            return httpx.Response(200, json={"access_token": "private-provider-token"})
        assert str(request.url) == "https://api.github.com/user"
        assert request.headers["Authorization"] == "Bearer private-provider-token"
        return httpx.Response(
            200, json={"id": int(OWNER), "login": "a-username-is-not-authorization"}
        )

    monkeypatch.setattr(
        authentication.httpx,
        "Client",
        lambda **kwargs: real_client(
            transport=httpx.MockTransport(transport), **kwargs
        ),
    )
    app.state.github = authentication.GitHubIdentity(app.state.auth_settings)
    headers = sign_in(client)
    assert len(requests) == 2
    assert "private-provider-token" not in client.get("/api/auth/session").text
    assert "private-provider-token" not in str(client.cookies)
    assert client.post("/api/auth/logout", headers=headers).status_code == 204


def test_repeated_login_starts_are_rate_limited_even_in_one_browser(configured):
    _, client, _ = configured
    for _ in range(20):
        assert client.get("/api/auth/github/login").status_code == 302
    assert client.get("/api/auth/github/login").status_code == 429


def test_saving_preserves_existing_category_metadata(configured):
    from app.storage.journal import create_entry, save_draft
    from app.storage.tables import categories, revisions

    app, client, _ = configured
    headers = sign_in(client)
    payload = draft_payload(client)
    category = str(uuid4())
    with app.state.engine.begin() as connection:
        connection.execute(
            categories.insert().values(
                id=category, slug="journal", name="Journal", sort_order=0
            )
        )
    entry_id = create_entry(app.state.engine, "existing-entry")
    save_draft(
        app.state.engine,
        entry_id,
        0,
        "Original",
        payload["document"],
        category_id=category,
    )
    result = client.put(
        f"/api/editor/entries/{entry_id}",
        headers=headers,
        json=payload | {"expected_version": 1},
    )
    assert result.status_code == 200, result.text
    with app.state.engine.connect() as connection:
        assert (
            connection.scalar(
                sa.select(revisions.c.category_id)
                .join(entries, entries.c.draft_revision_id == revisions.c.id)
                .where(entries.c.id == entry_id)
            )
            == category
        )


def test_folder_move_does_not_collide_with_an_unrelated_root_name(configured):
    _, client, _ = configured
    headers = sign_in(client)
    payload = draft_payload(client)
    root = {"id": str(uuid4()), "name": "Travel", "parent_id": None}
    parent = {"id": str(uuid4()), "name": "First", "parent_id": None}
    destination = {"id": str(uuid4()), "name": "Second", "parent_id": None}
    child = {"id": str(uuid4()), "name": "Travel", "parent_id": parent["id"]}
    payload.update(folders=[root, parent, destination, child], folder_id=child["id"])
    first = client.post("/api/editor/entries", headers=headers, json=payload).json()
    payload.update(
        expected_version=1,
        folders_etag=first["folders_etag"],
        folders=[root, parent, destination, child | {"parent_id": destination["id"]}],
    )
    saved = client.put(
        f"/api/editor/entries/{first['id']}", headers=headers, json=payload
    )
    assert saved.status_code == 200, saved.text
    assert (
        next(f for f in saved.json()["folders"] if f["id"] == child["id"])["parent_id"]
        == destination["id"]
    )
