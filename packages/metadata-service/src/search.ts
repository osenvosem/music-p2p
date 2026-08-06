import { getPool } from './db.js';
import type { SearchResult } from '@music-p2p/shared';
import { mapArtistRow, mapAlbumRow, mapTrackRow } from './mapping.js';

export type SearchType = 'artist' | 'album' | 'track';

export interface SearchOptions {
  type?: SearchType;
  limit?: number;
}

const DEFAULT_LIMITS: Record<SearchType, number> = { artist: 5, album: 15, track: 10 };
export const MAX_LIMIT = 20;

function clampLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined || Number.isNaN(limit)) return fallback;
  return Math.max(1, Math.min(Math.floor(limit), MAX_LIMIT));
}

export async function searchMusic(query: string, options: SearchOptions = {}): Promise<SearchResult> {
  const pool = getPool();
  const like = `%${query}%`;
  const { type, limit } = options;

  const wantArtists = type === undefined || type === 'artist';
  const wantAlbums = type === undefined || type === 'album';
  const wantTracks = type === undefined || type === 'track';

  const empty = { rows: [] as unknown[] };

  const [artists, albums, tracks] = await Promise.all([
    wantArtists
      ? pool.query(
          `SELECT id, gid, name, sort_name, begin_date_year, comment
             FROM musicbrainz.artist
            WHERE name ILIKE $1
            ORDER BY name
            LIMIT $2`,
          [like, clampLimit(limit, DEFAULT_LIMITS.artist)]
        )
      : Promise.resolve(empty),
    wantAlbums
      ? pool.query(
          `SELECT rg.id, rg.gid, rg.name,
                  frd.year AS first_release_date_year,
                  frd.month AS first_release_date_month,
                  frd.day AS first_release_date_day,
                  ac.name AS artist_name,
                  ar.gid AS artist_id,
                  EXISTS (
                    SELECT 1
                      FROM musicbrainz.release rel
                      JOIN cover_art_archive.cover_art ca ON ca.release = rel.id
                      JOIN cover_art_archive.cover_art_type cat ON cat.id = ca.id
                     WHERE rel.release_group = rg.id
                       AND cat.type_id = 1
                       AND ca.mime_type != 'application/pdf'
                  ) AS has_cover
             FROM musicbrainz.release_group rg
             JOIN musicbrainz.artist_credit ac ON rg.artist_credit = ac.id
             JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id AND acn.position = 0
             JOIN musicbrainz.artist ar ON ar.id = acn.artist
             LEFT JOIN LATERAL (
               SELECT rfrd.year, rfrd.month, rfrd.day
                 FROM musicbrainz.release rel
                 JOIN musicbrainz.release_first_release_date rfrd ON rfrd.release = rel.id
                WHERE rel.release_group = rg.id
                ORDER BY rfrd.year NULLS LAST, rfrd.month NULLS LAST, rfrd.day NULLS LAST
                LIMIT 1
             ) frd ON true
            WHERE rg.name ILIKE $1
            ORDER BY rg.name
            LIMIT $2`,
          [like, clampLimit(limit, DEFAULT_LIMITS.album)]
        )
      : Promise.resolve(empty),
    wantTracks
      ? pool.query(
          `SELECT rec.gid AS recording_gid, rec.name AS recording_name,
                  t.position, t.length AS track_length,
                  rg.gid AS rg_gid,
                  COALESCE(NULLIF(rg.name, ''), ac.name) AS rg_name,
                  ac.name AS artist_name, ar.gid AS artist_id,
                  EXISTS (
                    SELECT 1
                      FROM musicbrainz.release rel
                      JOIN cover_art_archive.cover_art ca ON ca.release = rel.id
                      JOIN cover_art_archive.cover_art_type cat ON cat.id = ca.id
                     WHERE rel.release_group = rg.id
                       AND cat.type_id = 1
                       AND ca.mime_type != 'application/pdf'
                  ) AS has_cover
             FROM musicbrainz.recording rec
             JOIN musicbrainz.track t ON t.recording = rec.id
             JOIN musicbrainz.medium med ON t.medium = med.id
             JOIN musicbrainz.release rel ON med.release = rel.id
             JOIN musicbrainz.release_group rg ON rel.release_group = rg.id
             JOIN musicbrainz.artist_credit ac ON rel.artist_credit = ac.id
             JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id AND acn.position = 0
             JOIN musicbrainz.artist ar ON ar.id = acn.artist
            WHERE rec.name ILIKE $1
            ORDER BY rec.name
            LIMIT $2`,
          [like, clampLimit(limit, DEFAULT_LIMITS.track)]
        )
      : Promise.resolve(empty),
  ]);

  const seenTracks = new Set<string>();
  const trackRows = tracks.rows
    .map(mapTrackRow)
    .filter((t) => {
      if (seenTracks.has(t.id)) return false;
      seenTracks.add(t.id);
      return true;
    });

  return {
    query,
    tracks: trackRows,
    artists: artists.rows.map(mapArtistRow),
    albums: albums.rows.map(mapAlbumRow),
    source: 'musicbrainz',
  };
}
