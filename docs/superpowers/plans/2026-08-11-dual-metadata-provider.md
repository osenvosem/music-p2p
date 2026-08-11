# Implementation Plan: Dual Metadata Provider (public MusicBrainz API default, opt-in mirror)

Spec: `docs/superpowers/specs/2026-08-11-dual-metadata-provider-design.md` (approved, commit `c620a73`)
Status: ready for review
Date: 2026-08-11

## Goal

Make the public MusicBrainz Web Service the default metadata provider (`METADATA_PROVIDER=public`) with zero infrastructure, so `pnpm dev` and a default `docker compose up` work without postgres/`MB_REPLICATION_TOKEN`. Keep the self-hosted mirror (`metadata-service` at `METADATA_SERVICE_URL`) selectable via `METADATA_PROVIDER=mirror` behind an opt-in docker compose profile. Server routes, shared types, and the client keep their current contracts; only the backing client dispatches.

## What is NOT in scope

- Any change to metadata-service internals (app, search, album, coverArt routes, apply/replication, Dockerfile). Only `mapping.ts`/`artist.ts` gain re-export shims so the moved helpers stay available internally.
- Changing the shared `SearchResult`/`Artist`/`Album`/`TrackSearchResult`/`MusicResult` type shapes.
- Auto-detection or fallback between providers (spec decision: explicit `public`/`mirror` only).
- Search re-ranking on the public path — MB's native Lucene score stands (user-approved).
- Persisting the cache/rate-limiter (in-process only).

## Verified facts (from repo exploration)

