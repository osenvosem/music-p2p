import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { torrentRouter } from '../src/routes/torrent.js';
import type { Request, Response, NextFunction } from 'express';

const { searchTorrents, isAvailable, getActiveHashes, addTorrent, addWebRTCTrackers, preloadFiles, setFilePriority, getActiveTorrentFiles, cacheTorrentFileForHash } = vi.hoisted(() => ({
  searchTorrents: vi.fn(),
  isAvailable: vi.fn(),
  getActiveHashes: vi.fn(),
  addTorrent: vi.fn(),
  addWebRTCTrackers: vi.fn((m: string) => m),
  preloadFiles: vi.fn(),
  setFilePriority: vi.fn(),
  getActiveTorrentFiles: vi.fn(),
  cacheTorrentFileForHash: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../src/services/prowlarr.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/services/prowlarr.js')>();
  return {
    ...mod,
    searchTorrents: (q: string, o?: unknown) => searchTorrents(q, o),
    cacheTorrentFileForHash: (h: string) => cacheTorrentFileForHash(h),
  };
});

vi.mock('../src/services/webtorrent-server.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/services/webtorrent-server.js')>();
  return {
    ...mod,
    isAvailable: () => isAvailable(),
    getActiveHashes: () => getActiveHashes(),
    addTorrent: (m: string) => addTorrent(m),
    addWebRTCTrackers: (m: string) => addWebRTCTrackers(m),
    preloadFiles: (h: string, i?: number) => preloadFiles(h, i),
    setFilePriority: (h: string, i: number) => setFilePriority(h, i),
    getActiveTorrentFiles: (h: string) => getActiveTorrentFiles(h),
  };
});

function run(body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; },
      status(c: number) { this.statusCode = c; return this; },
      json(obj: unknown) { resolve({ status: this.statusCode, body: obj }); },
    } as unknown as Response;
    torrentRouter(
      { method: 'POST', url: '/preload', body, headers: {} } as Request,
      res as Response,
      ((err: unknown) => (err ? reject(err) : resolve({ status: 404, body: {} }))) as NextFunction
    );
  });
}

const HASH = 'a'.repeat(40);

beforeEach(() => {
  vi.clearAllMocks();
  closeDb();
  dbPathReset();
  initDb();
  getDb().insert(schema.torrents).values({
    hash: HASH,
    name: 'Artist - Album [MP3 320]',
    size: 1000,
    seeders: 1,
    leechers: 0,
    magnetUri: `magnet:?xt=urn:btih:${HASH}`,
    metadataSource: 'prowlarr',
  }).run();
  getDb().insert(schema.albumTorrentMap).values({
    albumTitle: 'Album', artistName: 'Artist', trackTitle: '',
    torrentHash: HASH, magnetUri: `magnet:?xt=urn:btih:${HASH}`,
    metadataSource: 'cache',
  }).run();
  isAvailable.mockResolvedValue(true);
  getActiveHashes.mockReturnValue([]);
  addTorrent.mockResolvedValue(undefined);
});

afterEach(() => { closeDb(); });

describe('POST /preload cache-first', () => {
  it('seeds a cached-but-inactive torrent without a Prowlarr search', async () => {
    const r = await run({ artist: 'Artist', albumTitle: 'Album' });
    expect(r.body.status).toBe('preload-cached');
    expect(searchTorrents).not.toHaveBeenCalled();
    expect(addTorrent).toHaveBeenCalled();
  });

  it('kicks off a .torrent backfill on the cache-first preload path', async () => {
    getDb().update(schema.torrents).set({ downloadUrl: 'http://prowlarr:9696/3/download?link=x' })
      .where(eq(schema.torrents.hash, HASH)).run();
    const r = await run({ artist: 'Artist', albumTitle: 'Album' });
    expect(r.body.status).toBe('preload-cached');
    expect(cacheTorrentFileForHash).toHaveBeenCalledWith(HASH);
  });
});
