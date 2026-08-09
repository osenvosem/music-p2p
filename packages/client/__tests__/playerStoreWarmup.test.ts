import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

const recordPlayEvent = vi.hoisted(() => vi.fn());
vi.mock('@/api', () => ({ playTrack: vi.fn(), preloadAlbum: vi.fn(), recordPlayEvent }));

const { add, remove, FakeWebTorrent } = vi.hoisted(() => {
  const add = vi.fn();
  const remove = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
    static lastInstance: FakeWebTorrent | null = null;
    constructor() { FakeWebTorrent.lastInstance = this; }
    destroy() { this.destroyed = true; }
    createServer() { return {}; }
    remove = remove;
    add = add;
  }
  return { add, remove, FakeWebTorrent };
});

vi.mock('webtorrent', () => ({ default: FakeWebTorrent }));

class FakeAudio {
  static lastInstance: FakeAudio | null = null;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  load = vi.fn();
  listeners = new Map<string, () => void>();
  addEventListener = vi.fn((event: string, cb: () => void) => this.listeners.set(event, cb));
  removeEventListener = vi.fn();
  currentTime = 0;
  duration = 0;
  volume = 1;
  src = '';
  buffered = { length: 0, end: () => 0 };

  constructor() {
    FakeAudio.lastInstance = this;
  }

  trigger(event: string) {
    this.listeners.get(event)?.();
  }
}

Object.defineProperty(window, 'Audio', { value: FakeAudio, configurable: true });

import { usePlayerStore } from '../src/stores/playerStore';

describe('warmupTorrent', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    (window as any).RTCPeerConnection = class RTCPeerConnection {};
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

  it('adds wss trackers to a warmed magnet torrent (no torrentFile)', async () => {
    const addTracker = vi.fn();
    const torrent = {
      infoHash: 'abc',
      pieceLength: 256,
      pieces: Array(6),
      files: [],
      select: vi.fn(),
      deselect: vi.fn(),
      addTracker,
    };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });

    usePlayerStore.getState().warmupTorrent({ torrentHash: 'abc', magnetUri: 'magnet:?xt=urn:btih:abc', torrentFile: null });
    await vi.advanceTimersByTimeAsync(0);

    expect(addTracker).toHaveBeenCalledWith(expect.stringMatching(/^wss:\/\//));
  });

  it('does not add a torrent that is already in the client', async () => {
    usePlayerStore.getState().warmupTorrent({ torrentHash: 'abc', magnetUri: 'magnet:?xt=urn:btih:abc', torrentFile: null });
    usePlayerStore.getState().warmupTorrent({ torrentHash: 'abc', magnetUri: 'magnet:?xt=urn:btih:abc', torrentFile: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('falls back to the magnet URI when torrentFile is corrupt instead of throwing', async () => {
    const torrent = {
      infoHash: 'corrupt',
      pieceLength: 256,
      pieces: Array(6),
      files: [],
      select: vi.fn(),
      deselect: vi.fn(),
      addTracker: vi.fn(),
    };
    add.mockImplementation((source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      expect(typeof source).toBe('string');
      expect(source).toBe('magnet:?xt=urn:btih:corrupt');
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });

    expect(() => {
      usePlayerStore.getState().warmupTorrent({
        torrentHash: 'corrupt',
        magnetUri: 'magnet:?xt=urn:btih:corrupt',
        torrentFile: '100,56,58,97,110,110,111,117,110,99,101,51,50,58,119,115,115',
      });
    }).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('drops the previously warmed torrent when warming a different album', async () => {
    const mk = (hash: string) => ({
      infoHash: hash, pieceLength: 256, pieces: Array(6), files: [],
      select: vi.fn(), deselect: vi.fn(), addTracker: vi.fn(),
    });
    const tA = mk('aaa');
    const tB = mk('bbb');
    let count = 0;
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      const t = count++ === 0 ? tA : tB;
      FakeWebTorrent.lastInstance?.torrents.push(t);
      cb(t);
      return t;
    });

    usePlayerStore.getState().warmupTorrent({ torrentHash: 'aaa', magnetUri: 'magnet:?xt=urn:btih:aaa', torrentFile: null });
    usePlayerStore.getState().warmupTorrent({ torrentHash: 'bbb', magnetUri: 'magnet:?xt=urn:btih:bbb', torrentFile: null });
    await vi.advanceTimersByTimeAsync(0);

    expect(remove).toHaveBeenCalledWith(tA, { destroy: true });
  });

  it('keeps the playing torrent when warming a different album', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const tA = { infoHash: 'aaa', files: [file], numPeers: 0, downloadSpeed: 0, uploadSpeed: 0, pieces: Array(4), bitfield: { buffer: { length: 1 } }, wires: [] };
    const tB = { infoHash: 'bbb', pieceLength: 256, pieces: Array(6), files: [], select: vi.fn(), deselect: vi.fn(), addTracker: vi.fn() };
    let count = 0;
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      const t = count++ === 0 ? tA : tB;
      FakeWebTorrent.lastInstance?.torrents.push(t);
      cb(t);
      return t;
    });

    const track: Track = { id: 't1', title: 'Song', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 1 };
    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', { torrentHash: 'aaa', files: [{ path: 'track.mp3', size: 1000, index: 0 }], selectedFileIndex: 0, magnetUri: 'magnet:?xt=urn:btih:aaa' }, [track]);
    await vi.advanceTimersByTimeAsync(0);

    usePlayerStore.getState().warmupTorrent({ torrentHash: 'bbb', magnetUri: 'magnet:?xt=urn:btih:bbb', torrentFile: null });
    await vi.advanceTimersByTimeAsync(0);

    expect(remove).not.toHaveBeenCalledWith(tA, { destroy: true });
  });
});
