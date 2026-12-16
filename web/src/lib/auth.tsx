import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { pb } from './pb';

export interface Me {
  id: string;
  name: string;
  username: string;
  email: string;
  emp_code: string;
  department: string;
  role: 'user' | 'hod' | 'admin';
  manpower_access: boolean;
  must_change_password: boolean;
  details_confirmed: boolean;
  welcome_seen: boolean;
}

interface AuthValue {
  user: Me | null;
  loading: boolean;
  signIn(username: string, password: string): Promise<void>;
  signOut(): void;
  refresh(): Promise<Me | null>;
  /** The password used to sign in (kept in memory only), to check "different from the temporary one". */
  signInPassword(): string;
}

const Ctx = createContext<AuthValue | null>(null);

/** 1, 2 or 3 while first sign-in is unfinished, else null. */
export function welcomeStep(u: Me): 1 | 2 | 3 | null {
  if (u.must_change_password) return 1;
  if (!u.details_confirmed) return 2;
  if (!u.welcome_seen) return 3;
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(pb.authStore.isValid);
  const typed = useRef('');

  const refresh = useCallback(async () => {
    if (!pb.authStore.isValid) {
      setUser(null);
      return null;
    }
    try {
      const { user: me } = await api.get<{ user: Me }>('/api/tt/me');
      setUser(me);
      return me;
    } catch {
      pb.authStore.clear();
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    if (pb.authStore.isValid) refresh().finally(() => setLoading(false));
  }, [refresh]);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      loading,
      async signIn(username, password) {
        await pb.collection('users').authWithPassword(username.trim(), password);
        typed.current = password;
        await refresh();
      },
      signOut() {
        pb.authStore.clear();
        typed.current = '';
        setUser(null);
      },
      refresh,
      signInPassword: () => typed.current,
    }),
    [user, loading, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
