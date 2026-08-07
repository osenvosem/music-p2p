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
});
