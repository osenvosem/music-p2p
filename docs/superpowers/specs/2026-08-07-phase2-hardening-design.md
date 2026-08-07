# Phase-2 Hardening + Hygiene Design

> **Status:** Approved by user on 2026-08-07. Scope: all three Phase-2 subsystems in one pass — security/dead-code, DB growth + performance, config hygiene. Auth posture: **no auth, hardening only**.

**Goal:** Remove the dead, unauthenticated WS signaling server; harden the HTTP surface with helmet + rate limiting; fix `uncaughtException` handling; correct the Prowlarr env-var mismatch and dead env vars; bound DB growth (torrents pruning + map-table NULL hole); add missing indexes and end Drizzle schema drift; clear losing `Promise.race` timers.

**Constraint:** No authentication is added. This is a personal/LAN tool; a reverse proxy can add auth later. Hardening must not break the existing client flow (cover-art images and the HTTP audio stream must remain loadable cross-origin from the Vite-served client).

---

## 1. Problem summary

1. **Dead WS signaling server** (`packages/server/src/services/signaling.ts`, mounted at `app.ts:51`): the client never uses it (grep for `WebSocket`/`signaling`/`/api/torrent/stream?` in client: none), `ws` is imported nowhere else, and it's an unauthenticated `upgrade` handler that lets any caller force server-side torrent seeding (`addTorrent` up to 60s) and read file lists — a DoS + info-disclosure surface.
2. **No HTTP hardening**: no helmet, no rate limiting. `uncaughtException`/`unhandledRejection` handlers only log and keep the process alive in undefined state.
3. **Config mismatch (live)**: `packages/server/.env` sets `PROWLARR_API_URL`, but `prowlarr.ts:12` reads `PROWLARR_URL` — the configured value is silently ignored and the hardcoded LAN-IP default is used. Dead vars `MUSIC_BRAINZ_TOKEN`, `AUDIO_DB_API_KEY` remain in the server `.env`/`.env.example`.
4. **DB growth**: `torrents` table (incl. base64 `.torrent` blobs) is never pruned — the main unbounded table. `uq_album_torrent_map_lookup(album_title, artist_name, track_title)` treats NULL `track_title` as distinct, so discography-shortcut rows (inserted without upsert) accumulate.
5. **Perf**: `getBestCachedTorrent`'s `LIKE '%…%'` full-scans `torrents` (already capped at 100 and narrowed by artist-equality + substring in the existing code, so this is bounded); missing `torrents(seeders)` index for the `ORDER BY seeders DESC` queries.
6. **Drift**: all secondary/unique indexes exist only in raw SQL in `db/index.ts`; the Drizzle `schema.ts` declares none, so `drizzle-kit` would report them as missing.
7. **Timer hygiene**: losing `Promise.race` timers in `routes/stream.ts` (`SEED_TIMEOUT_MS`, `METADATA_TIMEOUT_MS`) are never cleared when the racing promise wins.

## 2. Architecture

Small, additive hardening layered onto the existing Express app:

- `app.ts` gains `helmet` (with CORP + CSP overrides) and two `express-rate-limit` limiters, plus a `pruneTorrents()` call after `initDb()`.
- The WS signaling server is deleted entirely; `ws` is removed from `package.json`.
- Config access moves behind pure, testable functions in `config.ts`.
- DB growth is bounded at startup by a TTL-based prune and a partial unique index + upsert.

New dependencies: `helmet`, `express-rate-limit` (latest). No other new deps.

## 3. Components and data flow

### 3a. Delete the WS signaling server

- Delete `packages/server/src/services/signaling.ts`.
- In `app.ts`, remove `createSignalingServer(server)` (line 51) and its import (line 13).
- Remove `"ws": "^8.21.2"` from `packages/server/package.json` (verified: no other import).
- No tests reference signaling.

### 3b. HTTP hardening in `app.ts`

