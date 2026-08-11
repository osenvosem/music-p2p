import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AlbumPage } from '../src/components/album/AlbumPage';

const { playTrackApi, preloadAlbum, getAlbum } = vi.hoisted(() => ({
  playTrackApi: vi.fn(),
  preloadAlbum: vi.fn(),
  getAlbum: vi.fn(),
}));

vi.mock('@/api', () => ({
  playTrack: (...a: unknown[]) => playTrackApi(...a),
  preloadAlbum: (...a: unknown[]) => preloadAlbum(...a),
  getAlbum: (...a: unknown[]) => getAlbum(...a),
  PlayError: class PlayError extends Error { constructor(m: string, public status: number) { super(m); } },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: any) => <a href={to}>{children}</a>,
}));

vi.mock('@/router', () => ({ albumRoute: { useParams: () => ({ id: 'a1' }) } }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const storeState = {
  currentTrack: null,
  isPlaying: false,
  loading: false,
  warmupTorrent: vi.fn(),
  togglePause: vi.fn(),
  playTrack: vi.fn().mockResolvedValue(undefined),
};
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: (sel?: any) => (sel ? sel(storeState) : storeState),
}));

const album = {
  id: 'a1',
  title: 'Album',
  artist: 'Artist',
  artistId: 'ar1',
  tracklist: [
    { id: 't1', title: 'Song One', position: 1 },
    { id: 't2', title: 'Song Two', position: 2 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  getAlbum.mockResolvedValue(album);
});

describe('AlbumPage handlePlay', () => {
  it('plays immediately without waiting for the album preload', async () => {
    preloadAlbum.mockReturnValue(new Promise(() => {})); // never resolves
    playTrackApi.mockResolvedValue({
      torrentHash: 'abc', files: [{ path: 'x.mp3', size: 1, index: 0 }],
      selectedFileIndex: 0, magnetUri: 'magnet:?xt=urn:btih:abc',
    });

    render(<AlbumPage />);
    const rowButton = await screen.findByRole('button', { name: /Song One/ });
    fireEvent.click(rowButton);

    await waitFor(() => expect(playTrackApi).toHaveBeenCalledWith('t1', 'a1', 'Song One', 'Artist', 'Album', 1));
    expect(storeState.playTrack).toHaveBeenCalled();
  });
});
