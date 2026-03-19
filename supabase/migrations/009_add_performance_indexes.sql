-- ============================================================
-- Migration 009: Missing Performance Indexes
-- ============================================================
-- Migration 006 added an ASC index on (event_id, date_taken).
-- This adds a DESC variant for the common ORDER BY date_taken DESC query,
-- plus indexes needed for cleanup cascade performance.

-- Descending date index: optimises photos list (ORDER BY date_taken DESC NULLS LAST)
CREATE INDEX IF NOT EXISTS idx_photos_event_date_desc
  ON photos (event_id, date_taken DESC NULLS LAST, created_at DESC);

-- Accelerates ON DELETE CASCADE from photos → face_mappings in cleanup Lambda
CREATE INDEX IF NOT EXISTS idx_face_mappings_photo_id
  ON face_mappings (photo_id);

-- Composite index for processing queue queries (event + status filter)
CREATE INDEX IF NOT EXISTS idx_photos_event_status
  ON photos (event_id, processing_status);
