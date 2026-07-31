import { eq, and, desc } from 'drizzle-orm';
import type {
  SearchResult,
  TrackSearchResult,
  MusicResult,
  Artist,
  Album,
  MetadataProvider,
  AlbumTorrentLink,
} from '@music-p2p/shared';
import { musicbrainzService } from './musicbrainz.js';
import { audioDbService } from './audiodb.js';
import { getDb, getSqliteClient, schema } from '../db/index.js';

const providers: MetadataProvider[] = [musicbrainzService, audioDbService];

async function tryEach<T>(
  fn: (provider: MetadataProvider) => Promise<T | null>,
  providersList: MetadataProvider[] = providers
): Promise<{ result: T | null; source: string }> {
  for (const provider of providersList) {
    try {
      const result = await fn(provider);
      if (result !== null) {
        return { result, source: provider.getProviderName() };
      }
    } catch (err) {
      console.warn(`Provider ${provider.getProviderName()} failed:`, err);
    }
  }
  return { result: null, source: 'none' };
}

export async function searchMusic(query: string): Promise<SearchResult> {
  const dbResult = searchDbCache(query);
  if (dbResult) return dbResult;

  const { result, source } = await tryEach((p) => p.searchMusic(query));
  if (result) {
    cacheToDb(result);
    return result;
  }
  return { query, tracks: [], artists: [], albums: [], source: 'none' };
}

function searchDbCache(query: string): SearchResult | null {
  const sqlite = getSqliteClient();
  const lowerQuery = query.toLowerCase();

  const artistRows = sqlite.prepare(
    "SELECT * FROM artists WHERE LOWER(name) LIKE ? LIMIT 5"
  ).all(`%${lowerQuery}%`);

  const albumRows = sqlite.prepare(
    "SELECT a.*, ar.name as artist_name FROM albums a LEFT JOIN artists ar ON a.artist_id = ar.id WHERE LOWER(a.title) LIKE ? LIMIT 15"
  ).all(`%${lowerQuery}%`);

  const trackRows = sqlite.prepare(
    "SELECT t.*, a.title as album_title, a.artist_name FROM tracks t LEFT JOIN albums a ON t.album_id = a.id WHERE LOWER(t.title) LIKE ? LIMIT 10"
  ).all(`%${lowerQuery}%`);

  if (artistRows.length === 0 && albumRows.length === 0 && trackRows.length === 0) {
    return null;
  }

  return {
    query,
    tracks: trackRows.map(rowToTrackSearchResult),
    artists: artistRows.map(rowToArtistResult),
    albums: albumRows.map(rowToAlbumResult),
    source: 'cache',
  };
}

function rowToTrackSearchResult(row: any): TrackSearchResult {
  return {
    id: row.id,
    title: row.title,
    albumId: row.album_id || row.albumId || '',
    albumTitle: row.album_title || row.albumTitle || '',
    artistName: row.artist_name || row.artistName || '',
    artistId: row.artist_id || row.artistId || '',
    position: row.position || 0,
    duration: row.duration || undefined,
    musicbrainzId: row.musicbrainz_id || undefined,
    source: 'cache',
  };
}

function rowToArtistResult(row: any): MusicResult {
  return {
    type: 'artist',
    id: row.id,
    name: row.name,
    source: 'cache',
    musicbrainzId: row.musicbrainz_id || undefined,
  };
}

function rowToAlbumResult(row: any): MusicResult {
  return {
    type: 'album',
    id: row.id,
    name: row.title,
    artist: row.artist_name || row.artistName,
    year: row.year,
    coverArt: row.image_url || undefined,
    source: 'cache',
    musicbrainzId: row.musicbrainz_id || undefined,
  };
}

function cacheToDb(result: SearchResult): void {
  // Individual entities are cached by each provider's getArtist/getAlbum
  // No additional caching needed at this layer
}

