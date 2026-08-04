# music-p2p

## Commands (run from root)

```
pnpm dev          # parallel: client (vite :3000) + server (tsx watch :3001)
pnpm build        # shared -> client (tsc+vite) + server (tsc)
pnpm test         # vitest across all packages
pnpm -r <cmd>     # run in every workspace package
```

Client proxies `/api` to `localhost:3001`. Build order: `shared` → `client`+`server`.

## Architecture

pnpm monorepo with 3 packages under `packages/`:

- **`shared/`** — TypeScript types only (`@music-p2p/shared`). CommonJS output. Must build before other packages.
- **`client/`** — React 19 + Vite 8 + Tailwind 4 + TanStack Router + Zustand + WebTorrent. Routes defined in `src/router.tsx` (code-based, not file-based): `/`, `/artist/$id`, `/album/$id`.
- **`server/`** — Express 5 + Drizzle ORM + better-sqlite3. Dev via `tsx watch`. Database at `data/music-p2p.db` (WAL mode, foreign keys ON).

## Database

SQLite with foreign keys **enforced** (`PRAGMA foreign_keys = ON`). Insert order matters:

```
artists → albums → tracks
```

Violating the FK order causes silent failures in catch blocks. Albums and tracks both reference artist/track tables via FK.

5 tables: `artists`, `albums`, `tracks`, `torrents`, `album_torrent_map`. Drizzle schema in `src/db/schema.ts`, raw SQL in `src/db/index.ts:initDb()`.

## Metadata provider chain

Chain of Responsibility in `src/services/metadata.ts`:

```
musicbrainz → audiodb (fallback)
```

MusicBrainz client has its own rate limiter (1.1s between requests) and Digest auth. Retries once with 500ms backoff (`MAX_RETRIES=1`). Direct `axios.get` is used for album detail fetches (the `client` instance has interceptor issues for `/release` lookups). `isRetryableError` (retryable: 429/502/503, `ECONNABORTED`, `ERR_NETWORK`, `ECONNRESET`, `ETIMEDOUT`, `EPIPE`) is exported and unit-tested in `__tests__/musicbrainz-retry.test.ts`. MusicBrainz intermittently drops connections with `ECONNRESET` — without retrying these, a parallel artist/recording request can fail and silently drop an entire search section (e.g. no Artists rendered), so those codes must stay retryable.

AudioDB is the fallback provider. Both implement the `MetadataProvider` interface.

## Caching

All metadata gets cached to SQLite. Artist fetch (`getArtist`) returns from cache or fetches from API and populates the DB. Albums sorted by year. Albums without tracks in DB will be re-fetched from API.

## Client quirks

- WebTorrent excluded from Vite optimization (`optimizeDeps.exclude`). Node polyfills needed for browser (`vite-plugin-node-polyfills`).
- Player store manages WebTorrent client lifecycle and `<audio>` singleton. `initClient()` registers `/sw.min.js` service worker.
- Tailwind 4 with `@import "tailwindcss"` — uses `@theme` directive for custom colors (no `tailwind.config.*` file). Needs `@tailwindcss/vite` plugin.
- `DESIGN.md` at repo root is a design system reference (monochrome editorial palette). Not a functional spec.
- Server-stream watchdog (`streamViaServer` in `src/stores/playerStore.ts`): before the first message the client waits `STREAM_BOOTSTRAP_TIMEOUT` (90s) because the server can spend up to ~60s fetching torrent metadata without sending anything; after the first message it resets a `STREAM_IDLE_TIMEOUT` (30s) on every message (chunk/progress/ready). This avoids both a fixed 120s cap killing slow-but-working streams and a 30s idle kill during the metadata bootstrap.
- `searchStore.ts` exports `mergeSearchResults(server, cache)`: the fresh server result is authoritative and comes first (so name-based dedup keeps the canonical entity), cached results only fill gaps. Without this, a stale IndexedDB-cached entry with the same name but a different id (e.g. two bands both named "Pink Floyd") could shadow the correct server result.
- `cacheStore.searchCache` fuzzy matching uses `searchTerms()` (stop words like "the"/"of" removed) and `minMatchCount()` (short queries must match every term, longer queries need ≥2) so a query like "the doors" doesn't match every cached title containing "the"; artists/albums are sorted by match score.

## Server quirks

- Prowlarr URL from `PROWLARR_API_URL` and API key from `PROWLARR_API_KEY` env var.
- Torrent search filters: MP3 320/V0/V2 only, category 3000-4000, min 1 seeder.
- `better-sqlite3` allowed to build native code; all other native modules blocked in `pnpm-workspace.yaml`.
- Express ETag disabled (`app.disable('etag')`). Search responses set `Cache-Control: no-cache`.
- `.env` loaded via `dotenv/config` at import time (no manual `dotenv.config()` call).
- Cached torrent selection (`scoreTorrentForAlbum` in `src/services/torrent.ts`) scores torrent names by album-title match, not just keyword presence + seeders — this fixes self-titled albums (e.g. Metallica's "Metallica") picking the wrong higher-seeded album. Fallback test seeds torrents directly into `packages/data/music-p2p.db`.
- `track_torrent_map` lookups must use `getTrackTorrentLink()` from `src/services/metadata.ts` — raw `sqlite.prepare` rows return snake_case columns (`torrent_hash`, `file_index`), so casting to camelCase silently fails.
- Server vitest runs test files serially (`fileParallelism: false`) because DB tests share the real SQLite file at `packages/data/music-p2p.db` (via `dbPathReset()`).
- `dbPathReset()` unlinks the DB file while a running dev server holds it open — the server keeps writing to the orphaned inode, so `sqlite3` CLI reads show stale/empty data. After running the server test suite, touch `packages/server/src/app.ts` to force a tsx watch restart and re-sync the DB handle.
- Prowlarr `searchTorrents` has in-flight dedup keyed by query+limit+minSeeders in `src/services/prowlarr.ts` — concurrent `/preload` and `/play` requests for the same album share one Prowlarr request instead of racing (the album page preload and a user's first play fire simultaneously). `AlbumPage.tsx` `handlePlay` also `await`s `preloadAlbum` before calling `playTrack` so the torrent cache is warmed (spinner shown via local `starting` state).
- AudioDB `getAlbum` for numeric AudioDB album ids (e.g. `2120221`): the cached-album path with no tracks now fetches tracks via `track.php?m=<idAlbum>` (`fetchTracksByAudioDbAlbum` in `src/services/audiodb.ts`). The `album-mb.php?i=` fallback expects an MBID, so numeric search-result ids would otherwise 404 on the album page.
- Torrents whose swarms are unreachable (all UDP trackers timeout, DHT "No nodes to query") never resolve metadata and playback fails with "No peers available" — a network condition, not a code bug. Torrents with a cached `.torrent` file (`torrent_file` column) start instantly.
- `packages/client/public/sw.min.js` is a copy of webtorrent 3.0.21's `dist/sw.min.js` (do NOT import the 2.5.1 CDN stub — version must match the client's webtorrent dep).

## AGENTS.md notes

This file was auto-generated by analyzing the codebase. If the repo changes significantly, update this file to match.
