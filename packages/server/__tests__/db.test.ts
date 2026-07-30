import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, getSqliteClient, initDb, closeDb, dbPathReset, schema } from '../src/db';

describe('Database', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
  });

  afterEach(() => {
    closeDb();
  });

  it('should create all tables on init', () => {
    const client = getSqliteClient();
    const tables = client
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[];

    const tableNames = tables.map((t) => t.name);
    expect(tableNames).toContain('artists');
    expect(tableNames).toContain('albums');
    expect(tableNames).toContain('tracks');
    expect(tableNames).toContain('torrents');
    expect(tableNames).toContain('album_torrent_map');
  });

  it('should insert and retrieve an artist with source field', () => {
    const db = getDb();

    db.insert(schema.artists).values({
      id: 'test-artist-1',
      name: 'Test Artist',
      source: 'musicbrainz',
    }).run();

    const result = db
      .select()
      .from(schema.artists)
      .where(eq(schema.artists.id, 'test-artist-1'))
      .get();

    expect(result).toBeDefined();
    expect(result!.id).toBe('test-artist-1');
    expect(result!.name).toBe('Test Artist');
    expect(result!.source).toBe('musicbrainz');
  });

  it('should insert and retrieve an album with source and musicbrainz_id', () => {
    const db = getDb();
    const artistId = 'test-artist-2';
    const albumId = 'test-album-1';

    db.insert(schema.artists).values({
      id: artistId,
      name: 'Test Artist',
      source: 'discogs',
    }).run();

    db.insert(schema.albums).values({
      id: albumId,
      title: 'Test Album',
      source: 'musicbrainz',
      artistId,
      artistName: 'Test Artist',
      musicbrainzId: albumId,
    }).run();

    db.insert(schema.tracks).values({
      id: `${albumId}-1`,
      title: 'Track One',
      albumId,
      position: 1,
      source: 'musicbrainz',
    }).run();

    const album = db
      .select()
      .from(schema.albums)
      .where(eq(schema.albums.id, albumId))
      .get();

    expect(album).toBeDefined();
    expect(album!.id).toBe(albumId);
    expect(album!.title).toBe('Test Album');
    expect(album!.source).toBe('musicbrainz');
    expect(album!.musicbrainzId).toBe(albumId);

    const tracks = db
      .select()
      .from(schema.tracks)
      .where(eq(schema.tracks.albumId, albumId))
      .orderBy(schema.tracks.position)
      .all();

    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.title).toBe('Track One');
    expect(tracks[0]!.source).toBe('musicbrainz');
  });

  it('should insert and retrieve tracks with magnet_uri', () => {
    const db = getDb();
    const artistId = 'test-artist-3';
    const albumId = 'test-album-2';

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
      id: `${albumId}-1`,
      title: 'Track One',
      albumId,
      position: 1,
      magnetUri: 'magnet:?xt=urn:btih:aaaa',
      torrentHash: 'aaaa',
      source: 'musicbrainz',
    }).run();

    const track = db
      .select()
      .from(schema.tracks)
      .where(eq(schema.tracks.id, `${albumId}-1`))
      .get();

    expect(track).toBeDefined();
    expect(track!.magnetUri).toBe('magnet:?xt=urn:btih:aaaa');
    expect(track!.torrentHash).toBe('aaaa');
  });

  it('should cache torrent data', () => {
    const db = getDb();
    const hash = 'a'.repeat(40);
    const files = [{ path: 'song.mp3', size: 1000, index: 0 }];

    db.insert(schema.torrents).values({
      hash,
      name: 'Test Torrent',
      size: 1000,
      seeders: 10,
      leechers: 2,
      contentType: 'audio',
      filesList: JSON.stringify(files),
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'musicbrainz',
    }).run();

    const result = db
      .select()
      .from(schema.torrents)
      .where(eq(schema.torrents.hash, hash))
      .get();

    expect(result).toBeDefined();
    expect(result!.hash).toBe(hash);
    expect(result!.metadataSource).toBe('musicbrainz');
    expect(JSON.parse(result!.filesList!)).toEqual(files);
  });

  it('should insert and query album_torrent_map', () => {
    const db = getDb();

    db.insert(schema.albumTorrentMap).values({
      albumTitle: 'Test Album',
      artistName: 'Test Artist',
      trackTitle: 'Track 1',
      torrentHash: 'aaaa',
      magnetUri: 'magnet:?xt=urn:btih:aaaa',
      metadataSource: 'musicbrainz',
    }).run();

    const result = db
      .select()
      .from(schema.albumTorrentMap)
      .where(eq(schema.albumTorrentMap.albumTitle, 'Test Album'))
      .get();

    expect(result).toBeDefined();
    expect(result!.torrentHash).toBe('aaaa');
    expect(result!.magnetUri).toBe('magnet:?xt=urn:btih:aaaa');
    expect(result!.metadataSource).toBe('musicbrainz');
  });

  it('should support musicbrainz_id and discogs_id queries', () => {
    const db = getDb();

    db.insert(schema.artists).values({
      id: 'mb-1',
      name: 'Test Artist',
      source: 'musicbrainz',
      musicbrainzId: 'mb-uuid-1234',
      discogsId: 'discogs-5678',
    }).run();

    const byMusicbrainz = db
      .select()
      .from(schema.artists)
      .where(eq(schema.artists.musicbrainzId, 'mb-uuid-1234'))
      .get();

    expect(byMusicbrainz).toBeDefined();
    expect(byMusicbrainz!.name).toBe('Test Artist');

    const byDiscogs = db
      .select()
      .from(schema.artists)
      .where(eq(schema.artists.discogsId, 'discogs-5678'))
      .get();

    expect(byDiscogs).toBeDefined();
    expect(byDiscogs!.name).toBe('Test Artist');
  });
});
