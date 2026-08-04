import 'dotenv/config';
import express, { type Express } from 'express';
import http from 'http';
import path from 'path';
import cors from 'cors';
import { searchRouter } from './routes/search.js';
import { torrentRouter } from './routes/torrent.js';
import { artistRouter } from './routes/artist.js';
import { initDb } from './db/index.js';
import { getActiveHashes, getTorrentStatus } from './services/webtorrent-server.js';
import { createSignalingServer } from './services/signaling.js';
import { IMAGE_DIR } from './services/images.js';

// Prevent server crashes from unhandled stream errors
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]:', err.message);
});
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]:', err);
});

const app: Express = express();
const server = http.createServer(app);
const PORT = parseInt(process.env.PORT || '3001', 10);

app.use(cors());
app.use(express.json());
app.disable('etag');

initDb();

app.use('/api/search', searchRouter);
app.use('/api/torrent', torrentRouter);
app.use('/api/artists', artistRouter);

// Serve server-side-cached cover art (archive.org downloads proxy)
app.get('/api/images/:file', (req, res) => {
  const file = req.params.file;
  if (!/^[a-f0-9]+\.(jpe?g|png|gif|webp)$/i.test(file)) {
    return res.status(400).json({ error: 'Invalid image file' });
  }
  res.sendFile(path.join(IMAGE_DIR, file), (err) => {
    if (err) res.status(404).json({ error: 'Image not found' });
  });
});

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
  console.log(`Server running on port ${PORT}`);
});

export default app;
