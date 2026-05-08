'use client';

import { createContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseBrowserClient } from '../lib/supabase/client';

export const AuthContext = createContext({
  user: null,
  session: null,
  loading: true,
  signOut: () => Promise.resolve(),
});

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const supabase = typeof window !== 'undefined' ? getSupabaseBrowserClient() : null;

  useEffect(() => {
    if (!supabase) return;

    let mounted = true;

    // getSession() reads from local storage / cookie — no network round-trip.
    // Middleware already validated the JWT for the request that delivered this
    // page, so we trust the cached session here. The previous implementation
    // called getUser() which hit Supabase Auth and blocked the entire React
    // tree on a network round-trip every navigation.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!mounted) return;
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) {
        setSession(session);
        setUser(session?.user ?? null);
        setLoading(false);
      }

      if (_event === 'SIGNED_OUT') {
        router.push('/login');
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabase, router]);

  const signOut = async () => {
    if (!supabase) return;
    setUser(null);
    setSession(null);
    setLoading(true);
    await supabase.auth.signOut();
  };

  const value = {
    user,
    session,
    loading,
    signOut,
  };

  // Render children immediately — middleware + dashboard layout already
  // gate unauthenticated users away. Consumers (Header, Sidebar) read
  // user?.email and tolerate `null` during the brief getSession resolution.
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
