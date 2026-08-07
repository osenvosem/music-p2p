import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import parseTorrent from 'parse-torrent';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';

vi.mock('axios');

function torrentBuffer(): Buffer {
  const announce = 'udp://tracker.openbittorrent.com:80/announce';
  const pieces = '0'.repeat(40);
  return Buffer.from(
    `d8:announce${announce.length}:${announce}4:infod4:name5:hello12:piece lengthi16384e6:pieces40:${pieces}6:lengthi1234eee`,
    'latin1'
  );
}

describe('cacheTorrentFileForHash', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeDb();
    dbPathReset();
    initDb();
  });

  afterEach(() => { closeDb(); });

  it('downloads and caches a .torrent file when a downloadUrl exists', async () => {
    const parsed = await parseTorrent(torrentBuffer());
    const hash = typeof parsed.infoHash === 'string' ? parsed.infoHash.toLowerCase() : '';
    getDb().insert(schema.torrents).values({
      hash, name: 'Artist - Album [MP3 320]', size: 10, seeders: 1, leechers: 0,
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
      downloadUrl: 'http://prowlarr:9696/3/download?link=x',
      metadataSource: 'prowlarr',
    }).run();

    (axios.get as any).mockResolvedValue({ status: 200, headers: {}, data: torrentBuffer() });

    const { cacheTorrentFileForHash } = await import('../src/services/prowlarr.js');
    await cacheTorrentFileForHash(hash);

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.torrentFile).not.toBeNull();
  });

  it('does not cache a .torrent file whose extracted hash mismatches the row hash', async () => {
    const hash = 'e'.repeat(40);
    getDb().insert(schema.torrents).values({
      hash, name: 'Artist - Album [MP3 320]', size: 10, seeders: 1, leechers: 0,
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
      downloadUrl: 'http://prowlarr:9696/3/download?link=x',
      metadataSource: 'prowlarr',
    }).run();

    (axios.get as any).mockResolvedValue({ status: 200, headers: {}, data: torrentBuffer() });

    const { cacheTorrentFileForHash } = await import('../src/services/prowlarr.js');
    await cacheTorrentFileForHash(hash);

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.torrentFile).toBeNull();
  });

  it('does nothing when no downloadUrl is stored', async () => {
    const hash = 'd'.repeat(40);
    getDb().insert(schema.torrents).values({
      hash, name: 'Artist - Album [MP3 320]', size: 10, seeders: 1, leechers: 0,
      magnetUri: `magnet:?xt=urn:btih:${hash}`, metadataSource: 'prowlarr',
    }).run();

    const { cacheTorrentFileForHash } = await import('../src/services/prowlarr.js');
    await cacheTorrentFileForHash(hash);

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.torrentFile).toBeNull();
  });
});
