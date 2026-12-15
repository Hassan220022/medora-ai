-- Medora AI -- Neon PostgreSQL roles (least privilege).
--
-- Run ONCE per Neon project/branch database as the Neon owner role
-- (neondb_owner / project admin) on the DIRECT (non-pooled) connection,
-- BEFORE running Alembic migrations. Idempotent: safe to re-run.
--
--   medora_migrator  owns all tables; used ONLY by Alembic migrations and
--                    break-glass maintenance. Never used by the API.
--   medora_app       used by the API at runtime. No DDL, no ownership,
--                    explicitly NOBYPASSRLS so row-level security always
--                    applies (see 02_rls_policies.sql).
--
-- Passwords are NOT set here and must never be committed. Set/rotate them
-- in the Neon console (or via ALTER ROLE ... PASSWORD from a secret
-- manager) and inject connection strings via environment variables.
--
-- Neon note: roles created via SQL are project-level. If your Neon plan /
-- role setup rejects CREATE ROLE from SQL, create the two roles in the
-- Neon console with the same attributes and re-run this file -- the
-- attribute/grant statements below will then apply cleanly.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medora_migrator') THEN
    CREATE ROLE medora_migrator LOGIN
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medora_app') THEN
    CREATE ROLE medora_app LOGIN
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

-- Re-assert attributes on every run (drift repair).
ALTER ROLE medora_migrator NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS;
ALTER ROLE medora_app NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS;

-- Reasonable guardrails for the application role.
ALTER ROLE medora_app SET statement_timeout = '30s';
ALTER ROLE medora_app SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE medora_app SET lock_timeout = '5s';

-- Schema access: migrator creates/owns objects; app only uses them.
-- (On Neon the public schema is owned by the project owner role; if
-- CREATE is refused, grant it from the console/owner role first.)
GRANT USAGE, CREATE ON SCHEMA public TO medora_migrator;
GRANT USAGE ON SCHEMA public TO medora_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO medora_migrator, medora_app;

-- Existing objects (no-ops on a fresh database).
GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA public TO medora_app;
GRANT USAGE, SELECT
  ON ALL SEQUENCES IN SCHEMA public TO medora_app;

-- Future objects created by migrations (owned by medora_migrator).
ALTER DEFAULT PRIVILEGES FOR ROLE medora_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO medora_app;
ALTER DEFAULT PRIVILEGES FOR ROLE medora_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO medora_app;

-- The app role must never gain DDL or ownership implicitly.
REVOKE CREATE ON SCHEMA public FROM medora_app;

COMMIT;

-- After this file:
--   1. Set passwords for both roles in the Neon console / secret manager.
--   2. Run Alembic migrations as medora_migrator on the DIRECT connection:
--        DATABASE_URL=postgresql+psycopg://medora_migrator:...@<direct-host>/medora?sslmode=require \
--          alembic upgrade head
--      (0001_initial also enables FORCE RLS and creates all policies.)
--   3. Optionally re-apply 02_rls_policies.sql as medora_migrator to
--      verify/repair policies on an existing database.
--   4. Configure the API with the POOLED connection as medora_app:
--        DATABASE_URL=postgresql+psycopg://medora_app:...@<host>-pooler.../medora?sslmode=require
