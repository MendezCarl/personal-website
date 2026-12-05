"""GitHub proves identity; this server grants access to one configured account."""

import base64
import hashlib
import os
import secrets
import time
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import httpx
import sqlalchemy as sa
from fastapi import HTTPException, Request
from sqlalchemy.engine import Engine

from app.storage.tables import metadata

sessions = sa.Table(
    "owner_sessions",
    metadata,
    sa.Column("token_hash", sa.Text, primary_key=True),
    sa.Column("owner_id", sa.Text, nullable=False),
    sa.Column("csrf_token", sa.Text, nullable=False),
    sa.Column("expires_at", sa.Integer, nullable=False),
)
attempts = sa.Table(
    "oauth_attempts",
    metadata,
    sa.Column("state_hash", sa.Text, primary_key=True),
    sa.Column("verifier", sa.Text, nullable=False),
    sa.Column("consumed", sa.Boolean, nullable=False, server_default="0"),
    sa.Column("expires_at", sa.Integer, nullable=False),
)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


@dataclass(frozen=True)
class AuthSettings:
    origin: str
    client_id: str
    client_secret: str = field(repr=False)
    owner_id: str

    def __post_init__(self):
        url = urlsplit(self.origin)
        loopback = url.hostname in {"localhost", "127.0.0.1", "::1"}
        if (url.scheme != "https" and not (url.scheme == "http" and loopback)) or (
            not url.netloc or url.path or url.query or url.fragment or url.username
        ):
            raise ValueError(
                "JOURNAL_ORIGIN must be an HTTPS origin (HTTP only on loopback)"
            )
        if (
            not self.owner_id.isdecimal()
            or not self.client_id
            or not self.client_secret
        ):
            raise ValueError(
                "Configure a numeric owner ID and GitHub client credentials"
            )

    @property
    def secure(self):
        return self.origin.startswith("https:")

    @property
    def session_cookie(self):
        return "__Host-journal-session" if self.secure else "journal-local-session"

    @property
    def state_cookie(self):
        return "__Host-journal-oauth" if self.secure else "journal-local-oauth"

    @property
    def callback(self):
        return self.origin + "/api/auth/github/callback"

    @classmethod
    def from_env(cls):
        keys = (
            "JOURNAL_ORIGIN",
            "GITHUB_CLIENT_ID",
            "GITHUB_CLIENT_SECRET",
            "JOURNAL_OWNER_GITHUB_ID",
        )
        values = [os.environ.get(key, "") for key in keys]
        secret_file = os.environ.get("GITHUB_CLIENT_SECRET_FILE")
        if secret_file:
            if values[2]:
                raise ValueError(
                    "Configure a secret file or environment secret, not both"
                )
            values[2] = Path(secret_file).read_text().strip()
        if not any(values):
            return None
        return cls(*values)


class GitHubIdentity:
    def __init__(self, settings: AuthSettings):
        self.settings = settings

    def user_id(self, code: str, verifier: str) -> str:
        # Tokens are used only to identify this login, never sent to the browser
        # or retained for repository access. Fixed URLs, timeout, no redirects.
        try:
            with httpx.Client(timeout=10, follow_redirects=False) as client:
                token_response = client.post(
                    "https://github.com/login/oauth/access_token",
                    headers={"Accept": "application/json"},
                    data={
                        "client_id": self.settings.client_id,
                        "client_secret": self.settings.client_secret,
                        "code": code,
                        "code_verifier": verifier,
                        "redirect_uri": self.settings.callback,
                    },
                )
                token_response.raise_for_status()
                token = token_response.json().get("access_token")
                if not isinstance(token, str) or not token:
                    raise ValueError("Missing token")
                user = client.get(
                    "https://api.github.com/user",
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Accept": "application/vnd.github+json",
                    },
                )
                user.raise_for_status()
                identity = user.json().get("id")
                if type(identity) is not int or identity <= 0:
                    raise ValueError("Invalid identity")
                return str(identity)
        except (httpx.HTTPError, ValueError, AttributeError) as error:
            raise HTTPException(
                502, "GitHub login failed. Please try again."
            ) from error


def authorization_url(settings: AuthSettings, state: str, verifier: str) -> str:
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
        .rstrip(b"=")
        .decode()
    )
    return "https://github.com/login/oauth/authorize?" + urlencode(
        {
            "client_id": settings.client_id,
            "redirect_uri": settings.callback,
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "allow_signup": "false",
            "scope": "",
        }
    )


def services(request: Request) -> tuple[AuthSettings, Engine]:
    settings, engine = request.app.state.auth_settings, request.app.state.engine
    if settings is None or engine is None:
        raise HTTPException(503, "Owner login is not configured.")
    return settings, engine


def require_owner(request: Request) -> dict:
    settings, engine = services(request)
    token = request.cookies.get(settings.session_cookie, "")
    if not token or len(token) > 128:
        raise HTTPException(401, "Sign in with the owner's GitHub account.")
    with engine.connect() as connection:
        row = (
            connection.execute(
                sa.select(sessions).where(
                    sessions.c.token_hash == digest(token),
                    sessions.c.owner_id == settings.owner_id,
                    sessions.c.expires_at > int(time.time()),
                )
            )
            .mappings()
            .first()
        )
    if row is None:
        raise HTTPException(401, "Your session expired. Sign in again.")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        csrf = request.headers.get("X-CSRF-Token", "")
        if request.headers.get(
            "origin"
        ) != settings.origin or not secrets.compare_digest(
            digest(csrf), digest(row["csrf_token"])
        ):
            raise HTTPException(403, "Invalid request origin or CSRF token.")
    return dict(row)
