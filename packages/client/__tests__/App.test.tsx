import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Header } from '../src/components/layout/Header';

const mockClearSearch = vi.fn();

vi.mock('../src/stores/searchStore', () => ({
  useSearchStore: () => ({
    clearSearch: mockClearSearch,
  }),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({
    user: { username: 'demo' },
    signOut: vi.fn(),
  }),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, onClick }) => (
    <a href={to} onClick={(e) => { e.preventDefault(); onClick?.(); }}>
      {children}
    </a>
  ),
  useNavigate: () => () => {},
  useRouter: () => ({
    history: {
      location: { state: { __TSR_index: 0 } },
      length: 1,
      subscribe: () => () => {},
      back: vi.fn(),
      forward: vi.fn(),
    },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Header', () => {
  it('should render the app title', () => {
    render(<Header />);
    expect(screen.getByText('Music P2P')).toBeTruthy();
  });

  it('should call clearSearch when logo is clicked', () => {
    render(<Header />);
    screen.getByText('Music P2P').click();
    expect(mockClearSearch).toHaveBeenCalled();
  });
});
