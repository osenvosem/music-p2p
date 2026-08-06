import 'dotenv/config';
import express, { type Express } from 'express';
import http from 'http';
import cors from 'cors';
import { getCorsOrigins } from './config.js';
import { searchRouter } from './routes/search.js';
import { torrentRouter } from './routes/torrent.js';
import { streamRouter } from './routes/stream.js';
import { artistRouter } from './routes/artist.js';
import { coverArtRouter } from './routes/coverArt.js';
import { initDb } from './db/index.js';
import { getActiveHashes, getTorrentStatus } from './services/webtorrent-server.js';
import { createSignalingServer } from './services/signaling.js';
import { logger } from './logger.js';

// Prevent server crashes from unhandled stream errors
process.on('uncaughtException', (err) => {
  logger.error({ err: err.message, stack: err.stack }, 'uncaughtException');
});
process.on('unhandledRejection', (err) => {
  logger.error({ err: err instanceof Error ? err.message : String(err) }, 'unhandledRejection');
});

const app: Express = express();
const server = http.createServer(app);
const PORT = parseInt(process.env.PORT || '3001', 10);

app.use(cors({ origin: getCorsOrigins() }));
app.use(express.json());
app.disable('etag');

initDb();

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

// WebSocket signaling for P2P peer discovery
createSignalingServer(server);

server.listen(PORT, () => {
  logger.info({ port: PORT }, 'Server running');
});

export default app;
