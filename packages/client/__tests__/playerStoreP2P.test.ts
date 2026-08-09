import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

vi.mock('sonner', () => ({
  toast: { error: vi.fn() },
}));

const recordPlayEvent = vi.hoisted(() => vi.fn());
vi.mock('@/api', () => ({ playTrack: vi.fn(), preloadAlbum: vi.fn(), recordPlayEvent }));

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

Object.defineProperty(window, 'Audio', { value: FakeAudio, configurable: true });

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

  it('falls back to the HTTP stream when P2P metadata times out', async () => {
    add.mockImplementation(() => { /* never resolves metadata */ });
    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);

    await vi.advanceTimersByTimeAsync(20000);
    expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
    FakeAudio.lastInstance?.trigger('canplay');
    await playPromise;
    expect(usePlayerStore.getState().loading).toBe(false);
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
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 2, numSeeders: 2, downloadSpeed: 512, uploadSpeed: 256 });
  });

  it('keeps the torrent alive and shows swarm stats when the server stream takes over after a metadata timeout', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = { infoHash: 'abc', ready: true, name: 'Album', files: [file], numPeers: 1, downloadSpeed: 1024, uploadSpeed: 0, pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [seederWire()] };
    add.mockImplementation(() => { FakeWebTorrent.lastInstance?.torrents.push(torrent); });

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(20000);

    expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
    expect(FakeWebTorrent.lastInstance?.torrents).toContain(torrent);
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 1, numSeeders: 1, downloadSpeed: 1024, uploadSpeed: 0 });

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

  it('falls back to the HTTP stream when the P2P audio element errors but keeps the torrent + swarm stats alive', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = { infoHash: 'abc', name: 'Album', files: [file], numPeers: 0, downloadSpeed: 0, uploadSpeed: 0, pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [] };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });
    const { toast } = await import('sonner');

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(0);

    FakeAudio.lastInstance?.trigger('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');

    FakeAudio.lastInstance?.trigger('canplay');
    await playPromise;
    expect(toast.error).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().loading).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });

  it('errors after the bootstrap window if the HTTP fallback delivers no data', async () => {
    add.mockImplementation(() => { /* metadata never resolves -> fallback */ });
    const { toast } = await import('sonner');
    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(20000);
    expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
    await vi.advanceTimersByTimeAsync(90000);
    expect(toast.error).toHaveBeenCalled();
    await playPromise;
    expect(usePlayerStore.getState().loading).toBe(false);
  });

  it('waits for metadata on a warmed magnet torrent instead of instantly falling back', async () => {
    const file = { name: '01 Song.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const readyCallbacks: (() => void)[] = [];
    const torrent = {
      infoHash: 'abc',
      name: 'Album',
      files: [] as any[],
      numPeers: 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [],
      once: vi.fn((event: string, cb: () => void) => { if (event === 'ready' || event === 'metadata') readyCallbacks.push(cb); }),
    };
    FakeWebTorrent.lastInstance?.torrents.push(torrent); // warmed, no metadata yet

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(1000);
    // Not fallen back yet (no server stream src), and no re-add happened.
    expect(FakeAudio.lastInstance?.src).toBe('');
    expect(add).not.toHaveBeenCalled();

    torrent.files = [file];
    readyCallbacks.forEach((cb) => cb());
    await playPromise;

    expect(file.streamTo).toHaveBeenCalled();
    expect(FakeAudio.lastInstance?.src).not.toContain('/api/torrent/stream');
  });

  it('prefers the cached .torrent file over a metadata-less warmed magnet (drops the magnet, seeds the file)', async () => {
    const file = { name: '01 Song.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const warmTorrent = {
      infoHash: 'abc',
      name: 'Album',
      files: [] as any[],
      numPeers: 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [],
      once: vi.fn(),
    };
    FakeWebTorrent.lastInstance?.torrents.push(warmTorrent); // warmed magnet, metadata pending

    const fileTorrent = {
      infoHash: 'abc',
      name: 'Album',
      files: [file],
      numPeers: 2,
      downloadSpeed: 2048,
      uploadSpeed: 1024,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [seederWire()],
    };
    add.mockImplementation((_src: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      cb(fileTorrent);
      return fileTorrent;
    });

    const playPromise = usePlayerStore.getState().playTrack(
      track, 'Artist', 'Album',
      { ...torrentData, torrentFile: 'ZDg6YW5ub3VuY2UzMjp3c3M6Ly90cmFja2VyLm9wZW53ZWJ0b3JyZW50LmNvbQ==' },
      [track]
    );
    await playPromise;

    // The metadata-less warm magnet must be dropped, and the .torrent file seeded.
    expect(remove).toHaveBeenCalledWith(warmTorrent, { destroy: true });
    expect(add).toHaveBeenCalledTimes(1);
    expect(file.streamTo).toHaveBeenCalled();
    expect(FakeAudio.lastInstance?.src).not.toContain('/api/torrent/stream');
  });

  it('bails out of a stale warmed-torrent continuation when a newer playTrack takes over', async () => {
    const staleFile = { name: '01 Stale Song.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const readyCallbacks: (() => void)[] = [];
    const staleTorrent = {
      infoHash: 'abc',
      name: 'Album',
      files: [] as any[],
      numPeers: 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [],
      once: vi.fn((event: string, cb: () => void) => { if (event === 'ready' || event === 'metadata') readyCallbacks.push(cb); }),
    };
    FakeWebTorrent.lastInstance?.torrents.push(staleTorrent); // warmed magnet, metadata pending

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);

    // A newer playTrack for a different hash takes over while metadata is pending.
    const newFile = { name: '01 New Song.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const newTorrent = {
      infoHash: 'def',
      ready: true,
      name: 'Album',
      files: [newFile],
      numPeers: 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      pieces: [{}, {}, {}, {}],
      bitfield: { buffer: { length: 1 } },
      wires: [],
    };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(newTorrent);
      cb(newTorrent);
      return newTorrent;
    });
    const newTrack: Track = { ...track, id: 't2', title: 'New Song', position: 1 };
    const newPlayPromise = usePlayerStore.getState().playTrack(newTrack, 'Artist', 'Album', { ...torrentData, torrentHash: 'def' }, [track, newTrack]);
    await vi.advanceTimersByTimeAsync(0);

    expect(newFile.streamTo).toHaveBeenCalled(); // newer track owns the audio element

    // The stale torrent's metadata finally resolves — the old continuation must
    // NOT stream into the element the newer playTrack is using.
    staleTorrent.files = [staleFile];
    readyCallbacks.forEach((cb) => cb());
    await vi.advanceTimersByTimeAsync(0);

    expect(staleFile.streamTo).not.toHaveBeenCalled();
    await playPromise;
    await newPlayPromise;
  });

  it('selects the file by track title/position against real torrent files', async () => {
    const file1 = { name: 'Artist - Album - 01 Song One.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const file2 = { name: 'Artist - Album - 02 Song Two.mp3', length: 1000, index: 1, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc', ready: true, name: 'Album', files: [file1, file2],
      numPeers: 0, downloadSpeed: 0, uploadSpeed: 0,
      pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [],
    };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });

    const track2: Track = { ...track, id: 't2', title: 'Song Two', position: 2 };
    await usePlayerStore.getState().playTrack(track2, 'Artist', 'Album', torrentData, [track, track2]);
    await vi.advanceTimersByTimeAsync(0);

    expect(file2.streamTo).toHaveBeenCalled();  // title/position beats selectedFileIndex 0
    expect(file1.streamTo).not.toHaveBeenCalled();
  });

  it('keeps the torrent alive and shows swarm stats when P2P stalls past the canplay timeout', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc', ready: true, name: 'Album', files: [file],
      numPeers: 1, downloadSpeed: 1024, uploadSpeed: 0,
      pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [seederWire()],
    };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });

    const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
    await vi.advanceTimersByTimeAsync(0);
    expect(file.streamTo).toHaveBeenCalled();

    // canplay never fires -> P2P_CANPLAY_TIMEOUT (15s)
    await vi.advanceTimersByTimeAsync(15000);
    expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
    expect(FakeWebTorrent.lastInstance?.torrents).toContain(torrent); // not removed
    expect(remove).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 1, numSeeders: 1, downloadSpeed: 1024, uploadSpeed: 0 });

    FakeAudio.lastInstance?.trigger('canplay');
    await playPromise;
    expect(usePlayerStore.getState().loading).toBe(false);
  });

  it('records a play event when a track starts', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      cb({ infoHash: 'abc', files: [file] });
      return {};
    });
    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track], 'img.png');
    expect(recordPlayEvent).toHaveBeenCalledWith(expect.objectContaining({ trackTitle: track.title }));
  });
});
