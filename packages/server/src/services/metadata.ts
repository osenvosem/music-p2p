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

export function normalizeSearchKey(value: string | null | undefined): string {
  return (value || '')
    .toLowerCase()
    .replace(/[\s.]+/g, ' ')
    .trim();
}

// Artist keys ignore a leading article so "The Offspring" and "Offspring"
// collapse to the same artist.
export function normalizeArtistKey(value: string | null | undefined): string {
  return normalizeSearchKey(value).replace(/^(the|a|an)\s+/, '');
}

// Providers can return the same logical album/artist under different ids (case
// or punctuation variants, or duplicate entries with/without cover art).
// Collapse them by a normalized name key, keeping the entry with cover art.
export function dedupeSearchResult(result: SearchResult): SearchResult {
  const artistMap = new Map<string, MusicResult>();
  for (const artist of result.artists) {
    const key = normalizeArtistKey(artist.name);
    const existing = artistMap.get(key);
    if (!existing || (!existing.coverArt && artist.coverArt)) artistMap.set(key, artist);
  }

  const albumMap = new Map<string, MusicResult>();
  for (const album of result.albums) {
    const key = `${normalizeSearchKey(album.name)}|${normalizeArtistKey(album.artist)}`;
    const existing = albumMap.get(key);
    if (!existing || (!existing.coverArt && album.coverArt)) albumMap.set(key, album);
  }

  const seenTracks = new Set<string>();
  const tracks = result.tracks.filter((t) => {
    if (seenTracks.has(t.id)) return false;
    seenTracks.add(t.id);
    return true;
  });

  return { ...result, artists: [...artistMap.values()], albums: [...albumMap.values()], tracks };
}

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
  // Try each provider in order, skipping empty results so a rate-limited or
  // empty MusicBrainz response falls through to AudioDB. Always consult the
  // providers so a partial DB cache hit (e.g. a lone cached artist) can never
  // short-circuit the complete provider result.
  let firstResult: SearchResult | null = null;
  for (const provider of providers) {
    try {
      const result = await provider.searchMusic(query);
      // Always cache results so getAlbum/getArtist can find them later
      if (result && (result.tracks.length > 0 || result.artists.length > 0 || result.albums.length > 0)) {
        const deduped = dedupeSearchResult(result);
        cacheToDb(deduped);
        if (!firstResult) firstResult = deduped;
      }
    } catch (err) {
      console.warn(`Provider ${provider.getProviderName()} failed:`, err);
    }
  }

  if (firstResult) return firstResult;

  // Every provider returned nothing — fall back to whatever is cached locally
  const dbResult = searchDbCache(query);
  if (dbResult) return dedupeSearchResult(dbResult);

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
    "SELECT t.*, a.title as album_title, a.artist_name, a.image_url as album_image_url FROM tracks t LEFT JOIN albums a ON t.album_id = a.id WHERE LOWER(t.title) LIKE ? LIMIT 10"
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
    albumImageUrl: row.album_image_url || undefined,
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
    coverArt: row.image_url || undefined,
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
  const db = getDb();

  // Cache artists from search results so getArtist() can return from cache
  for (const artist of result.artists) {
    if (artist.type === 'artist') {
      try {
        db.insert(schema.artists).values({
          id: artist.id,
          name: artist.name,
          musicbrainzId: artist.musicbrainzId || null,
          source: artist.source || 'unknown',
          imageUrl: artist.coverArt || null,
        }).onConflictDoNothing().run();
      } catch { /* ignore FK or constraint errors */ }
    }
  }

  // Cache albums from search results so getAlbum() can return from cache
  for (const album of result.albums) {
    if (album.type === 'album') {
      try {
        db.insert(schema.albums).values({
          id: album.id,
          title: album.name,
          artistId: album.artistId || '',
          artistName: album.artist || '',
          year: album.year || null,
          format: album.format || null,
          label: album.label || null,
          imageUrl: album.coverArt || null,
          musicbrainzId: album.musicbrainzId || album.id,
          source: album.source || 'unknown',
        }).onConflictDoNothing().run();
      } catch { /* ignore FK or constraint errors */ }
    }
  }

  // Cache tracks from search results
  for (const track of result.tracks) {
    try {
      db.insert(schema.tracks).values({
        id: track.id,
        title: track.title,
        albumId: track.albumId || '',
        position: track.position || 0,
        duration: track.duration || null,
        musicbrainzId: track.musicbrainzId || null,
        source: track.source || 'unknown',
      }).onConflictDoNothing().run();
    } catch { /* ignore FK or constraint errors */ }
  }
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

  try {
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
  } catch (e) {
    // Album/track might not exist in DB yet (e.g., album fetched from API directly)
    console.warn('[metadata] Failed to save album_torrent_map (FK constraint):', (e as Error).message);
  }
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
