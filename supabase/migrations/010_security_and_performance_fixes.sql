-- ============================================================
-- Migration 010: Security & Performance Fixes
-- ============================================================

-- FIX C2: increment_photo_count bypasses RLS via SECURITY DEFINER
-- without ownership check. Add user_id = auth.uid() guard.
CREATE OR REPLACE FUNCTION increment_photo_count(target_event_id UUID, amount INT)
RETURNS VOID AS $$
BEGIN
  UPDATE events
  SET photo_count = GREATEST(0, COALESCE(photo_count, 0) + amount)
  WHERE id = target_event_id
    AND user_id = auth.uid();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- FIX H10: Missing composite index for cursor-based pagination.
-- The photos API orders by (created_at ASC, id ASC) and filters by event_id.
-- Without this index, Postgres must do a sequential scan + sort on 20K rows.
CREATE INDEX IF NOT EXISTS idx_photos_event_created_cursor
  ON photos (event_id, created_at ASC, id ASC);
