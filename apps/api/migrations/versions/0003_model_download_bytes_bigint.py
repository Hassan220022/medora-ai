"""Widen model_versions.download_bytes from INTEGER to BIGINT.

Revision ID: 0003_model_download_bytes_bigint
Revises: 0002_admin_api
Create Date: 2026-12-16

MedGemma 2 E4B LiteRT-LM weights are ~4.69 GB (4,692,606,976 bytes), which
exceeds signed 32-bit PostgreSQL INTEGER (max 2,147,483,647).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_model_download_bytes_bigint"
down_revision: str | None = "0002_admin_api"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        return
    op.alter_column(
        "model_versions",
        "download_bytes",
        existing_type=sa.Integer(),
        type_=sa.BigInteger(),
        existing_nullable=False,
    )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        return
    op.alter_column(
        "model_versions",
        "download_bytes",
        existing_type=sa.BigInteger(),
        type_=sa.Integer(),
        existing_nullable=False,
    )
