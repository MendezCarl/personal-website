import secrets
import time
from typing import Annotated

import sqlalchemy as sa
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse

from app.auth import (
    attempts,
    authorization_url,
    digest,
    require_owner,
    services,
    sessions,
)

router = APIRouter(prefix="/auth")


def cookie(response, settings, name, value, max_age):
    response.set_cookie(
        name,
        value,
        max_age=max_age,
        secure=settings.secure,
        httponly=True,
        samesite="lax",
        path="/",
    )


@router.get("/github/login")
def login(request: Request):
    settings, engine = services(request)
    # A navigation from an external page is allowed. Scripted cross-origin
    # requests aren't; the callback also requires a browser-bound state cookie.
    origin = request.headers.get("origin")
    if origin and origin != settings.origin:
        raise HTTPException(403, "Invalid login origin.")
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    now = int(time.time())
    with engine.begin() as connection:
        connection.execute(attempts.delete().where(attempts.c.expires_at <= now))
        connection.execute(sessions.delete().where(sessions.c.expires_at <= now))
        recent = connection.scalar(
            sa.select(sa.func.count())
            .select_from(attempts)
            .where(attempts.c.expires_at > now + 540)
        )
        if recent >= 20:
            raise HTTPException(429, "Too many login attempts. Try again in a minute.")
        old = request.cookies.get(settings.state_cookie)
        if old:
            connection.execute(
                attempts.update()
                .where(attempts.c.state_hash == digest(old))
                .values(consumed=True)
            )
        connection.execute(
            attempts.insert().values(
                state_hash=digest(state),
                verifier=verifier,
                expires_at=now + 600,
            )
        )
    response = RedirectResponse(
        authorization_url(settings, state, verifier), status_code=302
    )
    cookie(response, settings, settings.state_cookie, state, 600)
    return response


@router.get("/github/callback")
def callback(request: Request, state: str = "", code: str = "", error: str = ""):
    settings, engine = services(request)
    bound = request.cookies.get(settings.state_cookie, "")
    if (
        not state
        or len(state) > 128
        or not secrets.compare_digest(digest(state), digest(bound))
    ):
        raise HTTPException(400, "Invalid login state. Start login again.")
    with engine.begin() as connection:
        attempt = connection.execute(
            attempts.update()
            .where(
                attempts.c.state_hash == digest(state),
                attempts.c.consumed.is_(False),
                attempts.c.expires_at > int(time.time()),
            )
            .values(consumed=True)
            .returning(attempts.c.verifier)
        ).scalar_one_or_none()
    if attempt is None:
        raise HTTPException(400, "Login expired or was already used. Start again.")
    if error or not code or len(code) > 512:
        raise HTTPException(400, "GitHub login was cancelled or failed.")
    owner_id = request.app.state.github.user_id(code, attempt)
    if owner_id != settings.owner_id:
        raise HTTPException(403, "This editor is restricted to its owner.")
    token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    with engine.begin() as connection:
        old = request.cookies.get(settings.session_cookie)
        if old:
            connection.execute(
                sessions.delete().where(sessions.c.token_hash == digest(old))
            )
        connection.execute(
            sessions.insert().values(
                token_hash=digest(token),
                owner_id=owner_id,
                csrf_token=csrf,
                expires_at=int(time.time()) + 8 * 3600,
            )
        )
    response = RedirectResponse(settings.origin + "/frontend", status_code=303)
    cookie(response, settings, settings.session_cookie, token, 8 * 3600)
    response.delete_cookie(
        settings.state_cookie,
        path="/",
        secure=settings.secure,
        httponly=True,
        samesite="lax",
    )
    return response


@router.get("/session")
def session(owner: Annotated[dict, Depends(require_owner)]):
    return {"csrf_token": owner["csrf_token"], "expires_at": owner["expires_at"]}


@router.post("/logout", status_code=204)
def logout(request: Request, owner: Annotated[dict, Depends(require_owner)]):
    settings, engine = services(request)
    with engine.begin() as connection:
        connection.execute(
            sessions.delete().where(sessions.c.token_hash == owner["token_hash"])
        )
    response = Response(status_code=204)
    response.delete_cookie(
        settings.session_cookie,
        path="/",
        secure=settings.secure,
        httponly=True,
        samesite="lax",
    )
    return response
