import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { resolvePlayResponse } from '../src/services/playback.js';

const { isAvailable, addTorrent, getActiveTorrentFiles, setFilePriority, searchTorrents, cacheTorrentFileForHashMock } = vi.hoisted(() => ({
  isAvailable: vi.fn(),
  addTorrent: vi.fn(),
  getActiveTorrentFiles: vi.fn(),
  setFilePriority: vi.fn(),
  searchTorrents: vi.fn(),
  cacheTorrentFileForHashMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../src/services/webtorrent-server.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/services/webtorrent-server.js')>();
  return {
    ...mod,
    isAvailable: () => isAvailable(),
    addTorrent: (m: string) => addTorrent(m),
    getActiveTorrentFiles: (h: string) => getActiveTorrentFiles(h),
    setFilePriority: (h: string, i: number) => setFilePriority(h, i),
  };
});

vi.mock('../src/services/prowlarr.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/services/prowlarr.js')>();
  return {
    ...mod,
    searchTorrents: (q: string, o?: { limit?: number; minSeeders?: number }) => searchTorrents(q, o),
    cacheTorrentFileForHash: (h: string) => cacheTorrentFileForHashMock(h),
  };
});

function insertTorrent(hash: string, overrides: Record<string, unknown> = {}) {
  getDb().insert(schema.torrents).values({
    hash,
    name: 'Artist - Album (1991) [MP3 320]',
    size: 100000,
    seeders: 10,
    leechers: 0,
    filesList: JSON.stringify([{ path: 'track.mp3', size: 100000, index: 0 }]),
    magnetUri: `magnet:?xt=urn:btih:${hash}`,
    metadataSource: 'prowlarr',
    ...overrides,
  }).run();
}

const TORRENT_FILE_B64 = 'ZEluZm9EAAAAAAA=';

describe('resolvePlayResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeDb();
    dbPathReset();
    initDb();
    isAvailable.mockResolvedValue(true);
    addTorrent.mockReturnValue(new Promise(() => {})); // never resolves
    getActiveTorrentFiles.mockReturnValue(null);
    searchTorrents.mockResolvedValue([]);
  });

  afterEach(() => {
    closeDb();
  });

  it('returns the cached torrent file so the client gets instant metadata', async () => {
    const hash = 'a'.repeat(40);
    insertTorrent(hash, {
      realFileList: JSON.stringify([
        { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
        { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
      ]),
      torrentFile: TORRENT_FILE_B64,
      albumTitle: 'Album',
      artistName: 'Artist',
    });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache', trackFileIndex: 0,
    }).run();

    const res = await resolvePlayResponse({
      trackId: 't1', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
    });

    expect(res).not.toBeNull();
    expect(res!.torrentFile).toBe(TORRENT_FILE_B64);
    expect(res!.selectedFileIndex).toBe(0);
  });

  it('returns without awaiting server seeding when a real file list is cached', async () => {
    const hash = 'b'.repeat(40);
    insertTorrent(hash, {
      realFileList: JSON.stringify([
        { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
        { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
      ]),
      albumTitle: 'Album',
      artistName: 'Artist',
    });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track Two',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache', trackFileIndex: 1,
    }).run();

    const res = await resolvePlayResponse({
      trackId: 't2', albumId: 'a1', trackTitle: 'Track Two', artist: 'Artist', albumTitle: 'Album', trackPosition: 2,
    });

    expect(res).not.toBeNull();
    expect(res!.selectedFileIndex).toBe(1);
    expect(addTorrent).toHaveBeenCalled();      // fire-and-forget seeding still kicked off
  });

  it('uses live files when the torrent is already active', async () => {
    const hash = 'c'.repeat(40);
    insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache',
    }).run();

    getActiveTorrentFiles.mockReturnValue([
      { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
      { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
    ]);
    addTorrent.mockImplementation(async () => {});

    const res = await resolvePlayResponse({
      trackId: 't3', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
    });

    expect(res).not.toBeNull();
    expect(res!.selectedFileIndex).toBe(0);
    expect(addTorrent).toHaveBeenCalled();
  });

  it('uses the known file index without awaiting seeding on the track_torrent_map path', async () => {
    const hash = 'd'.repeat(40);
    insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
    getDb().insert(schema.trackTorrentMap).values({
      trackId: 't4', torrentHash: hash, fileIndex: 1, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache',
    }).run();

    const res = await resolvePlayResponse({
      trackId: 't4', albumId: 'a1', trackTitle: 'Track Two', artist: 'Artist', albumTitle: 'Album', trackPosition: 2,
    });

    expect(res).not.toBeNull();
    expect(res!.selectedFileIndex).toBe(1);
  });

  it('returns immediately with the cached file list when seeding is still in progress', async () => {
    const hash = 'e'.repeat(40);
    insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache',
    }).run();
    getActiveTorrentFiles.mockReturnValue(null);        // not active
    addTorrent.mockReturnValue(new Promise(() => {}));  // never resolves

    const res = await resolvePlayResponse({
      trackId: 't3', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
    });

    expect(res).not.toBeNull();
    expect(res!.selectedFileIndex).toBe(0); // synthetic filesList index
    expect(addTorrent).toHaveBeenCalled();  // fire-and-forget seeding still kicked off
  });

  it('persists the real file list once background seeding completes', async () => {
    const hash = 'f'.repeat(40);
    insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache',
    }).run();
    getActiveTorrentFiles.mockReturnValueOnce(null).mockReturnValueOnce([
      { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
      { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
    ]);
    addTorrent.mockResolvedValue(undefined);

    const res = await resolvePlayResponse({
      trackId: 't3', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
    });

    await new Promise((r) => setImmediate(r)); // flush the async cache-back
    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(res).not.toBeNull();
    expect(row!.realFileList).toBe(JSON.stringify([
      { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
      { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
    ]));
  });

  it('returns null when no torrent can be resolved', async () => {
    searchTorrents.mockResolvedValue([]);
    const res = await resolvePlayResponse({
      trackId: '', albumId: '', trackTitle: 'Unknown', artist: 'Nobody', albumTitle: 'Nowhere',
    });
    expect(res).toBeNull();
  });

  it('kicks off a .torrent backfill when the cached torrent has a downloadUrl but no torrent file', async () => {
    const hash = 'e'.repeat(40);
    insertTorrent(hash, {
      albumTitle: 'Album',
      artistName: 'Artist',
      downloadUrl: 'http://prowlarr:9696/3/download?link=x',
    });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache',
    }).run();

    const res = await resolvePlayResponse({
      trackId: 't5', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
    });
    expect(res).not.toBeNull();
    expect(cacheTorrentFileForHashMock).toHaveBeenCalledWith(hash);
  });
});
