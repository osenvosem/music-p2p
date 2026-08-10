const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'with',
  'at', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'it', 'its', 'this', 'that', 'not', 'but',
]);

export type TorrentStreamFileLike = { path: string; size: number; index: number };

export function normalizeTrackTitle(title: string): string {
  return title
    .replace(/\.(mp3|flac|m4a|aac|ogg|wav|ape|opus)$/i, '')
    .toLowerCase()
    .replace(/'|"|[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2032\u2033\u00B4\u0060\u2035\u2036\u02B9\u02BA\u02BC\u02C8\u02DD]/g, '')
    .replace(/&(rsquo|lsquo|ldquo|rdquo|quot|apos|#39|#8217|#8216);/g, '')
    .replace(/\u2026/g, '...')
    .replace(/\.{2,}/g, ' ')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b\d+\s*[\.\-]\s*/g, '')
    .replace(/[\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripLeadingTags(name: string): string {
  return name
    .replace(/^\s*\([^)]*\)\s*/, '')
    .replace(/^\s*\[[^\]]*\]\s*/, '');
}

export function calculateMatchScore(track: string, filename: string): number {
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

export function commonPrefixOf(strs: string[]): string {
  if (strs.length === 0) return '';
  let prefix = strs[0];
  for (const s of strs) {
    let i = 0;
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix;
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

  if (artistNorm && nameNorm.startsWith(artistNorm)) {
    const albumPart = nameNorm.slice(artistNorm.length).trim();
    return calculateMatchScore(albumNorm, albumPart);
  }

  return calculateMatchScore(albumNorm, nameNorm);
}

/**
 * Score a torrent name for mp3-320 suitability. Higher is better.
 * Used as a tiebreaker when album-name scores are equal.
 *   +2 — explicit 320kbps/mp3 markers (ideal target)
 *   +1 — generic mp3 marker
 *   -1 — film/documentary/soundtrack (wrong release type)
 *   -2 — lossless/hi-res (not mp3)
 */
export function formatScore(name: string): number {
  // Check for explicit 320kbps markers first (most specific)
  if (/\b320\s*(kbps|k)?\b/i.test(name) || /@320|HQmp3/i.test(name)) return 2;
  // Then generic mp3 marker
  if (/\bmp3\b/i.test(name)) return 1;
  // Film/documentary/soundtrack (wrong release type for album playback)
  if (/\b(film|documentary|soundtrack|bootleg)\b/i.test(name)) return -1;
  // Lossless/hi-res (not mp3 320)
  if (/\b(TR24|DVDA|BR|blu.?ray|atmos|hi.?res|24.?bit|24.?96|24.?192)\b/i.test(name)) return -2;
  return 0;
}

export function findMatchingFileIndex(
  files: TorrentStreamFileLike[],
  trackTitle: string
): number {
  const normalized = normalizeTrackTitle(trackTitle);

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

  if (bestIndex === -1) {
    for (const file of files) {
      if (file.path.toLowerCase().endsWith('.mp3')) {
        return file.index;
      }
    }
  }

  return bestIndex;
}

// Track-number-first matcher used by /play and /preload. `trackPosition` is
// 1-indexed and matches the leading number on torrent files ("01 Song").
export function findFileIndex(
  realFiles: TorrentStreamFileLike[],
  trackTitle: string,
  trackPosition?: number
): number {
  const mp3Files = realFiles.filter((f) => f.path.toLowerCase().endsWith('.mp3'));
  if (mp3Files.length === 0) return 0;

  const commonPrefix = commonPrefixOf(mp3Files.map((f) => f.path));
  const stripped = mp3Files.map((f) => ({
    file: f,
    name: normalizeTrackTitle(f.path.slice(commonPrefix.length)),
    // Leading track number from the raw basename, e.g. "01 Song.mp3" -> "1".
    number: (() => {
      const base = f.path.slice(commonPrefix.length).replace(/\.(mp3|flac|m4a|aac|ogg|wav|ape|opus)$/i, '');
      const m = base.match(/^\s*(\d{1,3})\s*[\.\-_)]\s*/);
      return m ? m[1].replace(/^0+/, '') : null;
    })(),
  }));

  if (trackPosition && trackPosition > 0) {
    const wanted = String(trackPosition);
    const normalized = normalizeTrackTitle(trackTitle);

    // Best match: both the leading track number AND the title agree. This
    // disambiguates multi-disc sets where the same track number repeats on
    // every disc (e.g. "CD1/02 Song" vs "CD2/02 Other Song").
    const byNumAndTitle = stripped.find(
      (s) => s.number === wanted && (s.name.includes(normalized) || normalized.includes(s.name))
    );
    if (byNumAndTitle) return byNumAndTitle.file.index;

    const byNum = stripped.find((s) => s.number === wanted);
    if (byNum) return byNum.file.index;

    const byTitle = stripped.find((s) => s.name.includes(normalized) || normalized.includes(s.name));
    if (byTitle) return byTitle.file.index;
  } else {
    const normalized = normalizeTrackTitle(trackTitle);
    const byTitle = stripped.find((s) => s.name.includes(normalized) || normalized.includes(s.name));
    if (byTitle) return byTitle.file.index;
  }

  if (trackPosition && trackPosition > 0) {
    const posIndex = Math.min(trackPosition - 1, mp3Files.length - 1);
    if (posIndex >= 0) return mp3Files[posIndex].index;
  }

  return mp3Files[0].index;
}
