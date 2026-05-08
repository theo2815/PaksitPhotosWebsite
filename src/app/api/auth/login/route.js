import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { checkRateLimits } from '@/lib/rateLimit';
import { getClientIp, logRateLimitDenial } from '@/lib/share/publicAccess';

export async function POST(request) {
  try {
    const ip = getClientIp(request);

    // Per-IP throttle on login attempts.
    const rl = await checkRateLimits([
      { key: `login:ip:${ip}`, limit: 5, windowMs: 5 * 60_000, label: 'per-ip' },
    ]);
    if (!rl.ok) {
      logRateLimitDenial('/api/auth/login', rl.denied, { ip });
      return NextResponse.json(
        { error: { message: 'Too many login attempts. Please wait and try again.' } },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } }
      );
    }

    const body = await request.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password) {
      return NextResponse.json(
        { error: { message: 'Email or password is incorrect' } },
        { status: 401 }
      );
    }

    const supabase = await getSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      // Generic message for any failure mode (invalid creds, unconfirmed email,
      // throttled, etc.) — never leak which one.
      return NextResponse.json(
        { error: { message: 'Email or password is incorrect' } },
        { status: 401 }
      );
    }

    return NextResponse.json({ data: { ok: true } });
  } catch (error) {
    console.error('Login route error:', error.message || error);
    return NextResponse.json(
      { error: { message: 'Email or password is incorrect' } },
      { status: 401 }
    );
  }
}
