# MusicBrainz Metadata Microservice — Design

Date: 2026-08-04
Status: Approved (design sections 1–6 reviewed and accepted)

## Summary

Replace the app's dependency on external metadata services (MusicBrainz web
service + AudioDB) with a self-hosted microservice backed by a local
PostgreSQL mirror of the MusicBrainz database. The microservice is a new
monorepo package (`packages/metadata-service`) exposing a REST API on port
5555 and serving cover art from a docker volume. The mirror stays current via
MusicBrainz's hourly Live Data Feed replication packets.

Key decisions confirmed with the user:

- Hourly replication is used (the user has a free non-commercial Live Data
  Feed token from metabrainz.org).
- The full core dump is loaded (not a subset) so replication packets can
  never hit a missing FK row. ~7GB download, ~50–80GB Postgres data.
- The client reaches the microservice through the main server (:3001), which
  proxies metadata and cover-art routes to :5555 (single origin, no CORS).
- Artist images use the "first album cover" heuristic (MusicBrainz has no
  artist portraits).
- All metadata caching is removed (server SQLite + client IndexedDB),
  including the client's torrent-link cache.

## Architecture

```
browser (client :3000)
   │  /api/search, /api/artists/*, /cover-art/*
   ▼
main app server (:3001)  ← torrent/P2P/streaming logic (unchanged role)
   │  proxy metadata + cover art
   ▼
metadata-service (:5555)  ← new Express package
   │  pg queries + replication updater
   ▼
PostgreSQL mirror (metadata-db, container)
   ▲
   entrypoint: create schema → load fullexport → seed replication_control
```

Monorepo: `pnpm -r` picks up the new workspace package
`@music-p2p/metadata-service` under `packages/metadata-service`.

### docker-compose.yml (monorepo root)

```yaml
services:
  metadata-db:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: musicbrainz
      POSTGRES_USER: musicbrainz
      POSTGRES_PASSWORD: ${MB_DB_PASSWORD}
    volumes:
      - ~/Documents/app-data/MusicBrainz_volume/pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U musicbrainz"]
      interval: 10s
      retries: 12

  metadata:
    build: ./packages/metadata-service
    ports: ["5555:5555"]
    environment:
      DATABASE_URL: postgres://musicbrainz:${MB_DB_PASSWORD}@metadata-db:5432/musicbrainz
      MB_REPLICATION_TOKEN: ${MB_REPLICATION_TOKEN}
      MB_DATA_DIR: /data
    volumes:
      - ~/Documents/app-data/MusicBrainz_volume:/data
    depends_on:
      metadata-db:
        condition: service_healthy
```

Volume layout under `~/Documents/app-data/MusicBrainz_volume/`:
- `pgdata/` — Postgres data files
- `cover-art/` — cached images (release / release-group gid keys)
- `dumps/` — downloaded `mbdump*.tar.bz2`, deleted after import

## Component: metadata-service package

TypeScript + Express, mirroring the existing server package conventions
(`tsx watch` dev, `tsc` build, vitest, eslint).

### Endpoints

- `GET /api/search?q=` → `SearchResult`
- `GET /api/artists/:mbid` → `Artist` (discography = release groups sorted by
  year, `imageUrl` = earliest album cover, aliases from `artist_alias`)
- `GET /api/artists/:mbid/albums/:albumId` → `Album` (release-group based,
  with tracklist)
- `GET /cover-art/:kind/:gid/:size` → image bytes
  (`kind` = `release` | `release-group`, `size` = `250` | `500` | `1200` | `full`)
- `GET /health` → status + replication lag

All entity ids are MusicBrainz gids (MBIDs), matching the ids the app already
uses. Response shapes reuse `@music-p2p/shared` types unchanged.

### Search

`pg_trgm` GIN indexes + `ILIKE` (no Solr — adequate for a personal app):

- artists: `artist.name ILIKE '%q%'` limit 5
- albums: `release_group` + artist credit, limit 15
- tracks: `recording` → `track` → `medium` → `release` → `release_group`,
  limit 10 (joins provide albumTitle / artistName / albumImageUrl)

