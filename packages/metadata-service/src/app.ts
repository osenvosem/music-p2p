import 'dotenv/config';
import express from 'express';
import { getReplicationStatus } from './db.js';
import { createCoverArtRouter } from './routes/coverArt.js';
import { createHealthRouter } from './routes/health.js';
import { createSearchRouter } from './routes/search.js';
import { createArtistRouter } from './routes/artist.js';
import { createAlbumRouter } from './routes/album.js';
import { runUpdater } from './replication/updater.js';
import { logger } from './logger.js';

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
  app.use('/api/albums', createAlbumRouter());
  app.use('/health', createHealthRouter(getReplicationStatus));
}

if (process.env.NODE_ENV !== 'test') {
  // Fail fast at boot when the DB is not ready — the entrypoint guarantees schema.
  getReplicationStatus()
    .catch((err) => {
      logger.error({ err: err.message }, 'database not initialized');
      process.exit(1);
    })
    .then(() => {
      mountRoutes();
      const PORT = Number(process.env.PORT || 5555);
      app.listen(PORT, () => {
        logger.info({ port: PORT }, 'metadata-service listening');
        void runUpdater();
      });
    });
}

export { app, mountRoutes };
