-- ============================================================
-- Migration 003: Widen processing_status constraint + enable Realtime
-- ============================================================

-- Add 'processing' and 'error' to the allowed status values
ALTER TABLE photos DROP CONSTRAINT IF EXISTS photos_processing_status_check;
ALTER TABLE photos ADD CONSTRAINT photos_processing_status_check
  CHECK (processing_status IN ('pending', 'processing', 'done', 'failed', 'error'));

-- Enable Supabase Realtime on the photos table so the frontend
-- can subscribe to live status changes via postgres_changes
ALTER PUBLICATION supabase_realtime ADD TABLE photos;
