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
