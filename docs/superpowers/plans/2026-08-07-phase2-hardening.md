# Phase-2 Hardening + Hygiene Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden the server HTTP surface (helmet + rate limiting + safe crash behavior), delete the dead unauthenticated WS signaling server, bound DB growth (torrent pruning + map-table NULL-hole), add missing indexes and end Drizzle schema drift, fix the Prowlarr env-var mismatch, and clear losing `Promise.race` timers.

**Architecture:** (1) Delete the unused WS signaling server and its `ws` dependency. (2) Add helmet + two express-rate-limit limiters (global + play/preload) and make `uncaughtException` exit. (3) Extract config behind pure testable functions (`getProwlarrUrl`, `getRateLimitConfig`). (4) Add `pruneTorrents(ttlDays)` bounded by map-table references; close the `album_torrent_map` NULL-`track_title` hole with a partial unique index + upsert. (5) Add `idx_torrents_seeders` and mirror all indexes into the Drizzle schema. (6) Fix stream-route seed-race timer leaks with a reusable `raceWithTimeout`.

**Tech Stack:** Express 5 + drizzle + better-sqlite3 (server), vitest. New dependencies: `helmet`, `express-rate-limit` (latest). Removed: `ws`.

## Global Constraints

- No authentication is added. This is a personal/LAN tool; hardening only.
- Hardening must not break the existing client flow: cover-art `<img>` and the HTTP audio stream must remain loadable cross-origin from the Vite-served client (hence `crossOriginResourcePolicy: { policy: 'cross-origin' }` and `contentSecurityPolicy: false`).
- Server tests must run with `fileParallelism: false` (shared SQLite file) — do not change `packages/server/vitest.config.ts`.
- After running the server test suite, touch `packages/server/src/app.ts` to force a tsx watch restart (stale DB handle).
- No comments in code unless the surrounding block already documents intent.
- `@music-p2p/shared` must build before client/server (`pnpm build`), but this plan only touches `packages/server` — shared is already built.

---

### Task 1: Config extraction — `getProwlarrUrl`, `getRateLimitConfig`, `.env.example`

**Files:**
- Modify: `packages/server/src/config.ts`
- Modify: `packages/server/src/services/prowlarr.ts`
- Modify: `packages/server/.env.example`
- Modify: `packages/server/__tests__/config.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `getProwlarrUrl(env?: NodeJS.ProcessEnv): string` and `getRateLimitConfig(): { global: Partial<Options>; play: Partial<Options> }` exported from `config.ts` (uses `import type { Options } from 'express-rate-limit'`). `prowlarr.ts` reads the URL via `getProwlarrUrl()`. Task 6 consumes `getRateLimitConfig()`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/server/__tests__/config.test.ts`:

```ts
import { getCorsOrigins, getProwlarrUrl, getRateLimitConfig } from '../src/config.js';

describe('getProwlarrUrl', () => {
  it('prefers PROWLARR_URL over PROWLARR_API_URL', () => {
    expect(getProwlarrUrl({ PROWLARR_URL: 'http://a', PROWLARR_API_URL: 'http://b' } as NodeJS.ProcessEnv)).toBe('http://a');
  });

  it('falls back to PROWLARR_API_URL', () => {
    expect(getProwlarrUrl({ PROWLARR_API_URL: 'http://b' } as NodeJS.ProcessEnv)).toBe('http://b');
  });

  it('defaults to the LAN default when neither is set', () => {
    expect(getProwlarrUrl({} as NodeJS.ProcessEnv)).toBe('http://192.168.8.100:9696');
  });
});

describe('getRateLimitConfig', () => {
  it('configures a global and a stricter play limiter', () => {
    const cfg = getRateLimitConfig();
    expect(cfg.global.limit).toBe(300);
    expect(cfg.global.windowMs).toBe(15 * 60 * 1000);
    expect(cfg.play.limit).toBe(30);
    expect(cfg.play.windowMs).toBe(15 * 60 * 1000);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test config`
Expected: FAIL — `getProwlarrUrl`/`getRateLimitConfig` are not exported.

- [ ] **Step 3: Implement in `packages/server/src/config.ts`**

