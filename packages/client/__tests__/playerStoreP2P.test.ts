import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

vi.mock('sonner', () => ({
  toast: { error: vi.fn() },
}));

const { add, remove, destroyClient, createServer, FakeWebTorrent } = vi.hoisted(() => {
  const add = vi.fn();
  const remove = vi.fn();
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

    remove = remove;
    add = add;
  }
  return { add, remove, destroyClient, createServer, FakeWebTorrent };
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

    await vi.advanceTimersByTimeAsync(20000);
    expect(FakeWebSocket.instances.length).toBe(1);

    FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: 'error', message: 'no peers' }) });
    await playPromise;

    expect(toast.error).toHaveBeenCalled();
    expect(usePlayerStore.getState().loading).toBe(false);
    expect(usePlayerStore.getState().torrentStats).toBeNull();
  });

  it('uses P2P when metadata resolves before the timeout and reports live swarm stats', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc',
      name: 'Album',
      files: [file],
      numPeers: 2,
      downloadSpeed: 512,
      uploadSpeed: 256,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [seederWire(), seederWire()],
    };
    add.mockImplementation((_magnet: string, _opts: unknown, cb: (t: unknown) => void) => {
      setTimeout(() => cb(torrent), 11000);
      return torrent;
    });

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(11000);
    await playPromise;

    expect(add).toHaveBeenCalledTimes(1);
    expect(file.streamTo).toHaveBeenCalled();
    expect(FakeWebSocket.instances.length).toBe(0);
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 2, numSeeders: 2, downloadSpeed: 512, uploadSpeed: 256 });
  });

  it('keeps the torrent alive and shows swarm stats when the server stream takes over after a metadata timeout', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc',
      ready: true,
      name: 'Album',
      files: [file],
      numPeers: 1,
      downloadSpeed: 1024,
      uploadSpeed: 0,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [seederWire()],
    };
    add.mockImplementation(() => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      /* metadata callback never fires -> store's timeout wins */
    });

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(20000);

    expect(FakeWebSocket.instances.length).toBe(1);
    expect(FakeWebTorrent.lastInstance?.torrents).toContain(torrent);
    expect(file.select).toHaveBeenCalled();
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 1, numSeeders: 1, downloadSpeed: 1024, uploadSpeed: 0 });

    FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: 'ready', name: 'track.mp3', size: 1000, progress: 0 }) });
    FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: 'end' }) });
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.lastInstance?.trigger('canplay');
    await playPromise;

    expect(usePlayerStore.getState().loading).toBe(false);
    expect(usePlayerStore.getState().torrentStats).not.toBeNull();
  });

  it('reuses an existing torrent when switching tracks within the same album', async () => {
    const file0 = { name: '01 track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const file1 = { name: '02 track.mp3', length: 1000, index: 1, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc',
      ready: true,
      name: 'Album',
      files: [file0, file1],
      numPeers: 2,
      downloadSpeed: 0,
      uploadSpeed: 0,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [],
    };
    add.mockImplementation((_magnet: string, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });

    const track2: Track = { ...track, id: 't2', title: 'Song 2', position: 2 };

    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track, track2]);
    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);

    await usePlayerStore.getState().playTrack(track2, 'Artist', 'Album', { ...torrentData, selectedFileIndex: 1 }, [track, track2]);
    await vi.advanceTimersByTimeAsync(0);

    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(file1.streamTo).toHaveBeenCalled();
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 2, numSeeders: 0, downloadSpeed: 0, uploadSpeed: 0 });
  });

  it('falls back to the server stream when the P2P audio element errors but keeps the torrent + swarm stats alive', async () => {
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
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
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

    // Server fallback succeeded: no error toast, loading cleared. The torrent is
    // kept alive so the widget keeps reporting live swarm stats.
    expect(toast.error).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().loading).toBe(false);
    expect(remove).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 0, numSeeders: 0, downloadSpeed: 0, uploadSpeed: 0 });
  });

  it('keeps the server stream alive while data keeps arriving (no fixed 120s cap)', async () => {
    add.mockImplementation(() => {
      /* metadata never resolves -> server stream fallback */
    });
    const { toast } = await import('sonner');

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(20000);
    const ws = FakeWebSocket.instances[0];
    ws.onmessage?.({ data: JSON.stringify({ type: 'ready', name: 'track.mp3', size: 1000, progress: 0 }) });

    // Feed binary chunks every 20s (within the idle window) for 160s total —
    // past the old fixed 120s cap. Traffic must keep resetting the watchdog.
    for (let i = 0; i < 8; i++) {
      (ws.onmessage as any)?.({ data: new ArrayBuffer(4096) });
      await vi.advanceTimersByTimeAsync(20000);
    }
    expect(toast.error).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().loading).toBe(true);

    ws.onmessage?.({ data: JSON.stringify({ type: 'end' }) });
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.lastInstance?.trigger('canplay');
    await playPromise;

    expect(usePlayerStore.getState().loading).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('times out the server stream when it goes silent for the idle window', async () => {
    add.mockImplementation(() => {
      /* metadata never resolves -> server stream fallback */
    });
    const { toast } = await import('sonner');

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(20000);
    const ws = FakeWebSocket.instances[0];
    ws.onmessage?.({ data: JSON.stringify({ type: 'ready', name: 'track.mp3', size: 1000, progress: 0 }) });

    // No data for longer than the idle window -> stream fails with a toast.
    await vi.advanceTimersByTimeAsync(31000);
    expect(toast.error).toHaveBeenCalled();
    await playPromise;
    expect(usePlayerStore.getState().loading).toBe(false);
  });

  it('waits through the server metadata bootstrap instead of timing out early', async () => {
    add.mockImplementation(() => {
      /* metadata never resolves -> server stream fallback */
    });
    const { toast } = await import('sonner');

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(20000);
    const ws = FakeWebSocket.instances[0];

    // The server needs up to ~60s to fetch torrent metadata (no peers yet) and
    // sends nothing in the meantime. The client must NOT kill the stream with
    // a short idle timeout while the server is still bootstrapping.
    await vi.advanceTimersByTimeAsync(60000);
    expect(toast.error).not.toHaveBeenCalled();

    ws.onmessage?.({ data: JSON.stringify({ type: 'ready', name: 'track.mp3', size: 1000, progress: 0 }) });
    ws.onmessage?.({ data: JSON.stringify({ type: 'end' }) });
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.lastInstance?.trigger('canplay');
    await playPromise;

    expect(usePlayerStore.getState().loading).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
