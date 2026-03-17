'use client';

import { createContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { getSupabaseBrowserClient } from '../lib/supabase/client';
import { Spinner } from '../components/ui';
import paksitLogo from '../assets/paksit-logo.jpg';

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

    async function initAuth() {
      const { data: { user }, error } = await supabase.auth.getUser();
      if (mounted) {
        if (error && error.name !== 'AuthSessionMissingError') {
          console.error('Error getting user:', error);
        }
        setUser(user ?? null);
        setLoading(false);
      }
    }

    initAuth();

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

  return (
    <AuthContext.Provider value={value}>
      {loading ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            height: '100vh',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '1.25rem',
            backgroundColor: 'var(--color-bg)',
          }}
        >
          <Image
            src={paksitLogo}
            alt="PaksitPhotos"
            width={48}
            height={48}
            style={{ borderRadius: 'var(--radius-md)', opacity: 0.9 }}
            priority
          />
          <Spinner size="md" />
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}
