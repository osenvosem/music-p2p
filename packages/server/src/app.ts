import 'dotenv/config';
import express, { type Express } from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getCorsOrigins, getRateLimitConfig } from './config.js';
import { searchRouter } from './routes/search.js';
import { torrentRouter } from './routes/torrent.js';
import { streamRouter } from './routes/stream.js';
import { artistRouter } from './routes/artist.js';
import { coverArtRouter } from './routes/coverArt.js';
import { initDb, pruneTorrents } from './db/index.js';
import { getActiveHashes, getTorrentStatus } from './services/webtorrent-server.js';
import { logger } from './logger.js';

process.on('uncaughtException', (err) => {
  logger.error({ err: err.message, stack: err.stack }, 'uncaughtException');
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  logger.error({ err: err instanceof Error ? err.message : String(err) }, 'unhandledRejection');
});

const app: Express = express();
const server = http.createServer(app);
const PORT = parseInt(process.env.PORT || '3001', 10);

const { global: globalLimiter, play: playLimiter } = getRateLimitConfig();

app.use(cors({ origin: getCorsOrigins() }));
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false,
}));
app.use(express.json());
app.disable('etag');

// Personal/LAN tool: no auth. Rate limits keep an exposed port from being
// hammered into Prowlarr searches or seeding.
app.use('/api', rateLimit(globalLimiter));
app.use('/cover-art', rateLimit(globalLimiter));
app.use('/api/torrent/play', rateLimit(playLimiter));
app.use('/api/torrent/preload', rateLimit(playLimiter));

initDb();
const pruned = pruneTorrents(parseInt(process.env.TORRENT_CACHE_TTL_DAYS || '30', 10));
if (pruned > 0) logger.info({ pruned }, 'Pruned stale torrents');

app.use('/api/search', searchRouter);
app.use('/api/torrent', torrentRouter);
app.use('/api/torrent/stream', streamRouter);
app.use('/api/artists', artistRouter);
app.use('/cover-art', coverArtRouter);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Debug: list active torrents
app.get('/api/torrent/status', (_req, res) => {
  const hashes = getActiveHashes();
  res.json(hashes.map((h) => getTorrentStatus(h)).filter(Boolean));
});

server.listen(PORT, () => {
  logger.info({ port: PORT }, 'Server running');
});

export default app;
