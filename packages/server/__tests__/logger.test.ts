import { describe, it, expect } from 'vitest';
import { Writable } from 'stream';
import pino from 'pino';
import { logger, createChild, LOG_DIR, LOG_FILE, LOG_LEVEL, REDACT_PATHS } from '../src/logger.js';
import path from 'path';

describe('logger', () => {
  it('exports a log file under <package>/logs/app.log', () => {
    expect(path.basename(LOG_FILE)).toBe('app.log');
    expect(path.basename(LOG_DIR)).toBe('logs');
  });

  it('has a sensible default level', () => {
    expect(['trace', 'debug', 'info', 'warn', 'error']).toContain(LOG_LEVEL);
  });

  it('is a working pino logger and creates scoped children', () => {
    expect(typeof logger.info).toBe('function');
    const child = createChild('torrent');
    // Child must inherit log methods and be a distinct logger.
    expect(child).not.toBe(logger);
    expect(typeof child.info).toBe('function');
  });

  it('redacts secrets from log output', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString().trim());
        cb();
      },
    });
    const log = pino({ level: 'info', redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, sink);

    log.info({ apiKey: 'super-secret-key', magnetUri: 'magnet:?xt=urn:btih:abcdef' }, 'hello');

    // pino writes async; wait for the line to appear.
    await new Promise((r) => setTimeout(r, 50));

    expect(lines.length).toBeGreaterThan(0);
    const parsed = JSON.parse(lines[0]);
    expect(parsed.apiKey).toBe('[REDACTED]');
    expect(parsed.magnetUri).toBe('[REDACTED]');
    expect(parsed.msg).toBe('hello');
  });
});
