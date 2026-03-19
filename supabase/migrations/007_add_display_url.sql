-- Add display_url column for medium-resolution lightbox images (1920px wide)
-- This provides a fast-loading intermediate tier between thumbnail (400px) and original
ALTER TABLE photos ADD COLUMN IF NOT EXISTS display_url TEXT;
