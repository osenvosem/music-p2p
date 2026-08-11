import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import App from '../src/App';

const mocks = vi.hoisted(() => ({
  initClient: vi.fn(),
  destroy: vi.fn(),
  ensureLoaded: vi.fn().mockResolvedValue(undefined),
  reset: vi.fn(),
  user: { id: 'u1', email: 'a@b.c', name: 'a' },
}));

vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: () => ({ initClient: mocks.initClient, destroy: mocks.destroy }),
}));
vi.mock('@/lib/useTheme', () => ({ useThemeEffect: vi.fn() }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ user: mocks.user }),
}));
vi.mock('@/stores/likesStore', () => ({
  useLikesStore: (selector: (s: unknown) => unknown) => selector({
    ensureLoaded: mocks.ensureLoaded,
    reset: mocks.reset,
  }),
}));
vi.mock('@/router', () => ({ router: {} }));
vi.mock('@tanstack/react-router', () => ({
  RouterProvider: () => <div>router</div>,
}));

beforeEach(() => { vi.clearAllMocks(); });

describe('App likes loading', () => {
  it('loads likes for the signed-in user', () => {
    render(<App />);
    expect(mocks.ensureLoaded).toHaveBeenCalledWith('u1');
  });

  it('resets likes when signed out', () => {
    mocks.user = null;
    render(<App />);
    expect(mocks.reset).toHaveBeenCalled();
  });
});
