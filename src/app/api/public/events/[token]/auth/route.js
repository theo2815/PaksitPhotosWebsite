import { NextResponse } from 'next/server';
import { resolveShareEvent, checkRateLimits, logRateLimitDenial, getClientIp } from '@/lib/share/publicAccess';
import { incrementCounter, resetCounter } from '@/lib/rateLimit';
import {
  verifyPasscode,
  signShareSession,
  SHARE_SESSION_COOKIE,
  SHARE_SESSION_COOKIE_TTL_SECONDS,
} from '@/lib/share/token';

// Per-token failed-auth cap. Survives IP rotation; reset on successful login.
const MAX_FAILS_PER_TOKEN = 20;
const FAIL_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours

export async function POST(request, { params }) {
  try {
    const { token } = await params;
    const ip = getClientIp(request);

    // Brute-force protection on passcode submission.
    const rl = await checkRateLimits([
      { key: `auth:${token}:${ip}`, limit: 5,  windowMs: 5 * 60_000,  label: 'per-ip' },
      { key: `auth:${token}`,        limit: 50, windowMs: 60 * 60_000, label: 'per-token' },
    ]);
    if (!rl.ok) {
      logRateLimitDenial('/auth', rl.denied, { ip, token });
      return NextResponse.json(
        { error: { message: 'Too many attempts. Please wait and try again.' } },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } }
      );
    }

    // Don't require passcode session here — this is the route that creates one.
    const result = await resolveShareEvent(token, { requirePasscode: false });
    if (result.error) return result.error;

    const { event } = result;
    if (!event.share_passcode_hash) {
      return NextResponse.json({ data: { ok: true, alreadyOpen: true } });
    }

    const body = await request.json().catch(() => ({}));
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';

    const ok = await verifyPasscode(passcode, event.share_passcode_hash);
    if (!ok) {
      const failCount = await incrementCounter(`auth-fails:${token}`, FAIL_WINDOW_MS);
      if (failCount > MAX_FAILS_PER_TOKEN) {
        logRateLimitDenial('/auth', 'token-locked', { ip, token });
        return NextResponse.json(
          { error: { message: 'Too many failed attempts. Please contact the event organizer.' } },
          { status: 429 }
        );
      }
      return NextResponse.json(
        { error: { message: 'Incorrect passcode' } },
        { status: 401 }
      );
    }

    // Successful auth — clear the per-token failure counter.
    await resetCounter(`auth-fails:${token}`);

    const cookieValue = signShareSession(token);
    const response = NextResponse.json({ data: { ok: true } });
    response.cookies.set(SHARE_SESSION_COOKIE, cookieValue, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SHARE_SESSION_COOKIE_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    console.error('Public auth POST error:', error.message || error);
    return NextResponse.json(
      { error: { message: 'Authentication failed' } },
      { status: 500 }
    );
  }
}