```ts
import type { Options } from 'express-rate-limit';

export function getCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// Prowlarr URL: `.env` historically used PROWLARR_API_URL, `.env.example`
// used PROWLARR_URL. Accept both, preferring the documented PROWLARR_URL.
export function getProwlarrUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.PROWLARR_URL || env.PROWLARR_API_URL || 'http://192.168.8.100:9696';
}

export function getRateLimitConfig(): { global: Partial<Options>; play: Partial<Options> } {
  const base: Partial<Options> = {
    standardHeaders: 'draft-6',
    validate: { xForwardedForHeader: false },
  };
  return {
    global: { ...base, windowMs: 15 * 60 * 1000, limit: 300 },
    play: { ...base, windowMs: 15 * 60 * 1000, limit: 30 },
  };
}
```

- [ ] **Step 4: Rewire `prowlarr.ts`**

In `packages/server/src/services/prowlarr.ts`, replace the local env read (line 12) with the shared function. Add `import { getProwlarrUrl } from '../config.js';` and change:

```ts
const PROWLARR_URL = getProwlarrUrl();
```

- [ ] **Step 5: Clean `packages/server/.env.example`**

Replace its contents with:

```
PORT=3001
PROWLARR_URL=http://192.168.8.100:9696
# PROWLARR_API_URL is accepted as an alias for PROWLARR_URL.
PROWLARR_API_KEY=your_prowlarr_api_key_here
METADATA_SERVICE_URL=http://localhost:5555
```

(`AUDIO_DB_API_KEY` and `MUSIC_BRAINZ_TOKEN` are dead — the audiodb/metadata services they fed no longer exist.)

- [ ] **Step 6: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS (config + prowlarr-download tests still pass — they use the mocked URL).

- [ ] **Step 7: Commit**

```bash
git add packages/server/src/config.ts packages/server/src/services/prowlarr.ts packages/server/.env.example packages/server/__tests__/config.test.ts
git commit -m "config(server): getProwlarrUrl + getRateLimitConfig; clean .env.example"
```

---

### Task 2: Delete the WS signaling server + drop `ws`

**Files:**
- Delete: `packages/server/src/services/signaling.ts`
- Modify: `packages/server/src/app.ts`
- Modify: `packages/server/package.json`

**Interfaces:**
- Consumes: nothing new.
- Produces: `app.ts` no longer imports or mounts `createSignalingServer`; `ws` is removed from dependencies. `streams` export disappears (nothing imports it — verified by grep).

- [ ] **Step 1: Verify nothing else imports signaling**

Run: `grep -rn "signaling\|createSignalingServer\|from 'ws'" packages/server/src packages/server/__tests__`
Expected: matches only in `app.ts` (import + mount) and `signaling.ts` itself.

- [ ] **Step 2: Delete `packages/server/src/services/signaling.ts`**

```bash
rm packages/server/src/services/signaling.ts
```

- [ ] **Step 3: Unmount from `app.ts`**

Remove the import line `import { createSignalingServer } from './services/signaling.js';` (line 13) and the mount `createSignalingServer(server);` (line 51).

- [ ] **Step 4: Remove `ws` from `packages/server/package.json`**

Delete the `"ws": "^8.21.2",` dependency line, then run `pnpm install` to update the lockfile and node_modules.

- [ ] **Step 5: Verify build + grep**

Run: `pnpm --filter @music-p2p/server build`
Expected: PASS. Re-run the Step 1 grep — now no matches for `signaling`/`createSignalingServer`/`from 'ws'`.

- [ ] **Step 6: Commit**

```bash
git add -A packages/server/src/services/signaling.ts packages/server/src/app.ts packages/server/package.json pnpm-lock.yaml
git commit -m "security(server): remove unused unauthenticated WS signaling server"
```

---

### Task 3: `pruneTorrents` — bound `torrents` table growth

**Files:**
- Modify: `packages/server/src/db/index.ts`
- Modify: `packages/server/__tests__/db.test.ts`

**Interfaces:**
- Consumes: `getSqliteClient`, `schema`.
- Produces: `pruneTorrents(ttlDays: number): number` exported from `db/index.ts` — deletes unreferenced torrents whose `cached_at` is older than `ttlDays`, returns the deleted count. Task 6 calls it.

- [ ] **Step 1: Write the failing test**

Append to `packages/server/__tests__/db.test.ts` (update the import on line 3 to include `pruneTorrents`):

