"""Refresh-token rotation with reuse detection (PRD 6).

Only SHA-256 hashes are stored. Presenting an already-rotated (revoked)
token is treated as theft: the whole token family is revoked.
"""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.domain.models import RefreshTokenFamily
from app.errors import ApiError
from app.repositories.repositories import set_rls_setting
from app.services.audit import record_audit


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    if value.tzinfo is None:  # SQLite naive datetimes are stored UTC.
        return value.replace(tzinfo=UTC)
    return value


def hash_refresh_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def register_refresh_token(
    session: Session,
    identity_id: str,
    raw_token: str,
    family_id: str | None = None,
    days: int = 30,
) -> RefreshTokenFamily:
    if not raw_token:
        raise ApiError(422, "invalid_refresh_token", "Refresh token is required.")
    set_rls_setting(session, "app.identity_id", identity_id)
    row = RefreshTokenFamily(
        identity_id=identity_id,
        family_id=family_id or str(uuid.uuid4()),
        token_hash=hash_refresh_token(raw_token),
        revoked=False,
        expires_at=_now() + timedelta(days=days),
    )
    session.add(row)
    session.flush()
    return row


def revoke_family(session: Session, family_id: str) -> None:
    session.execute(
        update(RefreshTokenFamily)
        .where(RefreshTokenFamily.family_id == family_id)
        .values(revoked=True)
    )
    session.flush()


def rotate_refresh_token(
    session: Session,
    raw_token: str,
    new_raw_token: str,
    request_id: str | None = None,
) -> RefreshTokenFamily:
    """Validate ``raw_token``, revoke it, and issue ``new_raw_token`` in the
    same family. The family keeps its original absolute expiry.

    Unknown / expired -> 401. Reuse of a revoked token -> 401 and the
    entire family is revoked (rotation reuse detection).
    """
    if not raw_token or not new_raw_token:
        raise ApiError(401, "invalid_refresh_token", "Refresh token is invalid.")
    # RLS bootstrap: rotation is pre-auth, so the policy keys off the
    # transaction-local hash of the presented token (never the raw token).
    token_hash = hash_refresh_token(raw_token)
    set_rls_setting(session, "app.refresh_token_hash", token_hash)
    row = session.scalar(
        select(RefreshTokenFamily).where(
            RefreshTokenFamily.token_hash == token_hash
        )
    )
    if row is None:
        raise ApiError(401, "invalid_refresh_token", "Refresh token is invalid.")
    # Family-wide revocation (reuse detection) keys off this setting.
    set_rls_setting(session, "app.refresh_family_id", row.family_id)
    set_rls_setting(session, "app.identity_id", row.identity_id)

    if row.revoked:
        revoke_family(session, row.family_id)
        record_audit(
            session,
            row.identity_id,
            "auth.refresh_token_reuse_detected",
            "refresh_token_family",
            row.family_id,
            request_id=request_id,
        )
        raise ApiError(
            401,
            "refresh_token_reuse_detected",
            "Refresh token reuse detected; session family revoked.",
        )

    if _aware(row.expires_at) <= _now():
        row.revoked = True
        session.flush()
        raise ApiError(401, "refresh_token_expired", "Refresh token has expired.")

    row.revoked = True
    session.flush()
    successor = RefreshTokenFamily(
        identity_id=row.identity_id,
        family_id=row.family_id,
        token_hash=hash_refresh_token(new_raw_token),
        revoked=False,
        expires_at=row.expires_at,  # absolute family expiry, not sliding
        rotated_from_id=row.id,
    )
    session.add(successor)
    session.flush()
    record_audit(
        session,
        row.identity_id,
        "auth.refresh_token_rotated",
        "refresh_token_family",
        row.family_id,
        request_id=request_id,
    )
    return successor
