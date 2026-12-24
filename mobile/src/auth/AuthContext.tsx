import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { ApiError, api as defaultApi, type Api, type Employee } from '../api/client';
import { getGoogleIdToken, googleSignOut } from '../services/googleAuth';
import { clearSession, loadSession, saveSession } from './sessionStore';

type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut'; notice?: string }
  | { status: 'signedIn'; token: string; employee: Employee };

interface AuthContextValue {
  state: AuthState;
  signingIn: boolean;
  signInError: string | null;
  signIn: () => Promise<void>;
  signOut: (notice?: string) => Promise<void>;
  /** Call when any API request returns 401. */
  handleUnauthorized: () => Promise<void>;
  api: Api;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children, api = defaultApi }: { children: React.ReactNode; api?: Api }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  // Restore a previous session on launch.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = await loadSession();
      if (!stored) {
        if (!cancelled) setState({ status: 'signedOut' });
        return;
      }
      try {
        const { employee } = await api.me(stored.token);
        if (!cancelled) setState({ status: 'signedIn', token: stored.token, employee });
      } catch (e) {
        if (e instanceof ApiError && e.isUnauthorized) {
          await clearSession();
          if (!cancelled) setState({ status: 'signedOut', notice: 'Your session expired. Please sign in again.' });
        } else if (!cancelled) {
          // Offline: keep the session; requests will surface errors.
          setState({ status: 'signedIn', token: stored.token, employee: stored.employee });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const signIn = useCallback(async () => {
    setSigningIn(true);
    setSignInError(null);
    try {
      const idToken = await getGoogleIdToken();
      if (!idToken) return; // user cancelled
      const res = await api.loginWithGoogle(idToken);
      await saveSession({ token: res.session_token, expiresAt: res.expires_at, employee: res.employee });
      setState({ status: 'signedIn', token: res.session_token, employee: res.employee });
    } catch (e) {
      await googleSignOut();
      setSignInError(e instanceof Error ? e.message : 'Sign-in failed. Please try again.');
    } finally {
      setSigningIn(false);
    }
  }, [api]);

  const signOut = useCallback(async (notice?: string) => {
    await googleSignOut();
    await clearSession();
    setState({ status: 'signedOut', notice });
  }, []);

  const handleUnauthorized = useCallback(
    () => signOut('Your session expired. Please sign in again.'),
    [signOut],
  );

  const value = useMemo(
    () => ({ state, signingIn, signInError, signIn, signOut, handleUnauthorized, api }),
    [state, signingIn, signInError, signIn, signOut, handleUnauthorized, api],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
