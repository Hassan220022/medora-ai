"""Database engine, session factory, and row-level-security context.

PostgreSQL (Neon) is the production database. SQLite is supported for local
development and tests only; ``Settings`` refuses it in production.

Row-level security: policies key off the ``app.identity_id`` / ``app.org_id``
session settings. ``set_identity_context`` sets them transaction-locally
(``set_config(..., true)``) so they cannot leak across pooled connections.
Call it inside the same transaction as the queries it should govern.
"""

from __future__ import annotations

from collections.abc import Iterator
from functools import lru_cache

from fastapi import Request  # runtime import: FastAPI resolves annotations
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import get_settings


class Base(DeclarativeBase):
    """Declarative base for every ORM model in the API."""


def make_engine(database_url: str) -> Engine:
    """Create an engine for ``database_url`` with driver-appropriate options."""
    if database_url.startswith("sqlite"):
        connect_args = {"check_same_thread": False}
        if ":memory:" in database_url or database_url in {
            "sqlite://",
            "sqlite:///:memory:",
        }:
            # One shared connection so every session sees the same
            # in-memory database (tests).
            return create_engine(
                database_url,
                connect_args=connect_args,
                poolclass=StaticPool,
            )
        return create_engine(database_url, connect_args=connect_args)
    return create_engine(database_url, pool_pre_ping=True)


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    """Create a session factory bound to ``engine``."""
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    """Process-wide engine built from the environment settings."""
    return make_engine(get_settings().database_url)


@lru_cache(maxsize=1)
def get_session_factory() -> sessionmaker[Session]:
    """Process-wide session factory built from the environment settings."""
    return make_session_factory(get_engine())


def get_db() -> Iterator[Session]:
    """FastAPI dependency yielding a session from the process-wide factory."""
    session = get_session_factory()()
    try:
        yield session
    finally:
        session.close()


def get_db_dep(request: Request) -> Iterator[Session]:
    """FastAPI dependency honouring per-app overrides.

    Uses ``app.state.session_factory`` when present (``create_app`` sets it
    from the app's settings, and tests may replace it), falling back to the
    process-wide factory.
    """
    factory = getattr(request.app.state, "session_factory", None)
    if factory is None:
        factory = get_session_factory()
    session = factory()
    try:
        yield session
    finally:
        session.close()


def set_identity_context(
    session: Session,
    identity_id: str | None,
    org_id: str | None = None,
) -> None:
    """Bind the authenticated identity to this transaction for RLS policies.

    On PostgreSQL this executes ``set_config('app.identity_id', ..., true)``
    and ``set_config('app.org_id', ..., true)`` with bound parameters (never
    string interpolation). The ``true`` flag makes the settings
    transaction-local. On SQLite (dev/tests, no RLS) it is a no-op.

    ``None`` is stored as an empty string so a previous value can never
    survive into a transaction that has no identity or organisation.
    """
    bind = session.get_bind()
    if bind.dialect.name != "postgresql":
        return
    session.execute(
        text("SELECT set_config('app.identity_id', :identity_id, true)"),
        {"identity_id": identity_id or ""},
    )
    session.execute(
        text("SELECT set_config('app.org_id', :org_id, true)"),
        {"org_id": org_id or ""},
    )
