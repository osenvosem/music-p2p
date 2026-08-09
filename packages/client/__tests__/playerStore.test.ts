import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

const recordPlayEvent = vi.hoisted(() => vi.fn());
vi.mock('@/api', () => ({ playTrack: vi.fn(), preloadAlbum: vi.fn(), recordPlayEvent }));

const { createServer, destroyClient, FakeWebTorrent } = vi.hoisted(() => {  const createServer = vi.fn();
  const destroyClient = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: unknown[] = [];

    static lastInstance: FakeWebTorrent | null = null;

    constructor() {
      FakeWebTorrent.lastInstance = this;
    }

    destroy() {
      this.destroyed = true;
      destroyClient();
    }

    createServer(opts: unknown) {
      createServer(opts);
      if (this.destroyed) throw new Error('torrent is destroyed');
      return {};
    }

    remove() {}
  }
  return { createServer, destroyClient, FakeWebTorrent };
});

vi.mock('webtorrent', () => ({ default: FakeWebTorrent }));

let resolveRegister: (value: unknown) => void;
const controller = { active: { state: 'activated' } };
const swMock = {
  register: vi.fn(() => new Promise((res) => { resolveRegister = res; })),
  ready: Promise.resolve(),
};

Object.defineProperty(globalThis, 'navigator', {
  value: { serviceWorker: swMock },
  configurable: true,
});

import { usePlayerStore } from '../src/stores/playerStore';

describe('initClient service worker race', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeWebTorrent.lastInstance = null;
    usePlayerStore.getState().destroy();
  });

  afterEach(() => {
    usePlayerStore.getState().destroy();
  });

  it('should not create a server on a client destroyed while awaiting service worker registration', async () => {
    const initPromise = usePlayerStore.getState().initClient();
    const createdClient = FakeWebTorrent.lastInstance;

    usePlayerStore.getState().destroy();
    resolveRegister(controller);
    await initPromise;

    expect(createdClient?.destroyed).toBe(true);
    expect(createServer).not.toHaveBeenCalled();
  });

  it('should create a server when the client survives service worker registration', async () => {
    const initPromise = usePlayerStore.getState().initClient();
    const createdClient = FakeWebTorrent.lastInstance;

    resolveRegister(controller);
    await initPromise;

    expect(createdClient?.destroyed).toBe(false);
    expect(createServer).toHaveBeenCalledTimes(1);
    expect(createServer).toHaveBeenCalledWith({ controller });
  });

  it('records a play event when a track starts', async () => {
    const track: Track = { id: 't1', title: 'Song', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 1, duration: '3:00' };
    const torrentData = {
      torrentHash: 'abc',
      files: [],
      selectedFileIndex: 0,
      magnetUri: 'magnet:?xt=urn:btih:abc',
    };
    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track], 'img.png');
    expect(recordPlayEvent).toHaveBeenCalledWith(expect.objectContaining({ trackTitle: track.title }));
  });
});