```ts
it('prunes unreferenced torrents older than the TTL and keeps referenced/fresh ones', () => {
  const db = getDb();
  const oldUnref = 'a'.repeat(40);
  const oldRef = 'b'.repeat(40);
  const fresh = 'c'.repeat(40);
  const OLD = '2020-01-01 00:00:00';

  db.insert(schema.torrents).values({ hash: oldUnref, name: 'old unref', size: 1, cachedAt: OLD }).run();
  db.insert(schema.torrents).values({ hash: oldRef, name: 'old ref', size: 1, cachedAt: OLD }).run();
  db.insert(schema.torrents).values({ hash: fresh, name: 'fresh', size: 1 }).run(); // default cached_at = now
  db.insert(schema.albumTorrentMap).values({
    albumTitle: 'A', artistName: 'B', trackTitle: 'T',
    torrentHash: oldRef, magnetUri: `magnet:?xt=urn:btih:${oldRef}`, metadataSource: 'cache',
  }).run();

  const deleted = pruneTorrents(30);

  expect(deleted).toBe(1);
  expect(db.select().from(schema.torrents).where(eq(schema.torrents.hash, oldUnref)).get()).toBeUndefined();
  expect(db.select().from(schema.torrents).where(eq(schema.torrents.hash, oldRef)).get()).toBeDefined();
  expect(db.select().from(schema.torrents).where(eq(schema.torrents.hash, fresh)).get()).toBeDefined();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test db`
Expected: FAIL — `pruneTorrents` is not exported.

- [ ] **Step 3: Implement in `packages/server/src/db/index.ts`**

Add after `initDb()`:

```ts
// Remove old, search-only torrents that no map table references. Referenced
// torrents keep their `.torrent` cache; only stale unreferenced rows are
// pruned so the table (and its base64 `.torrent` blobs) stays bounded.
export function pruneTorrents(ttlDays: number): number {
  const database = getSqliteClient();
  const info = database.prepare(`
    DELETE FROM torrents
    WHERE cached_at < datetime('now', '-' || ? || ' days')
      AND hash NOT IN (SELECT torrent_hash FROM album_torrent_map)
      AND hash NOT IN (SELECT torrent_hash FROM track_torrent_map)
  `).run(ttlDays);
  return info.changes;
}
```

- [ ] **Step 4: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/db/index.ts packages/server/__tests__/db.test.ts
git commit -m "feat(server): prune unreferenced stale torrents"
```

---

### Task 4: Close the `album_torrent_map` NULL-`track_title` hole

**Files:**
- Modify: `packages/server/src/db/index.ts`
- Modify: `packages/server/src/services/torrent.ts`
- Modify: `packages/server/__tests__/torrent-selection.test.ts`

**Interfaces:**
- Consumes: `getSqliteClient` (already imported in `torrent.ts`).
- Produces: a partial unique index `uq_album_torrent_map_lookup_null` on `(album_title, artist_name) WHERE track_title IS NULL`; the discography-shortcut insert in `torrent.ts` upserts via raw SQLite `ON CONFLICT ... WHERE track_title IS NULL`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/server/__tests__/torrent-selection.test.ts`:

```ts
describe('discography shortcut map upsert', () => {
  it('inserts a single NULL-track_title album_torrent_map row across repeated plays', async () => {
    const db = getDb();
    const artistId = 'art-1';
    const hash = 'd'.repeat(40);
    db.insert(schema.artists).values({ id: artistId, name: 'Metallica', source: 'musicbrainz' }).run();
    db.insert(schema.torrents).values({
      hash, name: 'Metallica - Discography [MP3 320]', size: 1000, scope: 'discography',
      artistId,
      realFileList: JSON.stringify([
        { path: 'Metallica - Master of Puppets (1986)/01 Battery.mp3', size: 1000, index: 0 },
        { path: 'Metallica - Master of Puppets (1986)/02 Master of Puppets.mp3', size: 1000, index: 1 },
      ]),
      magnetUri: `magnet:?xt=urn:btih:${hash}`, metadataSource: 'prowlarr',
    }).run();

    const req = { trackId: 'tr-1', albumId: 'al-1', trackTitle: 'Master of Puppets', artist: 'Metallica', albumTitle: 'Master of Puppets' };
    await prepareTorrent(req);
    await prepareTorrent(req);

    const rows = db.select().from(schema.albumTorrentMap).where(eq(schema.albumTorrentMap.metadataSource, 'discography-shortcut')).all();
    expect(rows).toHaveLength(1);
  });
});
```

