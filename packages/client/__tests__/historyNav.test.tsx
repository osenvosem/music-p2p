import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useHistoryNav } from '../src/components/layout/Header';

type Subscriber = (args: {
  location: { state: { __TSR_index: number } };
  action: { type: string };
}) => void;

interface FakeHistory {
  location: { state: { __TSR_index: number } };
  length: number;
  subscribe: (cb: Subscriber) => () => void;
  push: () => void;
  back: () => void;
  forward: () => void;
}

let fake: FakeHistory;

function createFakeHistory(initialIndex = 0, nativeLength = 2): FakeHistory {
  let index = initialIndex;
  const location = { state: { __TSR_index: index } };
  const subscribers = new Set<Subscriber>();
  const notify = (action: { type: string }) => {
    location.state.__TSR_index = index;
    for (const cb of subscribers) cb({ location, action });
  };
  return {
    get location() {
      return location;
    },
    length: nativeLength,
    subscribe(cb: Subscriber) {
      subscribers.add(cb);
      return () => {
        subscribers.delete(cb);
      };
    },
    push() {
      index += 1;
      notify({ type: 'PUSH' });
    },
    back() {
      index -= 1;
      notify({ type: 'BACK' });
    },
    forward() {
      index += 1;
      notify({ type: 'FORWARD' });
    },
  };
}

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: fake }),
}));

vi.mock('@/stores/searchStore', () => ({
  useSearchStore: () => ({ clearSearch: vi.fn() }),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({ user: null, signOut: vi.fn() }),
}));

beforeEach(() => {
  fake = createFakeHistory(0, 2);
});

describe('useHistoryNav', () => {
  it('does not enable forward on initial load even when native history.length > 1', () => {
    const { result } = renderHook(() => useHistoryNav());
    expect(result.current.canBack).toBe(false);
    expect(result.current.canForward).toBe(false);
  });

  it('enables back and keeps forward disabled after a push', () => {
    const { result } = renderHook(() => useHistoryNav());
    act(() => fake.push());
    expect(result.current.canBack).toBe(true);
    expect(result.current.canForward).toBe(false);
  });

  it('enables forward after going back through app entries', () => {
    const { result } = renderHook(() => useHistoryNav());
    act(() => fake.push());
    act(() => fake.push());
    act(() => fake.back());
    expect(result.current.canBack).toBe(true);
    expect(result.current.canForward).toBe(true);
  });

  it('disables forward again after pushing from mid-stack (truncates forward history)', () => {
    const { result } = renderHook(() => useHistoryNav());
    act(() => fake.push());
    act(() => fake.push());
    act(() => fake.back());
    act(() => fake.push());
    expect(result.current.canForward).toBe(false);
  });
});
