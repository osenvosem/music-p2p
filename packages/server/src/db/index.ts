import Database from 'better-sqlite3';
import { drizzle, BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import * as schema from './schema.js';
import { getDbPath } from '../paths.js';
import { createChild } from '../logger.js';

export { schema };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const log = createChild('db');

export const DB_PATH = getDbPath();

let client: Database.Database;
let db: BetterSQLite3Database<typeof schema>;
let migrationDone = false;

// One-time migration: copy a legacy repo-local DB (packages/data/music-p2p.db)
// to the resolved app-data path so existing users don't lose their cache.
// Exported as the test seam for the migration test; gated out under VITEST so
// the test suite never re-copies legacy residue into the temp test DB.
export function migrateLegacyDb(target: string): void {
  if (process.env.VITEST) return;
  if (migrationDone) return;
  migrationDone = true;
  if (fs.existsSync(target)) return;
  const legacy = path.resolve(__dirname, '../../../data/music-p2p.db');
  if (!fs.existsSync(legacy)) return;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      const src = legacy + suffix;
      if (fs.existsSync(src)) fs.copyFileSync(src, target + suffix);
    }
    log.info({ from: legacy, to: target }, 'Migrated legacy music-p2p.db');
  } catch (e) {
    log.warn({ err: (e as Error).message }, 'Legacy DB migration failed; starting fresh');
  }
}

export function dbPathReset(): void {
  if (fs.existsSync(DB_PATH)) {
    fs.unlinkSync(DB_PATH);
  }
  const walPath = DB_PATH + '-wal';
  const shmPath = DB_PATH + '-shm';
  if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
  if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath);
}

// A corrupt-but-copyable legacy file would crash boot: the copy in
// migrateLegacyDb succeeds, then new Database() throws. Unlink the copied
// new-path file (never the legacy original in packages/data/) and retry once
// with a fresh DB so a bad legacy file degrades to an empty cache instead of
// a hard stop.
function openDatabase(dbPath: string): Database.Database {
  try {
    return new Database(dbPath);
  } catch (e) {
    if (fs.existsSync(dbPath)) {
      log.warn({ err: (e as Error).message, path: dbPath }, 'DB open failed; discarding file and starting fresh');
      fs.unlinkSync(dbPath);
      return new Database(dbPath);
    }
    throw e;
  }
}

export function getDb(): BetterSQLite3Database<typeof schema> {
  if (!db) {
    const dbPath = getDbPath();
    migrateLegacyDb(dbPath);
    const dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    client = openDatabase(dbPath);
    client.pragma('journal_mode = WAL');
    client.pragma('foreign_keys = ON');
    db = drizzle({ client, schema });
  }
  return db;
}

export function getSqliteClient(): Database.Database {
  getDb();
  return client;
}

