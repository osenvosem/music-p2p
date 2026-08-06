import { desc, or, eq, sql } from 'drizzle-orm';
import { getDb, getSqliteClient, schema } from '../db/index.js';
import { isLive, detectScope } from './prowlarr.js';
import { scoreTorrentForAlbum, normalizeTrackTitle, findMatchingFileIndex, calculateMatchScore } from './matching.js';
import type { PlayRequest, PlayResponse, TorrentResult } from '@music-p2p/shared';

export { scoreTorrentForAlbum, normalizeTrackTitle, calculateMatchScore, commonPrefixOf, findMatchingFileIndex, stripLeadingTags } from './matching.js';

export async function prepareTorrent(
  playRequest: PlayRequest
): Promise<PlayResponse | null> {
  const { trackTitle, artist, albumTitle } = playRequest;

  // Check for discography shortcut
  const discographyResult = await checkDiscographyShortcut(artist, albumTitle, trackTitle);
  if (discographyResult) return discographyResult;

  const bestTorrent = await getBestCachedTorrent(artist, albumTitle);

  if (!bestTorrent) {
    return null;
  }

  const magnetUri = bestTorrent.magnetUri || `magnet:?xt=urn:btih:${bestTorrent.hash}`;

  const files = bestTorrent.files;
  const selectedFileIndex = findMatchingFileIndex(files, trackTitle);

  if (selectedFileIndex === -1) {
    return null;
  }

  return {
    torrentHash: bestTorrent.hash,
    torrentName: bestTorrent.name,
    files,
    selectedFileIndex,
    magnetUri,
    scope: detectScope(bestTorrent.name),
    isLive: isLive(bestTorrent.name),
  };
}

async function checkDiscographyShortcut(
  artistName: string,
  albumTitle: string,
  trackTitle: string
): Promise<PlayResponse | null> {
  const db = getDb();
  const sqlite = getSqliteClient();

  // Find artist in DB
  const artist = sqlite.prepare(
    "SELECT * FROM artists WHERE LOWER(name) = LOWER(?)"
  ).get(artistName) as { id: string } | undefined;

  if (!artist) return null;

  // Find discography torrents for this artist
  const discography = sqlite.prepare(
    "SELECT * FROM torrents WHERE artist_id = ? AND scope = 'discography' ORDER BY seeders DESC LIMIT 5"
  ).all(artist.id) as { hash: string; name: string; realFileList: string | null; filesList: string | null; magnetUri: string | null }[];

  for (const torrent of discography) {
    const fileLists = torrent.realFileList || torrent.filesList;
    if (!fileLists) continue;

    const files: { path: string; size: number; index: number }[] = JSON.parse(fileLists);
    const albumFiles = findAlbumInFiles(files, albumTitle);
    if (!albumFiles) continue;

    const trackFileIndex = findTrackInFiles(albumFiles.files, trackTitle);
    if (trackFileIndex === -1) continue;

    const magnetUri = torrent.magnetUri || `magnet:?xt=urn:btih:${torrent.hash}`;

    // Save album_torrent_map entry for future instant lookups
    db.insert(schema.albumTorrentMap).values({
      albumTitle: albumTitle,
      artistName: artistName,
      torrentHash: torrent.hash,
      magnetUri,
      albumFileStart: albumFiles.startIndex,
      albumFileEnd: albumFiles.endIndex,
      trackFileIndex,
      metadataSource: 'discography-shortcut',
    }).run();

    return {
      torrentHash: torrent.hash,
      torrentName: torrent.name,
      files,
      selectedFileIndex: trackFileIndex,
      magnetUri,
      scope: 'discography',
      isLive: isLive(torrent.name),
    };
  }

  return null;
}

function findAlbumInFiles(
  files: { path: string; size: number; index: number }[],
  albumTitle: string
): { files: { path: string; size: number; index: number }[]; startIndex: number; endIndex: number } | null {
  const normalized = normalizeTrackTitle(albumTitle);
  let startIndex = -1;
  let endIndex = -1;
  const albumFiles: { path: string; size: number; index: number }[] = [];

  for (const file of files) {
    const pathParts = file.path.split('/');
    const folderName = pathParts.length > 1 ? pathParts[0] : '';
    const fileName = pathParts[pathParts.length - 1]?.replace(/\.[^.]+$/, '') || '';

    const folderNormalized = normalizeTrackTitle(folderName);
    if (folderNormalized.includes(normalized) || normalized.includes(folderNormalized)) {
      if (startIndex === -1) startIndex = file.index;
      endIndex = file.index;
      albumFiles.push(file);
    }
  }

  if (albumFiles.length === 0) {
    // Try flat structure: match by filename prefix
    for (const file of files) {
      const fileName = file.path.replace(/\.[^.]+$/, '').split('/').pop() || '';
      if (normalizeTrackTitle(fileName).includes(normalized)) {
        if (startIndex === -1) startIndex = file.index;
        endIndex = file.index;
        albumFiles.push(file);
      }
    }
  }

  return albumFiles.length > 0 ? { files: albumFiles, startIndex, endIndex } : null;
}

function findTrackInFiles(
  files: { path: string; size: number; index: number }[],
  trackTitle: string
): number {
  const normalized = normalizeTrackTitle(trackTitle);
  let bestIndex = -1;
  let bestScore = 0;

  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.mp3')) continue;
    const fileName = normalizeTrackTitle(file.path.replace(/\.[^.]+$/, ''));
    const score = calculateMatchScore(normalized, fileName);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = file.index;
    }
  }

  return bestIndex >= 0 ? bestIndex : (files[0]?.index ?? -1);
}

async function getBestCachedTorrent(
  artist: string,
  albumTitle: string
): Promise<TorrentResult | null> {
  const db = getDb();
  const torrents = db
    .select()
    .from(schema.torrents)
    .where(or(
      eq(schema.torrents.artistName, artist),
      sql`lower(${schema.torrents.name}) LIKE ${'%' + albumTitle.toLowerCase() + '%'}`,
      sql`lower(${schema.torrents.name}) LIKE ${'%' + artist.toLowerCase() + '%'}`,
    ))
    .orderBy(desc(schema.torrents.seeders))
    .limit(100)
    .all();

  let best: { result: TorrentResult; score: number } | null = null;

  for (const t of torrents) {
    const score = scoreTorrentForAlbum(t.name, artist, albumTitle);
    if (score <= 0) continue;

    const result: TorrentResult = {
      hash: t.hash,
      name: t.name,
      size: t.size,
      seeders: t.seeders ?? 0,
      leechers: t.leechers ?? 0,
      contentType: '',
      files: t.filesList ? JSON.parse(t.filesList) : [],
      magnetUri: t.magnetUri ?? undefined,
    };

    if (
      !best ||
      score > best.score ||
      (score === best.score && result.seeders > best.result.seeders)
    ) {
      best = { result, score };
    }
  }

  return best ? best.result : null;
}
