import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { SHARE_SESSION_COOKIE, verifyShareSession } from './token';

const SHARE_TOKEN_REGEX = /^[A-Za-z0-9_-]{20,64}$/;

// Re-export the centralized Redis-backed rate limiter so existing public-route
// imports (`@/lib/share/publicAccess`) keep working.
export { checkRateLimits } from '@/lib/rateLimit';

/**
 * Resolve a share token to an event row. Validates is_public, expiry, and
 * (optionally) passcode session cookie. Returns either { event, supabase }
 * or a NextResponse error to forward.
 *
 * @param {string} token - share_token from URL
 * @param {object} opts
 * @param {boolean} opts.requirePasscode - if true and event has a passcode_hash, require valid session cookie
 */
export async function resolveShareEvent(token, { requirePasscode = true } = {}) {
  if (!token || !SHARE_TOKEN_REGEX.test(token)) {
    return { error: NextResponse.json({ error: { message: 'Not found' } }, { status: 404 }) };
  }

  const supabase = await getSupabaseAdminClient();
  const { data: event, error } = await supabase
    .from('events')
    .select('*')
    .eq('share_token', token)
    .maybeSingle();

  if (error || !event || !event.is_public) {
    return { error: NextResponse.json({ error: { message: 'Not found' } }, { status: 404 }) };
  }

  if (event.share_expires_at && new Date(event.share_expires_at).getTime() < Date.now()) {
    return { error: NextResponse.json({ error: { message: 'Not found' } }, { status: 404 }) };
  }

  if (requirePasscode && event.share_passcode_hash) {
    const cookieStore = await cookies();
    const cookie = cookieStore.get(SHARE_SESSION_COOKIE);
    if (!cookie || !verifyShareSession(cookie.value, token)) {
      return {
        error: NextResponse.json(
          { error: { message: 'Passcode required', code: 'PASSCODE_REQUIRED' } },
          { status: 401 }
        ),
      };
    }
  }

  return { event, supabase };
}

export function logRateLimitDenial(routeName, denied, { ip, token } = {}) {
  const tokenPreview = token ? `${String(token).slice(0, 8)}…` : 'anon';
  console.warn(`[rate-limit] ${routeName} blocked: ${denied} ip=${ip || 'unknown'} token=${tokenPreview}`);
}

/**
 * Resolve the client IP for rate-limit keying.
 * Vercel sets `x-vercel-forwarded-for` from its signed edge — this is the
 * authoritative source. As a fallback we take the LAST entry of
 * `x-forwarded-for` (the closest trusted proxy), not the first entry which
 * is attacker-controllable.
 */
export function getClientIp(request) {
  const vercelFwd = request.headers.get('x-vercel-forwarded-for');
  if (vercelFwd) return vercelFwd.split(',')[0].trim();
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return request.headers.get('x-real-ip') || 'anonymous';
}
