import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { getClient, addTorrent } from '../services/webtorrent-server.js';
import { findFileIndex } from '../services/matching.js';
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

const SEED_TIMEOUT_MS = 60000;
const METADATA_TIMEOUT_MS = 30000;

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

    const client = await getClient();
    let torrent = client.torrents?.find((t: any) => t.infoHash?.toLowerCase() === h);
    if (!torrent) {
      try {
        await Promise.race([
          addTorrent(row.magnetUri),
          new Promise((_, reject) => setTimeout(() => reject(new Error('seed timeout')), SEED_TIMEOUT_MS)),
        ]);
      } catch { /* fall through */ }
      torrent = client.torrents?.find((t: any) => t.infoHash?.toLowerCase() === h);
    }

    if (!torrent) {
      return res.status(503).json({ error: 'Torrent not available' });
    }

    try {
      await waitForMetadata(torrent);
    } catch {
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