### Data mapping (MB → shared types)

- Album = `release_group`; `year` from `first_release_date_*`
- Tracklist from the group's representative release
  (`release_group_cover_art` if present, else earliest official release)
- Album cover resolved via `release_group_cover_art` → `release` →
  `cover_art_archive.cover_art` (front image, lowest ordering)
- Track = `track` joined to `recording` (length in ms → "m:ss"), ids are
  `${releaseGroupGid}-${position}` to match existing track ids
- Artist `imageUrl` = cover of earliest album in discography

### Cover art serving (docker volume)

The DB holds only the index (`cover_art.id`, `mime_type`, front/back via
`cover_art_type`/`art_type`). Image bytes live on archive.org:

```
https://archive.org/download/mbid-<release-gid>/mbid-<release-gid>-<cover-id>_thumb<size>.<ext>
```

- On cache miss → download to `cover-art/<kind>/<gid>/<size>.<ext>`, then
  serve from disk with `Cache-Control`
- Missing art → 404 (client placeholder already handles it)
- Small in-memory LRU avoids repeated disk stat calls

## Component: DB init & dump loading

The metadata image is `node:22-alpine` plus `postgresql-client` (for
`psql`/`\copy` during the one-time load) and `bzip2`/`tar` (for dump
extraction).

Official schema SQL scripts vendored into `packages/metadata-service/db-sql/`,
pinned to a `metabrainz/musicbrainz-server` commit:

- `CreateCollations.sql`, `CreateTypes.sql`, `CreateTables.sql`,
  `CreateFunctions.sql`, `CreateConstraints.sql`, `CreatePrimaryKeys.sql`,
  `CreateIndexes.sql`
- `CreateSearchIndexes.sql` (pg_trgm)
- `dbmirror2.sql` (staging schema matching packet format; no triggers on mirror)
- `InsertDefaultRows.sql` (vocabulary + `replication_control` seed)

Entrypoint flow (idempotent):

1. Wait for `metadata-db` healthcheck
2. If schema already exists → skip straight to app start
3. Else run SQL scripts in dependency order
4. Resolve current fullexport dir via `LATEST`, download `mbdump.tar.bz2`,
   `mbdump-derived.tar.bz2`, `mbdump-cover-art-archive.tar.bz2`
   (verify SHA256 sums)
5. Extract, then `\copy musicbrainz.<table> FROM 'mbdump/<table>'` for every
   table present in each dump (tab-separated, `\N` NULL, one file per table)
6. Seed `replication_control`:
   - `current_schema_sequence` ← archive `SCHEMA_SEQUENCE`
   - `current_replication_sequence` ← archive `REPLICATION_SEQUENCE`
   - `last_replication_date` ← archive `TIMESTAMP`
7. Delete `dumps/`; start app + updater

On `SCHEMA_SEQUENCE` mismatch → fail loudly with expected vs actual values.

## Component: replication updater