export async function getArtist(artistId: string): Promise<Artist | null> {
  const { result } = await tryEach((p) => p.getArtist(artistId));
  return result;
}

export async function getAlbum(albumId: string): Promise<Album | null> {
  const { result } = await tryEach((p) => p.getAlbum(albumId));
  return result;
}

export async function saveTorrentLink(
  albumTitle: string,
  artistName: string,
  trackTitle: string,
  torrentHash: string,
  magnetUri: string,
  source: string,
  albumId?: string,
  trackId?: string,
  fileIndex?: number
): Promise<void> {
  const db = getDb();

  if (trackId && fileIndex !== undefined) {
    try {
      db.insert(schema.trackTorrentMap).values({
        trackId,
        torrentHash,
        fileIndex,
        magnetUri,
        metadataSource: source,
      }).run();
    } catch (e) {
      // Track might not exist in DB yet (e.g., from search results)
      console.warn('[metadata] Failed to save track_torrent_map (FK constraint):', (e as Error).message);
    }
  }

  db.insert(schema.albumTorrentMap).values({
    albumTitle,
    artistName,
    trackTitle,
    albumId: albumId || null,
    trackId: trackId || null,
    torrentHash,
    magnetUri,
    metadataSource: source,
    trackFileIndex: fileIndex || null,
  }).run();
}

export function getTrackTorrentLink(trackId: string): {
  torrentHash: string;
  fileIndex: number;
  magnetUri: string | null;
} | null {
  const db = getDb();
  const row = db
    .select()
    .from(schema.trackTorrentMap)
    .where(eq(schema.trackTorrentMap.trackId, trackId))
    .orderBy(desc(schema.trackTorrentMap.createdAt))
    .limit(1)
    .get();

  if (!row) return null;
  return {
    torrentHash: row.torrentHash,
    fileIndex: row.fileIndex,
    magnetUri: row.magnetUri,
  };
}

export function getSavedTorrentLink(
  albumTitle: string,
  artistName: string,
  trackTitle?: string
): AlbumTorrentLink | null {
  const db = getDb();

  if (trackTitle) {
    const row = db
      .select()
      .from(schema.albumTorrentMap)
      .where(
        and(
          eq(schema.albumTorrentMap.albumTitle, albumTitle),
          eq(schema.albumTorrentMap.artistName, artistName),
          eq(schema.albumTorrentMap.trackTitle, trackTitle)
        )
      )
      .orderBy(desc(schema.albumTorrentMap.createdAt))
      .limit(1)
      .get();

    if (row) return rowToLink(row);
  }

  const row = db
    .select()
    .from(schema.albumTorrentMap)
    .where(
      and(
        eq(schema.albumTorrentMap.albumTitle, albumTitle),
        eq(schema.albumTorrentMap.artistName, artistName)
      )
    )
    .orderBy(desc(schema.albumTorrentMap.createdAt))
    .limit(1)
    .get();

  if (row) return rowToLink(row);
  return null;
}

export function getSavedTorrentLinksForAlbum(
  albumTitle: string,
  artistName: string
): AlbumTorrentLink[] {
  const db = getDb();
  const rows = db
    .select()
    .from(schema.albumTorrentMap)
    .where(
      and(
        eq(schema.albumTorrentMap.albumTitle, albumTitle),
        eq(schema.albumTorrentMap.artistName, artistName)
      )
    )
    .orderBy(desc(schema.albumTorrentMap.createdAt))
    .all();

  return rows.map(rowToLink);
}

function rowToLink(row: typeof schema.albumTorrentMap.$inferSelect): AlbumTorrentLink {
  return {
    albumId: row.albumId || '',
    trackId: row.trackId || '',
    torrentHash: row.torrentHash,
    magnetUri: row.magnetUri,
    fileIndex: row.trackFileIndex || undefined,
    albumFileStart: row.albumFileStart || undefined,
    albumFileEnd: row.albumFileEnd || undefined,
    source: row.metadataSource || 'unknown',
  };
}
