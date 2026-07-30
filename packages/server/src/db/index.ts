import Database from 'better-sqlite3';
import { drizzle, BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import * as schema from './schema.js';

export { schema };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DB_PATH = path.join(__dirname, '../../../data/music-p2p.db');

let client: Database.Database;
let db: BetterSQLite3Database<typeof schema>;

export function dbPathReset(): void {
  if (fs.existsSync(DB_PATH)) {
    fs.unlinkSync(DB_PATH);
  }
  const walPath = DB_PATH + '-wal';
  const shmPath = DB_PATH + '-shm';
  if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
  if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath);
}

export function getDb(): BetterSQLite3Database<typeof schema> {
  if (!db) {
    const dbDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    client = new Database(DB_PATH);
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
      content_type TEXT,
      files_list TEXT,
      magnet_uri TEXT,
      metadata_source TEXT DEFAULT 'unknown',
      album_title TEXT,
      artist_name TEXT,
      cached_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS album_torrent_map (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      album_title TEXT NOT NULL,
      artist_name TEXT NOT NULL,
      track_title TEXT,
      album_id TEXT,
      track_id TEXT,
      torrent_hash TEXT NOT NULL,
      magnet_uri TEXT NOT NULL,
      metadata_source TEXT DEFAULT 'unknown',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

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
  `);
}

export function closeDb(): void {
  if (client) {
    client.close();
    client = undefined as unknown as Database.Database;
    db = undefined as unknown as BetterSQLite3Database<typeof schema>;
  }
}
