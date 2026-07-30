import { eq, and, desc } from 'drizzle-orm';
import type {
  SearchResult,
  Artist,
  Album,
  MetadataProvider,
  AlbumTorrentLink,
} from '@music-p2p/shared';
import { musicbrainzService } from './musicbrainz.js';
import { audioDbService } from './audiodb.js';
import { getDb, schema } from '../db/index.js';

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
  const { result } = await tryEach((p) => p.searchMusic(query));
  if (result) return result;
  return { query, results: [], source: 'none' };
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
  trackId?: string
): Promise<void> {
  const db = getDb();

  if (albumId && trackId) {
    db.update(schema.tracks).set({
      magnetUri,
      torrentHash,
    }).where(eq(schema.tracks.id, trackId)).run();
  }

  db.insert(schema.albumTorrentMap).values({
    albumTitle,
    artistName,
    trackTitle,
    torrentHash,
    magnetUri,
    metadataSource: source,
  }).run();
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
    artistName: row.artistName,
    albumTitle: row.albumTitle,
    trackTitle: row.trackTitle || '',
    source: row.metadataSource || 'unknown',
  };
}
