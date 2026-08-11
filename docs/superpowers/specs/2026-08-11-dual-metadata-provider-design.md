# Dual Metadata Provider Design

**Date:** 2026-08-11
**Status:** Approved

## Problem

The app currently requires the self-hosted MusicBrainz mirror (`metadata-service` + postgres) to serve any metadata: search, artist pages, album pages, and cover art all proxy through `metadata-service` (`METADATA_SERVICE_URL`). This forces heavy docker infrastructure (postgres + a `MB_REPLICATION_TOKEN`) on everyone, including `pnpm dev` users who just want to try the app.

**Goal:** Use the public MusicBrainz API as the default provider (zero infrastructure), and allow substituting the self-hosted mirror "on demand" via docker compose.

## Approach

Server-side provider switch: `METADATA_PROVIDER` (`public` | `mirror`, default `public`). Only `public` and `mirror`; no auto-detection.

- **public** (default): a new `musicbrainz.ts` client in the server talks to the MusicBrainz Web Service directly (search, artist, release, cover-art-archive) and maps responses into the shared `SearchResult`/`Artist`/`Album` types.
- **mirror**: the existing axios proxy to `metadata-service` (`METADATA_SERVICE_URL`, default `http://localhost:5555`) — unchanged behavior.

The server routes (`search`, `artist`, `album`, `cover-art`) stay the same; only the backing client dispatches.

## 1. Provider selector

`METADATA_PROVIDER` env var, read in `metadataClient.ts` (server package) at module load. Exports:

```ts
export function getMetadataProvider(): 'public' | 'mirror'
```

- `searchMusic(query)` / `getArtist(id)` / `getAlbum(artistId, albumId)` in `metadataClient.ts` dispatch on the provider:
  - `mirror` → incumbent axios calls (`/api/search`, `/api/artists/:id`, `/api/artists/:id/albums/:albumId`).
  - `public` → `musicbrainz.ts` functions.
- `isRetryableError` stays in `metadataClient.ts` (shared by stream/playback retry machinery).
- The `/cover-art` route (`routes/coverArt.ts`) also dispatches on the provider.

Mapping functions stay out of the routes: `services/metadata.ts` re-exports `metadataClient.ts` as today, so `routes/search.ts` / `routes/artist.ts` need no changes.

## 2. Public-API client — `packages/server/src/services/musicbrainz.ts`

New module, no new runtime deps (uses global `fetch`, available in Node 22). Base URL `https://musicbrainz.org/ws/2`. Every request sends `?fmt=json` plus a `User-Agent` header. Env knobs: `MUSICBRAINZ_API_URL` (override base, mainly for tests), `MUSICBRAINZ_UA` (default `music-p2p/0.1.0 (https://github.com/anomalyco/music-p2p)`).

