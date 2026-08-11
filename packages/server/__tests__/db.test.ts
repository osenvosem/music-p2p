import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import { getDataDir, getDbPath } from '../src/paths.js';
import { getDb, getSqliteClient, initDb, closeDb, dbPathReset, pruneTorrents, migrateLegacyDb, schema } from '../src/db';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

    db.insert(schema.torrents).values({
      hash: 'aaaa',
      name: 'Test Torrent',
      size: 1000,
    }).run();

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

  it('should insert and query track_torrent_map', () => {
    const db = getDb();
    const artistId = 'test-artist-ttm';
    const albumId = 'test-album-ttm';
    const trackId = `${albumId}-1`;
    const hash = 'b'.repeat(40);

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
    }).run();

    db.insert(schema.trackTorrentMap).values({
      trackId,
      torrentHash: hash,
      fileIndex: 3,
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'prowlarr',
    }).run();

    const result = db
      .select()
      .from(schema.trackTorrentMap)
      .where(eq(schema.trackTorrentMap.trackId, trackId))
      .get();

    expect(result).toBeDefined();
    expect(result!.torrentHash).toBe(hash);
    expect(result!.fileIndex).toBe(3);
    expect(result!.metadataSource).toBe('prowlarr');
  });

  it('should support new torrents columns: scope, realFileList, artistId', () => {
    const db = getDb();
    const hash = 'c'.repeat(40);
    const artistId = 'test-artist-scope';

    db.insert(schema.artists).values({
      id: artistId,
      name: 'Scope Artist',
      source: 'musicbrainz',
    }).run();

    db.insert(schema.torrents).values({
      hash,
      name: 'Complete Discography',
      size: 50000,
      scope: 'discography',
      realFileList: JSON.stringify([{ path: 'album1/01 track.mp3', size: 5000, index: 0 }]),
      artistId,
    }).run();

    const result = db
      .select()
      .from(schema.torrents)
      .where(eq(schema.torrents.hash, hash))
      .get();

    expect(result).toBeDefined();
    expect(result!.scope).toBe('discography');
    expect(result!.artistId).toBe(artistId);
    expect(JSON.parse(result!.realFileList!)).toHaveLength(1);
  });

  it('should support new album_torrent_map columns: trackFileIndex, albumFileStart, albumFileEnd', () => {
    const db = getDb();
    const hash = 'd'.repeat(40);

    db.insert(schema.torrents).values({
      hash,
      name: 'Test Torrent',
      size: 1000,
    }).run();

    db.insert(schema.albumTorrentMap).values({
      albumTitle: 'Multi Album',
      artistName: 'Multi Artist',
      torrentHash: hash,
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
      trackFileIndex: 5,
      albumFileStart: 3,
      albumFileEnd: 8,
    }).run();

    const result = db
      .select()
      .from(schema.albumTorrentMap)
      .where(eq(schema.albumTorrentMap.albumTitle, 'Multi Album'))
      .get();

    expect(result).toBeDefined();
    expect(result!.trackFileIndex).toBe(5);
    expect(result!.albumFileStart).toBe(3);
    expect(result!.albumFileEnd).toBe(8);
  });

  it('rejects duplicate NULL track_title album_torrent_map rows for the same album', () => {
    const db = getDb();
    const hash = 'e'.repeat(40);

    db.insert(schema.torrents).values({
      hash,
      name: 'Test Torrent',
      size: 1000,
    }).run();

    db.insert(schema.albumTorrentMap).values({
      albumTitle: 'Dup Album',
      artistName: 'Dup Artist',
      torrentHash: hash,
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
    }).run();

    expect(() => {
      db.insert(schema.albumTorrentMap).values({
        albumTitle: 'Dup Album',
        artistName: 'Dup Artist',
        torrentHash: hash,
        magnetUri: `magnet:?xt=urn:btih:${hash}`,
      }).run();
    }).toThrow();
  });

  it('creates the track_likes table with a per-user unique index', () => {
    const db = getSqliteClient();
    const cols = db.prepare("PRAGMA table_info('track_likes')").all() as { name: string }[];
    const names = cols.map((c) => c.name);
    for (const expected of ['user_id', 'track_id', 'track_title', 'album_title', 'artist_name', 'liked_at']) {
      expect(names).toContain(expected);
    }
    const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='uq_track_likes_user_track'").all();
    expect(idx.length).toBe(1);
  });

  it('prunes unreferenced torrents older than the TTL and keeps referenced/fresh ones', () => {
    const db = getDb();
    const oldUnref = 'a'.repeat(40);
    const oldRef = 'b'.repeat(40);
    const fresh = 'c'.repeat(40);
    const OLD = '2020-01-01 00:00:00';

    db.insert(schema.torrents).values({ hash: oldUnref, name: 'old unref', size: 1, cachedAt: OLD }).run();
    db.insert(schema.torrents).values({ hash: oldRef, name: 'old ref', size: 1, cachedAt: OLD }).run();
    db.insert(schema.torrents).values({ hash: fresh, name: 'fresh', size: 1 }).run(); // default cached_at = now
    db.insert(schema.albumTorrentMap).values({
      albumTitle: 'A', artistName: 'B', trackTitle: 'T',
      torrentHash: oldRef, magnetUri: `magnet:?xt=urn:btih:${oldRef}`, metadataSource: 'cache',
    }).run();

    const deleted = pruneTorrents(30);

    expect(deleted).toBe(1);
    expect(db.select().from(schema.torrents).where(eq(schema.torrents.hash, oldUnref)).get()).toBeUndefined();
    expect(db.select().from(schema.torrents).where(eq(schema.torrents.hash, oldRef)).get()).toBeDefined();
    expect(db.select().from(schema.torrents).where(eq(schema.torrents.hash, fresh)).get()).toBeDefined();
  });
});

