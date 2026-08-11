import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Player } from '@/components/player/Player';
import { TooltipProvider } from '@/components/ui/tooltip';

const mocks = vi.hoisted(() => ({
  user: { id: 'u1', email: 'a@b.c', name: 'a' },
  likedIds: vi.fn(),
  toggleLike: vi.fn(),
  playerState: { currentTrack: { id: 't1', title: 'One', position: 1, type_: 'track' as const }, artistName: 'Artist', albumTitle: 'Album', albumImageUrl: null },
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ user: mocks.user }),
}));
vi.mock('@/stores/likesStore', () => ({
  useLikesStore: (selector: (s: unknown) => unknown) => selector({ likedIds: mocks.likedIds(), toggleLike: mocks.toggleLike }),
}));
// Player.tsx calls usePlayerStore() with NO selector, so the mock must return
// the whole state object regardless of arguments.
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: () => ({
    ...mocks.playerState,
    isPlaying: false, progress: 0, duration: 100, buffered: 0, shuffle: false, repeat: 'off', torrentStats: null,
    togglePause: vi.fn(), playNext: vi.fn(), playPrev: vi.fn(), toggleShuffle: vi.fn(), toggleRepeat: vi.fn(), seek: vi.fn(),
  }),
}));
vi.mock('react-i18next', () => {
  const t = (k: string) => k;
  return { useTranslation: () => ({ t }) };
});
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.likedIds.mockReset().mockReturnValue(new Set());
  mocks.toggleLike.mockResolvedValue(true);
});

describe('Player like button', () => {
  it('renders a heart when signed in and toggles like on click', async () => {
    render(<TooltipProvider><Player /></TooltipProvider>);
    const heart = screen.getByRole('button', { name: 'player.like' });
    expect(heart).toBeInTheDocument();
    fireEvent.click(heart);
    await waitFor(() => expect(mocks.toggleLike).toHaveBeenCalledWith({
      trackId: 't1', trackTitle: 'One', trackPosition: 1,
      albumId: null, albumTitle: 'Album', artistName: 'Artist', albumImageUrl: null,
    }));
  });

  it('labels the heart "liked" when the current track is liked', () => {
    mocks.likedIds.mockReturnValue(new Set(['t1']));
    render(<TooltipProvider><Player /></TooltipProvider>);
    expect(screen.getByRole('button', { name: 'player.liked' })).toBeInTheDocument();
  });
});
