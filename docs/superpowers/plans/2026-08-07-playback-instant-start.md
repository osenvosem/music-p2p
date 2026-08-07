# Playback Instant-Start Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make click-to-play start near-instantly (<1s) for albums with a cached `.torrent` file, keep WebTorrent P2P as the primary playback path, and eliminate every wasted server wait / duplicate roundtrip.

**Architecture:** (1) Move the file-index matcher into `@music-p2p/shared` so client and server share one `findFileIndex`. (2) Make `/play` answer immediately — no 30s seed wait — seeding in the background and persisting `realFileList` asynchronously. (3) The server stream route re-resolves the file index from `trackTitle`/`position` query params. (4) Client: wait for metadata on warm magnet torrents instead of instantly falling back, select files by title/position from real torrent files, keep torrents alive on timeout, and reuse in-hand torrent data for same-album next/prev. (5) Drop the serialized click preload from `AlbumPage`.

**Tech Stack:** Express 5 + drizzle + better-sqlite3 (server), WebTorrent 3 + Zustand + React 19 (client), vitest. No new dependencies.

## Global Constraints

- Keep P2P (WebTorrent in the browser) as the primary playback path. The server HTTP range stream is only a fallback.
- `@music-p2p/shared` is CommonJS; client (Vite/vitest) and server (NodeNext) both import it. After editing shared, run `pnpm --filter @music-p2p/shared build` before client/server tests — `dist/` is gitignored.
- Preserve the exact normalization regexes in `matching.ts` verbatim (they encode hard-won matching fixes). Extending is fine, changing behavior is not.
- Server tests must run with `fileParallelism: false` (shared SQLite file) — do not change `packages/server/vitest.config.ts`.
- After running the server test suite, touch `packages/server/src/app.ts` to force a tsx watch restart (stale DB handle).
- No new dependencies. Follow existing comment style (intent comments only, matching surrounding blocks).
- Commit per task with a focused message.

---

### Task 1: Move matching into `@music-p2p/shared` + rewire server

**Files:**
- Create: `packages/shared/src/matching.ts`
- Modify: `packages/shared/src/index.ts`
- Rewrite: `packages/server/src/services/matching.ts` (re-export shim)
- Modify: `packages/server/__tests__/matching-consolidation.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `@music-p2p/shared` exports `normalizeTrackTitle`, `stripLeadingTags`, `calculateMatchScore`, `commonPrefixOf`, `scoreTorrentForAlbum`, `findMatchingFileIndex`, `findFileIndex`, and type `TorrentStreamFileLike`. Server `matching.ts` re-exports them so every existing `import { ... } from './matching.js'` / `from '../src/services/matching.js'` keeps working.

- [ ] **Step 1: Write the failing test**

Add to `packages/server/__tests__/matching-consolidation.test.ts` a direct-import assertion proving the shared package exports the matcher (this fails until shared is built and re-exports):

```ts
import { normalizeTrackTitle as sharedNormalize } from '@music-p2p/shared';

