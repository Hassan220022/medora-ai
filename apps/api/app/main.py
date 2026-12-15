"""FastAPI application factory for the Medora AI API.

The API serves account, consent, document-metadata, and model-manifest
endpoints. It deliberately exposes **no** chat/completions endpoint and
performs **no** silent cloud inference: model inference runs on-device,
and this service never proxies prompts or records to a cloud model.
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.config import Settings, get_settings
from app.db import make_engine, make_session_factory
from app.errors import install_exception_handlers
from app.middleware import (
    RateLimitMiddleware,
    RequestIdMiddleware,
    SecurityHeadersMiddleware,
)

logger = logging.getLogger("medora.api")

_DESCRIPTION = (
    "Medora AI backend: accounts, consent, private document metadata, and "
    "signed on-device model manifests. There is no /chat/completions "
    "endpoint and no silent cloud inference fallback — inference runs "
    "on-device, and this API never proxies prompts or health records to a "
    "cloud model."
)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the application.

    ``settings`` may be injected (tests); otherwise the process-wide
    environment settings are used. The resolved settings, engine, and
    session factory are stored on ``app.state`` so dependencies
    (``get_settings_dep`` / ``get_db_dep``) and tests can override them.
    """
    resolved = settings if settings is not None else get_settings()

    app = FastAPI(
        title="Medora AI API",
        version="1.0.0",
        description=_DESCRIPTION,
        docs_url=None if resolved.is_production else "/docs",
        redoc_url=None if resolved.is_production else "/redoc",
    )
    app.state.settings = resolved
    app.state.engine = make_engine(resolved.database_url)
    app.state.session_factory = make_session_factory(app.state.engine)

    install_exception_handlers(app)

    # Middleware executes outermost-last-added first: request ids wrap
    # everything, then security headers, then rate limiting, with CORS
    # innermost so preflight requests are answered without auth.
    if resolved.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=resolved.cors_origins,
            allow_credentials="*" not in resolved.cors_origins,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=[
                "Authorization",
                "Content-Type",
                "Idempotency-Key",
                "X-Request-ID",
                "X-Dev-Subject",
                "X-Dev-Roles",
                "X-Dev-Email",
                "X-Dev-Mfa",
                "X-Dev-Org-Id",
            ],
            expose_headers=["X-Request-ID"],
        )
    app.add_middleware(RateLimitMiddleware, settings=resolved)
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(RequestIdMiddleware)

    # Imported here so the factory stays importable while route modules
    # are assembled; the router carries its own paths (no prefix).
    from app.api.admin_routes import router as admin_router
    from app.api.routes import router

    app.include_router(router)
    app.include_router(admin_router)

    @app.get("/health", tags=["operations"])
    def health() -> dict[str, str]:
        """Liveness probe: the process is up. No dependencies checked."""
        return {"status": "ok"}

    @app.get("/ready", tags=["operations"])
    def ready(request: Request) -> JSONResponse:
        """Readiness probe: 200 only when the database answers SELECT 1."""
        factory = getattr(request.app.state, "session_factory", None)
        try:
            if factory is None:
                raise RuntimeError("session factory not configured")
            with factory() as session:
                session.execute(text("SELECT 1"))
        except Exception:
            logger.error("readiness check failed: database unreachable")
            return JSONResponse(status_code=503, content={"status": "not_ready"})
        return JSONResponse(status_code=200, content={"status": "ready"})

    return app


app = create_app()


def run() -> None:
    """Console entry point: ``medora-api`` (uvicorn on port 8000)."""
    import uvicorn

    uvicorn.run("app.main:app", host="0.0.0.0", port=8000)  # noqa: S104


if __name__ == "__main__":
    run()
