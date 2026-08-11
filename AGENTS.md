# music-p2p

## Commands (run from root)

```
pnpm dev          # parallel: client (vite :3000) + server (tsx watch :3001)
pnpm build        # shared -> client (tsc+vite) + server (tsc)
pnpm test         # vitest across all packages
pnpm -r <cmd>     # run in every workspace package
```

Client proxies `/api` to `localhost:3001`. Build order: `shared` → `client`+`server`.

## Docker (self-contained stack)

`docker compose up` boots the whole stack on any docker host — metadata mirror, Prowlarr + FlareSolverr, and the app — with **no homeserver dependency** and only the app UI port published (everything else talks on the private `appnet` network).

```
cp .env.example .env       # fill MB_DB_PASSWORD + MB_REPLICATION_TOKEN
docker compose up -d       # production (COMPOSE_PROFILES=prod in .env)
docker compose --profile dev up   # dev: vite :3000 + tsx watch backend
```

- 7 services: `metadata-db` (postgres), `metadata` (MusicBrainz mirror, downloads+imports the full dump on first boot), `prowlarr` + `prowlarr-init` (one-shot provisioner), `flaresolverr` (Cloudflare bypass for 1337x), `app` (prod), `app-dev`+`client` (dev profile).
- All state lives under `./.data/` (gitignored): `pgdata/`, `metadata/`, `app-p2p/`, `prowlarr/`, `shared/`. `MUSIC_P2P_DATA_DIR=/data/app-p2p` keeps the SQLite DB + torrent downloads in the volume.
- Prowlarr provisioning is pure API calls (linuxserver image is unmodified): `prowlarr-init` waits for the API, reads `config.xml`'s auto-generated `ApiKey`, writes it to `./.data/shared/prowlarr.env`, and creates the FlareSolverr proxy + the 5 indexers from `docker/prowlarr/seed-indexers.json`. Indexer→proxy linkage is the `flaresolverr` **tag**, not a field. The `app`/`app-dev` entrypoint sources the generated env file (`docker/app-entrypoint.sh`).
- Only ports exposed: `${APP_PORT:-3000}` (app UI, prod) / `:3000` (vite, dev). Metadata (:5555), Prowlarr (:9696), FlareSolverr (:8191) are internal-only on `appnet`.
- Root `Dockerfile` is multi-stage (`deps`/`build`/`prod`/`dev`); prod uses `node:22-slim` (glibc) so better-sqlite3/node-datachannel use prebuilds, and `pnpm deploy` wraps the server+shared runtime. `packages/metadata-service/Dockerfile` stays alpine.

## Architecture

pnpm monorepo with 4 packages under `packages/`:

- **`shared/`** — TypeScript types only (`@music-p2p/shared`). CommonJS output. Must build before other packages.
- **`client/`** — React 19 + Vite 8 + Tailwind 4 + TanStack Router + Zustand + WebTorrent. Routes defined in `src/router.tsx` (code-based, not file-based): `/`, `/artist/$id`, `/album/$id`, `/settings`, `/history`, `/login`, `/register`. No IndexedDB caching — all metadata comes from the server.
- **`server/`** — Express 5 + Drizzle ORM + better-sqlite3. Dev via `tsx watch`. SQLite DB and torrent downloads live in the per-OS app-data dir (macOS `~/Library/Application Support/music-p2p`, Linux `$XDG_DATA_HOME/music-p2p` or `~/.local/share/music-p2p`), configurable via `MUSIC_P2P_DATA_DIR`, `MUSIC_P2P_DB_PATH`, `MUSIC_P2P_DOWNLOADS_DIR`. Proxies metadata and cover-art requests to `metadata-service` via `metadataClient`.
- **`metadata-service/`** — Express + PostgreSQL mirror of MusicBrainz. Runs in Docker on port 5555. Serves search, artist, album, and cover-art endpoints. Hourly replication from MusicBrainz Live Data Feed. Does NOT start with `pnpm dev`; run `docker compose up --build metadata` after `pnpm build`.

## Database

SQLite in WAL mode (`PRAGMA journal_mode = WAL`) with foreign keys **enforced** (`PRAGMA foreign_keys = ON`). Insert order matters:

```
artists → albums → tracks
```

Violating the FK order causes silent failures in catch blocks. Albums and tracks both reference artist/track tables via FK.

