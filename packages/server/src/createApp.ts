import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './auth.js';
import { requireAuth } from './middleware/requireAuth.js';
import { getCorsOrigins, getRateLimitConfig } from './config.js';
import { initDb, pruneTorrents } from './db/index.js';
import { searchRouter } from './routes/search.js';
import { torrentRouter } from './routes/torrent.js';
import { streamRouter } from './routes/stream.js';
import { artistRouter } from './routes/artist.js';
import { albumRouter } from './routes/album.js';
import { historyRouter } from './routes/history.js';
import { likesRouter } from './routes/likes.js';
import { coverArtRouter } from './routes/coverArt.js';
import { getActiveHashes, getTorrentStatus } from './services/webtorrent-server.js';
import { logger } from './logger.js';

export function createApp(): express.Express {
  const app = express();
  const { global: globalLimiter, play: playLimiter } = getRateLimitConfig();

  app.use(cors({ origin: getCorsOrigins() }));
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
  app.disable('etag');

  app.use('/api', rateLimit(globalLimiter));
  app.use('/cover-art', rateLimit(globalLimiter));
  app.use('/api/torrent/play', rateLimit(playLimiter));
  app.use('/api/torrent/preload', rateLimit(playLimiter));

  initDb();
  const pruned = pruneTorrents(parseInt(process.env.TORRENT_CACHE_TTL_DAYS || '30', 10));
  if (pruned > 0) logger.info({ pruned }, 'Pruned stale torrents');

  // Better Auth must be mounted BEFORE express.json() (body parsing conflicts).
  app.all('/api/auth/*splat', toNodeHandler(auth));

  app.use(express.json());

  app.use('/api', requireAuth);
  app.use('/cover-art', requireAuth);

  app.use('/api/search', searchRouter);
  app.use('/api/torrent', torrentRouter);
  app.use('/api/torrent/stream', streamRouter);
  app.use('/api/artists', artistRouter);
  app.use('/api/albums', albumRouter);
  app.use('/api/history', historyRouter);
  app.use('/api/likes', likesRouter);
  app.use('/cover-art', coverArtRouter);

  // Debug: list active torrents. Moved here from old app.ts so the gating tests
  // (which assert /api/torrent/status returns 200 after sign-in) keep working.
  app.get('/api/torrent/status', (_req, res) => {
    const hashes = getActiveHashes();
    res.json(hashes.map((h) => getTorrentStatus(h)).filter(Boolean));
  });

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });

  // SPA hosting: serve the built client when CLIENT_DIST_DIR is set (production
  // docker image). Skipped in tests so the supertest seam stays a pure API app.
  const clientDistDir = process.env.CLIENT_DIST_DIR;
  const servesClient =
    clientDistDir !== undefined && clientDistDir !== '' &&
    existsSync(clientDistDir) && process.env.NODE_ENV !== 'test';
  if (servesClient) {
    app.use(express.static(clientDistDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (
        req.path.startsWith('/api/') || req.path === '/api' ||
        req.path.startsWith('/cover-art/') || req.path === '/cover-art' ||
        req.path === '/health'
      ) return next();
      res.sendFile(join(clientDistDir, 'index.html'));
    });
  }

  return app;
}
