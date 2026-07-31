import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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
});
