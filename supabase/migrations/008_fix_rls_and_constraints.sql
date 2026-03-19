-- ============================================================
-- Migration 008: Ownership-Based RLS + face_mappings UNIQUE
-- ============================================================
-- Adds user_id to events for ownership tracking.
-- Replaces permissive USING(true) RLS policies with owner-scoped ones.
-- Adds UNIQUE(photo_id, face_id) to prevent duplicate face records on retry.

-- 1. Add user_id column to events (nullable initially for existing rows)
ALTER TABLE events ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- 2. Backfill existing events with the first auth user (safe for single-user setup)
--    For multi-user setups, run a manual assignment before applying this migration.
UPDATE events SET user_id = (SELECT id FROM auth.users LIMIT 1) WHERE user_id IS NULL;

-- 3. Enforce NOT NULL after backfill
ALTER TABLE events ALTER COLUMN user_id SET NOT NULL;

-- 4. Index for fast ownership lookups
CREATE INDEX IF NOT EXISTS idx_events_user_id ON events(user_id);

-- ============================================================
-- Drop old permissive policies
-- ============================================================
DROP POLICY IF EXISTS "Authenticated users can read events" ON events;
DROP POLICY IF EXISTS "Authenticated users can insert events" ON events;
DROP POLICY IF EXISTS "Authenticated users can update events" ON events;
DROP POLICY IF EXISTS "Authenticated users can delete events" ON events;

DROP POLICY IF EXISTS "Authenticated users can read photos" ON photos;
DROP POLICY IF EXISTS "Authenticated users can insert photos" ON photos;
DROP POLICY IF EXISTS "Authenticated users can update photos" ON photos;
DROP POLICY IF EXISTS "Authenticated users can delete photos" ON photos;

DROP POLICY IF EXISTS "Authenticated users can read face_mappings" ON face_mappings;
DROP POLICY IF EXISTS "Authenticated users can insert face_mappings" ON face_mappings;
DROP POLICY IF EXISTS "Authenticated users can delete face_mappings" ON face_mappings;

-- ============================================================
-- New ownership-scoped RLS policies
-- ============================================================

-- Events: owner only
CREATE POLICY "Owner can read events"
  ON events FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Owner can insert events"
  ON events FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Owner can update events"
  ON events FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Owner can delete events"
  ON events FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- Photos: accessible if the parent event belongs to the user
CREATE POLICY "Owner can read photos"
  ON photos FOR SELECT TO authenticated
  USING (event_id IN (SELECT id FROM events WHERE user_id = auth.uid()));

CREATE POLICY "Owner can insert photos"
  ON photos FOR INSERT TO authenticated
  WITH CHECK (event_id IN (SELECT id FROM events WHERE user_id = auth.uid()));

CREATE POLICY "Owner can update photos"
  ON photos FOR UPDATE TO authenticated
  USING (event_id IN (SELECT id FROM events WHERE user_id = auth.uid()))
  WITH CHECK (event_id IN (SELECT id FROM events WHERE user_id = auth.uid()));

CREATE POLICY "Owner can delete photos"
  ON photos FOR DELETE TO authenticated
  USING (event_id IN (SELECT id FROM events WHERE user_id = auth.uid()));

-- Face mappings: accessible if the parent photo's event belongs to the user
CREATE POLICY "Owner can read face_mappings"
  ON face_mappings FOR SELECT TO authenticated
  USING (photo_id IN (
    SELECT p.id FROM photos p
    JOIN events e ON e.id = p.event_id
    WHERE e.user_id = auth.uid()
  ));

CREATE POLICY "Owner can insert face_mappings"
  ON face_mappings FOR INSERT TO authenticated
  WITH CHECK (photo_id IN (
    SELECT p.id FROM photos p
    JOIN events e ON e.id = p.event_id
    WHERE e.user_id = auth.uid()
  ));

CREATE POLICY "Owner can delete face_mappings"
  ON face_mappings FOR DELETE TO authenticated
  USING (photo_id IN (
    SELECT p.id FROM photos p
    JOIN events e ON e.id = p.event_id
    WHERE e.user_id = auth.uid()
  ));

-- ============================================================
-- UNIQUE constraint on face_mappings to prevent duplicate records
-- on Lambda retry (makes upsert idempotent)
-- ============================================================

-- Remove duplicate (photo_id, face_id) pairs that exist from Lambda retries
-- before adding the constraint. Keeps the row with the highest confidence.
DELETE FROM face_mappings
WHERE id NOT IN (
  SELECT DISTINCT ON (photo_id, face_id) id
  FROM face_mappings
  ORDER BY photo_id, face_id, confidence DESC NULLS LAST, id ASC
);

ALTER TABLE face_mappings ADD CONSTRAINT face_mappings_photo_face_unique UNIQUE (photo_id, face_id);