Node process in the `metadata` container, hourly loop (matches MB's cadence),
using `pg`.

Loop:

1. Read `replication_control.current_replication_sequence`
2. Fetch `https://metabrainz.org/api/musicbrainz/replication-<seq+1>-v2.tar.bz2?token=<MB_REPLICATION_TOKEN>`
3. 404 → caught up; wait ~1h, repeat
4. 200 → download, apply, increment sequence, repeat immediately (catches up
   backlog after downtime)

Applying a packet (mirrors MB's `ProcessReplicationChanges` for dbmirror2):

- Extract `pending_data`, `pending_keys`, `SCHEMA_SEQUENCE`,
  `REPLICATION_SEQUENCE`, `TIMESTAMP`
- Verify `SCHEMA_SEQUENCE` matches DB; on mismatch → halt + log (schema change
  requires re-import)
- Parse `pending_data` rows (`seqid, tablename, op, olddata, newdata`, old/new
  as JSON)
- Group by `xid`, apply each transaction in `seqid` order with
  `SET CONSTRAINTS ALL DEFERRED`:
  - `i` → `INSERT` from `newdata`
  - `u` → `UPDATE SET` changed columns `WHERE` pk (olddata + `pending_keys`)
  - `d` → `DELETE WHERE` pk (olddata + `pending_keys`)
- Commit per `xid`; update `replication_control`

Robustness:

- Postgres advisory lock so only one applier runs even across restarts
- Transient network errors → retry with backoff; stuck/malformed packet → halt
  with sequence logged so it can be skipped deliberately
- JSON→SQL mapping: strings pass through, numbers/bools as-is, timestamps
  cast by Postgres from ISO 8601, arrays passed as JS arrays (edge case in tests)
- Table/column identifiers whitelisted against `pending_keys` to prevent
  injection from packet data

## Refactor: main app server (packages/server)

- Delete `services/musicbrainz.ts`, `services/audiodb.ts`, `services/images.ts`
- New `services/metadataClient.ts` — thin HTTP client for :5555
- `services/metadata.ts` slims to: `searchMusic` / `getArtist` / `getAlbum`
  proxied calls. Keep `saveTorrentLink`, `getTrackTorrentLink`,
  `getSavedTorrentLink(s)` (torrent→track resolution, needed for playback)
- `routes/artist.ts` / `routes/search.ts` call the client; new
  `routes/cover-art.ts` proxies `/cover-art/*` → :5555; remove
  `/api/images/:file` + `IMAGE_DIR`
- SQLite `artists`/`albums`/`tracks`: stop populating with metadata (no
  `cacheToDb`/`searchDbCache`). FK-constrained torrent-map writes already
  warn-and-skip when rows are missing, so playback keeps working via
  name-based fallback

## Refactor: client (packages/client)

- Delete `stores/cacheStore.ts` entirely (search + torrent-link caching)
- `stores/searchStore.ts`: drop cache lookup/merge/`saveSearchResult`; call
  the server only
- Remove `utils/dedupeSearch.ts` and its usages
- Artist/album/search pages unchanged structurally (they render whatever URL
  string they get — now `/cover-art/...` paths)
- `api/index.ts` unchanged

## Error handling

- Microservice: 404 unknown MBID / missing art; 500 DB errors; cover-art
  download failures → 404 with log; fail fast if schema/replication_control
  missing
- Main server proxy: pass through :5555 status codes; :5555 unreachable →
  503 `{ error: 'Metadata service unavailable' }`
- Replication: retry w/ backoff on transient network errors; halt (sequence in
  logs) on schema mismatch or malformed packets

## Testing

- `metadata-service` vitest unit tests: packet parsing, JSON→SQL mapping,
  cover-art URL construction, identifier whitelisting, result mapping
- `metadata-service` integration tests: throwaway Postgres with subset schema
  + seeded rows → exercise search/artist/album queries and a synthetic
  replication packet end-to-end (skipped if no Postgres reachable)
- `server`: update vitest suite (remove tests for deleted caching); add
  `metadataClient` tests (mock :5555) + proxy route tests
- `client`: `pnpm build` + existing tests after cacheStore removal
- Root: `pnpm build`, `pnpm test` green; manual check `docker compose up` →
  `/health` on 5555 shows replication lag, then sample search + album page
  render covers

## Out of scope

- Solr/search-server indexing (ILIKE is sufficient)
- Edit/editor/CD-stub tables and dumps (not needed, not replicated)
- Materialized tables / related-tags (optional MB features we don't use)
- Commercial/enterprise mirror requirements

## Implementation notes

1. `dbmirror2.sql` is intentionally not vendored — the mirror has no change-capture triggers; replication packets are applied directly to the `musicbrainz` schema.
2. Cover-art disk cache is keyed by resolved release gid regardless of requested kind (`release` vs `release-group`), so one download serves both request types.
3. `metadata-service` has no `dev` script — root `pnpm dev` is unchanged. The service runs exclusively in Docker via `docker compose up --build metadata`.
