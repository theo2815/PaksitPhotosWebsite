-- ============================================================
-- Migration 012: Event Retention Sentinel
-- ============================================================
-- Adds an explicit `scheduled_delete_at` column. Existing rows stay
-- NULL, so cleanup Lambda will not auto-delete them. Admins opt in
-- by setting the column (via the API). Replaces the previous
-- "delete by created_at age" behaviour, which had no soft-delete
-- and would silently destroy events on a misconfigured retention
-- parameter.

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS scheduled_delete_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_events_scheduled_delete_at
  ON events(scheduled_delete_at)
  WHERE scheduled_delete_at IS NOT NULL;
