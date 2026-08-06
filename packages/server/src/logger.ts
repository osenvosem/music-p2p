import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import pino from 'pino';
import type { Logger, DestinationStream } from 'pino';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Logs go to <package>/logs/app.log with pino-roll rotation (10MB x 5) plus
// the console, so dev terminals and docker logs keep working while the file
// is the durable, greppable record.
const LOG_DIR = path.join(__dirname, '../logs');
const LOG_FILE = path.join(LOG_DIR, 'app.log');
const LOG_LEVEL = process.env.LOG_LEVEL || 'info';

function ensureLogDir(): void {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

// Secrets that must never appear in logs (keys, tokens, magnet hashes).
// Both bare top-level keys and nested `*.key` forms are covered — pino's `*`
// wildcard requires a parent path segment.
const REDACT_PATHS = [
  'apiKey', 'api_key',
  'token', 'password', 'secret',
  'magnetUri', 'magnet_uri',
  'req.headers.authorization',
  'req.headers["x-api-key"]',
  '*.apiKey', '*.api_key',
  '*.token', '*.password', '*.secret',
  '*.magnetUri', '*.magnet_uri',
];

// In tests (vitest) the worker-thread transport would keep the process alive;
// write to the same file synchronously instead so logs are still inspectable.
const IS_TEST = process.env.NODE_ENV === 'test' || !!process.env.VITEST;

function buildTransport(): DestinationStream | undefined {
  if (IS_TEST) return undefined;
  ensureLogDir();
  return pino.transport({
    targets: [
      // Rotated JSON file: 10MB per file, keep 5.
      {
        target: 'pino-roll',
        options: {
          file: LOG_FILE,
          size: '10m',
          limit: { count: 5 },
          mkdir: true,
        },
        level: LOG_LEVEL,
      },
      // Console output so dev terminals keep working.
      { target: 'pino/file', options: { destination: 1 }, level: LOG_LEVEL },
    ],
  });
}

export const logger: Logger = pino(
  {
    level: LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  },
  buildTransport()
);

// Create a child logger scoped to a module (e.g. stream, prowlarr, replication).
// Usage: const log = createChild('stream'); log.info('...') / log.error({ err }, '...')
export function createChild(module: string): Logger {
  return logger.child({ module });
}

export { LOG_DIR, LOG_FILE, LOG_LEVEL, REDACT_PATHS };
