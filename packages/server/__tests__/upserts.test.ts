import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { saveTorrentLink } from '../src/services/metadata.js';
import { eq } from 'drizzle-orm';

describe('saveTorrentLink upserts', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
    const db = getDb();
    db.insert(schema.torrents).values({
      hash: 'a'.repeat(40), name: 'X', size: 1, seeders: 1, leechers: 0,
      magnetUri: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), metadataSource: 'prowlarr',
    }).run();
  });

  afterEach(() => { closeDb(); });

  it('keeps a single row per track in track_torrent_map', async () => {
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'magnet:?xt=urn:btih:' + 'a'.repeat(40), 'cache', 'al1', 't1', 0);
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'magnet:?xt=urn:btih:' + 'a'.repeat(40), 'cache', 'al1', 't1', 2);
    const rows = getDb().select().from(schema.trackTorrentMap).all();
    expect(rows.length).toBe(1);
    expect(rows[0].fileIndex).toBe(2);
  });

  it('keeps a single row per album+artist+track in album_torrent_map', async () => {
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'm1', 'cache', 'al1', 't1', 1);
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'm2', 'cache', 'al1', 't1', 1);
    const rows = getDb().select().from(schema.albumTorrentMap).where(eq(schema.albumTorrentMap.albumTitle, 'Album')).all();
    expect(rows.length).toBe(1);
    expect(rows[0].magnetUri).toBe('m2');
  });
});
