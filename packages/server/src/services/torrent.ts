import { desc } from 'drizzle-orm';
import { getDb, getSqliteClient, schema } from '../db/index.js';
import { isLive, detectScope } from './prowlarr.js';
import type { PlayRequest, PlayResponse, TorrentResult } from '@music-p2p/shared';

export async function prepareTorrent(
  playRequest: PlayRequest
): Promise<PlayResponse | null> {
  const { trackTitle, artist, albumTitle } = playRequest;

  // Check for discography shortcut
  const discographyResult = await checkDiscographyShortcut(artist, albumTitle, trackTitle);
  if (discographyResult) return discographyResult;

  const searchQueries = [
    `${artist} ${albumTitle} 320`,
    `${artist} ${albumTitle}`,
    `${albumTitle} 320`,
  ];

  let bestTorrent: TorrentResult | null = null;

  for (const query of searchQueries) {
    const cached = await getCachedTorrentForQuery(query);
    if (cached) {
      bestTorrent = cached;
      break;
    }
  }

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

async function getCachedTorrentForQuery(query: string): Promise<TorrentResult | null> {
  const parts = query.split(' ');
  const keywords = parts.filter((p) => p.length > 2);

  const db = getDb();
  const torrents = db
    .select()
    .from(schema.torrents)
    .orderBy(desc(schema.torrents.seeders))
    .limit(100)
    .all();

  for (const t of torrents) {
    const name = t.name.toLowerCase();
    if (keywords.every((k) => name.includes(k.toLowerCase()))) {
      return {
        hash: t.hash,
        name: t.name,
        size: t.size,
        seeders: t.seeders ?? 0,
        leechers: t.leechers ?? 0,
        contentType: '',
        files: t.filesList ? JSON.parse(t.filesList) : [],
        magnetUri: t.magnetUri ?? undefined,
      };
    }
  }

  return null;
}

function findMatchingFileIndex(
  files: TorrentResult['files'],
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

  // If no track-level match, accept the first mp3 file (album torrent)
  if (bestIndex === -1) {
    for (const file of files) {
      if (file.path.toLowerCase().endsWith('.mp3')) {
        return file.index;
      }
    }
  }

  return bestIndex;
}

function normalizeTrackTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b\d+\s*[\.\-]\s*/g, '')
    .replace(/[\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function calculateMatchScore(track: string, filename: string): number {
  const normalizedFilename = normalizeTrackTitle(filename);
  if (normalizedFilename.includes(track)) return 100;
  if (track.includes(normalizedFilename)) return 90;

  const trackWords = track.split(' ');
  const fileWords = normalizedFilename.split(' ');
  let matches = 0;

  for (const word of trackWords) {
    if (word.length > 2 && fileWords.some((fw) => fw.includes(word))) {
      matches++;
    }
  }

  return trackWords.length > 0 ? (matches / trackWords.length) * 80 : 0;
}
