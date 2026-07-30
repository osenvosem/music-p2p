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
  contentType: text('content_type'),
  filesList: text('files_list'),
  magnetUri: text('magnet_uri'),
  metadataSource: text('metadata_source').default('unknown'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  cachedAt: text('cached_at').default('CURRENT_TIMESTAMP'),
});

export const albumTorrentMap = sqliteTable('album_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  albumTitle: text('album_title').notNull(),
  artistName: text('artist_name').notNull(),
  trackTitle: text('track_title'),
  albumId: text('album_id'),
  trackId: text('track_id'),
  torrentHash: text('torrent_hash').notNull(),
  magnetUri: text('magnet_uri').notNull(),
  metadataSource: text('metadata_source').default('unknown'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});