describe('matching exported from @music-p2p/shared', () => {
  it('exposes normalizeTrackTitle', () => {
    expect(sharedNormalize('01 - Hello World.mp3')).toBe('hello world');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/shared build && pnpm --filter @music-p2p/server test matching-consolidation`
Expected: FAIL — `normalizeTrackTitle` is not exported from `@music-p2p/shared`.

- [ ] **Step 3: Create `packages/shared/src/matching.ts`**

Copy the entire contents of `packages/server/src/services/matching.ts` verbatim (the type import `import type { TorrentFile } from '@music-p2p/shared';` at the top is unused — drop it). The functions and the `TorrentStreamFileLike` type move unchanged. Do NOT alter any regex.

- [ ] **Step 4: Export from shared `index.ts`**

Replace `packages/shared/src/index.ts`:

```ts
export * from './types';
export {
  normalizeTrackTitle,
  stripLeadingTags,
  calculateMatchScore,
  commonPrefixOf,
  scoreTorrentForAlbum,
  findMatchingFileIndex,
  findFileIndex,
} from './matching';
export type { TorrentStreamFileLike } from './matching';
```

(Explicit named re-exports rather than `export *` so tsc's CJS output stays statically analyzable by Node's ESM→CJS interop and cjs-module-lexer.)

- [ ] **Step 5: Rewrite `packages/server/src/services/matching.ts` as a re-export shim**

```ts
export {
  normalizeTrackTitle,
  stripLeadingTags,
  calculateMatchScore,
  commonPrefixOf,
  scoreTorrentForAlbum,
  findMatchingFileIndex,
  findFileIndex,
} from '@music-p2p/shared';
export type { TorrentStreamFileLike } from '@music-p2p/shared';
```

No other server file changes — `torrent.ts` and `playback.ts` still import from `./matching.js`.

- [ ] **Step 6: Build shared + run server tests**

Run: `pnpm --filter @music-p2p/shared build && pnpm --filter @music-p2p/server test`
Expected: PASS (matching, matching-consolidation, torrent-selection all use the shim → shared code).

- [ ] **Step 7: Touch app.ts and commit**

```bash
touch packages/server/src/app.ts
git add packages/shared/src/matching.ts packages/shared/src/index.ts packages/server/src/services/matching.ts packages/server/__tests__/matching-consolidation.test.ts
git commit -m "refactor(shared): move torrent matching into @music-p2p/shared"
```

---

### Task 2: `/play` never blocks on seeding

**Files:**
- Modify: `packages/server/src/services/playback.ts`
- Modify: `packages/server/__tests__/playback.test.ts`

**Interfaces:**
- Consumes: existing `buildResponse` internals; `findFileIndex` (now from shared via matching shim).
- Produces: `buildResponse` returns immediately (no `SEED_BOUND_MS` wait), kicks off background seeding, and persists `realFileList` asynchronously once the torrent's files are learned. `SEED_BOUND_MS` constant is removed.

- [ ] **Step 1: Write the failing tests**

Append to `packages/server/__tests__/playback.test.ts`:

```ts
it('returns immediately with the cached file list when seeding is still in progress', async () => {
  const hash = 'e'.repeat(40);
  insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
  getDb().insert(schema.albumTorrentMap).values({
    albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
    torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
    metadataSource: 'cache',
  }).run();
  getActiveTorrentFiles.mockReturnValue(null);        // not active
  addTorrent.mockReturnValue(new Promise(() => {}));  // never resolves

  const res = await resolvePlayResponse({
    trackId: 't3', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
  });

  expect(res).not.toBeNull();
  expect(res!.selectedFileIndex).toBe(0); // synthetic filesList index
  expect(addTorrent).toHaveBeenCalled();  // fire-and-forget seeding still kicked off
});

it('persists the real file list once background seeding completes', async () => {
  const hash = 'f'.repeat(40);
  insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
  getDb().insert(schema.albumTorrentMap).values({
    albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
    torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
    metadataSource: 'cache',
  }).run();
  getActiveTorrentFiles.mockReturnValueOnce(null).mockReturnValueOnce([
    { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
    { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
  ]);
  addTorrent.mockResolvedValue(undefined);

  const res = await resolvePlayResponse({
    trackId: 't3', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
  });

  await new Promise((r) => setImmediate(r)); // flush the async cache-back
  const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
  expect(res).not.toBeNull();
  expect(row!.realFileList).toBe(JSON.stringify([
    { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
    { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
  ]));
});
```

Add `import { eq } from 'drizzle-orm';` to the test file. The first test currently hangs ~30s under the old code (bounded seed wait), so it fails on timeout; the second fails because `realFileList` is never written.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @music-p2p/server test playback`
Expected: FAIL (test 1 times out; test 2 `realFileList` is null).

- [ ] **Step 3: Rewrite `buildResponse` in `packages/server/src/services/playback.ts`**

Remove `const SEED_BOUND_MS = 30000;` (line 13). Replace the whole `buildResponse` body between `let selectedFileIndex = ...` and the `return {`:

```ts
  let selectedFileIndex = knownFileIndex ?? 0;

  if (await isAvailable()) {
    const seedPromise = addTorrent(magnetUri).catch((e) => {
      log.warn({ hash: torrent.hash, err: (e as Error)?.message }, 'background addTorrent failed');
    });

    const live = getActiveTorrentFiles(torrent.hash);
    if (live && live.length > 0) {
      files = live;
      selectedFileIndex = knownFileIndex ?? findFileIndex(live, trackTitle, trackPosition);
      setFilePriority(torrent.hash, selectedFileIndex);
      if (!torrent.realFileList) {
        getDb().update(schema.torrents).set({ realFileList: JSON.stringify(live) })
          .where(eq(schema.torrents.hash, torrent.hash)).run();
      }
    } else {
      if (knownFileIndex === undefined) {
        selectedFileIndex = findFileIndex(files, trackTitle, trackPosition);
      }
      // Answer immediately with the best-known list; the client resolves the
      // real index from its own torrent files. Cache realFileList once the
      // background seed learns the real files so future requests are warm.
      seedPromise.then(() => {
        const learned = getActiveTorrentFiles(torrent.hash);
        if (learned && learned.length > 0 && !getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, torrent.hash)).get()?.realFileList) {
          try {
            getDb().update(schema.torrents).set({ realFileList: JSON.stringify(learned) })
              .where(eq(schema.torrents.hash, torrent.hash)).run();
          } catch { /* ignore */ }
        }
      });
    }
  }
```

Keep the existing `return { ... }` block unchanged.

- [ ] **Step 4: Rename the now-misleading bounded-seed test**

In `playback.test.ts`, rename `'awaits a bounded seed only when no file list is cached'` to `'uses live files when the torrent is already active'`. Its assertions still hold (live branch: `getActiveTorrentFiles` returns two files → `findFileIndex('Track One', 1)` → 0; `addTorrent` called).

- [ ] **Step 5: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS (playback + all existing).

- [ ] **Step 6: Touch app.ts and commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/services/playback.ts packages/server/__tests__/playback.test.ts
git commit -m "perf(server): /play answers immediately; cache realFileList asynchronously"
```

---

### Task 3: Stream route re-resolves file index by title/position

**Files:**
- Modify: `packages/server/src/routes/stream.ts`
- Modify: `packages/server/__tests__/stream.test.ts`

**Interfaces:**
- Consumes: `findFileIndex` from `../services/matching.js`.
- Produces: `GET /api/torrent/stream/:hash/:fileIndex?trackTitle=...&position=...` — when `trackTitle` is present, resolves the file index from live torrent files via `findFileIndex`, falling back to the URL `:fileIndex` if the resolved index is out of range.

- [ ] **Step 1: Write the failing test**

Append to `packages/server/__tests__/stream.test.ts`:

```ts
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
```

Extend the `run` helper's parameter type so `query` can be passed (it's already `Partial<Request> & { headers: Record<string, string> }` — change to `Partial<Request> & { headers: Record<string, string>; query?: Record<string, string> }`).

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/server test stream`
Expected: FAIL — body is `x`×300 (file 0 served regardless of query).

- [ ] **Step 3: Implement re-resolution in `packages/server/src/routes/stream.ts`**

Add import: `import { findFileIndex } from '../services/matching.js';`

After `await waitForMetadata(torrent)` succeeds (right before `const file = torrent.files?.[fileIndex];`), insert:

```ts
    let resolvedIndex = fileIndex;
    const trackTitle = typeof req.query?.trackTitle === 'string' ? req.query.trackTitle : undefined;
    const position = typeof req.query?.position === 'string' ? parseInt(req.query.position, 10) : undefined;
    if (trackTitle && torrent.files?.length) {
      const realFiles = torrent.files.map((f: any, i: number) => ({ path: f.name, size: f.length, index: i }));
      resolvedIndex = findFileIndex(realFiles, trackTitle, position);
      if (resolvedIndex < 0 || resolvedIndex >= torrent.files.length) resolvedIndex = fileIndex;
    }

    const file = torrent.files?.[resolvedIndex];
    if (!file) {
      return res.status(404).json({ error: `File index ${fileIndex} not found` });
    }
```

- [ ] **Step 4: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/routes/stream.ts packages/server/__tests__/stream.test.ts
git commit -m "feat(server): stream route re-resolves file index by track title/position"
```

---

### Task 4: `/preload` is cache-first

**Files:**
- Modify: `packages/server/src/routes/torrent.ts`
- Create: `packages/server/__tests__/preload.test.ts`

**Interfaces:**
- Consumes: `getSavedTorrentLink`, `getActiveHashes`, `isAvailable`, `addTorrent`, `addWebRTCTrackers`, `preloadRow`.
- Produces: `/preload` returns `{ status: 'preload-cached', torrentHash, magnetUri, torrentFile }` when a cached album link exists and its torrent row has a magnet, seeding in the background with NO Prowlarr search.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/preload.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { torrentRouter } from '../src/routes/torrent.js';
import type { Request, Response, NextFunction } from 'express';

const { searchTorrents, isAvailable, getActiveHashes, addTorrent, addWebRTCTrackers, preloadFiles, setFilePriority, getActiveTorrentFiles } = vi.hoisted(() => ({
  searchTorrents: vi.fn(),
  isAvailable: vi.fn(),
  getActiveHashes: vi.fn(),
  addTorrent: vi.fn(),
  addWebRTCTrackers: vi.fn((m: string) => m),
  preloadFiles: vi.fn(),
  setFilePriority: vi.fn(),
  getActiveTorrentFiles: vi.fn(),
}));

vi.mock('../src/services/prowlarr.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/services/prowlarr.js')>();
  return { ...mod, searchTorrents: (q: string, o?: unknown) => searchTorrents(q, o) };
});

vi.mock('../src/services/webtorrent-server.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/services/webtorrent-server.js')>();
  return {
    ...mod,
    isAvailable: () => isAvailable(),
    getActiveHashes: () => getActiveHashes(),
    addTorrent: (m: string) => addTorrent(m),
    addWebRTCTrackers: (m: string) => addWebRTCTrackers(m),
    preloadFiles: (h: string, i?: number) => preloadFiles(h, i),
    setFilePriority: (h: string, i: number) => setFilePriority(h, i),
    getActiveTorrentFiles: (h: string) => getActiveTorrentFiles(h),
  };
});

function run(body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; },
      status(c: number) { this.statusCode = c; return this; },
      json(obj: unknown) { resolve({ status: this.statusCode, body: obj }); },
    } as unknown as Response;
    torrentRouter(
      { method: 'POST', url: '/preload', body, headers: {} } as Request,
      res as Response,
      ((err: unknown) => (err ? reject(err) : resolve({ status: 404, body: {} }))) as NextFunction
    );
  });
}

const HASH = 'a'.repeat(40);

beforeEach(() => {
  vi.clearAllMocks();
  closeDb();
  dbPathReset();
  initDb();
  getDb().insert(schema.torrents).values({
    hash: HASH,
    name: 'Artist - Album [MP3 320]',
    size: 1000,
    seeders: 1,
    leechers: 0,
    magnetUri: `magnet:?xt=urn:btih:${HASH}`,
    metadataSource: 'prowlarr',
  }).run();
  getDb().insert(schema.albumTorrentMap).values({
    albumTitle: 'Album', artistName: 'Artist', trackTitle: '',
    torrentHash: HASH, magnetUri: `magnet:?xt=urn:btih:${HASH}`,
    metadataSource: 'cache',
  }).run();
  isAvailable.mockResolvedValue(true);
  getActiveHashes.mockReturnValue([]);
  addTorrent.mockResolvedValue(undefined);
});

afterEach(() => { closeDb(); });

describe('POST /preload cache-first', () => {
  it('seeds a cached-but-inactive torrent without a Prowlarr search', async () => {
    const r = await run({ artist: 'Artist', albumTitle: 'Album' });
    expect(r.body.status).toBe('preload-cached');
    expect(searchTorrents).not.toHaveBeenCalled();
    expect(addTorrent).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/server test preload`
Expected: FAIL — old code skips the active-hash shortcut, runs `searchTorrents` (mocked → returns `undefined`), `results.length` throws → 500 JSON error, `status` !== `'preload-cached'`.

- [ ] **Step 3: Implement cache-first in `packages/server/src/routes/torrent.ts` `/preload`**

Replace the existing cached-torrent block (lines 48-55):

```ts
    // Check if torrent is already active
    const cachedTorrent = getSavedTorrentLink(albumTitle, artist, '');
    if (cachedTorrent) {
      const hash = cachedTorrent.torrentHash.toLowerCase();
      if (getActiveHashes().includes(hash)) {
        return res.json({ status: 'cached', torrentHash: cachedTorrent.torrentHash, ...preloadRow(cachedTorrent.torrentHash) });
      }
      // Cached link exists but the torrent isn't active: seed it in the
      // background and answer without re-searching Prowlarr (the search that
      // cached this link already persisted the torrent row).
      const pre = preloadRow(hash);
      if (pre.magnetUri) {
        if (await isAvailable()) {
          addTorrent(addWebRTCTrackers(pre.magnetUri)).catch(() => {});
        }
        return res.json({ status: 'preload-cached', torrentHash: cachedTorrent.torrentHash, ...pre });
      }
    }
```

- [ ] **Step 4: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/routes/torrent.ts packages/server/__tests__/preload.test.ts
git commit -m "perf(server): /preload seeds cached torrents without re-searching Prowlarr"
```

---

### Task 5: Client — warm-magnet metadata wait + title/position file selection

**Files:**
- Modify: `packages/client/src/stores/playerStore.ts`
- Modify: `packages/client/__tests__/playerStoreP2P.test.ts`

**Interfaces:**
- Consumes: `findFileIndex` from `@music-p2p/shared`; existing `streamViaServer`, `attachStatsWhenReady`, `addWebRtcTrackers`, `base64ToBytes`, `P2P_METADATA_TIMEOUT`, `P2P_CANPLAY_TIMEOUT`.
- Produces: `playTrack` waits for metadata on a warmed magnet torrent (up to `P2P_METADATA_TIMEOUT`) instead of instantly falling back; `startP2P(torrent, fileIndex, track, fallback)` selects the file via `findFileIndex` against real torrent files; `streamViaServer(torrentData, track?)` appends `trackTitle`/`position` query params to the stream URL.

- [ ] **Step 1: Write the failing tests**

Append to `packages/client/__tests__/playerStoreP2P.test.ts`:

```ts
it('waits for metadata on a warmed magnet torrent instead of instantly falling back', async () => {
  const file = { name: '01 Song.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
  const readyCallbacks: (() => void)[] = [];
  const torrent = {
    infoHash: 'abc',
    name: 'Album',
    files: [] as any[],
    numPeers: 0,
    downloadSpeed: 0,
    uploadSpeed: 0,
    pieces: [{}, {}, {}, {}],
    bitfield: { buffer: { length: 1 } },
    wires: [],
    once: vi.fn((event: string, cb: () => void) => { if (event === 'ready' || event === 'metadata') readyCallbacks.push(cb); }),
  };
  FakeWebTorrent.lastInstance?.torrents.push(torrent); // warmed, no metadata yet

  const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
  await vi.advanceTimersByTimeAsync(1000);
  // Not fallen back yet (no server stream src), and no re-add happened.
  expect(FakeAudio.lastInstance?.src).toBe('');
  expect(add).not.toHaveBeenCalled();

  torrent.files = [file];
  readyCallbacks.forEach((cb) => cb());
  await playPromise;

  expect(file.streamTo).toHaveBeenCalled();
  expect(FakeAudio.lastInstance?.src).not.toContain('/api/torrent/stream');
});

it('selects the file by track title/position against real torrent files', async () => {
  const file1 = { name: 'Artist - Album - 01 Song One.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
  const file2 = { name: 'Artist - Album - 02 Song Two.mp3', length: 1000, index: 1, select: vi.fn(), streamTo: vi.fn() };
  const torrent = {
    infoHash: 'abc', ready: true, name: 'Album', files: [file1, file2],
    numPeers: 0, downloadSpeed: 0, uploadSpeed: 0,
    pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [],
  };
  add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
    FakeWebTorrent.lastInstance?.torrents.push(torrent);
    cb(torrent);
    return torrent;
  });

  const track2: Track = { ...track, id: 't2', title: 'Song Two', position: 2 };
  await usePlayerStore.getState().playTrack(track2, 'Artist', 'Album', torrentData, [track, track2]);
  await vi.advanceTimersByTimeAsync(0);

  expect(file2.streamTo).toHaveBeenCalled();  // title/position beats selectedFileIndex 0
  expect(file1.streamTo).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @music-p2p/server` is not needed — `pnpm --filter @music-p2p/client test playerStoreP2P`
Expected: FAIL — test 1 sees `src` already set to the server stream (instant fallback); test 2 streams `file1` (old `files[0]` selection).

- [ ] **Step 3: Implement in `packages/client/src/stores/playerStore.ts`**

Add import at the top (next to the shared `Track` import):

```ts
import { findFileIndex } from '@music-p2p/shared';
```

Add a module-level helper after `addWebRtcTrackers`:

```ts
function waitForTorrentMetadata(torrent: any): Promise<void> {
  if (torrent.files && torrent.files.length > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('P2P metadata timeout')), P2P_METADATA_TIMEOUT);
    const settle = (fn: () => void) => () => { clearTimeout(timeout); fn(); };
    const onReady = settle(resolve);
    const onError = settle(() => reject(new Error('P2P metadata error')));
    if (torrent.ready) { clearTimeout(timeout); resolve(); return; }
    torrent.once?.('ready', onReady);
    torrent.once?.('metadata', onReady);
    torrent.once?.('error', onError);
  });
}
```

Rewrite the torrent-add block inside `playTrack` (lines 358-383):

```ts
      try {
        const currentClient = get().client;
        if (!currentClient) throw new Error('WebTorrent client not initialized');

        const existing = currentClient.torrents.find(
          (t: any) => t.infoHash?.toLowerCase() === torrentData.torrentHash.toLowerCase()
        );

        let torrent: any;
        if (existing) {
          // Warmed magnet torrent may still be fetching metadata: give P2P its
          // full window instead of instantly falling back to the server stream.
          if (!(existing.files && existing.files.length > 0)) {
            try {
              await waitForTorrentMetadata(existing);
            } catch (err) {
              console.warn('[player] Warmed torrent metadata timeout, falling back:', err);
              streamViaServer(torrentData, track);
              return;
            }
          }
          torrent = existing;
        } else {
          torrent = await new Promise<any>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('P2P metadata timeout')), P2P_METADATA_TIMEOUT);
            try {
              const source = torrentData.torrentFile
                ? base64ToBytes(torrentData.torrentFile)
                : torrentData.magnetUri || `magnet:?xt=urn:btih:${torrentData.torrentHash}`;
              currentClient.add(source, { strategy: 'sequential' }, (t: any) => {
                clearTimeout(timeout);
                if (torrentData.torrentFile) addWebRtcTrackers(t);
                resolve(t);
              });
            } catch (err) {
              clearTimeout(timeout);
              reject(err);
            }
          });
        }

        startP2P(torrent, torrentData.selectedFileIndex, track, () => streamViaServer(torrentData, track));
      } catch (err) {
        console.warn('[player] P2P failed, falling back to server stream:', err);
        attachStatsWhenReady(torrentData.torrentHash, torrentData.selectedFileIndex);
        streamViaServer(torrentData, track);
      }
```

Rewrite `startP2P` (lines 198-254) — new signature `(torrent, fileIndex, track, fallback)`, file selection by title/position, `streamViaServer(torrentData, track)` URL building:

```ts
  const startP2P = (torrent: any, fileIndex: number, track: Track, fallback: () => void) => {
    const files = torrent?.files;
    if (!files || files.length === 0) {
      fallback();
      return;
    }

    // Resolve the correct file by title/position against the real torrent files
    // (the server's selectedFileIndex can be a guess from a synthetic list).
    const realFiles = files.map((f: any, i: number) => ({ path: f.name || '', size: f.length || 0, index: i }));
    const resolvedIndex = findFileIndex(realFiles, track.title, track.position);
    let file = files[resolvedIndex];
    if (!file) {
      file = files.find((f: any) => /\.(mp3|flac)$/i.test(f.name || '')) || files[0];
    }
    if (!file) {
      fallback();
      return;
    }

    p2pFallback = fallback;
    file.select();

    // Preload the first 5% of each sibling audio file so switching tracks is fast.
    try {
      const pieceLength = torrent.pieceLength;
      for (const f of files) {
        if (f !== file && /\.(mp3|flac)$/i.test(f.name || '')) {
          const endByte = f.offset + f.length * 0.05;
          const endPiece = Math.min(f._endPiece, Math.floor(endByte / pieceLength));
          torrent.select(f._startPiece, endPiece, 1);
        }
      }
    } catch { /* ignore */ }

    if (audioElement) {
      try {
        file.streamTo(audioElement);
      } catch {
        fallback();
        return;
      }
    }

    startStatsCollection(torrent);

    // If playback hasn't started within the timeout, abandon P2P and fall back.
    p2pFallbackTimer = setTimeout(() => {
      if (get().loading && audioElement) {
        console.warn('[player] P2P playback stalled, falling back to server stream');
        p2pFallback = null;
        clearStatsCollection();
        set({ torrentStats: null });
        try {
          const currentClient = get().client;
          if (currentClient && torrent.infoHash) currentClient.remove(torrent, { destroy: true });
        } catch { /* ignore */ }
        fallback();
      }
    }, P2P_CANPLAY_TIMEOUT);
  };
```

Rewrite `streamViaServer` (lines 256-267) to accept `track` and append query params:

```ts
  const streamViaServer = (torrentData: PlayTorrentData, track?: Track) => {
    if (!audioElement) return;
    const params = new URLSearchParams();
    if (track) {
      params.set('trackTitle', track.title);
      if (track.position) params.set('position', String(track.position));
    }
    const qs = params.toString();
    const url = `/api/torrent/stream/${torrentData.torrentHash}/${torrentData.selectedFileIndex}${qs ? `?${qs}` : ''}`;
    audioElement.src = url;
    if (streamTimeout) clearTimeout(streamTimeout);
    streamTimeout = setTimeout(() => {
      if (get().loading && !get().isPlaying) {
        showError(i18n.t('error.noPeers'), { duration: 8000 });
        set({ loading: false });
      }
    }, STREAM_BOOTSTRAP_TIMEOUT);
  };
```

Update the two remaining `streamViaServer(torrentData)` call sites to `streamViaServer(torrentData, track)`: the no-WebRTC branch (line 354) and the fallback closure already updated above.

- [ ] **Step 4: Run client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS (new + existing playerStore tests; `src` assertions still match because `toContain('/api/torrent/stream/abc/0')` matches the query-appended URL prefix).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/stores/playerStore.ts packages/client/__tests__/playerStoreP2P.test.ts
git commit -m "feat(client): wait for metadata on warmed magnet torrents; select file by title/position"
```

---

### Task 6: Client — keep torrent alive on canplay timeout + clear streamTimeout on error

**Files:**
- Modify: `packages/client/src/stores/playerStore.ts`
- Modify: `packages/client/__tests__/playerStoreP2P.test.ts`

**Interfaces:**
- Consumes: `attachStatsWhenReady`, `resolvedIndex` (computed inside `startP2P`).
- Produces: `P2P_CANPLAY_TIMEOUT` no longer destroys the torrent — it keeps it in the client and reattaches swarm stats; the audio `error` handler clears `streamTimeout`.

- [ ] **Step 1: Write the failing test**

Append to `packages/client/__tests__/playerStoreP2P.test.ts`:

```ts
it('keeps the torrent alive and shows swarm stats when P2P stalls past the canplay timeout', async () => {
  const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
  const torrent = {
    infoHash: 'abc', ready: true, name: 'Album', files: [file],
    numPeers: 1, downloadSpeed: 1024, uploadSpeed: 0,
    pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [seederWire()],
  };
  add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
    FakeWebTorrent.lastInstance?.torrents.push(torrent);
    cb(torrent);
    return torrent;
  });

  const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
  await vi.advanceTimersByTimeAsync(0);
  expect(file.streamTo).toHaveBeenCalled();

  // canplay never fires -> P2P_CANPLAY_TIMEOUT (15s)
  await vi.advanceTimersByTimeAsync(15000);
  expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
  expect(FakeWebTorrent.lastInstance?.torrents).toContain(torrent); // not removed
  expect(remove).not.toHaveBeenCalled();
  expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 1, numSeeders: 1, downloadSpeed: 1024, uploadSpeed: 0 });

  FakeAudio.lastInstance?.trigger('canplay');
  await playPromise;
  expect(usePlayerStore.getState().loading).toBe(false);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/client test playerStoreP2P`
Expected: FAIL — old timeout path calls `client.remove(torrent, { destroy: true })`, so `torrents` no longer contains it and `torrentStats` stays null.

- [ ] **Step 3: Implement in `packages/client/src/stores/playerStore.ts`**

In `startP2P`, capture the resolved index in a variable accessible to the timeout closure. Change the file-selection lines to:

```ts
    const resolvedIndex = findFileIndex(realFiles, track.title, track.position);
    let file = files[resolvedIndex];
```

Replace the `P2P_CANPLAY_TIMEOUT` block inside `startP2P`:

```ts
    p2pFallbackTimer = setTimeout(() => {
      if (get().loading && audioElement) {
        console.warn('[player] P2P playback stalled, falling back to server stream');
        p2pFallback = null;
        clearStatsCollection();
        set({ torrentStats: null });
        // Keep the (still-fetching) torrent alive so stats keep reporting and
        // a later resolve is reusable — don't destroy it.
        attachStatsWhenReady(torrent.infoHash, resolvedIndex);
        fallback();
      }
    }, P2P_CANPLAY_TIMEOUT);
```

In `setupAudioEvents`'s `error` handler (lines 181-195), add `streamTimeout` cleanup right after the `if (audioElement === currentAudio && ...)` guard:

```ts
    currentAudio.addEventListener('error', () => {
      if (streamTimeout) { clearTimeout(streamTimeout); streamTimeout = null; }
      if (audioElement === currentAudio && get().loading && !get().isPlaying) {
        ...
      }
    });
```

- [ ] **Step 4: Run client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/stores/playerStore.ts packages/client/__tests__/playerStoreP2P.test.ts
git commit -m "fix(client): keep torrent alive on P2P stall; clear stream timeout on error"
```

---

### Task 7: Client — same-album next/prev reuse in-hand torrent data

**Files:**
- Modify: `packages/client/src/stores/playerStore.ts`
- Create: `packages/client/__tests__/playerStoreNextPrev.test.ts`

**Interfaces:**
- Consumes: `PlayTorrentData` (state field), `playTrack`, `get()`.
- Produces: `PlayerState` gains `torrentData: PlayTorrentData | null` (set in `playTrack`, cleared in `stop`/`destroy`). `playNext`/`playPrev` reuse the stored `torrentData` for same-album track changes (no `/play` roundtrip) and pass `albumImageUrl` through.

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/playerStoreNextPrev.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const { playTrackApi } = vi.hoisted(() => ({ playTrackApi: vi.fn() }));
vi.mock('@/api', () => ({ playTrack: (...a: unknown[]) => playTrackApi(...a) }));

const { add, remove, destroyClient, FakeWebTorrent } = vi.hoisted(() => {
  const add = vi.fn();
  const remove = vi.fn();
  const destroyClient = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
    static lastInstance: FakeWebTorrent | null = null;
    constructor() { FakeWebTorrent.lastInstance = this; }
    destroy() { this.destroyed = true; destroyClient(); }
    createServer() { return {}; }
    remove = remove;
    add = add;
  }
  return { add, remove, destroyClient, FakeWebTorrent };
});

vi.mock('webtorrent', () => ({ default: FakeWebTorrent }));

class FakeAudio {
  static lastInstance: FakeAudio | null = null;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  load = vi.fn();
  listeners = new Map<string, () => void>();
  addEventListener = vi.fn((event: string, cb: () => void) => this.listeners.set(event, cb));
  removeEventListener = vi.fn();
  currentTime = 0;
  duration = 0;
  volume = 1;
  src = '';
  buffered = { length: 0, end: () => 0 };
  constructor() { FakeAudio.lastInstance = this; }
  trigger(event: string) { this.listeners.get(event)?.(); }
}

Object.defineProperty(window, 'Audio', { value: FakeAudio, configurable: true });

import { usePlayerStore } from '../src/stores/playerStore';

const track1: Track = { id: 't1', title: 'Song One', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 1, duration: '3:00' } as Track;
const track2: Track = { id: 't2', title: 'Song Two', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 2, duration: '3:00' } as Track;

describe('playNext / playPrev reuse in-hand torrent data', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    (window as any).RTCPeerConnection = class RTCPeerConnection {};
    usePlayerStore.getState().destroy();
    await usePlayerStore.getState().initClient();
  });

  afterEach(() => {
    usePlayerStore.getState().destroy();
    vi.useRealTimers();
  });

  it('playNext does not call /play when reusing in-hand torrent data', async () => {
    const file1 = { name: '01 Song One.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const file2 = { name: '02 Song Two.mp3', length: 1000, index: 1, select: vi.fn(), streamTo: vi.fn() };
    const torrent = {
      infoHash: 'abc', ready: true, name: 'Album', files: [file1, file2],
      numPeers: 1, downloadSpeed: 0, uploadSpeed: 0,
      pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [],
    };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => {
      FakeWebTorrent.lastInstance?.torrents.push(torrent);
      cb(torrent);
      return torrent;
    });

    const data = {
      torrentHash: 'abc',
      files: [{ path: 'x.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0,
      magnetUri: 'magnet:?xt=urn:btih:abc',
    };
    await usePlayerStore.getState().playTrack(track1, 'Artist', 'Album', data, [track1, track2], 'http://img/1.jpg');
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.lastInstance?.trigger('canplay');
    await vi.advanceTimersByTimeAsync(0);
    expect(file1.streamTo).toHaveBeenCalled();

    await usePlayerStore.getState().playNext();
    await vi.advanceTimersByTimeAsync(0);

    expect(playTrackApi).not.toHaveBeenCalled();
    expect(file2.streamTo).toHaveBeenCalled();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t2');
    expect(usePlayerStore.getState().albumImageUrl).toBe('http://img/1.jpg');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/client test playerStoreNextPrev`
Expected: FAIL — `playTrackApi` is called (old next/prev always hits `/play`), `currentTrack` stays `t1`.

- [ ] **Step 3: Implement in `packages/client/src/stores/playerStore.ts`**

Add to the `PlayerState` interface and the initial state object:

```ts
  torrentData: PlayTorrentData | null;
```

Initial value in the `return {` object: `torrentData: null,`.

In `playTrack`'s initial `set({ ... })` block, add `torrentData,`.

In `stop` and `destroy`'s `set({ ... })` blocks, add `torrentData: null,`.

Rewrite the `playNext` body after `const nextTrack = tracklist[nextIndex]; if (!nextTrack) return;`:

```ts
      const albumImageUrl = get().albumImageUrl || undefined;
      const { torrentData } = get();
      if (torrentData) {
        // Same album: reuse the in-hand torrent data — the torrent is already
        // in the client and the file resolves by title/position. No /play call.
        await get().playTrack(nextTrack, artistName, albumTitle, torrentData, tracklist, albumImageUrl);
        return;
      }
```

Do the same in `playPrev` after `const prevTrack = tracklist[prevIndex]; if (!prevTrack) return;`, and pass `albumImageUrl` into both fallback `get().playTrack(...)` calls (currently they don't pass it):

```ts
        await get().playTrack(prevTrack, artistName, albumTitle, torrentData, tracklist, get().albumImageUrl || undefined);
```

(For `playNext`'s fallback branch, update its `playTrack(...)` call to pass `get().albumImageUrl || undefined` as well.)

- [ ] **Step 4: Run client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS (new + existing, including the reuse test in playerStoreP2P which still calls `playTrack` directly).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/stores/playerStore.ts packages/client/__tests__/playerStoreNextPrev.test.ts
git commit -m "feat(client): reuse in-hand torrent data for same-album next/prev"
```

---

### Task 8: `AlbumPage` drops the serialized click preload

**Files:**
- Modify: `packages/client/src/components/album/AlbumPage.tsx`
- Create: `packages/client/__tests__/albumPage.test.tsx`

**Interfaces:**
- Consumes: `playTrackApi` (`/play`), `playTrackAction` (store), `PlayError`.
- Produces: `handlePlay` calls `playTrackApi` directly (no `await preloadAlbum` before it). The mount-effect preload + `warmupTorrent` (AlbumPage.tsx:38-40) remains the warm path.

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/albumPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AlbumPage } from '../src/components/album/AlbumPage';

const { playTrackApi, preloadAlbum } = vi.hoisted(() => ({
  playTrackApi: vi.fn(),
  preloadAlbum: vi.fn(),
}));

vi.mock('@/api', () => ({
  playTrack: (...a: unknown[]) => playTrackApi(...a),
  preloadAlbum: (...a: unknown[]) => preloadAlbum(...a),
  PlayError: class PlayError extends Error { constructor(m: string, public status: number) { super(m); } },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: any) => <a href={to}>{children}</a>,
}));

vi.mock('@/router', () => ({ albumRoute: { useParams: () => ({ id: 'a1' }) } }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const storeState = {
  currentTrack: null,
  isPlaying: false,
  loading: false,
  warmupTorrent: vi.fn(),
  togglePause: vi.fn(),
  playTrack: vi.fn().mockResolvedValue(undefined),
};
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: (sel?: any) => (sel ? sel(storeState) : storeState),
}));

const album = {
  id: 'a1',
  title: 'Album',
  artist: 'Artist',
  artistId: 'ar1',
  tracklist: [
    { id: 't1', title: 'Song One', position: 1 },
    { id: 't2', title: 'Song Two', position: 2 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  (global as any).fetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(album) });
});

describe('AlbumPage handlePlay', () => {
  it('plays immediately without waiting for the album preload', async () => {
    preloadAlbum.mockReturnValue(new Promise(() => {})); // never resolves
    playTrackApi.mockResolvedValue({
      torrentHash: 'abc', files: [{ path: 'x.mp3', size: 1, index: 0 }],
      selectedFileIndex: 0, magnetUri: 'magnet:?xt=urn:btih:abc',
    });

    render(<AlbumPage />);
    const rowButton = await screen.findByRole('button', { name: /Song One/ });
    fireEvent.click(rowButton);

    await waitFor(() => expect(playTrackApi).toHaveBeenCalledWith('t1', 'a1', 'Song One', 'Artist', 'Album', 1));
    expect(storeState.playTrack).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/client test albumPage`
Expected: FAIL — old `handlePlay` awaits `preloadAlbum` (a never-resolving promise), so `playTrackApi` is never called.

- [ ] **Step 3: Implement in `packages/client/src/components/album/AlbumPage.tsx`**

Replace the body of `handlePlay` (lines 143-172):

```tsx
  const handlePlay = async () => {
    if (isActive) {
      togglePause();
      return;
    }

    setStarting(true);
    try {
      const torrentData = await playTrackApi(
        track.id,
        album.id,
        track.title,
        artistName,
        album.title,
        track.position
      );
      await playTrackAction(track, artistName, album.title, torrentData, album.tracklist, album.imageUrl || undefined);
    } catch (err) {
      if (err instanceof PlayError) {
        showError(err.message);
      }
    } finally {
      setStarting(false);
    }
  };
```

Remove `warmupTorrent` from the `TrackRow` destructure (`usePlayerStore()` call at line 136) — it's no longer used there. The top-level `usePlayerStore((s) => s.warmupTorrent)` selector and the mount-effect preload stay unchanged.

- [ ] **Step 4: Run client tests + lint**

Run: `pnpm --filter @music-p2p/client test` and `pnpm --filter @music-p2p/client lint`
Expected: PASS (no unused-import error from the removed `warmupTorrent` destructure).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/album/AlbumPage.tsx packages/client/__tests__/albumPage.test.tsx
git commit -m "perf(client): drop serialized preload from click-to-play"
```

---

### Task 9: Full build + test + docs

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Run the full build**

Run: `pnpm build`
Expected: shared → client + server all compile.

- [ ] **Step 2: Run the full test suite**

Run: `pnpm test`
Expected: all PASS across client, server, metadata-service.

- [ ] **Step 3: Update `AGENTS.md`**

Update the relevant bullets:

- Client quirks: playback now waits for metadata on warmed magnet torrents (up to `P2P_METADATA_TIMEOUT`) instead of instantly falling back; `startP2P` selects the file by track title/position against real torrent files via shared `findFileIndex` (`@music-p2p/shared`); the stream fallback URL carries `trackTitle`/`position` query params so the server re-resolves the index; `P2P_CANPLAY_TIMEOUT` keeps the torrent alive; same-album next/prev reuse the in-hand torrent data (no `/play` roundtrip); `handlePlay` no longer awaits a per-click preload.
- Server quirks: `/play` returns immediately (no 30s seed wait) and caches `realFileList` asynchronously after background seeding; `/preload` seeds cached-but-inactive torrents without a Prowlarr search; the stream route re-resolves the file index from `trackTitle`/`position`; matching lives in `@music-p2p/shared` with server `matching.ts` as a re-export shim.

- [ ] **Step 4: Commit**

```bash
touch packages/server/src/app.ts
git add AGENTS.md
git commit -m "docs: note instant-start playback changes in AGENTS.md"
```

---

## Self-Review

**Spec coverage:** All of §3 maps to tasks — 3a → Task 1; 3b → Task 2; 3c → Task 3; 3d → Task 4; 3e/3f → Task 5; 3g/3j → Task 6; 3h → Task 7; 3i → Task 8; §6 → Task 9. §7 (Phase 2 backlog) is intentionally not in this plan.

**Placeholder scan:** Every step carries concrete code. The `startP2P` block in Task 5 repeats the full function (not "similar to Task 6") because Task 6 then edits a specific sub-block of it.

**Type consistency:** `findFileIndex(realFiles, trackTitle, position)` matches the shared signature `(TorrentStreamFileLike[], string, number?)`. `startP2P(torrent, fileIndex, track, fallback)` and `streamViaServer(torrentData, track?)` are consistent across Tasks 5-8. `PlayTorrentData` state field is `torrentData: PlayTorrentData | null` throughout. The `query` field added to the stream `run` helper type in Task 3 matches the `Partial<Request>` shape.
