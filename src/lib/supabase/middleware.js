import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';

/**
 * Creates a Supabase client scoped to the middleware request/response cycle.
 * Refreshes the auth session and writes updated cookies to the response.
 */
export async function updateSession(request) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Public share routes are accessible without authentication.
  // Token validation happens inside the route handlers.
  const isPublicShare = request.nextUrl.pathname.startsWith('/share/');
  const isPublicApi = request.nextUrl.pathname.startsWith('/api/public/');
  if (isPublicShare || isPublicApi) {
    return supabaseResponse;
  }

  const isAuthPage =
    request.nextUrl.pathname.startsWith('/login') ||
    request.nextUrl.pathname.startsWith('/auth');
  const isApiRoute = request.nextUrl.pathname.startsWith('/api');
  const isAuthApiRoute = request.nextUrl.pathname.startsWith('/api/auth');

  // /login handles its own auth state — skip the session refresh entirely
  // so we never block on Supabase Auth here. This also dodges a known undici
  // hang on Windows where the first POST through a cold TLS connection to
  // Cloudflare-fronted services can stall during renegotiation.
  if (isAuthPage) {
    return supabaseResponse;
  }

  // Refresh session, but cap how long we wait. If Supabase Auth is unreachable
  // we fall back to trusting the existing auth cookie rather than redirecting.
  // The previous behavior of hard-redirecting on any failure caused
  // user-visible "auto-logouts" whenever Auth had a transient blip.
  let user = null;
  let authCheckFailed = false;
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('AUTH_TIMEOUT')), 3000);
  });
  try {
    const result = await Promise.race([
      supabase.auth.getUser(),
      timeoutPromise,
    ]);
    user = result?.data?.user ?? null;
  } catch (err) {
    authCheckFailed = true;
    if (err?.message !== 'AUTH_TIMEOUT') {
      console.warn('Middleware auth check failed:', err?.message || err);
    } else {
      console.warn('Middleware auth check timed out after 3s');
    }
  } finally {
    clearTimeout(timeoutId);
  }

  // Transient verification failure but a session cookie is still present:
  // trust the cookie and let the request through. The dashboard layout and
  // route handlers run requireSession() which will catch a genuinely missing
  // session. We only forcibly redirect when verification *succeeded* and the
  // user is null (true logout) or no session cookie exists at all.
  if (!user && authCheckFailed) {
    const hasAuthCookie = request.cookies
      .getAll()
      .some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'));
    if (hasAuthCookie) {
      return supabaseResponse;
    }
  }

  if (!user && !isAuthPage) {
    if (isApiRoute && !isAuthApiRoute) {
      // Defense-in-depth: reject unauthenticated API requests at the middleware layer
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }
    if (!isApiRoute) {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
