import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { prepareTorrent, scoreTorrentForAlbum } from '../src/services/torrent.js';

describe('scoreTorrentForAlbum', () => {
  it('should score a matching self-titled album torrent high', () => {
    const score = scoreTorrentForAlbum(
      'Metallica - Metallica (Black Album) (1991) [MP3 320]',
      'Metallica',
      'Metallica'
    );
    expect(score).toBe(100);
  });

  it('should score a different album by the same artist as zero', () => {
    const score = scoreTorrentForAlbum(
      'Metallica - 72 Seasons (2023) [MP3 320]',
      'Metallica',
      'Metallica'
    );
    expect(score).toBe(0);
  });

  it('should score a matching titled album high', () => {
    const score = scoreTorrentForAlbum(
      'Metallica - Master of Puppets (1986) [MP3 320]',
      'Metallica',
      'Master of Puppets'
    );
    expect(score).toBe(100);
  });

  it('should reject a torrent from a different artist even with a matching album title', () => {
    const score = scoreTorrentForAlbum(
      'Pink Floyd - The Wall',
      'Metallica',
      'The Wall'
    );
    expect(score).toBe(0);
  });

  it('should score a torrent without an artist prefix using the full name', () => {
    const score = scoreTorrentForAlbum(
      'Master of Puppets (1986)',
      'Metallica',
      'Master of Puppets'
    );
    expect(score).toBe(100);
  });
  it('should reject a torrent without a dash separator that only matches the artist name', () => {
    const score = scoreTorrentForAlbum(
      'Metallica Ride The Lightning mp3 @320 pea_soup',
      'Metallica',
      'Metallica'
    );
    expect(score).toBe(0);
  });

  it('should still match a titled album in a no-dash artist-prefixed torrent', () => {
    const score = scoreTorrentForAlbum(
      'Metallica Ride The Lightning mp3 @320 pea_soup',
      'Metallica',
      'Ride the Lightning'
    );
    expect(score).toBe(100);
  });

  it('should reject an unrelated torrent that only shares common words with the album', () => {
    const score = scoreTorrentForAlbum(
      '(Progressive Rock / Jazz Fusion / Instrumental) Tony Levin (King Crimson) - Bringing It Down to the Bass - 2024, MP3, 320 kbps',
      'The Offspring',
      'The Offspring'
    );
    expect(score).toBe(0);
  });

  it('should not pick an unrelated cached torrent over a Prowlarr search for the real album', () => {
    const score = scoreTorrentForAlbum(
      'King Crimson - In the Court of the Crimson King (1969) [MP3 320]',
      'The Offspring',
      'The Offspring'
    );
    expect(score).toBe(0);
  });

  it('should reject a cover/tribute torrent that only mentions the artist in its title', () => {
    const score = scoreTorrentForAlbum(
      "(Lullaby, Children's Music, Alternative) Sparrow Sleeps [The Offspring] - Let The Bedtimes Roll: Lullaby renditions of The Offspring - 2025, MP3, 320 kbps",
      'The Offspring',
      'The Offspring'
    );
    expect(score).toBe(0);
  });

  it('should still match the real self-titled album torrent', () => {
    const score = scoreTorrentForAlbum(
      'The Offspring - The Offspring (2002) [MP3 320]',
      'The Offspring',
      'The Offspring'
    );
    expect(score).toBe(100);
  });

  it('should handle a leading parenthetical genre tag before the artist prefix', () => {
    const score = scoreTorrentForAlbum(
      '(Rock) The Offspring - The Offspring (2002) [MP3 320]',
      'The Offspring',
      'The Offspring'
    );
    expect(score).toBe(100);
  });
});