Add `import { eq } from 'drizzle-orm';` to the test file.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test torrent-selection`
Expected: FAIL — two `discography-shortcut` rows exist after two plays (plain INSERT accumulates; NULL `track_title` bypasses the existing unique index).

- [ ] **Step 3: Add the partial unique index in `db/index.ts`**

Append to the end of `initDb()` (after the existing dedupe block, line 263):

```ts
  // NULL track_title rows (discography shortcut) bypass uq_album_torrent_map_lookup
  // because SQLite treats NULLs as distinct. Dedupe and enforce per-album.
  database.exec(`
    DELETE FROM album_torrent_map WHERE track_title IS NULL AND id NOT IN (
      SELECT MAX(id) FROM album_torrent_map WHERE track_title IS NULL
      GROUP BY album_title, artist_name
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_album_torrent_map_lookup_null ON album_torrent_map(album_title, artist_name) WHERE track_title IS NULL;
  `);
```

- [ ] **Step 4: Convert the discography insert to an upsert in `packages/server/src/services/torrent.ts`**

Replace the plain `db.insert(schema.albumTorrentMap).values({...}).run();` block in `checkDiscographyShortcut` (lines 78-87) with:

```ts
    // Upsert per album: the partial unique index on (album_title, artist_name)
    // WHERE track_title IS NULL means repeated plays update instead of inserting.
    const sqlite = getSqliteClient();
    sqlite.prepare(`
      INSERT INTO album_torrent_map
        (album_title, artist_name, torrent_hash, magnet_uri, album_file_start, album_file_end, track_file_index, metadata_source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'discography-shortcut')
      ON CONFLICT(album_title, artist_name) WHERE track_title IS NULL
      DO UPDATE SET
        torrent_hash = excluded.torrent_hash,
        magnet_uri = excluded.magnet_uri,
        album_file_start = excluded.album_file_start,
        album_file_end = excluded.album_file_end,
        track_file_index = excluded.track_file_index
    `).run(albumTitle, artistName, torrent.hash, magnetUri, albumFiles.startIndex, albumFiles.endIndex, trackFileIndex);
```

- [ ] **Step 5: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/db/index.ts packages/server/src/services/torrent.ts packages/server/__tests__/torrent-selection.test.ts
git commit -m "fix(server): dedupe discography-shortcut album_torrent_map rows"
```

---

### Task 5: `idx_torrents_seeders` + mirror indexes into the Drizzle schema

**Files:**
- Modify: `packages/server/src/db/index.ts`
- Modify: `packages/server/src/db/schema.ts`

**Interfaces:**
- Consumes: existing drizzle `schema`.
- Produces: raw-SQL index `idx_torrents_seeders`; every raw-SQL index/unique-index mirrored as Drizzle `index()`/`uniqueIndex()` definitions in `schema.ts` so `drizzle-kit` stops reporting drift. No runtime behavior change (Drizzle index defs are metadata; `initDb` runs the raw SQL).

- [ ] **Step 1: Add `idx_torrents_seeders` to `db/index.ts`**

In `initDb()`'s index block (after line 151 `idx_torrents_scope`), add:

```ts
    CREATE INDEX IF NOT EXISTS idx_torrents_seeders ON torrents(seeders);
```

- [ ] **Step 2: Mirror indexes into `packages/server/src/db/schema.ts`**

Replace the imports with:

```ts
import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
```

Add a third argument (a table-callback returning the index array) to each table definition, matching the raw-SQL index names exactly:

