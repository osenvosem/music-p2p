import fs from 'fs';
import path from 'path';
import { getPool } from './db.js';
import { createChild } from './logger.js';

const log = createChild('cover-art');

const SIZE_MAP: Record<string, string> = {
  '250': 'thumb250',
  '500': 'thumb500',
  '1200': 'thumb1200',
};

const COVER_SIZES: ReadonlyArray<string> = ['250', '500', '1200', 'full'];
const GID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CoverSize = '250' | '500' | '1200' | 'full';

export function mimeToExt(mime: string): string {
  switch (mime) {
    case 'image/png': return 'png';
    case 'image/gif': return 'gif';
    case 'image/webp': return 'webp';
    default: return 'jpg';
  }
}

export function coverArtUrl(releaseGid: string, coverId: number, mimeType: string, size: CoverSize): string {
  const base = `https://archive.org/download/mbid-${releaseGid}/mbid-${releaseGid}-${coverId}`;
  if (size === 'full') return `${base}.${mimeToExt(mimeType)}`;
  return `${base}_${SIZE_MAP[size]}.jpg`;
}

export interface CoverIndex {
  releaseGid: string;
  coverId: number;
  mimeType: string;
}

export type ReleaseCover = Omit<CoverIndex, 'releaseGid'>;

// LRU: root|gid|size -> exists on disk. Avoids repeated stat() calls.
const lru = new Map<string, boolean>();
const LRU_MAX = 256;

function coverDir(root: string, releaseGid: string): string {
  return path.join(root, 'cover-art', 'release', releaseGid);
}

function cacheKey(root: string, releaseGid: string, size: string): string {
  return `${root}|${releaseGid}|${size}`;
}

function touchCache(key: string, value: boolean): void {
  if (lru.has(key)) lru.delete(key);
  lru.set(key, value);
  if (lru.size > LRU_MAX) lru.delete(lru.keys().next().value as string);
}

// archive.org thumbnails (250/500/1200) are always JPEG bytes; only `full`
// serves the source file with its real mime type/extension.
function fileInfo(mimeType: string, size: string): { fileName: string; contentType: string } {
  if (size === 'full') {
    return { fileName: `full.${mimeToExt(mimeType)}`, contentType: mimeType };
  }
  return { fileName: `${size}.jpg`, contentType: 'image/jpeg' };
}

export async function resolveReleaseGroupCover(gid: string): Promise<CoverIndex | null> {
  const pool = getPool();
  // Prefer an explicitly curated cover (release_group_cover_art), falling back
  // to any front cover (type_id=1) on one of the release group's releases —
  // matching MB's load_has_cover_art. The curated table is sparse (only set
  // when a user picks a featured cover), so relying on it alone leaves most
  // release groups without artwork.
  const { rows } = await pool.query(
    `SELECT rel.gid AS release_gid
       FROM cover_art_archive.release_group_cover_art rgca
       JOIN musicbrainz.release rel ON rel.id = rgca.release
      WHERE rgca.release_group = (SELECT id FROM musicbrainz.release_group WHERE gid = $1)
      LIMIT 1`,
    [gid]
  );
  if (rows.length > 0) {
    const releaseGid = rows[0].release_gid;
    const cover = await resolveReleaseCover(releaseGid);
    return cover ? { releaseGid, coverId: cover.coverId, mimeType: cover.mimeType } : null;
  }

  const { rows: fallback } = await pool.query(
    `SELECT rel.gid AS release_gid
       FROM cover_art_archive.cover_art ca
       JOIN cover_art_archive.cover_art_type cat ON cat.id = ca.id
       JOIN musicbrainz.release rel ON rel.id = ca.release
      WHERE rel.release_group = (SELECT id FROM musicbrainz.release_group WHERE gid = $1)
        AND cat.type_id = 1
        AND ca.mime_type != 'application/pdf'
      ORDER BY rel.id ASC
      LIMIT 1`,
    [gid]
  );
  if (fallback.length === 0) return null;
  const releaseGid = fallback[0].release_gid;
  const cover = await resolveReleaseCover(releaseGid);
  return cover ? { releaseGid, coverId: cover.coverId, mimeType: cover.mimeType } : null;
}

export async function resolveReleaseCover(releaseGid: string): Promise<ReleaseCover | null> {
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT ca.id AS cover_id, ca.mime_type
       FROM cover_art_archive.cover_art ca
       JOIN cover_art_archive.cover_art_type cat ON cat.id = ca.id
       JOIN musicbrainz.release rel ON rel.id = ca.release
      WHERE rel.gid = $1 AND cat.type_id = 1
      ORDER BY ca.ordering ASC, ca.id ASC
      LIMIT 1`,
    [releaseGid]
  );
  if (rows.length === 0) return null;
  return { coverId: Number(rows[0].cover_id), mimeType: rows[0].mime_type };
}

function download(url: string): Promise<Buffer> {
  return fetch(url).then(async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return Buffer.from(await r.arrayBuffer());
  });
}

export async function serveCoverArt(
  kind: 'release' | 'release-group',
  gid: string,
  size: string,
  root = process.env.MB_DATA_DIR || '/data'
): Promise<{ status: number; body?: Buffer; contentType?: string }> {
  if (!COVER_SIZES.includes(size)) return { status: 400 };
  if (!GID_RE.test(gid)) return { status: 400 };

  let index: CoverIndex | null = null;
  if (kind === 'release-group') {
    index = await resolveReleaseGroupCover(gid);
  } else {
    const cover = await resolveReleaseCover(gid);
    index = cover ? { releaseGid: gid, ...cover } : null;
  }
  if (!index) return { status: 404 };

  const { fileName, contentType } = fileInfo(index.mimeType, size);
  const filePath = path.join(coverDir(root, index.releaseGid), fileName);
  const key = cacheKey(root, index.releaseGid, size);

  if (lru.has(key) && lru.get(key)) {
    return { status: 200, body: fs.readFileSync(filePath), contentType };
  }

  if (fs.existsSync(filePath)) {
    touchCache(key, true);
    return { status: 200, body: fs.readFileSync(filePath), contentType };
  }

  try {
    const url = coverArtUrl(index.releaseGid, index.coverId, index.mimeType, size as CoverSize);
    const data = await download(url);
    fs.mkdirSync(coverDir(root, index.releaseGid), { recursive: true });
    fs.writeFileSync(filePath, data);
    touchCache(key, true);
    return { status: 200, body: data, contentType };
  } catch (err) {
    log.warn({ releaseGid: index.releaseGid, size, err: (err as Error).message }, 'download failed');
    return { status: 404 };
  }
}
