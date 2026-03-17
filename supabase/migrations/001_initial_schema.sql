-- ============================================================
-- PaksitPhotos — Initial Schema
-- Tables: events, photos, face_mappings
-- ============================================================

-- Events table: marathon/event metadata
CREATE TABLE events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  date DATE NOT NULL,
  location TEXT,
  photo_count INT DEFAULT 0,
  status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Photos table: individual photo records linked to an event
CREATE TABLE photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES events(id) ON DELETE CASCADE,
  s3_key TEXT NOT NULL,
  thumbnail_url TEXT,
  processing_status TEXT DEFAULT 'pending' CHECK (processing_status IN ('pending', 'processing', 'done', 'failed')),
  face_count INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Face mappings: Rekognition face_id → photo relationship
CREATE TABLE face_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id UUID REFERENCES photos(id) ON DELETE CASCADE,
  face_id TEXT NOT NULL,
  confidence FLOAT,
  bbox JSONB
);

-- Indexes for fast lookups
CREATE INDEX idx_face_id ON face_mappings(face_id);
CREATE INDEX idx_photo_event ON photos(event_id);
CREATE INDEX idx_photo_status ON photos(processing_status);

-- ============================================================
-- Row Level Security (RLS)
-- Only authenticated users can access data.
-- Since this is an internal tool (1-2 users), we allow
-- full CRUD for any authenticated user.
-- ============================================================

ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE face_mappings ENABLE ROW LEVEL SECURITY;

-- Events policies
CREATE POLICY "Authenticated users can read events"
  ON events FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "Authenticated users can insert events"
  ON events FOR INSERT
  TO authenticated
  WITH CHECK (true);

CREATE POLICY "Authenticated users can update events"
  ON events FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);

CREATE POLICY "Authenticated users can delete events"
  ON events FOR DELETE
  TO authenticated
  USING (true);

-- Photos policies
CREATE POLICY "Authenticated users can read photos"
  ON photos FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "Authenticated users can insert photos"
  ON photos FOR INSERT
  TO authenticated
  WITH CHECK (true);

CREATE POLICY "Authenticated users can update photos"
  ON photos FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);

CREATE POLICY "Authenticated users can delete photos"
  ON photos FOR DELETE
  TO authenticated
  USING (true);

-- Face mappings policies
CREATE POLICY "Authenticated users can read face_mappings"
  ON face_mappings FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "Authenticated users can insert face_mappings"
  ON face_mappings FOR INSERT
  TO authenticated
  WITH CHECK (true);

CREATE POLICY "Authenticated users can delete face_mappings"
  ON face_mappings FOR DELETE
  TO authenticated
  USING (true);
