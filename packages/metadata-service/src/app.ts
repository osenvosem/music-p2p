import 'dotenv/config';
import express from 'express';
import { getPool, getReplicationStatus } from './db.js';
import { createCoverArtRouter } from './routes/coverArt.js';
import { createHealthRouter } from './routes/health.js';
import { createSearchRouter } from './routes/search.js';
import { createArtistRouter } from './routes/artist.js';
import { runUpdater } from './replication/updater.js';

const app: express.Express = express();
app.disable('etag');
app.use(express.json());

// Health is mounted last so route additions in later tasks stay ahead of it.
const routes: Array<() => void> = [];
function mountRoutes(): void {
  for (const m of routes) m();
  app.use('/cover-art', createCoverArtRouter());
  app.use('/api/search', createSearchRouter());
  app.use('/api/artists', createArtistRouter());
  app.use('/health', createHealthRouter(getReplicationStatus));
}

if (process.env.NODE_ENV !== 'test') {
  // Fail fast at boot when the DB is not ready — the entrypoint guarantees schema.
  getReplicationStatus()
    .catch((err) => {
      console.error('[app] database not initialized:', err.message);
      process.exit(1);
    })
    .then(() => {
      mountRoutes();
      const PORT = Number(process.env.PORT || 5555);
      const server = app.listen(PORT, () => {
        console.log(`[metadata-service] listening on ${PORT}`);
        void runUpdater();
      });
    });
}

export { app, mountRoutes };
