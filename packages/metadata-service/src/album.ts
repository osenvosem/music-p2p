import { getPool } from './db.js';
import { formatDuration, displayName } from './mapping.js';
import type { Album, Track } from '@music-p2p/shared';

interface TrackRow {
  recording_gid: string;
  recording_name: string;
  track_length: number | null;
  medium_position: number;
  track_position: number;
}

export async function getAlbum(rgGid: string): Promise<Album | null> {
  const pool = getPool();

  const rgRes = await pool.query(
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
      WHERE rg.gid = $1`,
    [rgGid]
  );
  if (rgRes.rows.length === 0) return null;
  const rg = rgRes.rows[0];

  // Representative release: earliest official release.
  const repRes = await pool.query(
    `SELECT rel.id AS release_id
       FROM musicbrainz.release rel
       JOIN musicbrainz.release_status rs ON rel.status = rs.id
       LEFT JOIN musicbrainz.release_first_release_date rfrd ON rfrd.release = rel.id
      WHERE rel.release_group = $1 AND rs.name = 'Official'
      ORDER BY rfrd.year NULLS LAST,
               rfrd.month NULLS LAST,
               rfrd.day NULLS LAST
      LIMIT 1`,
    [rg.id]
  );
  const repReleaseId = repRes.rows.length > 0 ? repRes.rows[0].release_id : null;

  // Approved fix #4: bare release year string; omitted when NULL.
  const year =
    rg.first_release_date_year != null ? String(rg.first_release_date_year) : undefined;

  const imageUrl = rg.has_cover
    ? `/cover-art/release-group/${rgGid}/250`
    : undefined;

  let format: string | undefined;
  let tracklist: Track[] = [];

  if (repReleaseId) {
    const fmtRes = await pool.query(
      `SELECT mf.name
         FROM musicbrainz.medium m
         JOIN musicbrainz.medium_format mf ON m.format = mf.id
        WHERE m.release = $1
        ORDER BY m.position ASC
        LIMIT 1`,
      [repReleaseId]
    );
    format = fmtRes.rows[0]?.name;

    const trackRes = await pool.query(
      `SELECT rec.gid AS recording_gid, rec.name AS recording_name,
              t.length AS track_length,
              m.position AS medium_position, t.position AS track_position
         FROM musicbrainz.track t
         JOIN musicbrainz.medium m ON t.medium = m.id
         JOIN musicbrainz.recording rec ON t.recording = rec.id
        WHERE m.release = $1
        ORDER BY m.position ASC, t.position ASC`,
      [repReleaseId]
    );

    // Flatten all media into one list, ordered by medium then track position.
    const rows = [...(trackRes.rows as TrackRow[])].sort(
      (x, y) => x.medium_position - y.medium_position || x.track_position - y.track_position
    );
    tracklist = rows.map((r, i) => ({
      id: `${rgGid}-${i + 1}`,
      title: displayName(r.recording_name, ''),
      position: i + 1,
      duration: formatDuration(r.track_length),
      type_: 'track' as const,
      musicbrainzId: r.recording_gid,
      source: 'musicbrainz',
    }));
  }

  return {
    id: rgGid,
    title: displayName(rg.name, rg.artist_name),
    source: 'musicbrainz',
    artist: rg.artist_name,
    artistId: rg.artist_id,
    year,
    format,
    tracklist,
    imageUrl,
    musicbrainzId: rgGid,
  };
}
