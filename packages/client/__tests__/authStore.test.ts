import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useAuthStore } from '@/stores/authStore';
import { authClient } from '@/lib/auth-client';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('@/lib/auth-client', () => ({
  authClient: {
    getSession: mocks.getSession,
    signIn: { username: mocks.signIn },
    signUp: { email: mocks.signUp },
    signOut: mocks.signOut,
  },
}));

const sessionUser = { id: 'u1', username: 'demo', email: 'demo@example.com' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue({ data: { user: sessionUser } });
  useAuthStore.setState({ user: null, isLoading: true });
});

describe('authStore', () => {
  it('loads the session once and exposes the user', async () => {
    await useAuthStore.getState().ensureSessionLoaded();
    expect(useAuthStore.getState().user?.username).toBe('demo');
    expect(useAuthStore.getState().isLoading).toBe(false);
    await useAuthStore.getState().ensureSessionLoaded();
    expect(mocks.getSession).toHaveBeenCalledTimes(1);
  });

  it('signs in with username and refreshes the session', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: sessionUser }, error: null });
    await useAuthStore.getState().signIn('demo', 'demo');
    expect(mocks.signIn).toHaveBeenCalledWith({ username: 'demo', password: 'demo' });
    expect(useAuthStore.getState().user?.username).toBe('demo');
  });

  it('registers with an optional email and auto-signs-in', async () => {
    mocks.signUp.mockResolvedValue({ data: { user: sessionUser }, error: null });
    await useAuthStore.getState().register('newbie', 'secret123');
    // The fallback email must pass the server's validation (email plugin
    // requires a dotted domain — `@localhost` is rejected with 400).
    expect(mocks.signUp.mock.calls[0]?.[0]).toMatchObject({ username: 'newbie', password: 'secret123' });
    const email = mocks.signUp.mock.calls[0]?.[0].email;
    expect(email).toMatch(/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i);
    expect(email).not.toBe('newbie@localhost');
    expect(useAuthStore.getState().user?.username).toBe('demo');
  });

  it('throws on sign-in failure so the page can show an error', async () => {
    mocks.signIn.mockResolvedValue({ data: null, error: { message: 'Invalid username or password', code: 'INVALID_USERNAME_OR_PASSWORD', status: 401, statusText: 'Unauthorized' } });
    await expect(useAuthStore.getState().signIn('demo', 'wrong')).rejects.toThrow('Invalid username or password');
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('throws on register failure instead of silently redirecting', async () => {
    mocks.signUp.mockResolvedValue({ data: null, error: { message: 'Username is already taken. Please try another.', code: 'USERNAME_IS_ALREADY_TAKEN', status: 400, statusText: 'Bad Request' } });
    await expect(useAuthStore.getState().register('taken', 'secret123')).rejects.toThrow('Username is already taken');
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('signs out and clears the user', async () => {
    await useAuthStore.getState().ensureSessionLoaded();
    mocks.signOut.mockResolvedValue(undefined);
    await useAuthStore.getState().signOut();
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user).toBeNull();
  });
});
