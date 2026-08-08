import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'stream';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { streamRouter } from '../src/routes/stream.js';
import type { Express, Request, Response, NextFunction } from 'express';

const { getClient, addTorrent } = vi.hoisted(() => ({
  getClient: vi.fn(),
  addTorrent: vi.fn(),
}));

vi.mock('../src/services/webtorrent-server.js', () => ({
  getClient: () => getClient(),
  addTorrent: (m: string) => addTorrent(m),
}));

function run(req: Partial<Request> & { headers: Record<string, string>; query?: Record<string, string> }): Promise<{
  status: number; headers: Record<string, string>; body: string;
}> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const res = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; },
      status(c: number) { this.statusCode = c; return this; },
      json(obj: unknown) { resolve({ status: this.statusCode, headers: this.headers, body: JSON.stringify(obj) }); },
      flushHeaders() {},
      end() { resolve({ status: this.statusCode, headers: this.headers, body: Buffer.concat(chunks).toString('utf8') }); },
      write(c: unknown) { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; },
      on() { return this; },
      emit() { return this; },
      once() { return this; },
      destroy() {},
    } as unknown as Response;
    streamRouter(req as Request, res as Response, (err) => err ? reject(err) : resolve({ status: 404, headers: res.headers, body: '' }) as never);
  });
}

const HASH = 'a'.repeat(40);
const ALT_HASH = 'b'.repeat(40);

beforeEach(() => {
  vi.clearAllMocks();
  closeDb();
  dbPathReset();
  initDb();
  getDb().insert(schema.torrents).values({
    hash: HASH,
    name: 'Artist - Album [MP3 320]',
    size: 300,
    seeders: 1,
    leechers: 0,
    magnetUri: `magnet:?xt=urn:btih:${HASH}`,
    metadataSource: 'prowlarr',
  }).run();
});

afterEach(() => { closeDb(); });

