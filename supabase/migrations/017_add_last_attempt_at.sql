-- ============================================================
-- Migration 017: Add photos.last_attempt_at + supporting index
-- ============================================================
-- The FaceIndexer Lambda historically flipped photos.processing_status from
-- 'pending' → 'processing' at the start of every invocation. That marker was
-- the only signal the cleanup Lambda used to identify rows that died
-- mid-Rekognition (recoverStuckProcessing flipped rows in 'processing' for
-- >60min back to 'pending'). Each per-photo invocation paid a separate UPDATE
-- for that flip, plus another for the eager thumbnail/display URL publish, on
-- top of the final UPDATE that marked the row 'done'. With 10k–20k photos per
-- event, those extra writes — multiplied across Lambda concurrency — saturate
-- the PostgREST → Postgres pool and the user-facing API routes start timing
-- out, manifesting as auto-logouts during heavy uploads.
--
-- ADR 0008 collapses the Lambda's per-photo writes from ~5 to ~2 by dropping
-- the 'processing' marker and the eager URL publish. The Lambda now does:
--   SELECT id, processing_status FROM photos WHERE s3_key = $1
--   (then: thumbnail + Rekognition in memory)
--   UPSERT face_mappings
--   UPDATE photos SET thumbnail_url, display_url, date_taken,
--                     processing_status = 'done', face_count,
--                     last_attempt_at = now()
--           WHERE id = $1
--
-- Crashed-mid-processing recovery now hinges on last_attempt_at instead of
-- a 'processing' status marker. The partial index keeps the cleanup query
-- cheap: it scans only rows still in 'pending', filtered by stale timestamp.
--
-- The 'processing' enum value is left in place because legacy rows from
-- before this change may still hold it; recoverStuckProcessing in
-- aws/lambda-cleanup/index.mjs will continue to reset those for one final
-- sweep window before the codepath is retired.

ALTER TABLE photos ADD COLUMN last_attempt_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_photos_pending_stale
  ON photos (last_attempt_at)
  WHERE processing_status = 'pending';

COMMENT ON COLUMN photos.last_attempt_at IS
  'Set by FaceIndexer Lambda on each processing attempt. Used by cleanup Lambda recoverStuckProcessing to identify rows abandoned mid-Rekognition after the processing status marker was retired (ADR 0008).';
