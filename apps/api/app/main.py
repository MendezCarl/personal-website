import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.responses import JSONResponse

from app.auth import AuthSettings, GitHubIdentity
from app.routers import auth, drafts, health
from app.storage.database import configured_path, make_engine


class PrivateAPI:
    """Bound request buffering before JSON parsing; never cache editor responses."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith(
            ("/api/auth/", "/api/editor/")
        ):
            return await self.app(scope, receive, send)

        async def private_send(message):
            if message["type"] == "http.response.start":
                message["headers"] = list(message.get("headers", [])) + [
                    (b"cache-control", b"no-store"),
                    (b"referrer-policy", b"no-referrer"),
                    (b"x-content-type-options", b"nosniff"),
                ]
            await send(message)

        chunks, size = [], 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            size += len(message.get("body", b""))
            if size > 1_100_000:
                return await JSONResponse(
                    {"detail": "Draft request exceeds size limit."}, 413
                )(scope, receive, private_send)
            chunks.append(message)
            if not message.get("more_body", False):
                break
        iterator = iter(chunks)

        async def replay():
            return next(iterator, {"type": "http.disconnect"})

        await self.app(scope, replay, private_send)


def create_app() -> FastAPI:
    settings = AuthSettings.from_env()
    engine = make_engine(configured_path()) if settings else None

    @asynccontextmanager
    async def lifespan(application):
        yield
        if application.state.engine is not None:
            application.state.engine.dispose()

    application = FastAPI(
        title="Personal Website API",
        lifespan=lifespan,
        docs_url="/docs" if os.environ.get("JOURNAL_API_DOCS") == "1" else None,
        redoc_url=None,
        openapi_url="/openapi.json"
        if os.environ.get("JOURNAL_API_DOCS") == "1"
        else None,
    )
    application.state.auth_settings = settings
    application.state.engine = engine
    application.state.github = GitHubIdentity(settings) if settings else None
    application.add_middleware(PrivateAPI)
    application.include_router(health.router, prefix="/api")
    application.include_router(auth.router, prefix="/api")
    application.include_router(drafts.router, prefix="/api")
    return application


app = create_app()