11 tables: `artists`, `albums`, `tracks`, `torrents`, `album_torrent_map` plus Better Auth's `user`, `session`, `account`, `verification` and per-user `play_history` + `track_likes` (see **Auth & history**). Drizzle schema in `src/db/schema.ts`, raw SQL in `src/db/index.ts:initDb()`.

Path resolution lives in `packages/server/src/paths.ts` (`getDataDir`, `getDbPath`, `getDownloadsDir`). One-time legacy migration: `getDb()` copies `packages/data/music-p2p.db` to the new path on first open; the binary is no longer tracked in git.

## Metadata

The server proxies all metadata requests to `metadata-service` (:5555) via `metadataClient` (`src/services/metadataClient.ts`). Environment variable `METADATA_SERVICE_URL` defaults to `http://localhost:5555`. The slimmed `src/services/metadata.ts` wraps these proxy calls and retains `saveTorrentLink`/`getTrackTorrentLink`/`getSavedTorrentLink(s)` for torrent→track resolution during playback. Cover-art is proxied via `src/routes/cover-art.ts`.

When `metadata-service` is unreachable, the server returns 503 `{ error: 'Metadata service unavailable' }`.

- Artist discography is categorized by release-group type in `packages/metadata-service/src/artist.ts` (`categorizeReleaseGroup`): secondary type wins over primary (Live > Compilation > Remix > DJ-mix > Mixtape/Street > Demo > Spokenword > Interview > Audiobook > Audio drama > Field recording); untagged/unknown → `other`. Each `Album` in a discography carries a `type` slug (`album|ep|single|live|compilation|soundtrack|demo|remix|djmix|mixtape|spokenword|interview|audiobook|broadcast|other`); `ArtistPage.tsx` groups by it into fixed-order sections (Albums → EPs → Singles → Live albums → … → Other).
- Search ranks results by relevance, not alphabetically: primary queries order by exact match → prefix → `pg_trgm word_similarity(query, name)` → name; the multi-term fallback (e.g. "battery metallica") scores each term against the title AND the artist name plus an exact-title bonus, so the real "Battery"/Metallica surfaces above covers/mashups.
- The artist header image is the cover of the first **studio** album (by year) that has art (`getArtist` in `packages/metadata-service/src/artist.ts`), falling back to any covered album — the earlier behavior (earliest album, often a demo/bootleg) left most band headers empty.
- `getArtist` also returns the artist's top 3 genres (by MusicBrainz tag count, from `artist_tag`→`genre`) as `genres`.

## Auth & history

