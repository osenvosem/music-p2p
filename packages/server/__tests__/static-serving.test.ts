import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { createApp } from '../src/createApp';
import { closeDb } from '../src/db';
import type { Express } from 'express';

const FIXTURE_HTML = '<!doctype html><html><head></head><body><div id="root">fixture</div></body></html>';

let app: Express;
let fixtureDir: string;
const savedDist = process.env.CLIENT_DIST_DIR;
const savedNodeEnv = process.env.NODE_ENV;

beforeAll(() => {
  fixtureDir = mkdtempSync(join(tmpdir(), 'music-p2p-dist-'));
  writeFileSync(join(fixtureDir, 'index.html'), FIXTURE_HTML);
});

afterAll(() => {
  rmSync(fixtureDir, { recursive: true, force: true });
  closeDb();
});

beforeEach(() => {
  process.env.CLIENT_DIST_DIR = fixtureDir;
  process.env.NODE_ENV = 'production';
  app = createApp();
});

afterEach(() => {
  if (savedDist === undefined) delete process.env.CLIENT_DIST_DIR;
  else process.env.CLIENT_DIST_DIR = savedDist;
  if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = savedNodeEnv;
});

describe('static SPA serving', () => {
  it('serves index.html at the root when CLIENT_DIST_DIR is set', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<div id="root">fixture</div>');
  });

  it('falls back to index.html for SPA deep links', async () => {
    const res = await request(app).get('/artist/some-id');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<div id="root">fixture</div>');
  });

  it('keeps /health as JSON', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('does not swallow API routes', async () => {
    const res = await request(app).get('/api/search?q=metallica');
    expect(res.status).toBe(401); // requireAuth kicks in, not the SPA fallback
  });

  it('does not swallow cover-art routes', async () => {
    const res = await request(app).get('/cover-art/release/abc');
    expect(res.status).toBe(401);
  });
});

describe('static serving disabled', () => {
  it('does not mount static when CLIENT_DIST_DIR points to a missing dir', async () => {
    process.env.CLIENT_DIST_DIR = join(tmpdir(), 'music-p2p-does-not-exist');
    const app2 = createApp();
    const res = await request(app2).get('/');
    expect(res.status).toBe(404);
  });
});