export function initDb(): void {
  const database = getSqliteClient();

  database.exec(`
    CREATE TABLE IF NOT EXISTS artists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source TEXT DEFAULT 'unknown',
      aliases TEXT,
      real_name TEXT,
      image_url TEXT,
      musicbrainz_id TEXT,
      discogs_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source TEXT DEFAULT 'unknown',
      artist_id TEXT NOT NULL,
      artist_name TEXT NOT NULL,
      year TEXT,
      format TEXT,
      label TEXT,
      image_url TEXT,
      barcode TEXT,
      musicbrainz_id TEXT,
      discogs_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (artist_id) REFERENCES artists(id)
    );

    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      album_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      duration TEXT,
      source TEXT DEFAULT 'unknown',
      musicbrainz_id TEXT,
      discogs_id TEXT,
      magnet_uri TEXT,
      torrent_hash TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (album_id) REFERENCES albums(id)
    );

    CREATE TABLE IF NOT EXISTS torrents (
      hash TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      seeders INTEGER DEFAULT 0,
      leechers INTEGER DEFAULT 0,
      scope TEXT DEFAULT 'album',
      files_list TEXT,
      real_file_list TEXT,
      magnet_uri TEXT,
      metadata_source TEXT DEFAULT 'unknown',
      album_title TEXT,
      artist_name TEXT,
      artist_id TEXT REFERENCES artists(id),
      cached_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS album_torrent_map (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      album_title TEXT NOT NULL,
      artist_name TEXT NOT NULL,
      track_title TEXT,
      album_id TEXT,
      track_id TEXT,
      torrent_hash TEXT NOT NULL REFERENCES torrents(hash),
      magnet_uri TEXT NOT NULL,
      metadata_source TEXT DEFAULT 'unknown',
      track_file_index INTEGER,
      album_file_start INTEGER,
      album_file_end INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS track_torrent_map (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT NOT NULL,
      torrent_hash TEXT NOT NULL REFERENCES torrents(hash),
      file_index INTEGER NOT NULL,
      magnet_uri TEXT,
      metadata_source TEXT DEFAULT 'unknown',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      email_verified INTEGER NOT NULL DEFAULT 0,
      image TEXT,
      username TEXT UNIQUE,
      display_username TEXT,
      created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
      updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
    );

    CREATE TABLE IF NOT EXISTS session (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
      updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
    );

    CREATE TABLE IF NOT EXISTS account (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      access_token TEXT,
      refresh_token TEXT,
      id_token TEXT,
      access_token_expires_at INTEGER,
      refresh_token_expires_at INTEGER,
      scope TEXT,
      password TEXT,
      created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
      updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
    );

    CREATE TABLE IF NOT EXISTS verification (
      id TEXT PRIMARY KEY,
      identifier TEXT NOT NULL,
      value TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
      updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
    );

    CREATE TABLE IF NOT EXISTS play_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL,
      track_title TEXT NOT NULL,
      track_position INTEGER,
      album_id TEXT,
      album_title TEXT,
      artist_name TEXT,
      album_image_url TEXT,
      played_at DATETIME DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE IF NOT EXISTS track_likes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL,
      track_title TEXT NOT NULL,
      track_position INTEGER,
      album_id TEXT,
      album_title TEXT,
      artist_name TEXT,
      album_image_url TEXT,
      liked_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_play_history_user ON play_history(user_id, played_at DESC);

    -- Dedupe legacy history before the unique index can be created: keep only
    -- the newest row per (user_id, track_id) so replays collapse duplicates.
    DELETE FROM play_history
      WHERE id NOT IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY user_id, track_id ORDER BY played_at DESC, id DESC
          ) AS rn
          FROM play_history
        ) WHERE rn = 1
      );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_play_history_user_track ON play_history(user_id, track_id);

    CREATE UNIQUE INDEX IF NOT EXISTS uq_track_likes_user_track ON track_likes(user_id, track_id);
    CREATE INDEX IF NOT EXISTS idx_track_likes_user ON track_likes(user_id, liked_at DESC);

    CREATE INDEX IF NOT EXISTS idx_albums_artist_id ON albums(artist_id);
    CREATE INDEX IF NOT EXISTS idx_tracks_album_id ON tracks(album_id);
    CREATE INDEX IF NOT EXISTS idx_artists_name ON artists(name);
    CREATE INDEX IF NOT EXISTS idx_albums_title ON albums(title);
    CREATE INDEX IF NOT EXISTS idx_albums_artist_name ON albums(artist_name);
    CREATE INDEX IF NOT EXISTS idx_artists_musicbrainz ON artists(musicbrainz_id);
    CREATE INDEX IF NOT EXISTS idx_artists_discogs ON artists(discogs_id);
    CREATE INDEX IF NOT EXISTS idx_albums_musicbrainz ON albums(musicbrainz_id);
    CREATE INDEX IF NOT EXISTS idx_albums_discogs ON albums(discogs_id);
    CREATE INDEX IF NOT EXISTS idx_torrents_artist ON torrents(artist_name);
    CREATE INDEX IF NOT EXISTS idx_torrents_album ON torrents(album_title);
    CREATE INDEX IF NOT EXISTS idx_album_torrent_map_lookup ON album_torrent_map(album_title, artist_name);
    CREATE INDEX IF NOT EXISTS idx_torrents_artist_id ON torrents(artist_id);
    CREATE INDEX IF NOT EXISTS idx_torrents_scope ON torrents(scope);
    CREATE INDEX IF NOT EXISTS idx_torrents_seeders ON torrents(seeders);
    CREATE INDEX IF NOT EXISTS idx_album_torrent_map_album_id ON album_torrent_map(album_id);
    CREATE INDEX IF NOT EXISTS idx_album_torrent_map_torrent_hash ON album_torrent_map(torrent_hash);
    CREATE INDEX IF NOT EXISTS idx_track_torrent_map_track_id ON track_torrent_map(track_id);
    CREATE INDEX IF NOT EXISTS idx_track_torrent_map_torrent_hash ON track_torrent_map(torrent_hash);
    CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title);
  `);

  // Migrations for existing databases
  const torrentColumns = database.prepare("PRAGMA table_info('torrents')").all() as { name: string }[];
  const torrentColNames = torrentColumns.map(c => c.name);
  if (!torrentColNames.includes('scope')) {
    database.exec("ALTER TABLE torrents ADD COLUMN scope TEXT DEFAULT 'album'");
  }
  if (!torrentColNames.includes('real_file_list')) {
    database.exec("ALTER TABLE torrents ADD COLUMN real_file_list TEXT");
  }
  if (!torrentColNames.includes('artist_id')) {
    database.exec("ALTER TABLE torrents ADD COLUMN artist_id TEXT REFERENCES artists(id)");
  }
  if (!torrentColNames.includes('torrent_file')) {
    database.exec("ALTER TABLE torrents ADD COLUMN torrent_file TEXT");
  }
  if (!torrentColNames.includes('download_url')) {
    database.exec("ALTER TABLE torrents ADD COLUMN download_url TEXT");
  }

  const atmColumns = database.prepare("PRAGMA table_info('album_torrent_map')").all() as { name: string }[];
  const atmColNames = atmColumns.map(c => c.name);
  if (!atmColNames.includes('track_file_index')) {
    database.exec("ALTER TABLE album_torrent_map ADD COLUMN track_file_index INTEGER");
  }
  if (!atmColNames.includes('album_file_start')) {
    database.exec("ALTER TABLE album_torrent_map ADD COLUMN album_file_start INTEGER");
  }
  if (!atmColNames.includes('album_file_end')) {
    database.exec("ALTER TABLE album_torrent_map ADD COLUMN album_file_end INTEGER");
  }

  // The Better Auth username plugin writes user.display_username on sign-up
  // (normalized from the username); the initial auth migration didn't create
  // it, so existing databases need it added.
  const userColumns = database.prepare("PRAGMA table_info('user')").all() as { name: string }[];
  const userColNames = userColumns.map(c => c.name);
  if (!userColNames.includes('display_username')) {
    database.exec("ALTER TABLE user ADD COLUMN display_username TEXT");
  }

  // album_torrent_map.album_id/track_id and track_torrent_map.track_id used to
  // reference albums(id)/tracks(id). The server no longer caches album/track
  // metadata locally (it proxies to metadata-service), so those FK rows never
  // exist and every insert failed with a FK constraint error. Rebuild both
  // tables without those FKs when they're still present.
  const atmFks = database.prepare("PRAGMA foreign_key_list('album_torrent_map')").all() as { table: string }[];
  if (atmFks.some((f) => f.table === 'albums' || f.table === 'tracks')) {
    database.exec(`
      CREATE TABLE album_torrent_map_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        album_title TEXT NOT NULL,
        artist_name TEXT NOT NULL,
        track_title TEXT,
        album_id TEXT,
        track_id TEXT,
        torrent_hash TEXT NOT NULL REFERENCES torrents(hash),
        magnet_uri TEXT NOT NULL,
        metadata_source TEXT DEFAULT 'unknown',
        track_file_index INTEGER,
        album_file_start INTEGER,
        album_file_end INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO album_torrent_map_new SELECT
        id, album_title, artist_name, track_title, album_id, track_id,
        torrent_hash, magnet_uri, metadata_source, track_file_index,
        album_file_start, album_file_end, created_at
      FROM album_torrent_map;
      DROP TABLE album_torrent_map;
      ALTER TABLE album_torrent_map_new RENAME TO album_torrent_map;
    `);
    database.exec("CREATE INDEX IF NOT EXISTS idx_album_torrent_map_lookup ON album_torrent_map(album_title, artist_name)");
    database.exec("CREATE INDEX IF NOT EXISTS idx_album_torrent_map_album_id ON album_torrent_map(album_id)");
    database.exec("CREATE INDEX IF NOT EXISTS idx_album_torrent_map_torrent_hash ON album_torrent_map(torrent_hash)");
  }

  const ttmFks = database.prepare("PRAGMA foreign_key_list('track_torrent_map')").all() as { table: string }[];
  if (ttmFks.some((f) => f.table === 'tracks')) {
    database.exec(`
      CREATE TABLE track_torrent_map_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL,
        torrent_hash TEXT NOT NULL REFERENCES torrents(hash),
        file_index INTEGER NOT NULL,
        magnet_uri TEXT,
        metadata_source TEXT DEFAULT 'unknown',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO track_torrent_map_new SELECT
        id, track_id, torrent_hash, file_index, magnet_uri, metadata_source, created_at
      FROM track_torrent_map;
      DROP TABLE track_torrent_map;
      ALTER TABLE track_torrent_map_new RENAME TO track_torrent_map;
    `);
    database.exec("CREATE INDEX IF NOT EXISTS idx_track_torrent_map_track_id ON track_torrent_map(track_id)");
    database.exec("CREATE INDEX IF NOT EXISTS idx_track_torrent_map_torrent_hash ON track_torrent_map(torrent_hash)");
  }

  // Dedupe historical rows, then enforce uniqueness so map tables don't grow
  // unbounded on every play. Runs after the FK-rebuild blocks above, which drop
  // and recreate the map tables (along with any indexes) on legacy databases.
  database.exec(`
    DELETE FROM track_torrent_map WHERE id NOT IN (
      SELECT MAX(id) FROM track_torrent_map GROUP BY track_id
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_track_torrent_map_track_id ON track_torrent_map(track_id);
  `);
  database.exec(`
    DELETE FROM album_torrent_map WHERE id NOT IN (
      SELECT MAX(id) FROM album_torrent_map
      GROUP BY album_title, artist_name, COALESCE(track_title, '')
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_album_torrent_map_lookup ON album_torrent_map(album_title, artist_name, track_title);
  `);
  // NULL track_title rows (discography shortcut) bypass uq_album_torrent_map_lookup
  // because SQLite treats NULLs as distinct. Dedupe and enforce per-album.
  database.exec(`
    DELETE FROM album_torrent_map WHERE track_title IS NULL AND id NOT IN (
      SELECT MAX(id) FROM album_torrent_map WHERE track_title IS NULL
      GROUP BY album_title, artist_name
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_album_torrent_map_lookup_null ON album_torrent_map(album_title, artist_name) WHERE track_title IS NULL;
  `);
}

// Remove old, search-only torrents that no map table references. Referenced
// torrents keep their `.torrent` cache; only stale unreferenced rows are
// pruned so the table (and its base64 `.torrent` blobs) stays bounded.
export function pruneTorrents(ttlDays: number): number {
  const database = getSqliteClient();
  const info = database.prepare(`
    DELETE FROM torrents
    WHERE cached_at < datetime('now', '-' || ? || ' days')
      AND hash NOT IN (SELECT torrent_hash FROM album_torrent_map)
      AND hash NOT IN (SELECT torrent_hash FROM track_torrent_map)
  `).run(ttlDays);
  return info.changes;
}

export function closeDb(): void {
  if (client) {
    client.close();
    client = undefined as unknown as Database.Database;
    db = undefined as unknown as BetterSQLite3Database<typeof schema>;
    migrationDone = false;
  }
}
