import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { saveTorrentLink, getTrackTorrentLink } from '../src/services/metadata.js';

describe('getTrackTorrentLink', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
  });

  afterEach(() => {
    closeDb();
  });

  function seedTrack(hash: string): string {
    const db = getDb();
    const artistId = 'artist-ttl';
    const albumId = 'album-ttl';
    const trackId = 'track-ttl';

    db.insert(schema.artists).values({
      id: artistId,
      name: 'Test Artist',
      source: 'musicbrainz',
    }).run();

    db.insert(schema.albums).values({
      id: albumId,
      title: 'Test Album',
      source: 'musicbrainz',
      artistId,
      artistName: 'Test Artist',
    }).run();

    db.insert(schema.tracks).values({
      id: trackId,
      title: 'Track One',
      albumId,
      position: 1,
      source: 'musicbrainz',
    }).run();

    db.insert(schema.torrents).values({
      hash,
      name: 'Test Torrent',
      size: 5000,
      seeders: 10,
    }).run();

    return trackId;
  }

  it('should return a saved track link with camelCase fields', async () => {
    const hash = 'c'.repeat(40);
    const trackId = seedTrack(hash);

    await saveTorrentLink(
      'Test Album',
      'Test Artist',
      'Track One',
      hash,
      `magnet:?xt=urn:btih:${hash}`,
      'cache',
      'album-ttl',
      trackId,
      3
    );

    const link = getTrackTorrentLink(trackId);

    expect(link).not.toBeNull();
    expect(link!.torrentHash).toBe(hash);
    expect(link!.fileIndex).toBe(3);
    expect(link!.magnetUri).toContain(hash);
  });

  it('should return null when no link exists', () => {
    expect(getTrackTorrentLink('missing-track')).toBeNull();
  });
});
