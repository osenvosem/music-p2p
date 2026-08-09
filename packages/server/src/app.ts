import 'dotenv/config'; // MUST stay first so .env vars (CORS_ORIGINS, BETTER_AUTH_SECRET, ...) load before servers start
import { createApp } from './createApp.js';
import http from 'http';
import { seedDemoUser } from './services/seed.js';
import { logger } from './logger.js';

process.on('uncaughtException', (err) => {
  logger.error({ err: err.message, stack: err.stack }, 'uncaughtException');
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  logger.error({ err: err instanceof Error ? err.message : String(err) }, 'unhandledRejection');
});

const app = createApp();
const server = http.createServer(app);
const PORT = parseInt(process.env.PORT || '3001', 10);

void seedDemoUser().catch(() => {});

server.listen(PORT, () => {
  logger.info({ port: PORT }, 'Server running');
});

export default app;
