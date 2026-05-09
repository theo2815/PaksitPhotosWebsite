-- ============================================================
-- Migration 015: Require file_hash on every new photo row
-- ============================================================
-- Forward-only enforcement. NOT VALID skips the existing-row scan so
-- legacy rows (uploaded before client-side hashing was made mandatory)
-- with file_hash=NULL stay valid; only future INSERT/UPDATE is checked.
--
-- Pairs with the client/server changes that always compute and send a
-- SHA-256 hash with every upload, so the partial UNIQUE index added in
-- migration 006 (idx_photos_event_hash) now covers 100% of new rows.
--
-- When the legacy NULL rows are gone (via the orphan-cleanup Lambda or
-- whole-event deletion), run:
--   ALTER TABLE photos VALIDATE CONSTRAINT photos_file_hash_required;
-- to upgrade to a fully validated NOT NULL.

ALTER TABLE photos
  ADD CONSTRAINT photos_file_hash_required
  CHECK (file_hash IS NOT NULL) NOT VALID;