- `metadataClient.ts` (`packages/server/src/services/metadataClient.ts`) is the single metadata seam: exports `searchMusic`/`getArtist`/`getAlbum` (axios proxy to `METADATA_SERVICE_URL`, default `http://localhost:5555`) + `isRetryableError`. `services/metadata.ts` re-exports the three fetch functions; `routes/search.ts` and `routes/artist.ts` consume only `services/metadata.ts` → they need no changes.
- `routes/coverArt.ts` proxies `/cover-art/{kind}/{gid}/{size}` (kind ∈ `release|release-group`) to the metadata service with `validateStatus: () => true`, forwarding `content-type`/`cache-control` and streaming binary on 200. `BASE` read at module load.
- Server is ESM (`type: module`, tsconfig `NodeNext`), runs `tsx watch`, `@types/node@26` provides global `fetch` (Node 22) → the public client needs no new runtime deps.
- Server tests: vitest, `globals: true`, `environment: 'node'`, `fileParallelism: false`, `setupFiles ./vitest.setup.ts` (points `MUSIC_P2P_DATA_DIR` at a temp dir). `__tests__/` is excluded from the server `tsc` build.
- `metadataClient.test.ts` currently `vi.mock('axios')` and asserts the mirror proxy calls. These will silently pass-through (or crash) once the default provider becomes public → must be gated with `METADATA_PROVIDER=mirror` (env read per-call, so a `beforeEach` works).
- `search-music.test.ts` mocks `metadataClient.js` via `importOriginal` — unaffected by provider dispatch.
- `packages/shared`: CommonJS build (`module: commonjs`, `outDir dist`), `main: dist/index.js`. Server tests already import shared at runtime (`matching-consolidation.test.ts` imports `@music-p2p/shared`), so `packages/shared/dist` must exist before server/metadata-service tests run (repo already relies on `pnpm build` first). Shared has **no** test script / vitest today.
- metadata-service imports from shared are currently **type-only** (`import type`); its Dockerfile already builds shared first (`pnpm --filter @music-p2p/shared build && ... build`) and its `pnpm deploy --legacy --prod` carries workspace deps (proven by the server prod image which imports shared at runtime through `services/matching.ts`). Adding runtime re-exports to `mapping.ts`/`artist.ts` is safe.
- metadata-service tests (`__tests__/mapping.test.ts`, `__tests__/artist.test.ts`) import `formatDuration`/`categorizeReleaseGroup` from `src/mapping.js`/`src/artist.js` — they will exercise the moved shared helpers through the shims (parity coverage for free). metadata-service is ESM + vitest (globals: true, environment: node).
- MB WS search responses (verified live): `GET /ws/2/artist?query=&limit=&fmt=json` → `artists[]` each with `id`, `name`, `sort-name`, `artist-credit`; `GET /ws/2/release-group?query=&limit=&fmt=json` → `release-groups[]` each with `id`, `title`, `primary-type`, `secondary-types`, `first-release-date`, `artist-credit[]` (`name`, optional `artist.id`); `GET /ws/2/recording?query=&limit=&fmt=json` → `recordings[]` each with `id`, `title`, `length` (ms), `artist-credit[]`, `releases[]` where each release has `id`, `release-group{id,title}`, `media[]{position, format, track[]{id, number, title, length}}`.
- MB WS lookup: `GET /artist/{mbid}?inc=aliases+release-groups&fmt=json` → `aliases[]`, `release-groups[]` (each with `primary-type`, `secondary-types`, `first-release-date` possibly empty string, `title`, `id`). `GET /release-group/{rgid}?inc=releases&fmt=json` → `releases[]` with `id`, `date`, `status` ("Official"), `media[].position/format`, `media[].tracks[]` (plural field name). `inc=media+recordings` is NOT valid on release-group — the plan's two-call release-group + one-call release flow is correct. 404 → JSON body, HTTP 404.
- Cover Art Archive: `https://coverartarchive.org/{release|release-group}/{mbid}/front-250|front-500|front-1200|front` (full via `/front`). 307 redirects to the actual image; no per-entity "has cover" flag anywhere cheap — public mode always advertises `/cover-art/...` and the client hides 404s.
- Client `<img>` uses to convert: `ArtistPage.tsx` (header line ~51, discography `AlbumCard` ~105), `AlbumPage.tsx` (header ~68), `SearchResultList.tsx` (artist card ~45, track card ~120, album card ~160). `Player.tsx` (~69) also renders `albumImageUrl`. `searchResultList.test.tsx` asserts `link.querySelector('img')` `src` for a covered album and a letter placeholder for a coverless album → ArtImage must keep the no-`src` placeholder behavior and render a real `<img>` with the `src` while present.
- docker-compose.yml: `metadata-db` (postgres, `${MB_DB_PASSWORD:?}`) and `metadata` (`${MB_DB_PASSWORD:?}` + `MB_REPLICATION_TOKEN: ${MB_REPLICATION_TOKEN}`) have no profile today; `app` (profile `prod`) has `depends_on: metadata-db (service_healthy)`; `app-dev` (profile `dev`) has no metadata depends_on. `COMPOSE_PROFILES=prod` is the `.env` default. Root scripts `metadata:run|stop|restart` target `docker compose up metadata` etc. — Compose v2 explicitly-named services start even when profile-gated, so these scripts keep working unchanged (verify in T7.4).
- `.env.example` documents `COMPOSE_PROFILES`, `APP_PORT`, `MB_DB_PASSWORD`, `MB_REPLICATION_TOKEN`, `BETTER_AUTH_*`, `PLAY_HISTORY_MAX`, `FLARESOLVERR_LOG_LEVEL`. `.env.bak` exists (gitignored) with a real token.

## File structure

