import { desc } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import type { PlayRequest, PlayResponse, TorrentResult } from '@music-p2p/shared';

export async function prepareTorrent(
  playRequest: PlayRequest
): Promise<PlayResponse | null> {
  const { trackTitle, artist, albumTitle } = playRequest;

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
  };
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
        contentType: t.contentType ?? '',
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