```ts
export const artists = sqliteTable('artists', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  source: text('source').default('unknown'),
  aliases: text('aliases'),
  realName: text('real_name'),
  imageUrl: text('image_url'),
  musicbrainzId: text('musicbrainz_id'),
  discogsId: text('discogs_id'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
}, (t) => [
  index('idx_artists_name').on(t.name),
  index('idx_artists_musicbrainz').on(t.musicbrainzId),
  index('idx_artists_discogs').on(t.discogsId),
]);

export const albums = sqliteTable('albums', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  source: text('source').default('unknown'),
  artistId: text('artist_id').notNull(),
  artistName: text('artist_name').notNull(),
  year: text('year'),
  format: text('format'),
  label: text('label'),
  imageUrl: text('image_url'),
  barcode: text('barcode'),
  musicbrainzId: text('musicbrainz_id'),
  discogsId: text('discogs_id'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
}, (t) => [
  index('idx_albums_artist_id').on(t.artistId),
  index('idx_albums_title').on(t.title),
  index('idx_albums_artist_name').on(t.artistName),
  index('idx_albums_musicbrainz').on(t.musicbrainzId),
  index('idx_albums_discogs').on(t.discogsId),
]);

export const tracks = sqliteTable('tracks', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  albumId: text('album_id').notNull(),
  position: integer('position').notNull(),
  duration: text('duration'),
  source: text('source').default('unknown'),
  musicbrainzId: text('musicbrainz_id'),
  discogsId: text('discogs_id'),
  magnetUri: text('magnet_uri'),
  torrentHash: text('torrent_hash'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
}, (t) => [
  index('idx_tracks_album_id').on(t.albumId),
  index('idx_tracks_title').on(t.title),
]);

export const torrents = sqliteTable('torrents', {
  hash: text('hash').primaryKey(),
  name: text('name').notNull(),
  size: integer('size').notNull(),
  seeders: integer('seeders').default(0),
  leechers: integer('leechers').default(0),
  scope: text('scope').default('album'),
  filesList: text('files_list'),
  realFileList: text('real_file_list'),
  magnetUri: text('magnet_uri'),
  torrentFile: text('torrent_file'),
  downloadUrl: text('download_url'),
  metadataSource: text('metadata_source').default('unknown'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  artistId: text('artist_id').references(() => artists.id),
  cachedAt: text('cached_at').default('CURRENT_TIMESTAMP'),
}, (t) => [
  index('idx_torrents_artist').on(t.artistName),
  index('idx_torrents_album').on(t.albumTitle),
  index('idx_torrents_artist_id').on(t.artistId),
  index('idx_torrents_scope').on(t.scope),
  index('idx_torrents_seeders').on(t.seeders),
]);

export const albumTorrentMap = sqliteTable('album_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  albumTitle: text('album_title').notNull(),
  artistName: text('artist_name').notNull(),
  trackTitle: text('track_title'),
  // albumId/trackId are MusicBrainz UUIDs used as lookup keys, not FKs:
  // the server no longer caches album/track metadata locally (it proxies to
  // metadata-service), so albums.id/tracks.id rows never exist.
  albumId: text('album_id'),
  trackId: text('track_id'),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  magnetUri: text('magnet_uri').notNull(),
  metadataSource: text('metadata_source').default('unknown'),
  trackFileIndex: integer('track_file_index'),
  albumFileStart: integer('album_file_start'),
  albumFileEnd: integer('album_file_end'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
}, (t) => [
  index('idx_album_torrent_map_lookup').on(t.albumTitle, t.artistName),
  index('idx_album_torrent_map_album_id').on(t.albumId),
  index('idx_album_torrent_map_torrent_hash').on(t.torrentHash),
  uniqueIndex('uq_album_torrent_map_lookup').on(t.albumTitle, t.artistName, t.trackTitle),
  uniqueIndex('uq_album_torrent_map_lookup_null').on(t.albumTitle, t.artistName).where(sql`track_title IS NULL`),
]);

export const trackTorrentMap = sqliteTable('track_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  trackId: text('track_id').notNull(),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  fileIndex: integer('file_index').notNull(),
  magnetUri: text('magnet_uri'),
  metadataSource: text('metadata_source').default('unknown'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
}, (t) => [
  index('idx_track_torrent_map_track_id').on(t.trackId),
  index('idx_track_torrent_map_torrent_hash').on(t.torrentHash),
  uniqueIndex('uq_track_torrent_map_track_id').on(t.trackId),
]);
```

- [ ] **Step 3: Verify build + tests**

Run: `pnpm --filter @music-p2p/server build && pnpm --filter @music-p2p/server test`
Expected: PASS — Drizzle index defs are metadata; no query behavior changes.

- [ ] **Step 4: Commit**

```bash
git add packages/server/src/db/index.ts packages/server/src/db/schema.ts
git commit -m "perf(server): add torrents(seeders) index; mirror indexes into Drizzle schema"
```

---

### Task 6: `app.ts` hardening — helmet, rate limiting, crash behavior, prune call

**Files:**
- Modify: `packages/server/src/app.ts`

