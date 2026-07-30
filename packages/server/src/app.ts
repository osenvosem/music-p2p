import 'dotenv/config';
import express, { type Express } from 'express';
import cors from 'cors';
import { searchRouter } from './routes/search.js';
import { torrentRouter } from './routes/torrent.js';
import { artistRouter } from './routes/artist.js';
import { initDb } from './db/index.js';
import { getFileStream, getActiveHashes, getTorrentStatus } from './services/webtorrent-server.js';

// Prevent server crashes from unhandled stream errors
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]:', err.message);
});
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]:', err);
});

const app: Express = express();
const PORT = parseInt(process.env.PORT || '3001', 10);

app.use(cors());
app.use(express.json());
app.disable('etag');

initDb();

app.use('/api/search', searchRouter);
app.use('/api/torrent', torrentRouter);
app.use('/api/artists', artistRouter);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Stream torrent file data to browser
app.get('/api/torrent/stream/:hash/:fileIndex', (req, res) => {
  const hash = req.params.hash;
  const fileIndex = parseInt(req.params.fileIndex, 10);
  const stream = getFileStream(hash, fileIndex);
  if (!stream) {
    return res.status(404).json({ error: 'Torrent file not available' });
  }
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Accept-Ranges', 'bytes');

  // Handle client disconnect gracefully
  res.on('close', () => {
    stream.destroy();
  });
  stream.on('error', () => {
    // Ignore stream errors (e.g., client disconnected)
  });
  stream.pipe(res);
});

// Debug: list active torrents
app.get('/api/torrent/status', (_req, res) => {
  const hashes = getActiveHashes();
  res.json(hashes.map((h) => getTorrentStatus(h)).filter(Boolean));
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

export default app;
