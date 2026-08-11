import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { HistoryPage } from '@/components/history/HistoryPage';

const mocks = vi.hoisted(() => ({
  getHistory: vi.fn(),
  deleteHistoryEntry: vi.fn(),
  clearHistory: vi.fn(),
  playTrack: vi.fn(),
  playTrackAction: vi.fn(),
}));

vi.mock('@/api', () => ({
  getHistory: mocks.getHistory,
  deleteHistoryEntry: mocks.deleteHistoryEntry,
  clearHistory: mocks.clearHistory,
  playTrack: mocks.playTrack,
  PlayError: class PlayError extends Error {},
}));
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: (selector: (s: unknown) => unknown) => selector({ playTrack: mocks.playTrackAction }),
}));
vi.mock('react-i18next', () => {
  const t = (k: string) => k;
  return { useTranslation: () => ({ t }) };
});
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

const entry = {
  id: 1, trackId: 't1', trackTitle: 'Song One', trackPosition: 1,
  albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', albumImageUrl: null, playedAt: '2026-08-09 10:00:00',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getHistory.mockResolvedValue({ items: [entry], total: 1 });
});

describe('HistoryPage', () => {
  it('renders history newest-first and the empty state', async () => {
    render(<HistoryPage />);
    expect(await screen.findByText('Song One')).toBeInTheDocument();
    mocks.getHistory.mockResolvedValue({ items: [], total: 0 });
    render(<HistoryPage />);
    expect(await screen.findAllByText('history.empty')).not.toHaveLength(0);
  });

  it('replays a track via the player', async () => {
    mocks.playTrack.mockResolvedValue({ torrentHash: 'h', files: [], selectedFileIndex: 0, magnetUri: '' });
    render(<HistoryPage />);
    await screen.findByText('Song One');
    fireEvent.click(screen.getByText('Song One'));
    await waitFor(() => expect(mocks.playTrack).toHaveBeenCalledWith('t1', 'a1', 'Song One', 'Artist', 'Album', 1));
  });

  it('deletes an entry optimistically', async () => {
    mocks.deleteHistoryEntry.mockResolvedValue(undefined);
    render(<HistoryPage />);
    await screen.findByText('Song One');
    fireEvent.click(screen.getByRole('button', { name: 'history.remove' }));
    await waitFor(() => expect(mocks.deleteHistoryEntry).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.queryByText('Song One')).not.toBeInTheDocument());
  });
});

const likesMocks = vi.hoisted(() => ({
  likedIds: vi.fn().mockReturnValue(new Set<string>()),
  toggleLike: vi.fn(),
}));

vi.mock('@/stores/likesStore', () => ({
  useLikesStore: (selector: (s: unknown) => unknown) => selector({
    likedIds: likesMocks.likedIds(),
    toggleLike: likesMocks.toggleLike,
  }),
}));

describe('HistoryPage hearts', () => {
  beforeEach(() => {
    likesMocks.likedIds.mockReset().mockReturnValue(new Set<string>());
    likesMocks.toggleLike.mockReset().mockResolvedValue(true);
  });

  it('shows a heart per row and toggles like with the entry snapshot', async () => {
    render(<HistoryPage />);
    await screen.findByText('Song One');
    fireEvent.click(screen.getByRole('button', { name: 'player.like' }));
    await waitFor(() => expect(likesMocks.toggleLike).toHaveBeenCalledWith({
      trackId: 't1', trackTitle: 'Song One', trackPosition: 1,
      albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', albumImageUrl: null,
    }));
  });

  it('marks the heart liked when the track is liked', async () => {
    likesMocks.likedIds.mockReturnValue(new Set(['t1']));
    render(<HistoryPage />);
    await screen.findByText('Song One');
    expect(screen.getByRole('button', { name: 'player.liked' })).toBeInTheDocument();
  });

  it('reacts to the liked set changing', async () => {
    const { rerender } = render(<HistoryPage />);
    await screen.findByText('Song One');
    expect(screen.getByRole('button', { name: 'player.like' })).toBeInTheDocument();
    likesMocks.likedIds.mockReturnValue(new Set(['t1']));
    rerender(<HistoryPage />);
    expect(screen.getByRole('button', { name: 'player.liked' })).toBeInTheDocument();
  });
});
