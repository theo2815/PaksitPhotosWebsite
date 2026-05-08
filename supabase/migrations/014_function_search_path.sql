-- ============================================================
-- Migration 014: Lock search_path on SECURITY DEFINER functions
-- ============================================================
-- A SECURITY DEFINER function without an explicit search_path runs
-- under the caller's search_path. A user who can CREATE objects in
-- any schema on that path can shadow `events`, the `=` operator, or
-- `GREATEST` and elevate to the function owner's privileges.
--
-- Locking the search_path eliminates that class of attack.

ALTER FUNCTION public.increment_photo_count(uuid, int)
  SET search_path = public, pg_temp;
