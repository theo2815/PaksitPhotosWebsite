-- Add date_taken for EXIF-based chronological sorting
ALTER TABLE photos ADD COLUMN IF NOT EXISTS date_taken TIMESTAMPTZ;

-- Add file_hash for per-event duplicate detection
ALTER TABLE photos ADD COLUMN IF NOT EXISTS file_hash TEXT;

-- Unique constraint: no duplicate hashes within the same event
CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_event_hash
  ON photos (event_id, file_hash)
  WHERE file_hash IS NOT NULL;

-- Index for efficient chronological sorting
CREATE INDEX IF NOT EXISTS idx_photos_date_taken
  ON photos (event_id, date_taken ASC NULLS LAST, created_at ASC);
