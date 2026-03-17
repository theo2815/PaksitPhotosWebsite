-- ============================================================
-- Migration 004: Atomic photo count increment/decrement
-- Replaces read-then-write pattern to prevent race conditions
-- ============================================================

CREATE OR REPLACE FUNCTION increment_photo_count(target_event_id UUID, amount INT)
RETURNS VOID AS $$
BEGIN
  UPDATE events
  SET photo_count = GREATEST(0, COALESCE(photo_count, 0) + amount)
  WHERE id = target_event_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
