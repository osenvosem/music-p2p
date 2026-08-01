import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

vi.mock('sonner', () => ({
  toast: { error: vi.fn() },
}));

const { add, destroyClient, createServer, FakeWebTorrent } = vi.hoisted(() => {
  const add = vi.fn();
  const destroyClient = vi.fn();
  const createServer = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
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
    add = add;
  }
  return { add, destroyClient, createServer, FakeWebTorrent };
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

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  binaryType = '';
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }

  send() {}
  close() {}
}

Object.defineProperty(window, 'Audio', { value: FakeAudio, configurable: true });
Object.defineProperty(globalThis, 'WebSocket', { value: FakeWebSocket, configurable: true });

import { usePlayerStore } from '../src/stores/playerStore';

const track: Track = {
  id: 't1',
  title: 'Song',
  albumId: 'a1',
  albumTitle: 'Album',
  artistName: 'Artist',
  position: 1,
  duration: '3:00',
};

const torrentData = {
  torrentHash: 'abc',
  files: [{ path: 'track.mp3', size: 1000, index: 0 }],
  selectedFileIndex: 0,
  magnetUri: 'magnet:?xt=urn:btih:abc&tr=wss%3A%2F%2Ftracker.openwebtorrent.com',
};

function seederWire() {
  return { peerPieces: { buffer: { length: 1 }, setAll: vi.fn(), get: () => true } };
}
function leecherWire() {
  return { peerPieces: { buffer: { length: 1 }, setAll: vi.fn(), get: (i: number) => i !== 0 } };
}

describe('P2P playback + torrent stats', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    FakeWebSocket.instances = [];
    (window as any).RTCPeerConnection = class RTCPeerConnection {};
    usePlayerStore.getState().destroy();
    await usePlayerStore.getState().initClient();
  });

  afterEach(() => {
    usePlayerStore.getState().destroy();
    vi.useRealTimers();
  });

  it('adds the magnet to the client, streams via streamTo, and reports swarm stats', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc',
      name: 'Album',
      files: [file],
      numPeers: 3,
      downloadSpeed: 2048,
      uploadSpeed: 1024,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [seederWire(), leecherWire()],
    };
    add.mockImplementation((magnet: string, _opts: unknown, cb: (t: unknown) => void) => {
      cb(torrent);
      return torrent;
    });

    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);

    expect(add).toHaveBeenCalledTimes(1);
    const magnet = String(add.mock.calls[0][0]);
    expect(magnet).toContain('urn:btih:abc');
    expect(file.select).toHaveBeenCalled();
    expect(file.streamTo).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(usePlayerStore.getState().torrentStats).toEqual({
      numPeers: 3,
      numSeeders: 1,
      downloadSpeed: 2048,
      uploadSpeed: 1024,
    });

    usePlayerStore.getState().stop();
    expect(usePlayerStore.getState().torrentStats).toBeNull();
  });

  it('falls back to the server stream when P2P metadata times out', async () => {
    add.mockImplementation(() => {
      /* never resolves metadata */
    });
    const { toast } = await import('sonner');

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);

    await vi.advanceTimersByTimeAsync(10000);
    expect(FakeWebSocket.instances.length).toBe(1);

    FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: 'error', message: 'no peers' }) });
    await playPromise;

    expect(toast.error).toHaveBeenCalled();
    expect(usePlayerStore.getState().loading).toBe(false);
    expect(usePlayerStore.getState().torrentStats).toBeNull();
  });

  it('falls back to the server stream when the P2P audio element errors', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc',
      name: 'Album',
      files: [file],
      numPeers: 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [],
    };
    add.mockImplementation((magnet: string, _opts: unknown, cb: (t: unknown) => void) => {
      cb(torrent);
      return torrent;
    });
    const { toast } = await import('sonner');

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(0);

    expect(file.streamTo).toHaveBeenCalled();
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 0, numSeeders: 0, downloadSpeed: 0, uploadSpeed: 0 });

    // SW-served streamURL 404s because the swarm has no peers -> audio 'error' fires.
    FakeAudio.lastInstance?.trigger('error');

    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances.length).toBe(1);
    FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: 'ready', name: 'track.mp3', size: 1000, progress: 0 }) });
    FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: 'end' }) });
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.lastInstance?.trigger('canplay');
    await playPromise;

    // Server fallback succeeded: no error toast, loading cleared.
    expect(toast.error).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().loading).toBe(false);
    expect(usePlayerStore.getState().torrentStats).toBeNull();
  });
});
