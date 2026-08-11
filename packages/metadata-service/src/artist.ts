import { getPool } from './db.js';
import { displayName } from './mapping.js';
import type { Artist, Album, ReleaseType } from '@music-p2p/shared';

const SECONDARY_PRIORITY: Array<[string, ReleaseType]> = [
  ['Live', 'live'],
  ['Compilation', 'compilation'],
  ['Remix', 'remix'],
  ['DJ-mix', 'djmix'],
  ['Mixtape/Street', 'mixtape'],
  ['Demo', 'demo'],
  ['Spokenword', 'spokenword'],
  ['Interview', 'interview'],
  ['Audiobook', 'audiobook'],
  ['Audio drama', 'other'],
  ['Field recording', 'other'],
];

const PRIMARY_SLUGS: Record<string, ReleaseType> = {
  Album: 'album',
  EP: 'ep',
  Single: 'single',
  Live: 'live',
  Compilation: 'compilation',
  Soundtrack: 'soundtrack',
  Demo: 'demo',
  Remix: 'remix',
  'DJ-mix': 'djmix',
  'Mixtape/Street': 'mixtape',
  Spokenword: 'spokenword',
  Interview: 'interview',
  Audiobook: 'audiobook',
  Broadcast: 'broadcast',
  Other: 'other',
};

export function categorizeReleaseGroup(
  primaryType: string | null,
  secondaryTypes: string[]
): ReleaseType {
  for (const [name, slug] of SECONDARY_PRIORITY) {
    if (secondaryTypes.includes(name)) return slug;
  }
  if (primaryType) {
    const slug = PRIMARY_SLUGS[primaryType];
    if (slug) return slug;
  }
  return 'other';
}

// Approved fix #4: the discography year is the bare release year
// (String(first_release_date_year) -> '1973'), never a padded date slice.
export function mapDiscographyRow(row: any): Album {
  const year =
    row.first_release_date_year != null ? String(row.first_release_date_year) : undefined;
  const imageUrl = row.has_cover
    ? `/cover-art/release-group/${row.gid}/250`
    : undefined;
  const secondaryTypes = row.secondary_types
    ? String(row.secondary_types).split(',').map((s: string) => s.trim())
    : [];
  return {
    id: row.gid,
    title: displayName(row.name, row.artist_name),
    source: 'musicbrainz',
    artist: row.artist_name,
    artistId: row.artist_id,
    year,
    tracklist: [],
    imageUrl,
    musicbrainzId: row.gid,
    type: categorizeReleaseGroup(row.primary_type ?? null, secondaryTypes),
  };
}

function byYearThenTitle(a: Album, b: Album): number {
  const yearA = a.year === undefined ? Infinity : Number(a.year);
  const yearB = b.year === undefined ? Infinity : Number(b.year);
  return yearA - yearB || a.title.localeCompare(b.title);
}

export async function getArtist(gid: string): Promise<Artist | null> {
  const pool = getPool();

  const artistRes = await pool.query(
    `SELECT a.id, a.gid, a.name, a.sort_name, a.comment
       FROM musicbrainz.artist a
      WHERE a.gid = $1`,
    [gid]
  );
  if (artistRes.rows.length === 0) return null;
  const a = artistRes.rows[0];

  const aliasRes = await pool.query(
    `SELECT name FROM musicbrainz.artist_alias WHERE artist = $1 ORDER BY sort_name LIMIT 50`,
    [a.id]
  );

  const genreRes = await pool.query(
    `SELECT g.name
       FROM musicbrainz.artist_tag at
       JOIN musicbrainz.genre g ON g.id = at.tag
      WHERE at.artist = $1
      ORDER BY at.count DESC, g.name
      LIMIT 3`,
    [a.id]
  );

  const discRes = await pool.query(
    `SELECT rg.id, rg.gid, rg.name,
            frd.year AS first_release_date_year,
            frd.month AS first_release_date_month,
            frd.day AS first_release_date_day,
            ac.name AS artist_name,
            ar.gid AS artist_id,
            rgpt.name AS primary_type,
            sec.secondary_types,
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
       LEFT JOIN musicbrainz.release_group_primary_type rgpt ON rg.type = rgpt.id
       LEFT JOIN LATERAL (
         SELECT string_agg(rgst.name, ',' ORDER BY rgst.child_order) AS secondary_types
           FROM musicbrainz.release_group_secondary_type_join rgsj
           JOIN musicbrainz.release_group_secondary_type rgst ON rgsj.secondary_type = rgst.id
          WHERE rgsj.release_group = rg.id
       ) sec ON true
       LEFT JOIN LATERAL (
         SELECT rfrd.year, rfrd.month, rfrd.day
           FROM musicbrainz.release rel
           JOIN musicbrainz.release_first_release_date rfrd ON rfrd.release = rel.id
          WHERE rel.release_group = rg.id
          ORDER BY rfrd.year NULLS LAST, rfrd.month NULLS LAST, rfrd.day NULLS LAST
          LIMIT 1
       ) frd ON true
      WHERE acn.artist = $1
      ORDER BY frd.year NULLS LAST, rg.name`,
    [a.id]
  );

  const discography = discRes.rows.map(mapDiscographyRow).sort(byYearThenTitle);

  // Artist image: first studio album (by year) that has cover art; fall back to
  // any covered album so the header never uses an artless demo/bootleg.
  const studioCover = discography
    .filter((a) => a.type === 'album' && a.imageUrl)
    .sort(byYearThenTitle);
  const fallbackCover = discography.filter((a) => a.imageUrl).sort(byYearThenTitle);
  const imageUrl = (studioCover[0] ?? fallbackCover[0])?.imageUrl;

  return {
    id: gid,
    name: displayName(a.name, a.sort_name),
    source: 'musicbrainz',
    aliases: aliasRes.rows.map((r: any) => r.name),
    genres: genreRes.rows.map((r: any) => r.name),
    discography,
    imageUrl,
    musicbrainzId: gid,
  };
}
