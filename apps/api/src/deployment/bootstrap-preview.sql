-- Run once using psql as admin on an EMPTY dedicated test project only.
-- No IF NOT EXISTS here. Existing roles or schemas must abort the bootstrap.
\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE qw_preview_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
  NOREPLICATION NOBYPASSRLS PASSWORD :'preview_password';
CREATE SCHEMA qw_preview;
REVOKE ALL ON SCHEMA qw_preview FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA qw_preview TO qw_preview_app;
CREATE TABLE qw_preview.preview_identity (
  project_ref text PRIMARY KEY CHECK(project_ref ~ '^[a-z]{20}$')
);
INSERT INTO qw_preview.preview_identity VALUES (:'project_ref');
REVOKE ALL ON qw_preview.preview_identity FROM PUBLIC;
GRANT SELECT ON qw_preview.preview_identity TO qw_preview_app;
ALTER ROLE qw_preview_app SET search_path = qw_preview;
COMMIT;
