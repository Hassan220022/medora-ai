"""Idempotency-Key storage: replay the first response for a repeated
(identity, key, method, path) instead of re-executing the mutation."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.domain.models import IdempotencyKey


def get_stored_response(
    session: Session, identity_id: str, key: str, method: str, path: str
) -> tuple[int, Any] | None:
    row = session.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.identity_id == identity_id,
            IdempotencyKey.key == key,
            IdempotencyKey.method == method.upper(),
            IdempotencyKey.path == path,
        )
    )
    if row is None:
        return None
    return row.response_status, row.response_body


def store_response(
    session: Session,
    identity_id: str,
    key: str,
    method: str,
    path: str,
    status: int,
    body: Any,
) -> IdempotencyKey | None:
    """Store a response, ignoring duplicates (concurrent replay races).

    Uses a SAVEPOINT so a unique-constraint race does not poison the
    caller's transaction.
    """
    existing = get_stored_response(session, identity_id, key, method, path)
    if existing is not None:
        return None
    row = IdempotencyKey(
        identity_id=identity_id,
        key=key,
        method=method.upper(),
        path=path,
        response_status=int(status),
        response_body=body,
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
    except IntegrityError:
        return None
    return row