**Interfaces:**
- Consumes: `getRateLimitConfig` (Task 1), `pruneTorrents` (Task 3), `getCorsOrigins`, `logger`. Task 2 already removed the signaling import/mount.
- Produces: helmet + two rate limiters mounted; `uncaughtException` exits; `pruneTorrents` runs after `initDb()` with `TORRENT_CACHE_TTL_DAYS` (default 30).

- [ ] **Step 1: Write the "failing" verification**

There is no unit test for `app.ts` (none exist and it calls `server.listen` at import time). The gate is the build + full server suite + a grep. Run the pre-change baseline:

Run: `pnpm --filter @music-p2p/server build`
Expected: PASS (baseline before edits).

- [ ] **Step 2: Implement in `packages/server/src/app.ts`**

Update the imports block:

```ts
import 'dotenv/config';
import express, { type Express } from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getCorsOrigins, getRateLimitConfig } from './config.js';
import { searchRouter } from './routes/search.js';
import { torrentRouter } from './routes/torrent.js';
import { streamRouter } from './routes/stream.js';
import { artistRouter } from './routes/artist.js';
import { coverArtRouter } from './routes/coverArt.js';
import { initDb, pruneTorrents } from './db/index.js';
import { getActiveHashes, getTorrentStatus } from './services/webtorrent-server.js';
import { logger } from './logger.js';
```

Replace the `uncaughtException` handler (lines 17-19) with a log-then-exit version (process state is undefined after an uncaught exception):

```ts
process.on('uncaughtException', (err) => {
  logger.error({ err: err.message, stack: err.stack }, 'uncaughtException');
  process.exit(1);
});
```

Keep `unhandledRejection` log-only (Express 5 already routes async handler rejections).

Replace the middleware block (lines 28-30) and the `initDb()` line (32):

```ts
const { global: globalLimiter, play: playLimiter } = getRateLimitConfig();

app.use(cors({ origin: getCorsOrigins() }));
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false,
}));
app.use(express.json());
app.disable('etag');

// Personal/LAN tool: no auth. Rate limits keep an exposed port from being
// hammered into Prowlarr searches or seeding.
app.use('/api', rateLimit(globalLimiter));
app.use('/cover-art', rateLimit(globalLimiter));
app.use('/api/torrent/play', rateLimit(playLimiter));
app.use('/api/torrent/preload', rateLimit(playLimiter));

initDb();
const pruned = pruneTorrents(parseInt(process.env.TORRENT_CACHE_TTL_DAYS || '30', 10));
if (pruned > 0) logger.info({ pruned }, 'Pruned stale torrents');
```

- [ ] **Step 3: Verify build + tests + grep**

Run: `pnpm --filter @music-p2p/server build && pnpm --filter @music-p2p/server test`
Expected: PASS.
Run: `grep -rn "helmet\|rateLimit\|pruneTorrents\|process.exit" packages/server/src/app.ts`
Expected: all present. `grep -rn "signaling\|createSignalingServer" packages/server/src` → no matches.

- [ ] **Step 4: Commit**

```bash
git add packages/server/src/app.ts
git commit -m "security(server): helmet + rate limiting + exit on uncaught exception; prune on boot"
```

---

### Task 7: Stream-route seed-race timer hygiene

**Files:**
- Create: `packages/server/src/utils/raceWithTimeout.ts`
- Modify: `packages/server/src/routes/stream.ts`
- Create: `packages/server/__tests__/raceWithTimeout.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `raceWithTimeout<T>(promise: Promise<T>, ms: number, message?: string): Promise<T>` from `src/utils/raceWithTimeout.ts` — resolves/rejects with the promise result but clears the losing timer so no dangling handle is left. `stream.ts` uses it for the seed race (the `waitForMetadata` timer is already cleared on fire).

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/raceWithTimeout.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { raceWithTimeout } from '../src/utils/raceWithTimeout.js';

afterEach(() => { vi.useRealTimers(); });

describe('raceWithTimeout', () => {
  it('resolves with the promise result when it wins', async () => {
    await expect(raceWithTimeout(Promise.resolve(42), 1000)).resolves.toBe(42);
  });

  it('rejects with the timeout error when the promise is slow', async () => {
    vi.useFakeTimers();
    const slow = new Promise<number>(() => {});
    const p = raceWithTimeout(slow, 500, 'seed timeout');
    const assertion = expect(p).rejects.toThrow('seed timeout');
    await vi.advanceTimersByTimeAsync(500);
    await assertion;
  });

  it('clears the losing timer when the promise resolves first', async () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    await expect(raceWithTimeout(Promise.resolve(7), 500)).resolves.toBe(7);
    expect(clearSpy).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test raceWithTimeout`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Create `packages/server/src/utils/raceWithTimeout.ts`**

