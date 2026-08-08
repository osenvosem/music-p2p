import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';

const axios = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(() => ({ get: axios.get, defaults: {} })),
}));

vi.mock('axios', () => ({ default: axios }));

describe('prowlarr seeder refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeDb();
    dbPathReset();
    initDb();
  });

  afterEach(() => { closeDb(); });

  it('updates seeders/leechers for an existing hash', async () => {
    const hash = 'a'.repeat(40);
    getDb().insert(schema.torrents).values({
      hash, name: 'Old', size: 10, seeders: 500, leechers: 1,
      magnetUri: `magnet:?xt=urn:btih:${hash}`, metadataSource: 'prowlarr',
    }).run();

    (axios.get as any).mockResolvedValue({ data: [
      { title: 'Artist - Album [MP3 320]', size: 20, seeders: 3, leechers: 2, infoHash: hash, magnetUrl: null, downloadUrl: null, indexer: 'x', categories: [{ id: 3000, name: 'Audio' }], files: 1, guid: 'g1' },
    ] });

    const { searchTorrents } = await import('../src/services/prowlarr.js');
    await searchTorrents('Artist Album', { limit: 10, minSeeders: 1 });

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.seeders).toBe(3);
    expect(row!.leechers).toBe(2);
    expect(row!.name).toBe('Artist - Album [MP3 320]');
  });

  it('persists the release downloadUrl into the torrent row', async () => {
    const hash = 'b'.repeat(40);
    (axios.get as any).mockResolvedValue({ data: [
      { title: 'Artist - Album [MP3 320]', size: 20, seeders: 3, leechers: 2, infoHash: hash, magnetUrl: null, downloadUrl: 'http://prowlarr:9696/3/download?link=x', indexer: 'x', categories: [{ id: 3000, name: 'Audio' }], files: 1, guid: 'g1' },
    ] });

    const { searchTorrents } = await import('../src/services/prowlarr.js');
    await searchTorrents('Artist Album', { limit: 10, minSeeders: 1 });

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.downloadUrl).toBe('http://prowlarr:9696/3/download?link=x');
  });

  it('preserves a persisted downloadUrl when a re-search release has none', async () => {
    const hash = 'c'.repeat(40);
    getDb().insert(schema.torrents).values({
      hash, name: 'Old', size: 10, seeders: 1, leechers: 0,
      magnetUri: `magnet:?xt=urn:btih:${hash}`, metadataSource: 'prowlarr',
      downloadUrl: 'http://old',
    }).run();

    (axios.get as any).mockResolvedValue({ data: [
      { title: 'Artist - Album [MP3 320]', size: 20, seeders: 3, leechers: 2, infoHash: hash, magnetUrl: null, downloadUrl: null, indexer: 'x', categories: [{ id: 3000, name: 'Audio' }], files: 1, guid: 'g1' },
    ] });

    const { searchTorrents } = await import('../src/services/prowlarr.js');
    await searchTorrents('Artist Album', { limit: 10, minSeeders: 1 });

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.downloadUrl).toBe('http://old');
  });

  it('caches multiple no-infoHash candidates so playback can fall back to a reachable swarm', async () => {
    // Six releases, no infoHash from the indexer — only a download URL that
    // redirects to a magnet. The old code extracted the hash for idx 0 only,
    // so a dead top swarm meant "no peers available" even when alternates
    // existed. Now the top 5 candidates get their hashes extracted + cached.
    const releases = Array.from({ length: 6 }, (_, i) => ({
      title: `Artist - Album Alt ${i} [MP3 320]`,
      size: 20, seeders: 10 - i, leechers: 0,
      infoHash: null, magnetUrl: null,
      downloadUrl: `http://192.168.8.100:9696/3/download?link=release${i}`,
      indexer: 'x', categories: [{ id: 3000, name: 'Audio' }], files: 1, guid: `g${i}`,
    }));

    // Each download URL 301-redirects to a distinct magnet (mimics Prowlarr's
    // session-scoped link tokens). The search call itself returns the releases.
    (axios.get as any).mockImplementation(async (url: string) => {
      if (url.includes('/api/v1/search')) return { data: releases };
      const m = /link=release(\d+)/.exec(url);
      const i = m ? Number(m[1]) : 0;
      const hash = `f${i.toString(16).padStart(39, '0')}`;
      return { status: 301, headers: { location: `magnet:?xt=urn:btih:${hash}&dn=x` }, data: Buffer.alloc(0) };
    });

    const { searchTorrents } = await import('../src/services/prowlarr.js');
    const results = await searchTorrents('Artist Album', { limit: 10, minSeeders: 1 });

    // All six pass the suitability filter and are sorted by seeders desc; the
    // top five get hashes extracted and cached. idx 5 (lowest seeders) falls
    // through to the `if (!hash) continue;` path and is dropped.
    expect(results.length).toBe(5);
    const cached = getDb().select().from(schema.torrents).all();
    expect(cached.length).toBe(5);
    expect(cached.map((r) => r.seeders)).toEqual([10, 9, 8, 7, 6]);
  });
});