- Better Auth is mounted on the Express 5 server via `app.all('/api/auth/*splat', toNodeHandler(auth))` in `src/createApp.ts` (Express 5 requires the named wildcard — `'*'` does NOT match). The instance (`src/auth.ts`) uses the Drizzle adapter on the **same singleton SQLite connection** (`drizzleAdapter(getDb(), { provider: 'sqlite', schema })`). Username plugin + email/password: `POST /api/auth/sign-up/email` and `POST /api/auth/sign-in/username`, cookie sessions (7-day expiry; password min length 4, username 3–20 chars). A `before` hook defaults a missing `name` to the username (better-auth 1.6.26 requires `name` on the sign-up endpoint; clients never send one).
- `requireAuth` (`src/middleware/requireAuth.ts`) gates everything under `/api` and `/cover-art`: it resolves the session from request cookies via `auth.api.getSession` and returns 401 `{ error: 'Unauthorized' }` otherwise, setting typed `res.locals.user`/`res.locals.session` (`src/types/express.d.ts`). `/health` and all `/api/auth/*` stay public. Mount order in `createApp()` matters: rate-limiters → `initDb()`/`pruneTorrents` → auth handler → `express.json()` → `requireAuth` → routers. **`express.json()` must stay AFTER the Better Auth handler or auth requests hang ("pending").**
- `createApp()` is the test seam: it returns an unlistened Express app, so the supertest auth/gating/history tests never bind a port. `src/app.ts` is the thin entry (`createApp()` + `seedDemoUser()` + `server.listen`) — touching it forces a tsx-watch restart (see the DB-handle note above).
- `seedDemoUser()` (`src/services/seed.ts`) idempotently creates the `demo`/`demo` user on boot (skips when a `demo` row already exists).
- Per-user playback history lives in the `play_history` table (`user_id` FK → `user.id` ON DELETE CASCADE, unique on `(user_id, track_id)`, indexed on `(user_id, played_at DESC)`). The `/api/history` router (already behind `requireAuth`) exposes `POST /` (records a play; requires `trackId` + `trackTitle`), `GET /?limit=&offset=` (newest-first, `{ items, total }`), `DELETE /` (clear all), `DELETE /:id` (delete one owned entry, 404 on foreign/unknown ids). `POST` **upserts** on `(user_id, track_id)` — replaying a track bumps its `played_at` (millisecond-precision ISO) and refreshes the metadata instead of inserting a duplicate — then prunes the oldest rows beyond `PLAY_HISTORY_MAX` (default 500). `initDb()` dedupes legacy rows (keeping the newest per user+track) before creating the unique index.
- Client auth: `useAuthStore` (`src/stores/authStore.ts`) wraps `authClient` (`src/lib/auth-client.ts`, `createAuthClient({ baseURL: '/api/auth' })` — same-origin through the Vite proxy, so the cookie flows automatically) with `ensureSessionLoaded`/`signIn`/`register`/`signOut`. `signIn`/`register` re-arm `isLoading` and re-fetch the session so the store actually sees the new user. Route guards (`src/lib/routeGuards.ts`): `requireAuthBeforeLoad` redirects to `/login`, `guestOnlyBeforeLoad` redirects to `/`; they are applied **per protected route, not the root route**, to avoid a `/login` redirect loop. When no email is given, `register` sends `username@music-p2p.app` — a dotted-domain placeholder; the email plugin REJECTS `@localhost` (no dot, 400 `[body.email] Invalid email address`).
- `recordPlayEvent` (`src/api/index.ts`) is fire-and-forget: `playTrack` in `playerStore.ts` POSTs the track/album/artist details to `/history` at the top of the call and never blocks playback on the result (errors swallowed).
- Per-user track likes live in the `track_likes` table (`user_id` FK → `user.id` ON DELETE CASCADE, unique on `(user_id, track_id)`). The `/api/likes` router (behind `requireAuth`) exposes `GET /?limit=&offset=` (newest-liked-first), `POST /` (upsert on `(user_id, track_id)`, requires `trackId` + `trackTitle`), `DELETE /:trackId` (404 if not owned). Client `likesStore` (`src/stores/likesStore.ts`) holds `likedIds: Set<string>` in memory, loads via `ensureLoaded(user.id)` on sign-in (App.tsx effect) and `reset()` on sign-out, and `toggleLike` is optimistic (rolls back + toasts `error.saveLike` on failure). The Player heart (signed-in only) and HistoryPage row hearts render from `likedIds.has(trackId)` — select the **Set**, not `isLiked()`, or Zustand won't re-render on toggle.
- Auth env vars (documented in `.env.example`): `BETTER_AUTH_SECRET` (default `music-p2p-insecure-dev-secret`), `BETTER_AUTH_URL` (default `http://localhost:3001`), `PLAY_HISTORY_MAX` (default 500).

## Client quirks

