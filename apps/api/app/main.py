from fastapi import FastAPI

from app.routers import health


def create_app() -> FastAPI:
    application = FastAPI(title="Personal Website API")
    application.include_router(health.router, prefix="/api")
    return application


app = create_app()
