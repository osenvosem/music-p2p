import { desc } from 'drizzle-orm';
import { getDb, getSqliteClient, schema } from '../db/index.js';
import { isLive, detectScope } from './prowlarr.js';
import type { PlayRequest, PlayResponse, TorrentResult } from '@music-p2p/shared';

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'with',
  'at', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'it', 'its', 'this', 'that', 'not', 'but',
]);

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

function stripLeadingTags(name: string): string {
  return name
    .replace(/^\s*\([^)]*\)\s*/, '')
    .replace(/^\s*\[[^\]]*\]\s*/, '');
}

export function scoreTorrentForAlbum(
  torrentName: string,
  artist: string,
  albumTitle: string
): number {
  const artistNorm = normalizeTrackTitle(artist);
  const albumNorm = normalizeTrackTitle(albumTitle);
  const stripped = stripLeadingTags(torrentName);
  const nameNorm = normalizeTrackTitle(stripped);

  // If the torrent declares an artist prefix before the first dash
  // ("Artist - ..."), it must match the requested artist. A missing prefix is
  // fine — score the album title against the full name (e.g. "Master of
  // Puppets (1986)").
  const dashIdx = stripped.search(/[-–—]/);
  if (dashIdx > 0) {
    const declaredArtist = normalizeTrackTitle(
      stripped.slice(0, dashIdx).replace(/\[[^\]]*\]/g, ' ')
    );
    const sameArtist =
      declaredArtist.includes(artistNorm) || artistNorm.includes(declaredArtist);
    if (!sameArtist) return 0;
    const albumPart = normalizeTrackTitle(stripped.slice(dashIdx + 1));
    return calculateMatchScore(albumNorm, albumPart);
  }

  // No dash separator: if the name starts with the artist name, treat that as
  // an artist prefix (e.g. "Metallica Ride The Lightning") so a self-titled
  // album request doesn't false-match on the artist word alone.
  if (artistNorm && nameNorm.startsWith(artistNorm)) {
    const albumPart = nameNorm.slice(artistNorm.length).trim();
    return calculateMatchScore(albumNorm, albumPart);
  }

  return calculateMatchScore(albumNorm, nameNorm);
}

async function getBestCachedTorrent(
  artist: string,
  albumTitle: string
): Promise<TorrentResult | null> {
  const db = getDb();
  const torrents = db
    .select()
    .from(schema.torrents)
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

function findMatchingFileIndex(
  files: TorrentResult['files'],
  trackTitle: string
): number {
  const normalized = normalizeTrackTitle(trackTitle);

  // Strip the album/artist prefix common to all files so a track title only
  // matches its own file (otherwise "Ride the Lightning" matches every file
  // that begins "Metallica Ride the Lightning 0X ..." and the first wins).
  const mp3Files = files.filter((f) => f.path.toLowerCase().endsWith('.mp3'));
  if (mp3Files.length === 0) return -1;
  const commonPrefix = commonPrefixOf(mp3Files.map((f) => f.path));
  const stripped = mp3Files.map((f) => ({
    file: f,
    name: normalizeTrackTitle(f.path.slice(commonPrefix.length)),
  }));

  let bestIndex = -1;
  let bestScore = 0;

  for (const s of stripped) {
    const score = calculateMatchScore(normalized, s.name);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = s.file.index;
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

function commonPrefixOf(strs: string[]): string {
  if (strs.length === 0) return '';
  let prefix = strs[0];
  for (const s of strs) {
    let i = 0;
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix;
}

function normalizeTrackTitle(title: string): string {
  return title
    .toLowerCase()
    // Strip all quote-like characters — straight (' "), typographic
    // (‘ ’ “ ” ‚ ‛ ‟ ` ´ ˊ ˮ ʹ ʺ), and HTML entities (&rsquo; &lsquo; &quot; &apos; &ldquo; &rdquo;)
    // that MusicBrainz/metadata returns but torrent file names use as plain quotes.
    .replace(/'|"|[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2032\u2033\u00B4\u0060\u2035\u2036\u02B9\u02BA\u02BC\u02C8\u02DD]/g, '')
    .replace(/&(rsquo|lsquo|ldquo|rdquo|quot|apos|#39|#8217|#8216);/g, '')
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

  const trackWords = track.split(' ').filter((w) => !STOPWORDS.has(w));
  const fileWords = normalizedFilename.split(' ').filter((w) => !STOPWORDS.has(w));
  let matches = 0;

  for (const word of trackWords) {
    if (word.length > 2 && fileWords.some((fw) => fw.includes(word))) {
      matches++;
    }
  }

  return trackWords.length > 0 ? (matches / trackWords.length) * 80 : 0;
}
