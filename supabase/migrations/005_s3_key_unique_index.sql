-- ============================================================
-- Migration 005: Add unique index on photos.s3_key
-- Prevents duplicate photo rows from SQS at-least-once delivery
-- Also speeds up Lambda lookups (WHERE s3_key = ?)
-- ============================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_s3_key ON photos(s3_key);
