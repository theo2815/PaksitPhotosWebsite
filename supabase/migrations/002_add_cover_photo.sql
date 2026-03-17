-- Add cover photo column to events table
ALTER TABLE events ADD COLUMN IF NOT EXISTS cover_photo_s3_key TEXT;