### Search — `searchMusic(query)` → `SearchResult`
Runs three Lucene searches in parallel (MB's native `score` ranking, no re-ranking):
- `GET /artist?query=<q>&limit=5` → artists: `type:'artist'`, `id`, `name`, `musicbrainzId`, `source:'musicbrainz'`.
- `GET /release-group?query=<q>&limit=15` → albums: `type:'album'`, `id`, `name`, `artist` (from `artist-credit[0].name`), `artistId`, `year` (from `first-release-date`), `coverArt` always set to `/cover-art/release-group/<gid>/250`, `musicbrainzId`.
- `GET /recording?query=<q>&limit=10` → tracks: use the first ranked recording. Each recording has `title`, `length` (ms), `artist-credit` (`.name`/`.artist.id`), and `releases[0]` with `.release-group` (`id`, `title`) plus `media[].track[]` (`number`, `title`, `length`). Map:
  - `albumId`/`albumTitle` from `releases[0].release-group`; `artistName`/`artistId` from `artist-credit[0]`; `title` from recording title; `musicbrainzId` = recording `id`.
  - `position` = `Number(media[0].track.find(t => t.title === recording.title)?.number)` when it exists, else fall back to the index order (best-effort; MB doesn't reliably expose global positions in search).
  - `duration` from `formatDuration(length)`.
- Dedupe tracks by id; return `{ query, tracks, artists, albums, source: 'musicbrainz' }`. (Same shape the mirror returns.)

### Artist — `getArtist(mbid)` → `Artist | null`
`GET /artist/{mbid}?inc=aliases+release-groups&fmt=json`. 404 → `null`.

- `name` = `name` (fallback sort-name); `aliases` from `aliases[].name`; `musicbrainzId` = mbid.
- `discography`: map each `release-group` to an `Album` via `categorizeReleaseGroup(primary-type, secondary-types)` (moved to shared — see §3). `year` = `first-release-date` prefix. `imageUrl` always `/cover-art/release-group/<gid>/250` (public API doesn't expose cover presence; client hides 404s — §5).
- Header `imageUrl`: first **studio** album (`type==='album'`) by year; fall back to any covered (`imageUrl` present) album; same rule as the mirror minus the cover-presence gate.
- Sort discography by `(year, title)`, matching `byYearThenTitle`.

### Album — `getAlbum(_artistId, rgId)` → `Album | null`
1. `GET /release-group/{rgid}?inc=artist-credits&fmt=json` → title/artist/year, `first-release-date`. 404 → `null`.
2. Choose the representative release: `GET /release-group/{rgid}?inc=releases&fmt=json`, pick the earliest **Official** release (by `date`), preferring releases with a real release date; fall back to any release.
3. `GET /release/{rid}?inc=media+recordings+artist-credits&fmt=json` → flatten `media[].tracks[]` in (medium position, track position) order into the album `tracklist`:
   - `title` from track `title` (recording title), `position` 1-based global, `duration` from `length` (ms → `m:ss`) via `formatDuration`.
   - `musicbrainzId` = recording `id`.
   - `id` = `${rgId}-${i+1}` (mirror patch naming).
   - `format` from `media[0].format` (string, e.g. "Digital Media") when present.
4. `imageUrl` always `/cover-art/release-group/${rgId}/250`.

### Rate limiting — `musicbrainzRateLimit.ts`
MB WS enforces ~1 req/s sustained per client. Token bucket: refill 1 token/sec, burst capacity 2 (first two requests immediate), and a FIFO queue so concurrent calls (search fires 3 in parallel) serialize. Rejects/backs off on 503 with `Retry-After` respect (bounded). Env: `MUSICBRAINZ_RATE_PER_SEC` (default 1), `MUSICBRAINZ_BURST` (default 2).

### Cache — `musicbrainzCache.ts`
Response cache to stay far under the rate limit for repeated lookups. Simple Map-based LRU with TTL:
- search: 6h, artist: 24h, album: 24h.
- Keyed by method + id/query. Cached value is the already-mapped `SearchResult`/`Artist`/`Album`.
- Env: `MUSICBRAINZ_CACHE_SIZE` (default 1000), TTLs configurable for tests.

### Error contract
Mirror mode currently maps failures to HTTP 503 `{ error: 'Metadata service unavailable' }` at the route layer. Public mode throws from the client on:
- network failure / MB 5xx / 429 → route returns 503.
- MB 404 → client returns `null` → route returns 404 (`Artist not found` / `Album not found`).
- MB rejects a bad MBID (400) → route returns 503 (no special handling; MBID validation not needed on public path).

## 3. Shared mapping helpers — `@music-p2p/shared`

Move pure helpers used by both providers into the shared package (new file `packages/shared/src/mapping.ts`, exported from `packages/shared/src/index.ts`):
- `categorizeReleaseGroup(primaryType, secondaryTypes)` plus its `SECONDARY_PRIORITY`/`PRIMARY_SLUGS` tables (from `metadata-service/src/artist.ts`).
- `formatDuration(ms)` and `displayName(name, fallback)` (from `metadata-service/src/mapping.ts`).
- `ReleaseType` already lives in shared types.

`metadata-service` re-exports them from the shared package so no internal call sites change:
- `metadata-service/src/mapping.ts` re-exports `formatDuration`/`displayName` from `@music-p2p/shared` (keeps `mapArtistRow`/`mapAlbumRow`/`mapTrackRow` local).
- `metadata-service/src/artist.ts` re-exports `categorizeReleaseGroup` from `@music-p2p/shared`.

Its build depends on `shared` already (`workspace:*` in package.json).

## 4. Server cover-art route — `routes/coverArt.ts`

- `mirror`: unchanged — proxy `METADATA_SERVICE_URL/cover-art/{kind}/{gid}/{size}`.
- `public`: proxy `https://coverartarchive.org/{kind}/{gid}/front-{size}`.
  - Size map: `250|500|1200` → `-250|-500|-1200`; `full` → `/front`.
  - Follows 307 redirects (axios `maxRedirects: 10`), streams binary, forwards `content-type`, sets `Cache-Control: public, max-age=31536000, immutable` on 200.
  - 404 from CAA → 404 (client hides image).
  - CAA has no rate limits.
- Env: `COVER_ART_ARCHIVE_URL` override (tests).

## 5. Client image fallback

New `packages/client/src/components/ui/ArtImage.tsx` — wraps an `<img>`:
- Props: `src`, `alt`, `className`, and a `fallbackChar` (default ``) plus optional `fallbackClassName`; renders the first-letter placeholder on `onError`.
- Replace direct `<img>` usage with `ArtImage` in:
  - `components/artist/ArtistPage.tsx` (header + discography rows),
  - `components/album/AlbumPage.tsx` (header),
  - `components/search/SearchResultList.tsx` (artist/album cards).

This is required because public mode can't know cover-art presence up front (MB WS/coverartarchive doesn't expose a cheap per-entity "has cover" flag in search/list payloads); the mirror's `has_cover` column made this unnecessary today.

## 6. Docker compose

- `metadata-db` and `metadata` move under `profiles: ["metadata"]` — not started by default.
- Remove `depends_on: metadata-db` from `app` (and it doesn't exist on `app-dev`). `metadata` is reached by URL only; if the user enables the profile but the mirror is still importing, the app returns 503 for metadata routes until it's ready (already the documented behavior).
- Make `MB_DB_PASSWORD` and `MB_REPLICATION_TOKEN` **optional** with defaults so `docker compose up` parses without them:
  - `metadata-db`: `POSTGRES_PASSWORD: ${MB_DB_PASSWORD:-musicbrainz-dev}`.
  - `metadata`: `DATABASE_URL: postgres://musicbrainz:${MB_DB_PASSWORD:-musicbrainz-dev}@metadata-db:5432/musicbrainz`; `MB_REPLICATION_TOKEN: ${MB_REPLICATION_TOKEN:-}`.
- Add `METADATA_PROVIDER: ${METADATA_PROVIDER:-public}` to `app` and `app-dev`.
- Update the header comment: default stack = app + prowlarr + flaresolverr (no metadata dependency); `docker compose --profile metadata up` adds the mirror, and set `METADATA_PROVIDER=mirror` in `.env` to use it.

Mirror mode still uses the same `METADATA_SERVICE_URL` env; the compose `metadata` service stays reachable at `http://metadata:5555` on `appnet` exactly as today.

## 7. `.env.example`

```
# --- Metadata provider -----------------------------------------------------
# public = MusicBrainz Web Service (no infrastructure)
# mirror = self-hosted metadata-service in docker (needs MB_DB_PASSWORD + MB_REPLICATION_TOKEN)
METADATA_PROVIDER=public
# When METADATA_PROVIDER=mirror:
#   docker compose --profile metadata up
#   METADATA_PROVIDER=mirror
#
# --- Metadata service (MusicBrainz mirror, only for METADATA_PROVIDER=mirror)
MB_DB_PASSWORD=change-me
MB_REPLICATION_TOKEN=your-metabrainz-live-data-feed-token
```

`COMPOSE_PROFILES=prod` stays the default; the metadata profile is opt-in (document `COMPOSE_PROFILES=prod,metadata` or `--profile metadata`).

## 8. Tests

- **Server** (`packages/server/__tests__`):
  - `metadataClient.test.ts`: gate existing axios proxy tests with `METADATA_PROVIDER=mirror`; add dispatch tests for `public` (mock `musicbrainz.ts`).
  - New `musicbrainz.test.ts`: mock `fetch` with saved MB JSON fixtures → assert search mapping, artist discography + types, album tracklist flattening, 404→null, rate limiter throttling, cache hits avoid fetch.
  - New `musicbrainzCache.test.ts` / `musicbrainzRateLimit.test.ts` unit tests.
  - `coverArt.test.ts`: provider dispatch — mirror proxies vs public proxies CAA.
- **Shared** (`packages/shared/__tests__`): mapping helper unit tests (moved functions keep parity).
- **metadata-service**: existing tests still pass (re-export shims).
- **Client**: `ArtImage` component test (jsdom, matches existing client test patterns) if harness supports it; otherwise covered by manual verification listed in the plan.

## 9. Docs

- `AGENTS.md`: new "Metadata providers" section replacing the mirror-only descriptions; document `METADATA_PROVIDER` across server quirks, docker, and `.env.example`.

## Trade-offs / decisions

- **Public mode can't gate cover art** — always advertises `/cover-art/...` URLs; hidden client-side on 404. The mirror keeps precise `has_cover` gating. Acceptable: broken-image noise is suppressed by `ArtImage`.
- **No search re-ranking on public path** — MB's native Lucene score stands (user-approved). The mirror keeps its exact/prefix/trigram ranking.
- **Rate limit + cache are in-process only** — survives `pnpm dev`, restarts on server restart. The mirror remains the durable, fast options for many users.
- **No auto-detection / fallback between providers** — if `mirror` is set but the mirror is down, the server 503s (same as today). No silent fallback to public.