```
packages/shared/src/mapping.ts                  (new: formatDuration, displayName, categorizeReleaseGroup + tables)
packages/shared/src/index.ts                    (edit: export * from './mapping')
packages/shared/package.json                    (edit: add test script + vitest devDep)
packages/shared/vitest.config.ts                (new)
packages/shared/__tests__/mapping.test.ts       (new)
packages/metadata-service/src/mapping.ts         (edit: re-export formatDuration/displayName from @music-p2p/shared)
packages/metadata-service/src/artist.ts         (edit: drop local helpers/tables, re-export categorizeReleaseGroup)
packages/server/src/services/metadataClient.ts  (edit: provider dispatch)
packages/server/src/services/musicbrainz.ts     (new: public client)
packages/server/src/services/musicbrainzCache.ts (new)
packages/server/src/services/musicbrainzRateLimit.ts (new)
packages/server/src/services/matching.ts        (no change)
packages/server/src/routes/coverArt.ts          (edit: provider dispatch)
packages/server/__tests__/musicbrainz.test.ts   (new)
packages/server/__tests__/musicbrainzCache.test.ts (new)
packages/server/__tests__/musicbrainzRateLimit.test.ts (new)
packages/server/__tests__/metadataProvider.test.ts (new: dispatch)
packages/server/__tests__/metadataClient.test.ts (edit: gate with METADATA_PROVIDER=mirror)
packages/server/__tests__/coverArt.test.ts      (new)
packages/client/src/components/ui/ArtImage.tsx  (new)
packages/client/src/components/artist/ArtistPage.tsx (edit)
packages/client/src/components/album/AlbumPage.tsx (edit)
packages/client/src/components/search/SearchResultList.tsx (edit)
packages/client/src/components/player/Player.tsx (edit: album image)
packages/client/__tests__/artImage.test.tsx     (new)
docker-compose.yml                              (edit: metadata profile, optional env)
.env.example                                    (edit: METADATA_PROVIDER section)
AGENTS.md                                       (edit: Metadata providers section)
```

---

## Phase 0 — Shared mapping helpers (TDD)

Depends on: nothing. Smallest change that both providers need, and it makes `metadata-service` + `shared` runtime-import shared.