- `app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }))`.
- `app.use('/api', apiLimiter)` and `app.use('/cover-art', apiLimiter)` where `apiLimiter` is the global limiter (300 req / 15 min per IP).
- `app.use('/api/torrent/play', playLimiter)` and `app.use('/api/torrent/preload', playLimiter)` where `playLimiter` is the stricter limiter (30 req / 15 min per IP).
- Both limiters use `validate: { xForwardedForHeader: false }` (avoids v7's validation error behind the Vite dev proxy with `trust proxy` unset) and `standardHeaders: 'draft-6'`.
- Mount order: limiters before the routers (and the play/preload limiter after the global one — Express runs both; the stricter window wins).

### 3c. Process handlers in `app.ts`

- `uncaughtException`: `logger.error(...)` then `process.exit(1)` (process state undefined after an uncaught exception).
- `unhandledRejection`: keep log-only (Express 5 already routes async handler rejections).

### 3d. Config extraction in `config.ts`

- `getProwlarrUrl(env = process.env): string` — `env.PROWLARR_URL || env.PROWLARR_API_URL || 'http://192.168.8.100:9696'`.
- `getRateLimitConfig()` — returns the two limiter option objects (global + play) with the values above, so `app.ts` stays thin and the config is testable.
- `prowlarr.ts` uses `getProwlarrUrl()` instead of its local `process.env.PROWLARR_URL` read.
- `packages/server/.env.example` updated: `PROWLARR_URL` (primary), `PROWLARR_API_KEY`, note the `PROWLARR_API_URL` alias, drop dead vars.

### 3e. DB growth

- `pruneTorrents(ttlDays: number): number` in `db/index.ts`:
  `DELETE FROM torrents WHERE cached_at < datetime('now', '-' || ? || ' days') AND hash NOT IN (SELECT torrent_hash FROM album_torrent_map) AND hash NOT IN (SELECT torrent_hash FROM track_torrent_map)` — returns deleted count.
  - TTL from `TORRENT_CACHE_TTL_DAYS` (default 30), run in `app.ts` after `initDb()` (log the count).
- Close the map-table NULL hole in `db/index.ts` init:
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_album_torrent_map_lookup_null ON album_torrent_map(album_title, artist_name) WHERE track_title IS NULL;`
- `torrent.ts` `checkDiscographyShortcut`: replace the plain insert (torrent.ts:78-87) with a raw-SQLite upsert using `ON CONFLICT(album_title, artist_name) WHERE track_title IS NULL DO UPDATE SET ...` so repeat plays update instead of inserting.

### 3f. Indexes + schema drift

- `db/index.ts` init: add `CREATE INDEX IF NOT EXISTS idx_torrents_seeders ON torrents(seeders);`
- Mirror every raw-SQL index into the Drizzle `schema.ts` (via `index()` / `uniqueIndex()` table definitions) so `drizzle-kit` no longer reports drift. No runtime test; verified by build/typecheck.

### 3g. Timer hygiene in `routes/stream.ts`

- Clear the losing `SEED_TIMEOUT_MS` timer when `addTorrent` wins the race (restructure the `Promise.race` so the timeout is cleared on resolve, not only on reject).
- Clear the `METADATA_TIMEOUT_MS` timer in `waitForMetadata` when metadata/error fires (already cleared on fire — verify; the gap is the seed race).

## 4. Error handling

- Helmet/limiter errors: express-rate-limit returns 429 with `Retry-After`; no custom handling needed.
- `pruneTorrents` failure: log warn, non-fatal (startup continues).
- `uncaughtException`: log + exit(1).
- Discography upsert failure: existing try/catch style in that function (log warn, continue).

## 5. Testing

TDD per task (red → green). New deps: `helmet`, `express-rate-limit`.

- **`config.test.ts`**: `getProwlarrUrl` (URL var wins, API_URL var wins, default), `getRateLimitConfig` (global + play window/limit values).
- **`db.test.ts`**: `pruneTorrents` — referenced torrent kept, unreferenced-old removed, fresh (non-referenced, recent `cached_at`) kept; map-table NULL-hole unique index rejects a duplicate NULL-track_title row.
- **`torrent-selection.test.ts`**: discography shortcut upsert — calling `checkDiscographyShortcut`-driven path twice for the same album/artist produces a single `album_torrent_map` row with NULL track_title.
- **`app.ts` / signaling**: deletion + mount changes verified by full build + server suite + grep (`ws`, `signaling`, `createSignalingServer` absent).
- Full run: `pnpm build && pnpm test`. Server suite runs serially (`fileParallelism: false`); after running it, touch `packages/server/src/app.ts` to resync the dev DB handle.

## 6. Docs

Update `AGENTS.md` server quirks: WS signaling removed; helmet + rate limiting (global + play/preload limits); `uncaughtException` exits; `pruneTorrents` TTL from `TORRENT_CACHE_TTL_DAYS`; Prowlarr URL reads `PROWLARR_URL || PROWLARR_API_URL`; map-table NULL-hole partial index; `idx_torrents_seeders`; Drizzle schema mirrors raw-SQL indexes.