describe('GET /api/torrent/stream/:hash/:fileIndex', () => {
  it('404s for an unknown hash', async () => {
    getClient.mockResolvedValue({ torrents: [] });
    const r = await run({ method: 'GET', url: '/zz/0', headers: {} });
    expect(r.status).toBe(404);
  });

  it('serves a byte range with 206 + Content-Range', async () => {
    const file = {
      name: '01 Song.mp3',
      length: 300,
      createReadStream(opts: { start: number; end: number } | undefined) {
        const start = opts?.start ?? 0;
        const end = opts?.end ?? 299;
        return Readable.from(Buffer.from('x'.repeat(end - start + 1)));
      },
    };
    getClient.mockResolvedValue({ torrents: [{ infoHash: HASH, files: [file] }] });

    const r = await run({ method: 'GET', url: `/${HASH}/0`, headers: { range: 'bytes=0-99' } });
    expect(r.status).toBe(206);
    expect(r.headers['content-range']).toBe(`bytes 0-99/300`);
    expect(r.body.length).toBe(100);
  });

  it('serves the full file when no range is requested', async () => {
    const file = { name: '01 Song.mp3', length: 300, createReadStream: () => Readable.from(Buffer.from('y'.repeat(300))) };
    getClient.mockResolvedValue({ torrents: [{ infoHash: HASH, files: [file] }] });
    const r = await run({ method: 'GET', url: `/${HASH}/0`, headers: {} });
    expect(r.status).toBe(200);
    expect(r.body.length).toBe(300);
  });

  it('returns 503 when the torrent cannot be seeded', async () => {
    getClient.mockResolvedValue({ torrents: [] });
    addTorrent.mockResolvedValue(undefined);
    const r = await run({ method: 'GET', url: `/${HASH}/0`, headers: {} });
    expect(r.status).toBe(503);
  });

  it('re-resolves the file index by trackTitle/position query params', async () => {
    const file0 = {
      name: 'Artist - Album - 01 Track One.mp3',
      length: 300,
      createReadStream: () => Readable.from(Buffer.from('x'.repeat(300))),
    };
    const file1 = {
      name: 'Artist - Album - 02 Track Two.mp3',
      length: 300,
      createReadStream: () => Readable.from(Buffer.from('y'.repeat(300))),
    };
    getClient.mockResolvedValue({ torrents: [{ infoHash: HASH, files: [file0, file1] }] });

    const r = await run({
      method: 'GET',
      url: `/${HASH}/0`,
      headers: {},
      query: { trackTitle: 'Track Two', position: '2' },
    });
    expect(r.status).toBe(200);
    expect(r.body).toBe('y'.repeat(300)); // file 1 served even though URL said file 0
  });

  it('falls back to the next-best cached torrent when the requested hash cannot resolve metadata', async () => {
    // Primary torrent: swarm unreachable (metadata never arrives). Alternate
    // torrent for the same album/artist: healthy, higher seeders. The alt is
    // doSearch-cached, so it carries no album/artist columns — only its name.
    const altFile = {
      name: 'Artist - Album - 01 Track One.mp3',
      length: 300,
      createReadStream: () => Readable.from(Buffer.from('z'.repeat(300))),
    };
    getDb().update(schema.torrents).set({ albumTitle: 'Album', artistName: 'Artist' })
      .where(eq(schema.torrents.hash, HASH)).run();
    getDb().insert(schema.torrents).values({
      hash: ALT_HASH,
      name: 'Artist - Album [MP3 320]',
      size: 300,
      seeders: 9,
      leechers: 0,
      magnetUri: `magnet:?xt=urn:btih:${ALT_HASH}`,
      metadataSource: 'prowlarr',
    }).run();

    // Primary hash: addTorrent never yields metadata. Alt hash: metadata ready.
    const torrents: any[] = [];
    getClient.mockResolvedValue({ torrents });
    addTorrent.mockImplementation(async (magnet: string) => {
      if (magnet.includes(ALT_HASH)) {
        torrents.push({ infoHash: ALT_HASH, files: [altFile], name: 'Album' });
      }
    });

    const r = await run({ method: 'GET', url: `/${HASH}/0`, headers: {} });
    expect(r.status).toBe(200);
    expect(r.body).toBe('z'.repeat(300));
    expect(addTorrent).toHaveBeenCalledWith(expect.stringContaining(ALT_HASH));
  });

  it('prefers an album-relevant fallback over a higher-seeded wrong-album release', async () => {
    const albumFile = {
      name: 'Artist - Album - 01 Track One.mp3',
      length: 300,
      createReadStream: () => Readable.from(Buffer.from('q'.repeat(300))),
    };
    const wrongAlbumFile = {
      name: 'Artist - Live in London [MP3 320].mp3',
      length: 300,
      createReadStream: () => Readable.from(Buffer.from('w'.repeat(300))),
    };
    getDb().update(schema.torrents).set({ albumTitle: 'Album', artistName: 'Artist' })
      .where(eq(schema.torrents.hash, HASH)).run();

    const WRONG_ALBUM = 'c'.repeat(40);
    const RIGHT_ALBUM = 'd'.repeat(40);
    // Wrong album, but way more seeders — seeders alone would pick it.
    getDb().insert(schema.torrents).values({
      hash: WRONG_ALBUM, name: 'Artist - Live in London [MP3 320]', size: 300,
      seeders: 90, leechers: 0, magnetUri: `magnet:?xt=urn:btih:${WRONG_ALBUM}`,
      metadataSource: 'prowlarr',
    }).run();
    getDb().insert(schema.torrents).values({
      hash: RIGHT_ALBUM, name: 'Artist - Album [MP3 320]', size: 300,
      seeders: 3, leechers: 0, magnetUri: `magnet:?xt=urn:btih:${RIGHT_ALBUM}`,
      metadataSource: 'prowlarr',
    }).run();

    const torrents: any[] = [];
    getClient.mockResolvedValue({ torrents });
    addTorrent.mockImplementation(async (magnet: string) => {
      if (magnet.includes(RIGHT_ALBUM)) {
        torrents.push({ infoHash: RIGHT_ALBUM, files: [albumFile], name: 'Album' });
      } else if (magnet.includes(WRONG_ALBUM)) {
        torrents.push({ infoHash: WRONG_ALBUM, files: [wrongAlbumFile], name: 'Different Album' });
      }
    });

    const r = await run({ method: 'GET', url: `/${HASH}/0`, headers: {} });
    expect(r.status).toBe(200);
    expect(r.body).toBe('q'.repeat(300)); // album-relevant candidate wins
    expect(addTorrent).toHaveBeenCalledWith(expect.stringContaining(RIGHT_ALBUM));
  });
});
