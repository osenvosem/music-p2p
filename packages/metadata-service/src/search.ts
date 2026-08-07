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

function empty(): { rows: never[] } {
  return { rows: [] };
}

// Terms carrying no signal for MusicBrainz name matching. Dropping them keeps
// the multi-term fallback focused (e.g. "Master of Puppets" -> master,puppets).
const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'and', 'or', 'for', 'to', 'with', 'at',
  'by', 'from', 'feat', 'ft', 'vs', 'live',
]);

export function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

const ARTIST_SELECT = `id, gid, name, sort_name, begin_date_year, comment`;
const ALBUM_SELECT = `rg.id, rg.gid, rg.name,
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
        ) AS has_cover`;
const TRACK_SELECT = `rec.gid AS recording_gid, rec.name AS recording_name,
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
        ) AS has_cover`;

function albumFrom(): string {
  return `FROM musicbrainz.release_group rg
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
   ) frd ON true`;
}

function trackFrom(): string {
  return `FROM musicbrainz.recording rec
   JOIN musicbrainz.track t ON t.recording = rec.id
   JOIN musicbrainz.medium med ON t.medium = med.id
   JOIN musicbrainz.release rel ON med.release = rel.id
   JOIN musicbrainz.release_group rg ON rel.release_group = rg.id
   JOIN musicbrainz.artist_credit ac ON rel.artist_credit = ac.id
   JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id AND acn.position = 0
   JOIN musicbrainz.artist ar ON ar.id = acn.artist`;
}

export async function searchMusic(query: string, options: SearchOptions = {}): Promise<SearchResult> {
  const pool = getPool();
  const { type, limit } = options;

  const wantArtists = type === undefined || type === 'artist';
  const wantAlbums = type === undefined || type === 'album';
  const wantTracks = type === undefined || type === 'track';

  const like = `%${query}%`;
  const limitArtist = clampLimit(limit, DEFAULT_LIMITS.artist);
  const limitAlbum = clampLimit(limit, DEFAULT_LIMITS.album);
  const limitTrack = clampLimit(limit, DEFAULT_LIMITS.track);

  const [artistRes, albumRes, trackRes] = await Promise.all([
    wantArtists
      ? pool.query(
          `SELECT ${ARTIST_SELECT} FROM musicbrainz.artist
          WHERE name ILIKE $1
          ORDER BY (lower(name) = lower($2)) DESC,
                   (lower(name) LIKE lower($2) || '%') DESC,
                   word_similarity($2, name) DESC,
                   name
          LIMIT $3`,
          [like, query, limitArtist]
        )
      : Promise.resolve(empty()),
    wantAlbums
      ? pool.query(
          `SELECT ${ALBUM_SELECT} ${albumFrom()}
          WHERE rg.name ILIKE $1
          ORDER BY (lower(rg.name) = lower($2)) DESC,
                   (lower(rg.name) LIKE lower($2) || '%') DESC,
                   word_similarity($2, rg.name) DESC,
                   rg.name
          LIMIT $3`,
          [like, query, limitAlbum]
        )
      : Promise.resolve(empty()),
    wantTracks
      ? pool.query(
          `SELECT ${TRACK_SELECT} ${trackFrom()}
          WHERE rec.name ILIKE $1
          ORDER BY (lower(rec.name) = lower($2)) DESC,
                   (lower(rec.name) LIKE lower($2) || '%') DESC,
                   word_similarity($2, rec.name) DESC,
                   rec.name
          LIMIT $3`,
          [like, query, limitTrack]
        )
      : Promise.resolve(empty()),
  ]);

  // Multi-word queries such as "Metallica Master of Puppets" cannot match a
  // single name/phrase column (the terms span artist + title). If the primary
  // search yields nothing, retry each type with tokenized AND matching where
  // every term must appear in the entity name or its artist name.
  let artists = artistRes.rows;
  let albums = albumRes.rows;
  let tracks = trackRes.rows;

  if (artists.length + albums.length + tracks.length === 0) {
    const terms = tokenize(query);
    if (terms.length >= 2) {
      try {
        const patterns = terms.map((t) => `%${t}%`);
        const [first, ...rest] = patterns;
        const n = terms.length;
        const scoreExpr = (col: string) =>
          `(${terms.map((_, i) => `word_similarity($${n + i + 1}, ${col})`).join(' + ')}) + (lower(${col}) = lower($${n + 1}))::int * 2`;
        const scoreExprWithArtist = (col: string) =>
          `(${terms.map((_, i) => `word_similarity($${n + i + 1}, ${col}) + word_similarity($${n + i + 1}, ac.name)`).join(' + ')}) + (lower(${col}) = lower($${n + 1}))::int * 2`;

        // Anchor: single-column OR on the primary name (BitmapOr, trigram index).
        // Then each term must match the name OR the artist name. This mirrors
        // the plan shape that stays index-friendly on the 39M-row tables.
        const nameAnchor = (col: string) => patterns.map((_, i) => `${col} ILIKE $${i + 1}`).join(' OR ');
        const andTerm = (col: string) => rest.map((_, i) => `(${col} ILIKE $${i + 2} OR ac.name ILIKE $${i + 2})`).join(' AND ');

        const [aRes, alRes, trRes] = await Promise.all([
          wantArtists
            ? pool.query(
                `SELECT ${ARTIST_SELECT} FROM musicbrainz.artist
                  WHERE (${nameAnchor('name')})
                    AND ${rest.map((_, i) => `(name ILIKE $${i + 2} OR sort_name ILIKE $${i + 2})`).join(' AND ')}
                  ORDER BY ${scoreExpr('name')} DESC, name
                  LIMIT $${2 * n + 1}`,
                [...patterns, ...terms, limitArtist]
              )
            : Promise.resolve(empty()),
          wantAlbums
            ? pool.query(
                `SELECT ${ALBUM_SELECT} ${albumFrom()}
                  WHERE (${nameAnchor('rg.name')})
                    AND ${andTerm('rg.name')}
                  ORDER BY ${scoreExprWithArtist('rg.name')} DESC, rg.name
                  LIMIT $${2 * n + 1}`,
                [...patterns, ...terms, limitAlbum]
              )
            : Promise.resolve(empty()),
          wantTracks
            ? pool.query(
                `SELECT ${TRACK_SELECT} ${trackFrom()}
                  WHERE (${nameAnchor('rec.name')})
                    AND ${andTerm('rec.name')}
                  ORDER BY ${scoreExprWithArtist('rec.name')} DESC, rec.name
                  LIMIT $${2 * n + 1}`,
                [...patterns, ...terms, limitTrack]
              )
            : Promise.resolve(empty()),
        ]);
        artists = aRes.rows;
        albums = alRes.rows;
        tracks = trRes.rows;
      } catch (err) {
        // Fallback is best-effort; on failure keep the (empty) primary result.
      }
    }
  }

  const seenTracks = new Set<string>();
  const trackRows = tracks.map(mapTrackRow).filter((t) => {
    if (seenTracks.has(t.id)) return false;
    seenTracks.add(t.id);
    return true;
  });

  return {
    query,
    tracks: trackRows,
    artists: artists.map(mapArtistRow),
    albums: albums.map(mapAlbumRow),
    source: 'musicbrainz',
  };
}