- WebTorrent excluded from Vite optimization (`optimizeDeps.exclude`). Node polyfills needed for browser (`vite-plugin-node-polyfills`).
- Player store manages WebTorrent client lifecycle and `<audio>` singleton. `initClient()` registers `/sw.min.js` service worker.
- Tailwind 4 with `@import "tailwindcss"` — uses `@theme` directive for custom colors (no `tailwind.config.*` file). Needs `@tailwindcss/vite` plugin.
- Theme: preference `settings:theme` (`system|light|dark`, default `system`) in `settingsStore`. `lib/theme.ts` resolves + `applyTheme` toggles `.dark` on `<html>`; light palette is the `@theme` base, dark values in a `.dark` override (`@custom-variant dark`). `useThemeEffect` in `App.tsx` live-tracks OS changes in System mode; `index.html` has a pre-paint script to avoid FOUC. `vitest.setup.ts` stubs `window.matchMedia` (jsdom lacks it).
- `DESIGN.md` at repo root is a design system reference (monochrome editorial palette). Not a functional spec.
- Server-stream watchdog (`streamViaServer` in `src/stores/playerStore.ts`): before the first message the client waits `STREAM_BOOTSTRAP_TIMEOUT` (90s) because the server can spend up to ~60s fetching torrent metadata without sending anything; after the first message it resets a `STREAM_IDLE_TIMEOUT` (30s) on every message (chunk/progress/ready). This avoids both a fixed 120s cap killing slow-but-working streams and a 30s idle kill during the metadata bootstrap.
- Playback prefers instant P2P metadata from the cached `.torrent` file (base64 in `PlayResponse.torrentFile`): the client seeds it into the WebTorrent client and adds wss trackers via `torrent.addTracker` (see `addWebRtcTrackers` helper in `src/stores/playerStore.ts`). No cached `.torrent` file means the magnet URI is used and P2P metadata may take up to the P2P timeout before falling back.
- On warmed magnet torrents (no cached `.torrent` file) the player now waits for metadata up to `P2P_METADATA_TIMEOUT` instead of instantly falling back to the server stream. `startP2P` resolves the file index by track title/position against the real torrent files via the shared `findFileIndex` (`@music-p2p/shared`), and the stream fallback URL carries `trackTitle`/`position` query params so the server re-resolves the index if P2P fails. `P2P_CANPLAY_TIMEOUT` keeps the torrent alive (seeding + swarm stats) after the HTTP fallback takes over. When the play response carries a cached `torrentFile` but the warmed torrent is a metadata-less magnet, the client drops the magnet and seeds the `.torrent` file for instant metadata (`playTrack` in `playerStore.ts`).
- The server-stream fallback is an HTTP range endpoint (`/api/torrent/stream/:hash/:fileIndex`), NOT a WebSocket whole-file stream — the client requests byte ranges on demand and the server streams via HTTP Range requests.
- The player warms the client torrent on album-page mount (`warmupTorrent` in `src/stores/playerStore.ts`, invoked from `AlbumPage.tsx`) so the first click-to-play starts instantly. Warming a different album drops stale warmed torrents (`dropWarmTorrent`).
- Same-album next/prev reuse the in-hand torrent data (no `/play` roundtrip); `handlePlay` no longer awaits a per-click preload.
- `searchStore.ts` calls server only (no IndexedDB merge/dedup — removed with cacheStore).

## Server quirks

