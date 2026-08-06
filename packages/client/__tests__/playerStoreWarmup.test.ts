import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { add, FakeWebTorrent } = vi.hoisted(() => {
  const add = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
    static lastInstance: FakeWebTorrent | null = null;
    constructor() { FakeWebTorrent.lastInstance = this; }
    destroy() { this.destroyed = true; }
    createServer() { return {}; }
    remove = vi.fn();
    add = add;
  }
  return { add, FakeWebTorrent };
});

vi.mock('webtorrent', () => ({ default: FakeWebTorrent }));

import { usePlayerStore } from '../src/stores/playerStore';

describe('warmupTorrent', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    usePlayerStore.getState().destroy();
    await usePlayerStore.getState().initClient();
  });

  afterEach(() => {
    usePlayerStore.getState().destroy();
    vi.useRealTimers();
  });

  it('adds the torrent and preloads the first 5% of each audio file', async () => {
    const select = vi.fn();
    const deselect = vi.fn();
    const addTracker = vi.fn();
    const files = [
      { name: '01 Song.mp3', length: 1000, offset: 0, index: 0, _startPiece: 0, _endPiece: 4 },
      { name: '02 Song.mp3', length: 1000, offset: 1000, index: 1, _startPiece: 1, _endPiece: 5 },
      { name: 'cover.jpg', length: 500, offset: 2000, index: 2, _startPiece: 2, _endPiece: 5 },
    ];
    const torrent = { infoHash: 'abc', pieceLength: 256, pieces: Array(6), files, select, deselect, addTracker };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => { FakeWebTorrent.lastInstance?.torrents.push(torrent); cb(torrent); return torrent; });

    usePlayerStore.getState().warmupTorrent({
      torrentHash: 'abc',
      magnetUri: 'magnet:?xt=urn:btih:abc',
      torrentFile: null,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
    expect(deselect).toHaveBeenCalledWith(0, 5);
    expect(select).toHaveBeenCalledWith(0, 0, 1); // first 5% of file 0 -> piece 0
    expect(select).toHaveBeenCalledWith(1, 4, 1); // first 5% of file 1 -> pieces 1..4
  });

  it('does not add a torrent that is already in the client', async () => {
    usePlayerStore.getState().warmupTorrent({ torrentHash: 'abc', magnetUri: 'magnet:?xt=urn:btih:abc', torrentFile: null });
    usePlayerStore.getState().warmupTorrent({ torrentHash: 'abc', magnetUri: 'magnet:?xt=urn:btih:abc', torrentFile: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
  });
});
