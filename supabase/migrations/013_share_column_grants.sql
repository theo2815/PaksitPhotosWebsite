-- ============================================================
-- Migration 013: Restrict share-column writes to service role
-- ============================================================
-- The "Owner can update events" RLS policy is column-agnostic, so a
-- malicious or curious admin could PATCH share_passcode_hash directly
-- via the supabase-js browser client with their JWT, bypassing the
-- bcrypt hashing in /api/events/[eventId]. Same for share_token,
-- share_expires_at, and is_public.
--
-- Column-level REVOKE forces all writes to these fields through the
-- service-role API path (which hashes passcodes server-side and
-- generates tokens via crypto.randomBytes).
--
-- Service role bypasses GRANTs entirely, so the API route continues
-- to work unchanged.

REVOKE UPDATE (share_token, share_passcode_hash, share_expires_at, is_public)
  ON events FROM authenticated;

REVOKE INSERT (share_token, share_passcode_hash, share_expires_at, is_public)
  ON events FROM authenticated;
