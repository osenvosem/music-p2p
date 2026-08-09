import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isRedirect } from '@tanstack/react-router';
import { requireAuthBeforeLoad, guestOnlyBeforeLoad } from '@/lib/routeGuards';

const authState = vi.hoisted(() => ({
  user: null as { id: string; username: string } | null,
  ensureSessionLoaded: vi.fn(),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: { getState: () => authState },
}));

beforeEach(() => {
  vi.clearAllMocks();
  authState.user = null;
  authState.ensureSessionLoaded.mockResolvedValue(undefined);
});

describe('routeGuards', () => {
  it('requireAuthBeforeLoad redirects an unauthenticated user to /login', async () => {
    const result = await requireAuthBeforeLoad();
    expect(authState.ensureSessionLoaded).toHaveBeenCalled();
    expect(isRedirect(result)).toBe(true);
    expect((result as { options: { to?: string } }).options.to).toBe('/login');
  });

  it('requireAuthBeforeLoad allows an authenticated user through', async () => {
    authState.user = { id: 'u1', username: 'demo' };
    const result = await requireAuthBeforeLoad();
    expect(authState.ensureSessionLoaded).toHaveBeenCalled();
    expect(result).toBeUndefined();
  });

  it('guestOnlyBeforeLoad redirects an authenticated user to /', async () => {
    authState.user = { id: 'u1', username: 'demo' };
    const result = await guestOnlyBeforeLoad();
    expect(isRedirect(result)).toBe(true);
    expect((result as { options: { to?: string } }).options.to).toBe('/');
  });

  it('guestOnlyBeforeLoad allows an unauthenticated user through', async () => {
    const result = await guestOnlyBeforeLoad();
    expect(isRedirect(result)).toBe(false);
    expect(result).toBeUndefined();
  });
});