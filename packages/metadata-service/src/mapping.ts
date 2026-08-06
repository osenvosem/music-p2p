import type { MusicResult, TrackSearchResult } from '@music-p2p/shared';

export function formatDuration(ms: number | null): string | undefined {
  if (ms === null || ms === undefined || ms <= 0) return undefined;
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function displayName(name: string, fallback: string): string {
  return name && name.trim() !== '' ? name : fallback;
}

export function mapArtistRow(row: any): MusicResult {
  return {
    type: 'artist',
    id: row.gid,
    name: row.name && row.name.trim() !== '' ? row.name : row.sort_name,
    source: 'musicbrainz',
    musicbrainzId: row.gid,
  };
}

export function mapAlbumRow(row: any): MusicResult {
  // Approved fix #4: return the plain release year (String(first_release_date_year)),
  // not a padded yyyy-mm-dd slice. Omit the field when the year is NULL.
  const year =
    row.first_release_date_year != null ? String(row.first_release_date_year) : undefined;
  const coverArt =
    row.has_cover
      ? `/cover-art/release-group/${row.gid}/250`
      : undefined;
  return {
    type: 'album',
    id: row.gid,
    name: displayName(row.name, row.artist_name),
    artist: row.artist_name,
    artistId: row.artist_id,
    year,
    source: 'musicbrainz',
    musicbrainzId: row.gid,
    coverArt,
  };
}

export function mapTrackRow(row: any): TrackSearchResult {
  const albumImageUrl = row.has_cover
    ? `/cover-art/release-group/${row.rg_gid}/250`
    : undefined;
  return {
    id: `${row.rg_gid}-${row.position}`,
    title: displayName(row.recording_name, ''),
    albumId: row.rg_gid,
    albumTitle: displayName(row.rg_name, row.artist_name),
    albumImageUrl,
    artistName: row.artist_name,
    artistId: row.artist_id,
    position: Number(row.position),
    duration: formatDuration(row.track_length ?? row.recording_length),
    musicbrainzId: row.recording_gid,
    source: 'musicbrainz',
  };
}
