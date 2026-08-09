import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const { playTrackApi, recordPlayEvent } = vi.hoisted(() => ({ playTrackApi: vi.fn(), recordPlayEvent: vi.fn() }));
vi.mock('@/api', () => ({ playTrack: (...a: unknown[]) => playTrackApi(...a), preloadAlbum: vi.fn(), recordPlayEvent }));

const { add, remove, destroyClient, FakeWebTorrent } = vi.hoisted(() => {
  const add = vi.fn();
  const remove = vi.fn();
  const destroyClient = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
    static lastInstance: FakeWebTorrent | null = null;
    constructor() { FakeWebTorrent.lastInstance = this; }
    destroy() { this.destroyed = true; destroyClient(); }
    createServer() { return {}; }
    remove = remove;
    add = add;
  }
  return { add, remove, destroyClient, FakeWebTorrent };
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
  constructor() { FakeAudio.lastInstance = this; }
  trigger(event: string) { this.listeners.get(event)?.(); }
}

Object.defineProperty(window, 'Audio', { value: FakeAudio, configurable: true });

import { usePlayerStore } from '../src/stores/playerStore';

const track1: Track = { id: 't1', title: 'Song One', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 1, duration: '3:00' } as Track;
const track2: Track = { id: 't2', title: 'Song Two', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 2, duration: '3:00' } as Track;

describe('playNext / playPrev reuse in-hand torrent data', () => {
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

  it('playNext does not call /play when reusing in-hand torrent data', async () => {
    const file1 = { name: '01 Song One.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const file2 = { name: '02 Song Two.mp3', length: 1000, index: 1, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc', ready: true, name: 'Album', files: [file1, file2],
      numPeers: 1, downloadSpeed: 0, uploadSpeed: 0,
      pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [],
    };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });

    const data = {
      torrentHash: 'abc',
      files: [{ path: 'x.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0,
      magnetUri: 'magnet:?xt=urn:btih:abc',
    };
    await usePlayerStore.getState().playTrack(track1, 'Artist', 'Album', data, [track1, track2], 'http://img/1.jpg');
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.lastInstance?.trigger('canplay');
    await vi.advanceTimersByTimeAsync(0);
    expect(file1.streamTo).toHaveBeenCalled();

    await usePlayerStore.getState().playNext();
    await vi.advanceTimersByTimeAsync(0);

    expect(playTrackApi).not.toHaveBeenCalled();
    expect(file2.streamTo).toHaveBeenCalled();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t2');
    expect(usePlayerStore.getState().albumImageUrl).toBe('http://img/1.jpg');
  });

  it('records a play event when a track starts', async () => {
    const file = { name: '01 Song One.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc', ready: true, name: 'Album', files: [file],
      numPeers: 1, downloadSpeed: 0, uploadSpeed: 0,
      pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [],
    };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });
    await usePlayerStore.getState().playTrack(track1, 'Artist', 'Album', {
      torrentHash: 'abc',
      files: [{ path: 'x.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0,
      magnetUri: 'magnet:?xt=urn:btih:abc',
    }, [track1, track2], 'http://img/1.jpg');
    expect(recordPlayEvent).toHaveBeenCalledWith(expect.objectContaining({ trackTitle: track1.title }));
  });
});