describe('prepareTorrent album selection', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
  });

  afterEach(() => {
    closeDb();
  });

  function insertTorrent(hash: string, name: string, seeders: number) {
    getDb().insert(schema.torrents).values({
      hash,
      name,
      size: 1000,
      seeders,
      leechers: 0,
      contentType: 'audio',
      filesList: JSON.stringify([{ path: `${name}.mp3`, size: 1000, index: 0 }]),
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'prowlarr',
    }).run();
  }

  it('should pick the correct self-titled album even when a different album by the same artist has more seeders', async () => {
    insertTorrent('a'.repeat(40), 'Metallica - 72 Seasons (2023) [MP3 320]', 114);
    insertTorrent('b'.repeat(40), 'Metallica - Metallica (Black Album) (1991) [MP3 320]', 17);

    const result = await prepareTorrent({
      trackId: 'track-1',
      albumId: 'album-1',
      trackTitle: 'Enter Sandman',
      artist: 'Metallica',
      albumTitle: 'Metallica',
    });

    expect(result).not.toBeNull();
    expect(result!.torrentHash).toBe('b'.repeat(40));
    expect(result!.torrentName).toContain('Black Album');
  });

  it('should pick the correct titled album over a higher-seeded different album', async () => {
    insertTorrent('a'.repeat(40), 'Metallica - 72 Seasons (2023) [MP3 320]', 114);
    insertTorrent('b'.repeat(40), 'Metallica - Master of Puppets (1986) [MP3 320]', 17);

    const result = await prepareTorrent({
      trackId: 'track-1',
      albumId: 'album-1',
      trackTitle: 'Master of Puppets',
      artist: 'Metallica',
      albumTitle: 'Master of Puppets',
    });

    expect(result).not.toBeNull();
    expect(result!.torrentHash).toBe('b'.repeat(40));
  });

  it('finds the matching album even when 150 unrelated high-seeder torrents exist', async () => {
    const db = getDb();
    for (let i = 0; i < 150; i++) {
      db.insert(schema.torrents).values({
        hash: String(i).padStart(40, 'x'),
        name: `Unrelated Artist - Album ${i} [MP3 320]`,
        size: 1000, seeders: 500 - i, leechers: 0,
        filesList: JSON.stringify([{ path: `Album ${i}.mp3`, size: 1000, index: 0 }]),
        magnetUri: `magnet:?xt=urn:btih:${String(i).padStart(40, 'x')}`,
        metadataSource: 'prowlarr',
      }).run();
    }
    insertTorrent('b'.repeat(40), 'Metallica - Master of Puppets (1986) [MP3 320]', 17);

    const result = await prepareTorrent({
      trackId: 'track-1', albumId: 'album-1',
      trackTitle: 'Master of Puppets', artist: 'Metallica', albumTitle: 'Master of Puppets',
    });

    expect(result).not.toBeNull();
    expect(result!.torrentHash).toBe('b'.repeat(40));
  });
});

describe('discography shortcut map upsert', () => {
  it('inserts a single NULL-track_title album_torrent_map row across repeated plays', async () => {
    const db = getDb();
    const artistId = 'art-1';
    const hash = 'd'.repeat(40);
    db.insert(schema.artists).values({ id: artistId, name: 'Metallica', source: 'musicbrainz' }).run();
    db.insert(schema.torrents).values({
      hash, name: 'Metallica - Discography [MP3 320]', size: 1000, scope: 'discography',
      artistId,
      realFileList: JSON.stringify([
        { path: 'Metallica - Master of Puppets (1986)/01 Battery.mp3', size: 1000, index: 0 },
        { path: 'Metallica - Master of Puppets (1986)/02 Master of Puppets.mp3', size: 1000, index: 1 },
      ]),
      magnetUri: `magnet:?xt=urn:btih:${hash}`, metadataSource: 'prowlarr',
    }).run();

    const req = { trackId: 'tr-1', albumId: 'al-1', trackTitle: 'Master of Puppets', artist: 'Metallica', albumTitle: 'Master of Puppets' };
    await prepareTorrent(req);
    await prepareTorrent(req);

    const rows = db.select().from(schema.albumTorrentMap).where(eq(schema.albumTorrentMap.metadataSource, 'discography-shortcut')).all();
    expect(rows).toHaveLength(1);
  });
});