it('migrates a legacy packages/data DB to the resolved data dir on first open', () => {
  closeDb();
  dbPathReset();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mbp-migrate-'));
  const prevDataDir = process.env.MUSIC_P2P_DATA_DIR;
  // Module-relative legacy location (repo-root packages/data) — the same path
  // the migration resolves at runtime. Back up any real legacy files first so
  // this fixture doesn't permanently clobber them.
  const legacyDir = path.resolve(__dirname, '../../data');
  const legacyPath = path.join(legacyDir, 'music-p2p.db');
  const backups = new Map<string, string>();
  try {
    fs.mkdirSync(legacyDir, { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      const src = legacyPath + suffix;
      if (fs.existsSync(src)) {
        const bak = path.join(tmp, `legacy${suffix}.bak`);
        fs.copyFileSync(src, bak);
        backups.set(src, bak);
      }
    }
    // Seed a real legacy DB at the old location (idempotent across runs).
    const legacy = new Database(legacyPath);
    legacy.prepare('DROP TABLE IF EXISTS legacy').run();
    legacy.prepare('CREATE TABLE legacy (id INTEGER PRIMARY KEY)').run();
    legacy.prepare('INSERT INTO legacy (id) VALUES (1)').run();
    legacy.pragma('journal_mode = DELETE');
    legacy.close();

    // Point the resolver at a fresh temp root; the legacy file must be copied in.
    process.env.MUSIC_P2P_DATA_DIR = tmp;
    const migrated = getDbPath();
    expect(fs.existsSync(migrated)).toBe(false);

    // migrateLegacyDb is gated out under VITEST so the suite never re-copies
    // legacy residue into the temp test DB; call it directly with VITEST
    // temporarily unset to exercise the real copy + content migration.
    const prevVitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      migrateLegacyDb(migrated);
    } finally {
      if (prevVitest !== undefined) process.env.VITEST = prevVitest;
      else delete process.env.VITEST;
    }

    expect(fs.existsSync(migrated)).toBe(true);
    const check = new Database(migrated);
    const row = check.prepare('SELECT id FROM legacy').get() as { id: number } | undefined;
    check.close();
    expect(row?.id).toBe(1);
  } finally {
    if (prevDataDir !== undefined) process.env.MUSIC_P2P_DATA_DIR = prevDataDir;
    else delete process.env.MUSIC_P2P_DATA_DIR;
    for (const [src, bak] of backups) {
      fs.copyFileSync(bak, src);
    }
    // Remove the seeded main DB when no real DB pre-existed it (nothing to
    // restore) so a fresh clone doesn't keep a fake legacy DB behind.
    if (!backups.has(legacyPath) && fs.existsSync(legacyPath)) {
      fs.rmSync(legacyPath, { force: true });
    }
    // Remove any -wal/-shm residue the seed created (it wasn't backed up).
    for (const suffix of ['-wal', '-shm']) {
      const leftover = legacyPath + suffix;
      if (!backups.has(leftover) && fs.existsSync(leftover)) fs.rmSync(leftover);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
