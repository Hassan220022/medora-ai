"""API v1 package. ``router`` is mounted by ``app.main`` (no prefix here)."""

from app.api.routes import router

__all__ = ["router"]