1. **T0.1 Write failing tests** `packages/shared/__tests__/mapping.test.ts` (new vitest in shared; add `test: "vitest run"` script + `vitest@^4.1.10` devDep + `vitest.config.ts` mirroring metadata-service's `{ globals: true, environment: 'node' }`):
   - `formatDuration`: `273000 → '4:33'`, `59000 → '0:59'`, `60000 → '1:00'`, `3600000 → '60:00'`, `null/0 → undefined` (port from `packages/metadata-service/__tests__/mapping.test.ts`).
   - `displayName(name, fallback)` truthiness/trim behavior.
   - `categorizeReleaseGroup`: secondary wins over primary (Live > Compilation > Remix > DJ-mix > Mixtape/Street > Demo > Spokenword > Interview > Audiobook > Audio drama > Field recording), primary slug map (Album/EP/Single/…/Other), unknown → `other`, `null` primary + no secondaries → `other` (port from metadata-service `artist.test.ts` cases).
2. **T0.2 Implement** `packages/shared/src/mapping.ts`: move `formatDuration`/`displayName` verbatim from `metadata-service/src/mapping.ts` and `categorizeReleaseGroup` + `SECONDARY_PRIORITY`/`PRIMARY_SLUGS` verbatim from `metadata-service/src/artist.ts`. Export all from `packages/shared/src/index.ts` (existing export block).
3. **T0.3 Update metadata-service shims** — `metadata-service/src/mapping.ts` re-exports `export { formatDuration, displayName } from '@music-p2p/shared'` (drops its local copies, keeps `mapArtistRow`/`mapAlbumRow`/`mapTrackRow`); `metadata-service/src/artist.ts` drops its local tables + function and adds `export { categorizeReleaseGroup } from '@music-p2p/shared'` (its imports of `displayName` keep working via the re-export).
4. **T0.4** `pnpm --filter @music-p2p/shared build` then `pnpm --filter @music-p2p/metadata-service test` — existing `mapping.test.ts`/`artist.test.ts` pass through the shims (parity proven). Run `pnpm --filter @music-p2p/server test` too (shared dist must be fresh for server tests that import it).

Note on build order: shared must be built before any package tests that import it at runtime. This is already the repo convention (server tests import `@music-p2p/shared`). Document explicitly in the verification of every phase.

## Phase 1 — Rate limiter + cache units (TDD)

Depends on: nothing (pure server modules). Written first so Phase 2's client can use them.

1. **T1.1 Write failing tests** `packages/server/__tests__/musicbrainzRateLimit.test.ts`:
   - A token bucket with `burst=2` allows two immediate acquires, then the third waits ~1s (use `vi.useFakeTimers()`; env-driven `MUSICBRAINZ_RATE_PER_SEC`/`MUSICBRAINZ_BURST` read per call so tests set small numbers).
   - Concurrent acquires serialize FIFO (search fires 3 parallel calls); spacing respects `1/rate`.
   - Multiple buckets independent (or single shared bucket — assert whichever the impl chooses, but the spec wants shared serialization).
2. **T1.2 Write failing tests** `packages/server/__tests__/musicbrainzCache.test.ts`:
   - `get` returns cached mapped value on hit without calling the fallback.
   - TTL expiry (short TTL passed via env/arg, fake timers) re-invokes fallback.
   - LRU eviction beyond `MUSICBRAINZ_CACHE_SIZE` evicts least-recently-used.
   - `clear()` empties (exported for tests).
3. **T1.3 Implement** `musicbrainzRateLimit.ts` — `acquire(): Promise<void>` gate over a token-bucket + promise queue (`schedule` shifts next call when tokens allow; wakes on interval or chained promises + timer resolution). Reads `MUSICBRAINZ_RATE_PER_SEC` (default 1) and `MUSICBRAINZ_BURST` (default 2) per acquire. Export a singleton `rateLimit` plus a `resetRateLimit()` for tests. Keep it simple: `acquire` resolves when the bucket has a token; the FIFO ordering comes from callers awaiting in order.
4. **T1.4 Implement** `musicbrainzCache.ts` — Map-based LRU (`get`/`set` bump recency), TTL per entry, size cap from `MUSICBRAINZ_CACHE_SIZE` (default 1000), exported `clearCache()`. A helper `withCache<T>(fn, cache, key, ttlMs, compute)` wraps the fetch+map so both search/artist/album use identical logic. TTLs passed per call from `musicbrainz.ts` (defaults 6h/24h/24h, overridable via env `MUSICBRAINZ_SEARCH_CACHE_TTL`, `MUSICBRAINZ_ARTIST_CACHE_TTL`, `MUSICBRAINZ_ALBUM_CACHE_TTL` in seconds for tests).
5. **T1.5** `pnpm --filter @music-p2p/server test` green.

## Phase 2 — Public client: search (TDD)

Depends on: Phase 0 (shared helpers), Phase 1 (rate limit + cache).

1. **T2.1 Write failing test** `packages/server/__tests__/musicbrainz.test.ts` — `vi.stubGlobal('fetch', vi.fn())` per-test; fixture JSON saved next to the test (small, trimmed MB responses; e.g. an artist search with 1 hit, a release-group search with mixed `primary-type`/`secondary-types`, a recording search with `releases[0].media[0].track[]` where the matching track differs slightly from the recording title, and files with `first-release-date: ""`).
   - `searchMusic('pink floyd')` calls exactly `/artist?query=pink floyd&limit=5&fmt=json`, `/release-group?...&limit=15&fmt=json`, `/recording?...&limit=10&fmt=json` (throttled → assert rate limiter called, but tests keep rate high via env so they don't sleep).
   - Mapping: artist entries → `type:'artist'`, `id`, `name`, `source:'musicbrainz'`; albums → `type:'album'`, `year` = first 4 chars of `first-release-date` (undefined on `""`), `coverArt` always `/cover-art/release-group/<gid>/250`, `artist`/`artistId` from `artist-credit[0]`; tracks → `albumId/albumTitle` from `releases[0].release-group`, `position` from `media[0].track.find(t => t.title === recording.title)?.number` fallback index, `duration` via `formatDuration(recording.length)`.
   - Track dedupe by `id`; result `source:'musicbrainz'`.
   - A second identical call hits the cache (fetch invoked only once).
2. **T2.2 Implement** `packages/server/src/services/musicbrainz.ts` — base `MUSICBRAINZ_API_URL` (default `https://musicbrainz.org/ws/2`), `MUSICBRAINZ_UA` header (default `music-p2p/0.1.0 (https://github.com/anomalyco/music-p2p)`); `mbFetch(path, params)` runs through `rateLimit.acquire()` + cache + `fetch`, throws a typed error on !ok (404 handled distinctly), parses JSON. Map functions kept in this file (or a `mapping` submodule) building the shared types. Export `searchMusic`, `getArtist`, `getAlbum`, plus `resetMusicBrainzCache()`/test hooks if needed.
3. **T2.3** `pnpm --filter @music-p2p/server test` green.

## Phase 3 — Public client: artist + album (TDD)

Depends on: Phase 0, 1.

1. **T3.1 Write failing tests** (extend `musicbrainz.test.ts`):
   - `getArtist(gid)`: `inc=aliases+release-groups`; 404 response → `null`; discography entries mapped via `categorizeReleaseGroup` with `type` slugs; `year` = `first-release-date` prefix, undefined on empty string; each `imageUrl` always set; header `imageUrl` = first studio (`type==='album'`) by `(year,title)`, fallback first covered; `name` from `name` fallback `sort-name`; `aliases` from `aliases[].name`; sort `byYearThenTitle`.
   - `getAlbum(artistId, rgId)`: artistId ignored; `GET /release-group/{rgid}?inc=artist-credits` → 404 → `null`; title/artist/year/format; then `GET /release-group/{rgid}?inc=releases` picks earliest **Official** release by `date` (prefer dated, fall back any); then `GET /release/{rid}?inc=media+recordings+artist-credits` flattens `media[].tracks[]` (order by medium position then track position) → tracklist `id: ${rgId}-${i+1}`, `position` 1-based, `duration` via `formatDuration(track.length)`, `musicbrainzId` = track `id`; `imageUrl` always set.
   - Multi-medium release (2 CD) flattends into one ordered list; a release whose `tracks` array is the plural field name.
2. **T3.2 Implement** the artist/album functions in `musicbrainz.ts` (release-group lookup does NOT use `inc=media+recordings` — split into the two-call flow above).
3. **T3.3** `pnpm --filter @music-p2p/server test` green.

## Phase 4 — Provider dispatch (server) (TDD)

Depends on: Phases 2–3 (public client exists so dispatch code compiles; tests assert real behavior).

1. **T4.1 Edit `metadataClient.test.ts`** — add `beforeEach(() => { process.env.METADATA_PROVIDER = 'mirror'; })` / `afterEach(() => { delete process.env.METADATA_PROVIDER; })` so the existing axios-proxy assertions keep passing unchanged.
2. **T4.2 Write failing tests** `packages/server/__tests__/metadataProvider.test.ts`:
   - `getMetadataProvider()` returns `'public'` for unset/`public`/lowercase variants, `'mirror'` for `mirror`.
   - `searchMusic`/`getArtist`/`getAlbum` dispatch: with env `public` (default) they call the `musicbrainz.ts` functions; with `mirror` they keep the axios proxy (`vi.mock('../src/services/musicbrainz.js')` in this file only; axios real or mocked as needed).
   - `isRetryableError` unchanged behavior.
3. **T4.3 Implement in `metadataClient.ts`**:
   - `export function getMetadataProvider(): 'public' | 'mirror'` reads `process.env.METADATA_PROVIDER` **per call** (default `'public'`).
   - Keep the axios `client` + `BASE` as-is for the mirror branch.
   - `searchMusic(query)`, `getArtist(id)`, `getAlbum(artistId, albumId)`: `return getMetadataProvider() === 'public' ? musicbrainz.<fn>(...) : <mirror branch>`.
   - `isRetryableError` unchanged.
4. **T4.4 Route smoke** — `search-music.test.ts` still green (it mocks `metadataClient` wholesale).
5. **T4.5 `coverArt.ts` dispatch**:
   - **T4.5.1 tests** `packages/server/__tests__/coverArt.test.ts` (supertest against `createApp()`, authenticated like `gating.test.ts` — sign up via `/api/auth/sign-up/email` then `GET /cover-art/release-group/{gid}/250`):
     - `METADATA_PROVIDER=mirror` → axios called against `METADATA_SERVICE_URL/cover-art/...`, status/binary passthrough (mock axios).
     - `METADATA_PROVIDER=public` → request to `coverartarchive.org/release-group/{gid}/front-250` (mock axios), `Cache-Control: public, max-age=31536000, immutable` + `content-type` forwarded on 200; 404 from CAA → 404; size map `250|500|1200` → `-250|-500|-1200`, `full` → `/front`; `COVER_ART_ARCHIVE_URL` override honored.
   - **T4.5.2 implement**: `coverArt.ts` reads `getMetadataProvider()` per request; mirror branch = current proxy; public branch = axios to `${COVER_ART_ARCHIVE_URL || 'https://coverartarchive.org'}/${kind}/${gid}/front-${size}` (or `/front` for full) with `maxRedirects: 10`, `responseType: 'arraybuffer'`, same status/binary forwarding, cache header only on 200. Size param validation stays (`release|release-group`, and `size` must be one of `250|500|1200|full`).
6. **T4.6** `pnpm --filter @music-p2p/server test` green (full suite, serially).

## Phase 5 — Client image fallback (TDD)

Depends on: nothing server-side; can run in parallel with Phases 2–4.

1. **T5.1 Write failing test** `packages/client/__tests__/artImage.test.tsx` (jsdom, `@testing-library/react`, follows `searchResultList.test.tsx` patterns — no i18n/router/store mocks needed since the component is pure):
   - With `src` → renders `<img>` with that `src` + `alt`; `fireEvent.error(img)` → falls back to a `fallbackChar` element (default first letter of `alt`), and the `<img>` is gone.
   - Without `src` → renders the fallback element immediately (never an `<img>`).
   - Class names forwarded to both `<img>` and the fallback element.
2. **T5.2 Implement** `packages/client/src/components/ui/ArtImage.tsx` — props `{ src?, alt, className?, fallbackChar?, fallbackClassName? }`; `useState` error flag reset on `src` change (use the `src` in a dep or `key` from callers); renders `<img src={src} alt={alt} className={className} onError=.../>` when `src` set and not failed, else `<div className={fallbackClassName}>{fallbackChar ?? alt.charAt(0)}</div>`.
3. **T5.3 Swap call sites** (keep existing placeholder markup as the fallback render — the current markup is the natural `fallback` content):
   - `ArtistPage.tsx` header (`artist.imageUrl`) and discography `AlbumCard`.
   - `AlbumPage.tsx` header (`album.imageUrl`).
   - `SearchResultList.tsx` artist card (`artist.coverArt`), track card (`track.albumImageUrl`), album card (`album.coverArt`) — preserve the existing per-card placeholder (letter vs. music-note icon).
   - `Player.tsx` album image (`albumImageUrl`).
   - Where a custom placeholder exists (artist icon), pass it as `fallbackChar`/children according to ArtImage's API (decide in T5.2: support `fallback` as `ReactNode`, defaulting to the first-letter div).
4. **T5.4 Client tests**: `pnpm --filter @music-p2p/client test` — existing `searchResultList.test.tsx` and `albumPage.test.tsx` stay green (the `img[src]` + letter-placeholder assertions match ArtImage behavior).

## Phase 6 — Docker compose + env + docs

Depends on: Phase 4 (server reads `METADATA_PROVIDER`).

1. **T6.1 `docker-compose.yml`**:
   - Add `profiles: ["metadata"]` to `metadata-db` and `metadata` (move the whole infrastructure block under the opt-in profile).
   - Remove `app`'s `depends_on: metadata-db` block (keep `prowlarr-init`).
   - `metadata-db`: `POSTGRES_PASSWORD: ${MB_DB_PASSWORD:-musicbrainz-dev}` (drop the `:?`).
   - `metadata`: `DATABASE_URL: postgres://musicbrainz:${MB_DB_PASSWORD:-musicbrainz-dev}@metadata-db:5432/musicbrainz`; `MB_REPLICATION_TOKEN: ${MB_REPLICATION_TOKEN:-}`.
   - Add `METADATA_PROVIDER: ${METADATA_PROVIDER:-public}` to `app` and `app-dev` environments.
   - Update the header comment: default stack ships the app + prowlarr + flaresolverr with metadata served by the public MB API; `docker compose --profile metadata up -d` (optionally `COMPOSE_PROFILES=prod,metadata`) adds the mirror, and `.env` `METADATA_PROVIDER=mirror` selects it.
2. **T6.2 `.env.example`**: replace the "Metadata service" block so `MB_DB_PASSWORD`/`MB_REPLICATION_TOKEN` are documented as mirror-only; add the `METADATA_PROVIDER` section from spec §7; note `docker compose --profile dev --profile metadata up` for the dev mirror combo.
3. **T6.3 `AGENTS.md`**: add a "Metadata providers" section — default public path (env knobs `MUSICBRAINZ_*`), opt-in mirror profile, `COVER_ART_ARCHIVE_URL` override, and replace mirror-only phrasing in the Architecture/Metadata bullets. Note the `metadata:*` root scripts still work (explicit service name overrides profiles — verify in T7.4).
4. **T6.4** `docker compose config --quiet` (from a dir with no `.env`) parses without `MB_DB_PASSWORD`/`MB_REPLICATION_TOKEN` — takes <1s, no container boot.

## Phase 7 — Full verification

1. **T7.1** `pnpm build` (order: shared → server + client + metadata-service) clean.
2. **T7.2** `pnpm test` — all four packages green (shared, server, client, metadata-service).
3. **T7.3** `pnpm lint` clean.
4. **T7.4** Compose: with no metadata profile enabled, `docker compose up -d` boots app+prowlarr+prowlarr-init+flaresolverr only (no `metadata-db`/`metadata` containers) with `METADATA_PROVIDER=public`; `docker compose up metadata` alone still boots the mirror (root `metadata:run` unaffected). Optional real check: browse search + an artist page with the metadata service down → public API data renders; cover art that 404s hides gracefully.
5. **T7.5** Manual UX smoke (headless via chrome-devtools MCP is optional): default `pnpm dev` (no mirror running) → search "pink floyd", open an artist page (header + discography group by type), open an album page, play a track; verify no broken cover images (ArtImage fallback on 404).

## Risks / fallbacks

- **MB rate-limiting during dev**: default 1 req/s sustained with burst 2 serializes the 3 parallel search calls to ~2s — acceptable; `MUSICBRAINZ_RATE_PER_SEC`/`MUSICBRAINZ_BURST` env raises it. If MB throttles hard (429), `isRetryableError` already treats 429 as retryable; the public client should throw a retryable error on 429 so stream retry logic re-fires.
- **Recording search `position` ambiguity**: MB doesn't expose a global position in search; the `number`-match fallback is best-effort (spec-accepted).
- **`searchResultList.test.tsx` coupling to `<img>`**: ArtImage must render a true `<img>` while a src is present; verified in T5.4.
- **Shared runtime import breaking metadata-service tests without a rebuild**: any phase touching `@music-p2p/shared` re-runs `pnpm --filter @music-p2p/shared build` first (T0.4/T7.1). Vitest resolves the workspace symlink to `dist/`.
- **Compose `:?` interpolation**: `docker compose --profile metadata up` will now parse with defaults; only starting the metadata profile actually touches postgres.
- **metadata service left in "always on" memory** in AGENTS.md/docker comments: T6.2/T6.3 sweep all mirror-only documentation.

## Definition of done

- `METADATA_PROVIDER=public` (default) serves search/artist/album/cover through `musicbrainz.ts` + CAA with zero infrastructure; `pnpm dev` and a fresh `docker compose up` need no postgres or `MB_REPLICATION_TOKEN`.
- `METADATA_PROVIDER=mirror` preserves today's exact proxy behavior (tests gated on the env).
- `@music-p2p/shared` owns `formatDuration`/`displayName`/`categorizeReleaseGroup`; metadata-service compiles and its existing tests pass via re-export shims.
- Client renders first-letter fallback for any broken/missing cover in Artist/Album/Search/Player.
- `pnpm build`, `pnpm test`, `pnpm lint` all green; `.env.example` + `AGENTS.md` document the provider switch and the opt-in mirror profile.