```ts
// Run a promise against a timeout, clearing the losing timer so it can't
// fire later as a dangling handle.
export async function raceWithTimeout<T>(promise: Promise<T>, ms: number, message = 'Timeout'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
```

- [ ] **Step 4: Use it in `packages/server/src/routes/stream.ts`**

Add `import { raceWithTimeout } from '../utils/raceWithTimeout.js';`. Replace the seed race (lines 65-70):

```ts
    if (!torrent) {
      try {
        await raceWithTimeout(addTorrent(row.magnetUri), SEED_TIMEOUT_MS, 'seed timeout');
      } catch { /* fall through */ }
      torrent = client.torrents?.find((t: any) => t.infoHash?.toLowerCase() === h);
    }
```

(`waitForMetadata` already clears its `METADATA_TIMEOUT_MS` timer on metadata/error fire — no change needed there.)

- [ ] **Step 5: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS (stream tests unchanged — the seed race behavior is identical, only the timer is cleaned up).

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/utils/raceWithTimeout.ts packages/server/src/routes/stream.ts packages/server/__tests__/raceWithTimeout.test.ts
git commit -m "fix(server): clear losing seed-race timer in stream route"
```

---

### Task 8: Full build + test + docs

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Run the full build**

Run: `pnpm build`
Expected: shared → client + server all compile.

- [ ] **Step 2: Run the full test suite**

Run: `pnpm test`
Expected: all PASS across client, server, metadata-service (metadata-service integration tests skip without Docker — pre-existing).

- [ ] **Step 3: Update `AGENTS.md`**

Add/modify the relevant server-quirks bullets:

- WS signaling server removed (dead code; unauthenticated seeding/DoS surface); `ws` dependency dropped.
- Server hardening: `helmet` (`crossOriginResourcePolicy: 'cross-origin'`, CSP off), `express-rate-limit` (global 300/15min on `/api`+`/cover-art`, 30/15min on `/torrent/play`+`/preload`, `validate.xForwardedForHeader: false`), `uncaughtException` logs then exits.
- `pruneTorrents` runs on boot, TTL from `TORRENT_CACHE_TTL_DAYS` (default 30); only unreferenced stale torrents are removed.
- Prowlarr URL read via `getProwlarrUrl()` (`PROWLARR_URL || PROWLARR_API_URL`); `.env.example` documents `PROWLARR_URL`.
- `album_torrent_map` NULL-`track_title` rows deduped by partial unique index `uq_album_torrent_map_lookup_null`; discography-shortcut inserts upsert.
- `idx_torrents_seeders`; Drizzle `schema.ts` mirrors the raw-SQL indexes.
- `raceWithTimeout` util used by the stream seed race (losing timer cleared).

- [ ] **Step 4: Commit**

```bash
touch packages/server/src/app.ts
git add AGENTS.md
git commit -m "docs: note Phase-2 hardening changes in AGENTS.md"
```

---

## Self-Review

**Spec coverage:** §3a → Task 2; §3b/3c → Task 6; §3d → Task 1; §3e → Tasks 3+4; §3f → Task 5; §3g → Task 7; §5 → per-task tests; §6 → Task 8. No gaps.

**Placeholder scan:** Every step carries concrete code or an exact command. Task 6 has no unit test (none exist for `app.ts`, which calls `server.listen` at import) — its gate is explicitly the build + suite + grep, per the spec's testing section.

**Type consistency:** `getRateLimitConfig()` returns `{ global: Partial<Options>; play: Partial<Options> }`, consumed in Task 6 as `rateLimit(globalLimiter)`/`rateLimit(playLimiter)`. `pruneTorrents(ttlDays: number): number` matches its Task 3 definition and Task 6 call. `raceWithTimeout<T>(promise, ms, message?)` matches its Task 7 definition and stream.ts call. `getProwlarrUrl(env?)` matches its Task 1 definition and prowlarr.ts call. Index names in Task 5 mirror the raw-SQL names exactly (`idx_*`, `uq_*`).
