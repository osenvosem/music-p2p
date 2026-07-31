import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';

export const artists = sqliteTable('artists', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  source: text('source').default('unknown'),
  aliases: text('aliases'),
  realName: text('real_name'),
  imageUrl: text('image_url'),
  musicbrainzId: text('musicbrainz_id'),
  discogsId: text('discogs_id'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});

export const albums = sqliteTable('albums', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  source: text('source').default('unknown'),
  artistId: text('artist_id').notNull(),
  artistName: text('artist_name').notNull(),
  year: text('year'),
  format: text('format'),
  label: text('label'),
  imageUrl: text('image_url'),
  barcode: text('barcode'),
  musicbrainzId: text('musicbrainz_id'),
  discogsId: text('discogs_id'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});

export const tracks = sqliteTable('tracks', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  albumId: text('album_id').notNull(),
  position: integer('position').notNull(),
  duration: text('duration'),
  source: text('source').default('unknown'),
  musicbrainzId: text('musicbrainz_id'),
  discogsId: text('discogs_id'),
  magnetUri: text('magnet_uri'),
  torrentHash: text('torrent_hash'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});

export const torrents = sqliteTable('torrents', {
  hash: text('hash').primaryKey(),
  name: text('name').notNull(),
  size: integer('size').notNull(),
  seeders: integer('seeders').default(0),
  leechers: integer('leechers').default(0),
  scope: text('scope').default('album'),
  filesList: text('files_list'),
  realFileList: text('real_file_list'),
  magnetUri: text('magnet_uri'),
  torrentFile: text('torrent_file'),
  downloadUrl: text('download_url'),
  metadataSource: text('metadata_source').default('unknown'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  artistId: text('artist_id').references(() => artists.id),
  cachedAt: text('cached_at').default('CURRENT_TIMESTAMP'),
});

export const albumTorrentMap = sqliteTable('album_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  albumTitle: text('album_title').notNull(),
  artistName: text('artist_name').notNull(),
  trackTitle: text('track_title'),
  albumId: text('album_id').references(() => albums.id),
  trackId: text('track_id').references(() => tracks.id),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  magnetUri: text('magnet_uri').notNull(),
  metadataSource: text('metadata_source').default('unknown'),
  trackFileIndex: integer('track_file_index'),
  albumFileStart: integer('album_file_start'),
  albumFileEnd: integer('album_file_end'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});

export const trackTorrentMap = sqliteTable('track_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  trackId: text('track_id').notNull().references(() => tracks.id),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  fileIndex: integer('file_index').notNull(),
  magnetUri: text('magnet_uri'),
  metadataSource: text('metadata_source').default('unknown'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});
