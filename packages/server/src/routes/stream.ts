import { Router } from 'express';
import { eq, and, desc, ne, or, sql } from 'drizzle-orm';
import { getClient, addTorrent } from '../services/webtorrent-server.js';
import { findFileIndex } from '../services/matching.js';
import { scoreTorrentForAlbum } from '../services/torrent.js';
import { raceWithTimeout } from '../utils/raceWithTimeout.js';
import { getDb, schema } from '../db/index.js';
import { createChild } from '../logger.js';

const log = createChild('stream');

const router: Router = Router();

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wav': 'audio/wav',
};

// Per-candidate bootstrap budgets. A healthy swarm resolves metadata in a few
// seconds, so a candidate that needs the full window is almost certainly dead —
// and the client only waits STREAM_BOOTSTRAP_TIMEOUT (90s) before giving up.
// Keeping each candidate under ~50s leaves room to try the fallback within that
// window instead of the primary eating it entirely.
const SEED_TIMEOUT_MS = 30000;
const METADATA_TIMEOUT_MS = 20000;
const FALLBACK_CANDIDATE_LIMIT = 3;

function contentType(name: string): string {
  const lower = name.toLowerCase();
  for (const [ext, mime] of Object.entries(MIME_BY_EXT)) {
    if (lower.endsWith(ext)) return mime;
  }
  return 'audio/mpeg';
}

function waitForMetadata(torrent: any): Promise<void> {
  if (torrent.files && torrent.files.length > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Metadata timeout')), METADATA_TIMEOUT_MS);
    torrent.on('metadata', () => {
      clearTimeout(timeout);
      resolve();
    });
    torrent.on('error', (err: Error) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

async function seedAndAwaitMetadata(hash: string, magnetUri: string): Promise<any | null> {
  const client = await getClient();
  let torrent = client.torrents?.find((t: any) => t.infoHash?.toLowerCase() === hash);
  if (!torrent) {
    try {
      await raceWithTimeout(addTorrent(magnetUri), SEED_TIMEOUT_MS, 'seed timeout');
    } catch { /* fall through */ }
    torrent = client.torrents?.find((t: any) => t.infoHash?.toLowerCase() === hash);
  }
  if (!torrent) return null;
  try {
    await waitForMetadata(torrent);
    return torrent;
  } catch {
    return null;
  }
}

// When the requested torrent's swarm is unreachable, fall back to the
// next-best cached torrent for the same album/artist so playback doesn't die
// with "No peers available" while a healthy alternate exists.
async function findFallbackTorrent(albumTitle: string | null, artistName: string | null, excludeHash: string): Promise<{ hash: string; magnetUri: string } | null> {
  if (!albumTitle && !artistName) return null;
  const db = getDb();
  // Match by album/artist columns OR by name LIKE, mirroring
  // getBestCachedTorrent: doSearch-cached candidates often carry only the
  // artist (or nothing) in their columns, but their name contains the album.
  const nameMatches = [
    ...(albumTitle ? [sql`lower(${schema.torrents.name}) LIKE ${'%' + albumTitle.toLowerCase() + '%'}`] : []),
    ...(artistName ? [sql`lower(${schema.torrents.name}) LIKE ${'%' + artistName.toLowerCase() + '%'}`] : []),
  ];
  const columnMatches = [
    ...(albumTitle ? [eq(schema.torrents.albumTitle, albumTitle)] : []),
    ...(artistName ? [eq(schema.torrents.artistName, artistName)] : []),
  ];
  const rows = db.select()
    .from(schema.torrents)
    .where(and(or(...nameMatches, ...columnMatches), ne(schema.torrents.hash, excludeHash)))
    .orderBy(desc(schema.torrents.seeders))
    .limit(50)
    .all();

  // Rank by album-title relevance first (scoreTorrentForAlbum), then seeders —
  // the same ordering /play uses. A high-seeded but wrong-album release (e.g.
  // another artist's album) must not win over a lower-seeded exact match.
  const ranked = rows
    .filter((r) => r.magnetUri)
    .sort((a, b) => {
      const sa = scoreTorrentForAlbum(a.name, artistName ?? '', albumTitle ?? '');
      const sb = scoreTorrentForAlbum(b.name, artistName ?? '', albumTitle ?? '');
      if (sb !== sa) return sb - sa;
      return (b.seeders ?? 0) - (a.seeders ?? 0);
    })
    .slice(0, FALLBACK_CANDIDATE_LIMIT);

  for (const row of ranked) {
    const torrent = await seedAndAwaitMetadata(row.hash.toLowerCase(), row.magnetUri as string);
    if (torrent) {
      log.info({ hash: row.hash, albumTitle, artistName }, 'Stream fell back to alternate torrent');
      return { hash: row.hash, magnetUri: row.magnetUri as string };
    }
    log.warn({ hash: row.hash, name: row.name.slice(0, 50) }, 'Fallback candidate failed metadata');
  }
  return null;
}

router.get('/:hash/:fileIndex', async (req, res) => {
  const { hash } = req.params;
  const fileIndex = parseInt(req.params.fileIndex, 10);
  const h = hash.toLowerCase();

  try {
    const db = getDb();
    const row = db.select().from(schema.torrents).where(eq(schema.torrents.hash, h)).get();
    if (!row) {
      return res.status(404).json({ error: 'Torrent not found' });
    }
    if (!row.magnetUri) {
      return res.status(503).json({ error: 'Torrent not available' });
    }

    let torrent = await seedAndAwaitMetadata(h, row.magnetUri);
    if (!torrent) {
      const fallback = await findFallbackTorrent(row.albumTitle, row.artistName, h);
      if (fallback) torrent = await seedAndAwaitMetadata(fallback.hash, fallback.magnetUri);
    }

    if (!torrent) {
      return res.status(503).json({ error: 'Torrent metadata unavailable' });
    }

    let resolvedIndex = fileIndex;
    const trackTitle = typeof req.query?.trackTitle === 'string' ? req.query.trackTitle : undefined;
    const position = typeof req.query?.position === 'string' ? parseInt(req.query.position, 10) : undefined;
    if (trackTitle && torrent.files?.length) {
      const realFiles = torrent.files.map((f: any, i: number) => ({ path: f.name, size: f.length, index: i }));
      resolvedIndex = findFileIndex(realFiles, trackTitle, position);
      if (resolvedIndex < 0 || resolvedIndex >= torrent.files.length) resolvedIndex = fileIndex;
    }

    const file = torrent.files?.[resolvedIndex];
    if (!file) {
      return res.status(404).json({ error: `File index ${fileIndex} not found` });
    }

    res.status(200);
    res.setHeader('Content-Type', contentType(file.name));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-cache');

    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m?.[1] ? parseInt(m[1], 10) : 0;
      let end = m?.[2] ? parseInt(m[2], 10) : file.length - 1;
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (!Number.isFinite(end) || end < 0 || end >= file.length) end = file.length - 1;
      if (start > end) {
        res.setHeader('Content-Range', `bytes */${file.length}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${file.length}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.flushHeaders();
      const stream = file.createReadStream({ start, end });
      stream.on('error', (err: Error) => {
        log.warn({ hash: h, err: err.message }, 'Stream error');
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(file.length));
    res.flushHeaders();
    const stream = file.createReadStream();
    stream.on('error', (err: Error) => {
      log.warn({ hash: h, err: err.message }, 'Stream error');
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
  } catch (e) {
    log.error({ hash: h, err: (e as Error).message }, 'Stream error');
    if (!res.headersSent) res.status(500).json({ error: 'Stream failed' });
  }
});

export { router as streamRouter };
