"""Admin console API columns (Team D admin <-> Team C backend seam).

Revision ID: 0002_admin_api
Revises: 0001_initial
Create Date: 2026-12-15

Adds the metadata the admin console contract needs: verification register
name + masked number + decision reason, model release status/rollout/
revocation, reference pack name/status/owner/chunk count, organization
jurisdiction/status, entitlement organization link + seats, audit actor
role/outcome/reason, and the deletion-request workflow fields (scope,
due date, handler, note).

Guarded add-column: 0001 builds fresh databases from current ORM metadata
(create_all), which already includes these columns; existing databases
created before this revision do not. Each column is added only when
missing, so ``alembic upgrade head`` works on both. RLS policies are
unchanged (same tables; admin access already granted in 0001).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_admin_api"
down_revision: str | None = "0001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# (table, column, type, server_default or None, nullable)
_COLUMNS: list[tuple[str, str, sa.types.TypeEngine, str | None, bool]] = [
    ("professional_profiles", "profession", sa.String(120), None, True),
    ("professional_profiles", "register_name", sa.String(255), None, True),
    ("professional_profiles", "license_number_masked", sa.String(64), None, True),
    ("professional_profiles", "decision_reason", sa.Text(), None, True),
    ("organizations", "jurisdiction", sa.String(16), None, True),
    ("organizations", "status", sa.String(32), "'active'", False),
    ("model_versions", "status", sa.String(32), "'released'", False),
    ("model_versions", "rollout_percent", sa.Integer(), "100", False),
    ("model_versions", "released_at", sa.DateTime(timezone=True), None, True),
    ("model_versions", "revoked_at", sa.DateTime(timezone=True), None, True),
    ("model_versions", "revocation_reason", sa.Text(), None, True),
    ("reference_versions", "name", sa.String(255), None, True),
    ("reference_versions", "status", sa.String(32), "'published'", False),
    ("reference_versions", "published_at", sa.DateTime(timezone=True), None, True),
    ("reference_versions", "review_due_at", sa.DateTime(timezone=True), None, True),
    ("reference_versions", "chunk_count", sa.Integer(), "0", False),
    ("reference_versions", "owner", sa.String(255), None, True),
    ("entitlements", "organization_id", sa.String(36), None, True),
    ("entitlements", "seats", sa.Integer(), "0", False),
    ("audit_events", "actor_role", sa.String(32), "'system'", False),
    ("audit_events", "outcome", sa.String(32), "'success'", False),
    ("audit_events", "reason", sa.Text(), None, True),
    ("deletion_requests", "scope", sa.String(64), "'account'", False),
    ("deletion_requests", "due_at", sa.DateTime(timezone=True), None, True),
    ("deletion_requests", "handled_by_identity_id", sa.String(36), None, True),
    ("deletion_requests", "note", sa.Text(), None, True),
]

_INDEXES: list[tuple[str, str, str]] = [
    ("ix_organizations_status", "organizations", "status"),
    ("ix_model_versions_status", "model_versions", "status"),
    ("ix_reference_versions_status", "reference_versions", "status"),
    ("ix_entitlements_organization_id", "entitlements", "organization_id"),
    ("ix_audit_events_outcome", "audit_events", "outcome"),
    ("ix_deletion_requests_status", "deletion_requests", "status"),
]


def _existing_columns(table: str) -> set[str]:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return set()
    return {column["name"] for column in inspector.get_columns(table)}


def upgrade() -> None:
    for table, name, type_, default, nullable in _COLUMNS:
        if name in _existing_columns(table):
            continue
        op.add_column(
            table,
            sa.Column(name, type_, nullable=nullable, server_default=default),
        )
    # Foreign keys for the two new reference columns (Postgres; SQLite
    # cannot add FKs to existing tables without a batch rebuild, and the
    # ORM metadata carries them for fresh databases).
    if op.get_bind().dialect.name == "postgresql":
        inspector = sa.inspect(op.get_bind())
        fks = {
            fk["name"]
            for table in ("entitlements", "deletion_requests")
            for fk in inspector.get_foreign_keys(table)
        }
        if "fk_entitlements_organization_id" not in fks:
            op.create_foreign_key(
                "fk_entitlements_organization_id",
                "entitlements",
                "organizations",
                ["organization_id"],
                ["id"],
                ondelete="SET NULL",
            )
        if "fk_deletion_requests_handled_by" not in fks:
            op.create_foreign_key(
                "fk_deletion_requests_handled_by",
                "deletion_requests",
                "identities",
                ["handled_by_identity_id"],
                ["id"],
                ondelete="SET NULL",
            )
    inspector = sa.inspect(op.get_bind())
    for index_name, table, column in _INDEXES:
        existing = {index["name"] for index in inspector.get_indexes(table)}
        if index_name not in existing:
            op.create_index(index_name, table, [column])


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        inspector = sa.inspect(op.get_bind())
        fks = {
            fk["name"]
            for table in ("entitlements", "deletion_requests")
            for fk in inspector.get_foreign_keys(table)
        }
        for name, table in (
            ("fk_entitlements_organization_id", "entitlements"),
            ("fk_deletion_requests_handled_by", "deletion_requests"),
        ):
            if name in fks:
                op.drop_constraint(name, table, type_="foreignkey")
    inspector = sa.inspect(op.get_bind())
    for index_name, table, _column in reversed(_INDEXES):
        existing = {index["name"] for index in inspector.get_indexes(table)}
        if index_name in existing:
            op.drop_index(index_name, table_name=table)
    for table, name, _type, _default, _nullable in reversed(_COLUMNS):
        if name in _existing_columns(table):
            # Batch mode rebuilds the table on SQLite (required when the
            # column participates in a foreign key); plain ALTER elsewhere.
            with op.batch_alter_table(table) as batch:
                batch.drop_column(name)
