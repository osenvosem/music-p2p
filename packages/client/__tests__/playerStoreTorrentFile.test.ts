import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const recordPlayEvent = vi.hoisted(() => vi.fn());
vi.mock('@/api', () => ({ playTrack: vi.fn(), preloadAlbum: vi.fn(), recordPlayEvent }));

const { add, destroyClient, FakeWebTorrent } = vi.hoisted(() => {
  const add = vi.fn();
  const destroyClient = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
    static lastInstance: FakeWebTorrent | null = null;
    constructor() { FakeWebTorrent.lastInstance = this; }
    destroy() { this.destroyed = true; destroyClient(); }
    createServer() { return {}; }
    remove = vi.fn();
    add = add;
  }
  return { add, destroyClient, FakeWebTorrent };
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
(window as any).RTCPeerConnection = class RTCPeerConnection {};

import { usePlayerStore } from '../src/stores/playerStore';

const track: Track = { id: 't1', title: 'Song', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 1, duration: '3:00' };

describe('playTrack with a cached .torrent file', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    usePlayerStore.getState().destroy();
    await usePlayerStore.getState().initClient();
  });

  afterEach(() => { usePlayerStore.getState().destroy(); });

  it('adds the torrent buffer for instant metadata instead of the magnet', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const addTracker = vi.fn();
    const torrent = { infoHash: 'abc', files: [file], addTracker };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => { cb(torrent); return torrent; });

    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', {
      torrentHash: 'abc',
      files: [{ path: 'track.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0,
      magnetUri: 'magnet:?xt=urn:btih:abc',
      torrentFile: 'ZEluZm9EAAAAAAA=',
    }, [track]);

    expect(add).toHaveBeenCalledTimes(1);
    const source = add.mock.calls[0][0];
    expect(Buffer.isBuffer(source) || source instanceof Uint8Array).toBe(true);
    expect(Buffer.from(source as ArrayBuffer).length).toBeGreaterThan(0);
    expect(file.streamTo).toHaveBeenCalled();
    expect(addTracker).toHaveBeenCalledWith('wss://tracker.openwebtorrent.com');
    expect(addTracker).toHaveBeenCalledWith('wss://tracker.webtorrent.dev');
  });

  it('falls back to the magnet when no torrent file is provided', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    add.mockImplementation((source: unknown, _opts: unknown, cb: (t: unknown) => void) => { cb({ infoHash: 'abc', files: [file] }); return {}; });

    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', {
      torrentHash: 'abc', files: [{ path: 'track.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0, magnetUri: 'magnet:?xt=urn:btih:abc',
    }, [track]);

    const source = String(add.mock.calls[0][0]);
    expect(source).toContain('urn:btih:abc');
  });

  it('records a play event when a track starts', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => { cb({ infoHash: 'abc', files: [file] }); return {}; });
    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', {
      torrentHash: 'abc',
      files: [{ path: 'track.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0,
      magnetUri: 'magnet:?xt=urn:btih:abc',
    }, [track], 'img.png');
    expect(recordPlayEvent).toHaveBeenCalledWith(expect.objectContaining({ trackTitle: track.title }));
  });
});
