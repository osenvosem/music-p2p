import type { SearchResult, MusicResult } from '@music-p2p/shared';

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

// Cached search results can contain the same logical album/artist under
// different ids (case or punctuation variants, or duplicate entries with and
// without cover art). Collapse them by a normalized name key, keeping the
// entry with cover art.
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
