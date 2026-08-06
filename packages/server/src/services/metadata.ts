import { eq, and, desc } from 'drizzle-orm';
import type {
  SearchResult,
  Album,
  Artist,
  AlbumTorrentLink,
} from '@music-p2p/shared';
import { searchMusic as searchMusicClient, getArtist as getArtistClient, getAlbum as getAlbumClient } from './metadataClient.js';
import { getDb, schema } from '../db/index.js';
import { createChild } from '../logger.js';

const log = createChild('metadata');

export async function searchMusic(query: string): Promise<SearchResult> {
  return searchMusicClient(query);
}

export async function getArtist(artistId: string): Promise<Artist | null> {
  return getArtistClient(artistId);
}

export async function getAlbum(artistId: string, albumId: string): Promise<Album | null> {
  return getAlbumClient(artistId, albumId);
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
      }).onConflictDoUpdate({
        target: schema.trackTorrentMap.trackId,
        set: { torrentHash, fileIndex, magnetUri, metadataSource: source },
      }).run();
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'Failed to save track_torrent_map');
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
    }).onConflictDoUpdate({
      target: [schema.albumTorrentMap.albumTitle, schema.albumTorrentMap.artistName, schema.albumTorrentMap.trackTitle],
      set: { torrentHash, magnetUri, metadataSource: source, trackFileIndex: fileIndex || null },
    }).run();
  } catch (e) {
    log.warn({ err: (e as Error).message }, 'Failed to save album_torrent_map');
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
