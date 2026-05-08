-- ============================================================
-- Migration 011: Public Share Links for Events
-- ============================================================
-- Adds per-event public sharing fields so admins can hand customers
-- a tokenized URL (optionally passcode-gated, optionally expiring).
-- RLS is intentionally NOT relaxed: public access flows through
-- /api/public/* routes that validate the token server-side and
-- query via the service-role client.

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS share_token TEXT,
  ADD COLUMN IF NOT EXISTS share_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS share_passcode_hash TEXT;

-- Unique partial index: only enforce uniqueness on rows that have a token.
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_share_token_unique
  ON events(share_token) WHERE share_token IS NOT NULL;
