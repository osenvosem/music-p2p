import { create } from 'zustand';
import { authClient } from '@/lib/auth-client';

interface AuthUser {
  id: string;
  email: string;
  name: string;
  username?: string;
}

interface AuthState {
  user: AuthUser | null;
  isLoading: boolean;
  ensureSessionLoaded: () => Promise<void>;
  signIn: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, email?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isLoading: true,

  ensureSessionLoaded: async () => {
    if (!get().isLoading) return;
    try {
      const { data } = await authClient.getSession();
      set({ user: (data?.user as AuthUser | undefined) ?? null });
    } catch {
      set({ user: null });
    } finally {
      set({ isLoading: false });
    }
  },

  signIn: async (username, password) => {
    await authClient.signIn.username({ username, password });
    // Re-arm the load flag: if the guard already loaded a (null) session once,
    // ensureSessionLoaded() would otherwise return immediately without
    // re-fetching and the user would never appear in the store.
    set({ isLoading: true });
    await get().ensureSessionLoaded();
  },

  register: async (username, password, email) => {
    // The /sign-up/email type requires a `name`, which the server defaults to
    // the username (packages/server/src/auth.ts), so we send none.
    await authClient.signUp.email({
      username,
      // The email plugin rejects `@localhost` (no dotted domain); use a
      // placeholder that passes validation.
      email: email || `${username}@music-p2p.app`,
      password,
    } as Parameters<typeof authClient.signUp.email>[0]);
    set({ isLoading: true });
    await get().ensureSessionLoaded();
  },

  signOut: async () => {
    try { await authClient.signOut(); } catch { /* best-effort */ }
    set({ user: null });
  },
}));
