import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const artists = sqliteTable('artists', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  source: text('source').default('unknown'),
  aliases: text('aliases'),
  realName: text('real_name'),
  imageUrl: text('image_url'),
  musicbrainzId: text('musicbrainz_id'),
  discogsId: text('discogs_id'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  index('idx_artists_name').on(t.name),
  index('idx_artists_musicbrainz').on(t.musicbrainzId),
  index('idx_artists_discogs').on(t.discogsId),
]);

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
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  index('idx_albums_artist_id').on(t.artistId),
  index('idx_albums_title').on(t.title),
  index('idx_albums_artist_name').on(t.artistName),
  index('idx_albums_musicbrainz').on(t.musicbrainzId),
  index('idx_albums_discogs').on(t.discogsId),
]);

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
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  index('idx_tracks_album_id').on(t.albumId),
  index('idx_tracks_title').on(t.title),
]);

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
  cachedAt: text('cached_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  index('idx_torrents_artist').on(t.artistName),
  index('idx_torrents_album').on(t.albumTitle),
  index('idx_torrents_artist_id').on(t.artistId),
  index('idx_torrents_scope').on(t.scope),
  index('idx_torrents_seeders').on(t.seeders),
]);

export const albumTorrentMap = sqliteTable('album_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  albumTitle: text('album_title').notNull(),
  artistName: text('artist_name').notNull(),
  trackTitle: text('track_title'),
  // albumId/trackId are MusicBrainz UUIDs used as lookup keys, not FKs:
  // the server no longer caches album/track metadata locally (it proxies to
  // metadata-service), so albums.id/tracks.id rows never exist.
  albumId: text('album_id'),
  trackId: text('track_id'),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  magnetUri: text('magnet_uri').notNull(),
  metadataSource: text('metadata_source').default('unknown'),
  trackFileIndex: integer('track_file_index'),
  albumFileStart: integer('album_file_start'),
  albumFileEnd: integer('album_file_end'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  index('idx_album_torrent_map_lookup').on(t.albumTitle, t.artistName),
  index('idx_album_torrent_map_album_id').on(t.albumId),
  index('idx_album_torrent_map_torrent_hash').on(t.torrentHash),
  uniqueIndex('uq_album_torrent_map_lookup').on(t.albumTitle, t.artistName, t.trackTitle),
  uniqueIndex('uq_album_torrent_map_lookup_null').on(t.albumTitle, t.artistName).where(sql`track_title IS NULL`),
]);

export const trackTorrentMap = sqliteTable('track_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  trackId: text('track_id').notNull(),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  fileIndex: integer('file_index').notNull(),
  magnetUri: text('magnet_uri'),
  metadataSource: text('metadata_source').default('unknown'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  index('idx_track_torrent_map_track_id').on(t.trackId),
  index('idx_track_torrent_map_torrent_hash').on(t.torrentHash),
  uniqueIndex('uq_track_torrent_map_track_id').on(t.trackId),
]);

const epochMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  username: text('username').unique(),
  displayUsername: text('display_username'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  token: text('token').notNull().unique(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
}, (t) => [index('idx_session_user_id').on(t.userId)]);

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
}, (t) => [index('idx_account_user_id').on(t.userId)]);

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
}, (t) => [index('idx_verification_identifier').on(t.identifier)]);

export const playHistory = sqliteTable('play_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  trackId: text('track_id').notNull(),
  trackTitle: text('track_title').notNull(),
  trackPosition: integer('track_position'),
  albumId: text('album_id'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  albumImageUrl: text('album_image_url'),
  playedAt: text('played_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  index('idx_play_history_user').on(t.userId, t.playedAt),
  uniqueIndex('uq_play_history_user_track').on(t.userId, t.trackId),
]);

export const trackLikes = sqliteTable('track_likes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  trackId: text('track_id').notNull(),
  trackTitle: text('track_title').notNull(),
  trackPosition: integer('track_position'),
  albumId: text('album_id'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  albumImageUrl: text('album_image_url'),
  likedAt: text('liked_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  uniqueIndex('uq_track_likes_user_track').on(t.userId, t.trackId),
  index('idx_track_likes_user').on(t.userId, t.likedAt),
]);
