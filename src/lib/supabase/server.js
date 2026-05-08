import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

export async function getSupabaseServerClient() {
  try {
    const cookieStore = await cookies();

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!url || !key) {
      throw new Error('Missing Supabase environment variables: NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY');
    }

    const client = createServerClient(url, key, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // setAll called from Server Component — safe to ignore.
            // Session refresh is handled by middleware.
          }
        },
      },
    });

    if (!client) {
      throw new Error('Failed to create Supabase server client');
    }

    return client;
  } catch (error) {
    console.error('Supabase server client initialization error:', error);
    throw error;
  }
}

/**
 * Server client with service role key — bypasses RLS.
 * Use only in trusted server-side contexts (API routes, scripts).
 */
export async function getSupabaseAdminClient() {
  try {
    const cookieStore = await cookies();

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      throw new Error('Missing Supabase environment variables: NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    }

    const client = createServerClient(url, key, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Safe to ignore in Server Components
          }
        },
      },
    });

    if (!client) {
      throw new Error('Failed to create Supabase admin client');
    }

    return client;
  } catch (error) {
    console.error('Supabase admin client initialization error:', error);
    throw error;
  }
}

/**
 * Auth check for API routes.
 * Uses getUser() which verifies the JWT with the Supabase Auth server.
 * Prefer requireSession() for hot paths — getUser() is a network round-trip
 * to Supabase Auth on every call.
 */
export async function requireAuth(supabase) {
  const { data: { user } } = await supabase.auth.getUser();
  return user ?? null;
}

/**
 * Lightweight auth check that reads the session from the request cookie
 * without re-validating against the Supabase Auth server.
 *
 * Safe to use in API routes and dashboard layouts because middleware
 * (`src/lib/supabase/middleware.js`) already runs `getUser()` on every
 * request — it refreshes the session and writes a fresh signed cookie
 * before the handler executes. By the time we reach this code, the
 * cookie's JWT signature is trusted.
 *
 * Trade-off: a session revoked between middleware refreshes (≤ JWT TTL)
 * would survive here. Acceptable for an internal admin tool.
 */
export async function requireSession(supabase) {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user ?? null;
}
