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

  // Refresh session — this is the critical call.
  // Do NOT remove: it keeps the auth session alive.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isAuthPage =
    request.nextUrl.pathname.startsWith('/login') ||
    request.nextUrl.pathname.startsWith('/auth');
  const isApiRoute = request.nextUrl.pathname.startsWith('/api');
  const isAuthApiRoute = request.nextUrl.pathname.startsWith('/api/auth');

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