- Prowlarr URL read via `getProwlarrUrl()` (`PROWLARR_URL || PROWLARR_API_URL`); `.env.example` documents `PROWLARR_URL`. API key from `PROWLARR_API_KEY`.
- Torrent search filters: negative-list title filter (`isSuitableAudioTitle` rejects FLAC/APE/WAV/WavPack/AIFF/DSD/lossless/DVD/live markers; accepts everything else — indexers tag bitrate inconsistently), category = whole audio (3000) + Prowlarr "Other" (8000, many audio indexers map there), min 1 seeder. Results sort by seeders descending. The old explicit MP3-320-only filter dropped legit releases with truncated/unmarked titles (e.g. "The Power to Believe 320Kbps" tagged as Other).
- `better-sqlite3` allowed to build native code; all other native modules blocked in `pnpm-workspace.yaml`.
- Express ETag disabled (`app.disable('etag')`). Search responses set `Cache-Control: no-cache`.
- `.env` loaded via `dotenv/config` at import time (no manual `dotenv.config()` call).
- Cached torrent selection (`scoreTorrentForAlbum` in `src/services/torrent.ts`) scores torrent names by album-title match, not just keyword presence + seeders — this fixes self-titled albums (e.g. Metallica's "Metallica") picking the wrong higher-seeded album. Fallback test seeds torrents directly into the temp-dir test DB.
- `doSearch` persists each release's non-magnet `downloadUrl` into `torrents.download_url`, and `cacheTorrentFileForHash` (`src/services/prowlarr.ts`) backfills the base64 `torrent_file` from it (fire-and-forget from `/play`'s `buildResponse` and all three `/preload` paths) — so a second play of an album gets instant P2P metadata instead of a swarm round-trip.
- `track_torrent_map` lookups must use `getTrackTorrentLink()` from `src/services/metadata.ts` — raw `sqlite.prepare` rows return snake_case columns (`torrent_hash`, `file_index`), so casting to camelCase silently fails.
- Server DB tests run against a temp dir via `packages/server/vitest.setup.ts` (`MUSIC_P2P_DATA_DIR` pointed at `os.tmpdir()`), so they never touch the real DB. Vitest runs test files serially (`fileParallelism: false`) because those tests share that one temp SQLite file (via `dbPathReset()`).
- `dbPathReset()` unlinks the DB file while a running dev server holds it open — the server keeps writing to the orphaned inode, so `sqlite3` CLI reads show stale/empty data. After running the server test suite, touch `packages/server/src/app.ts` to force a tsx watch restart and re-sync the DB handle.
- Prowlarr `searchTorrents` has in-flight dedup keyed by query+limit+minSeeders in `src/services/prowlarr.ts` — concurrent `/preload` and `/play` requests for the same album share one Prowlarr request instead of racing (the album page preload fires on mount and a user's first play fires on click). `AlbumPage.tsx` `handlePlay` no longer awaits a per-click preload; it calls `/play` directly (spinner shown via local `starting` state).
- AudioDB `getAlbum` for numeric AudioDB album ids (e.g. `2120221`): the cached-album path with no tracks now fetches tracks via `track.php?m=<idAlbum>` (`fetchTracksByAudioDbAlbum` in `src/services/audiodb.ts`). The `album-mb.php?i=` fallback expects an MBID, so numeric search-result ids would otherwise 404 on the album page.
- `METADATA_SERVICE_URL` defaults to `http://localhost:5555`. Start with `docker compose up --build metadata` after `pnpm build`. Volume at `${MUSIC_P2P_METADATA_DIR:-$HOME/.local/share/music-p2p/metadata}` (postgres data under `pgdata/`). Replication is hourly with `MB_REPLICATION_TOKEN`. A schema-sequence bump requires a full re-import. Root `pnpm dev` does NOT start metadata-service (it runs in docker).
- Album detail has a dedicated route on both proxies: `GET /api/albums/:albumId` on the server (`src/routes/album.ts`) and metadata-service (`src/routes/album.ts`), so the client fetches albums via `getAlbum` → `/albums/:id` instead of the old `getAlbum(artistId, albumId)` → `/artists/<albumId>/albums/<albumId>` hack (which duplicated the album id into the artist slot). The legacy `/api/artists/:id/albums/:albumId` route is kept for compatibility.
- `authStore` (`signIn`/`register`) checks the better-auth client result (`res.error`) and throws instead of swallowing it — better-auth's client returns `{ data, error }` on failure rather than rejecting, so without the explicit throw a failed login/register used to resolve, navigate to `/`, and bounce to `/login` with no error toast.
- Header back/forward nav (`useHistoryNav` in `src/components/layout/Header.tsx`) tracks the app's own history max index from `location.state.__TSR_index` instead of native `history.length` — native length counts the whole browser session (including pre-app entries), so Forward was wrongly enabled right after a reload/initial load. A PUSH truncates forward history.
- Mirror schema matches MB's mirror load (`InitDb.pl RT_MIRROR`): `entrypoint.sh` runs `CreatePrimaryKeys.sql` + `CreateIndexes.sql` + `CreateMirrorIndexes.sql` and deliberately does NOT run `CreateConstraints.sql` (MB mirrors skip it). The deferrable unique constraints `medium_uniq`, `track_uniq_medium_position`, `release_label_uniq` must NOT exist in a mirror — boundary replication packets (right after a fulldump) legitimately re-point rows to already-occupied positions, which those constraints would reject. `CreateMirrorIndexes.sql` supplies the non-unique `medium_idx_release_position` / `track_idx_medium_position` instead.
- `apply.ts` inserts use bare `ON CONFLICT DO NOTHING` (matches upstream `ProcessReplicationChanges --ignore-conflicts`), which swallows conflicts on ANY unique index (PK, gid, url, etc.) so boundary re-inserts never fail a packet.
- `/play` resolution lives in `src/services/playback.ts` (`resolvePlayResponse`). It returns immediately (no 30s seed wait) and caches `realFileList` asynchronously after background seeding; `torrent_file` base64 is returned to the client as `PlayResponse.torrentFile` for instant P2P metadata.
- `/preload` seeds cached-but-inactive torrents without a Prowlarr search.
- The stream route (`/api/torrent/stream/:hash/:fileIndex`) re-resolves the file index from `trackTitle`/`position` query params when the requested index is wrong for the actual torrent.
- Torrent matching lives in `@music-p2p/shared`; server `src/services/matching.ts` is a re-export shim over the shared module (also re-exports `findFileIndex` for stream resolution). `normalizeTrackTitle` collapses Unicode ellipsis (`…`) and multi-dot (`...`) to spaces so titles like "Holy Wars… The Punishment Due" match filenames like "Holy Wars...The Punishment Due"; single mid-title dots are preserved. `findFileIndex` prefers a match on BOTH the leading track number AND the title (disambiguates multi-disc sets where track numbers repeat on every disc, e.g. `CD1/02 Song` vs `CD2/02 Other Song`), then falls back to number-only, then title-only.
- Prowlarr download URLs are SSRF-guarded (`assertSafeHttpUrl` in `src/services/ssrf.ts`). CORS is restricted to an allowlist from the `CORS_ORIGINS` env var.
- `track_torrent_map` and `album_torrent_map` are upserted via unique-index `ON CONFLICT DO UPDATE` in `saveTorrentLink` (`src/services/metadata.ts`); seeder counts refresh on re-search in `doSearch` (`src/services/prowlarr.ts`).
- Torrents whose swarms are unreachable (all UDP trackers timeout, DHT "No nodes to query") never resolve metadata and playback fails with "No peers available" — a network condition, not a code bug. Torrents with a cached `.torrent` file (`torrent_file` column) start instantly. Two mitigations soften it: `doSearch` extracts infoHashes for the top 5 candidates (not just idx 0), and `downloadAndCacheTorrentFile` preserves the indexer magnet's full tracker list (a bare rebuilt `magnet:?xt=...` leaves the swarm unreachable). The stream route (`/api/torrent/stream/:hash/:fileIndex`) falls back to the next-best album-relevant cached torrent (ranked by `scoreTorrentForAlbum` then seeders) when the requested hash's metadata can't resolve, using bounded per-candidate waits (~50s) so the fallback fits inside the client's 90s bootstrap window.
- The WebRTC tracker list (`WEBRTC_TRACKERS` in `server/src/services/trackers.ts` + `WEBRTC_TRACKER_URLS` in `client/src/stores/playerStore.ts`) excludes `tracker.btorrent.xyz` — it is dead (Cloudflare 525/301) and its connection attempts spam the browser console on every torrent. Cached `.torrent` files baked before the removal still carry it in their announce list, so `sanitizeTorrentFile` (`server/src/services/webtorrent-server.ts`) strips dead trackers from the base64 `torrentFile` before it is returned in `/play`/`/preload` responses.
- webtorrent 3's `torrent.torrentFile` is a `Uint8Array`, so `.toString('base64')` silently returns comma-joined byte output (`Uint8Array.toString` ignores the encoding arg). Always wrap it: `Buffer.from(torrentFile).toString('base64')` (`webtorrent-server.ts`). Reads go through `decodeCachedTorrentFile`, which rejects non-bencode base64 so seeding falls back to magnet; the client's `warmupTorrent` likewise falls back to the magnet URI when a cached `torrent_file` fails to decode.
- `packages/client/public/sw.min.js` is a PATCHED build of webtorrent 3.0.21's `lib/worker-server.js` + `lib/worker.js` (do NOT import the 2.5.1 CDN stub — version must match the client's webtorrent dep). Regenerate with `pnpm --filter @music-p2p/client build:sw` (`esbuild scripts/sw-worker.js --bundle --minify`). The patch (`scripts/sw-worker-server.js`) routes each `/webtorrent/` request ONLY to the initiating window (`event.clientId`) instead of fanning out to all tabs: upstream races all windows, and a tab viewing a different album answers 404 before the correct tab streams, breaking P2P when multiple tabs are open.
- i18n: client uses i18next + react-i18next + i18next-browser-languagedetector. 20 locales in `src/i18n/locales/*.json` (en is the source of truth; a parity test in `__tests__/i18n.test.ts` keeps keys in sync). `App.tsx` sets `dir`/`lang` on <html>; `ar` and `ur` are RTL (minimal support via Tailwind logical utilities start-/end-/ms-/ps-/pe-/text-start).
- WS signaling server removed (dead code; unauthenticated seeding/DoS surface); `ws` dependency dropped.
- Server hardening: `helmet` (`crossOriginResourcePolicy: 'cross-origin'`, CSP off), `express-rate-limit` (global 300/15min on `/api`+`/cover-art`, 30/15min on `/torrent/play`+`/preload`, `validate.xForwardedForHeader: false`).
- `uncaughtException` logs then exits (`src/app.ts`).
- `pruneTorrents` runs on boot, TTL from `TORRENT_CACHE_TTL_DAYS` (default 30); only unreferenced stale torrents are removed.
- `album_torrent_map` NULL-`track_title` rows deduped by partial unique index `uq_album_torrent_map_lookup_null`; discography-shortcut inserts upsert.
- `idx_torrents_seeders`; Drizzle `schema.ts` mirrors the raw-SQL indexes.
- `raceWithTimeout` util used by the stream seed race (losing timer cleared).

## AGENTS.md notes

This file was auto-generated by analyzing the codebase. If the repo changes significantly, update this file to match.
