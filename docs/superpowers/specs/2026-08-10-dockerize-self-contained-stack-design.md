# Self-Contained Docker Stack — Design

Date: 2026-08-10
Status: Approved (sections 1–6 reviewed and accepted)

## Summary

Make the project fully self-contained: a single `docker compose up` starts the
entire app plus every service it depends on (metadata-service, PostgreSQL,
Prowlarr, FlareSolverr) with no reliance on the homeserver. All inter-service
traffic stays on a private docker network; only the app UI is published to the
host. The stack runs in two modes — production (`docker compose up`, server
serves the built client) and development (`docker compose --profile dev up`,
vite dev server with hot reload) — sharing the same compose file and backing
services. The homeserver's Prowlarr indexers config is replicated via an
API-provisioning script, and the metadata bootstrap (download + ingest the
MusicBrainz fullexport on first boot) is preserved unchanged.

## Current state

- `docker-compose.yml` only holds `metadata-db` (postgres:16-alpine) and
  `metadata` (MusicBrainz mirror, published `5555:5555`).
- `packages/metadata-service/entrypoint.sh` already bootstraps: wait for
  postgres → create schema if absent → download fullexport (SHA256 verified) →
  extract → `\copy` → build indexes → seed `replication_control` → start
  updater + API. Idempotent; ~hours on first run.
- `packages/server` runs on the host via `tsx watch`; `packages/client` runs
  vite on the host proxying `/api` + `/cover-art` to `http://localhost:3001`.
- Prowlarr runs natively on the homeserver (192.168.8.100:9696, v2.5.2) with 5
  indexers and a FlareSolverr proxy; FlareSolverr runs as a separate container
  on the homeserver (8191).
- Metadata bootstrap already satisfies "download + ingest MB on startup if not
  bootstrapped"; it must remain intact.

## Architecture

```
                              ┌──────────────┐
   browser ── APP_PORT:3000 ──►┤     app      │  ← the ONLY published port
   (UI + /api + /cover-art)   │  Express     │  (serves built client static + all API routes)
                              └──────┬───────┘
                                     │ internal network
            ┌───────────┬───────────┼──────────────┬──────────────┐
            ▼           ▼           ▼              ▼              ▼
        metadata   (postgres   prowlarr        flaresolverr    (dev only)
        :5555      metadata    :9696           :8191            client vite :3000
        └► MB dump ──────────────────────────────────────────► :3000→app-dev:3001 proxy
                   bootstrap)
```

### Services

Backing services have **no** `profiles` key → always run in both modes. Server
and client are split by profile: prod runs `app` (built static + API), dev runs
`app-dev` (tsx watch) + `client` (vite).

| Service | Image | Profile | Published | Internal |
|---|---|---|---|---|
| `metadata-db` | postgres:16-alpine | always | — | 5432 |
| `metadata` | build `packages/metadata-service/Dockerfile` | always | — | 5555 |
| `prowlarr` | lscr.io/linuxserver/prowlarr:latest (unmodified) | always | — | 9696 |
| `prowlarr-init` | one-shot init job (alpine + curl) | always | — | — |
| `flaresolverr` | ghcr.io/flaresolverr/flaresolverr:latest | always | — | 8191 |
| `app` | root Dockerfile `prod` stage (server + built client) | **prod** | `3000:3001` | 3001 |
| `app-dev` | root Dockerfile `dev` stage (server, tsx watch) | **dev** | — | 3001 |
| `client` | root Dockerfile `dev` stage (`vite`) | **dev** | `3000:3000` | — |

- Only `app` is published (host `${APP_PORT:-3000}` → container 3001).
  Postgres/metadata/prowlarr/flaresolverr are unreachable from the host.
- `docker compose up` (default; `COMPOSE_PROFILES=prod` in `.env`) =
  production: `app` serves static client + API on one origin (same-origin, no
  CORS changes).
- `docker compose --profile dev up` = dev: `client` (vite, host :3000) with hot
  reload proxies `/api` + `/cover-art` to `app-dev:3001`; `app-dev` runs tsx
  watch with source bind-mounted.
- Inter-service env (same for `app` and `app-dev`): `metadataClient` →
  `METADATA_SERVICE_URL=http://metadata:5555`; `prowlarr.ts` →
  `PROWLARR_URL=http://prowlarr:9696` + `PROWLARR_API_KEY`.
- `prowlarr-init` is a one-shot job: it runs after `prowlarr` is healthy,
  provisions indexers/proxy/tag exactly once, writes the API key to the shared
  volume, then exits 0. `app`/`app-dev` wait for it
  (`depends_on: prowlarr-init: condition: service_completed_successfully`).

### Data volumes

Default root `./.data/` (gitignored):

```
.data/
  pgdata/       postgres data
  metadata/     cover-art cache (metadata service, MB_DATA_DIR=/data)
  app-p2p/      server SQLite DB + torrent downloads (MUSIC_P2P_DATA_DIR=/data/app-p2p)
  prowlarr/     config.xml + prowlarr.db
  shared/       prowlarr.env (generated API key)
```

## App image & static serving

### Root multi-stage Dockerfile

- **Stage `deps`**: `node:22-alpine`, copy `pnpm-lock.yaml` + `pnpm-workspace.yaml`,
  `pnpm install --frozen-lockfile`.
- **Stage `build`**: copy all `packages/*`, run `pnpm build` (shared → server
  tsc → client tsc+vite). Client build already runs `build:sw` (sw.min.js).
- **Stage `prod`** (final for `app`): `node:22-alpine`, copy server `dist/` +
  prod `node_modules` (via `pnpm deploy`), copy `client/dist/` to
  `/app/public`, expose 3001, CMD `node dist/app.js`, `CLIENT_DIST_DIR=/app/public`.
- **Stage `dev`** (final for `app-dev` and `client`): `node:22-alpine`,
  devDependencies + tsx, source bind-mounted at runtime; `app-dev` runs
  `pnpm --filter @music-p2p/server dev`, `client` runs
  `pnpm --filter @music-p2p/client dev` (vite `--host 0.0.0.0`).

### Server static serving (packages/server)

Add optional static serving to `createApp.ts`, gated on `CLIENT_DIST_DIR` env
being set AND the dir existing AND `NODE_ENV !== 'test'` (supertest tests must
not break; `createApp()` is the test seam):

- `express.static` for assets.
- SPA fallback: non-`/api`, non-`/cover-art`, non-`/health` GETs → `index.html`
  (TanStack Router deep links like `/artist/$id`).
- Prod container sets `CLIENT_DIST_DIR=/app/public`. Dev leaves it unset → block
  skipped, vite serves the UI.

### Port & URL wiring in prod

- `PORT=3001` inside the container; compose maps `3000:3001`.
- `BETTER_AUTH_URL=http://localhost:${APP_PORT}` (externally visible origin so
  cookie/trusted-origin checks match the browser).
- `CORS_ORIGINS=http://localhost:3000`.

## Prowlarr provisioning + FlareSolverr

`prowlarr` runs the **unmodified** linuxserver image (s6-overlay manages the
daemon). Provisioning is a separate one-shot job `docker/prowlarr/prowlarr-init.sh`
run by the `prowlarr-init` container (alpine + curl):

1. Wait for `http://prowlarr:9696/api/v1/system/status` → 200.
2. Read Prowlarr's auto-generated API key from the shared volume
   (`config.xml` on `./.data/prowlarr/`, `<ApiKey>`) and write
   `PROWLARR_API_KEY=<key>` to `/data/shared/prowlarr.env`.
3. If `/api/v1/indexer` is empty: POST the 5 indexers from
   `docker/prowlarr/seed-indexers.json` (committed export from the homeserver:
   1337x, Knaben, TorrentDownload, The Pirate Bay, LimeTorrents), preserving
   `definitionFile`, `baseUrl`, `baseSettings`, `torrentBaseSettings`,
   `extraFieldData`.
4. Create FlareSolverr proxy: `POST /api/v1/proxy` with
   `host: http://flaresolverr:8191/`, `requestTimeout: 60`, tag `flaresolverr`.
5. Create the `flaresolverr` tag and attach to 1337x (matches homeserver).
6. Exit 0. Idempotent: skip steps 3–5 if indexers already exist.

`docker/app-entrypoint.sh` sources `/data/shared/prowlarr.env` if present
(exporting `PROWLARR_API_KEY`), then `exec node dist/app.js`. It tolerates a
missing file (Prowlarr search returns empty until provisioned).

Seed file contains per-indexer config only — no credentials. The homeserver API
key/password are never copied.

## Dev mode & environment

`docker compose --profile dev up` (COMPOSE_PROFILES default `prod`; `--profile
dev` overrides):

- `client`: root Dockerfile dev stage → `pnpm --filter @music-p2p/client dev`
  (vite `--host 0.0.0.0`), source + node_modules bind-mounted, publishes
  `3000:3000`.
- `app-dev`: root Dockerfile dev stage → `pnpm --filter @music-p2p/server dev`
  (tsx watch), source bind-mounted, NOT published, `CLIENT_DIST_DIR` unset.
- vite proxy target read from `VITE_PROXY_TARGET` env (default
  `http://localhost:3001` for host dev); dev compose sets
  `VITE_PROXY_TARGET=http://app-dev:3001`.
- The 4 backing services are shared across modes.

`.env` (root, gitignored; `.env.example` updated):

```
COMPOSE_PROFILES=prod
APP_PORT=3000
MB_DB_PASSWORD=change-me
MB_REPLICATION_TOKEN=...
BETTER_AUTH_SECRET=...
BETTER_AUTH_URL=http://localhost:3000
PLAY_HISTORY_MAX=500
# PROWLARR_API_KEY auto-generated on first prowlarr boot → .data/shared/prowlarr.env
```

## Error handling & metadata bootstrap

- Metadata bootstrap unchanged: first-boot import takes hours (download ~7GB,
  ingest, index). App's `metadataClient` returns 503
  `{ error: 'Metadata service unavailable' }` until metadata is ready.
- Sequencing: `metadata` waits on `metadata-db` healthy; `app` uses
  `restart: unless-stopped` and must NOT hard-block on metadata (503 retried by
  client). Prowlarr init retries its own API wait loop instead of crash-looping.
- Healthchecks: postgres `pg_isready`; metadata `/health`; app `/health`.
- Security: only `app` published; private compose network for everything else.
  `PROWLARR_URL` hostname `prowlarr` is already allowlisted by the SSRF guard
  (`assertSafeHttpUrl` uses `PROWLARR_ALLOWED_HOST` from `getProwlarrUrl()`).
  Metadata outbound: MusicBrainz data feeds + archive.org cover art only.

## Code changes

| File | Change |
|---|---|
| `docker-compose.yml` | Rebuild: 7 services, private network, healthchecks, profiles, `./.data` volumes |
| `Dockerfile` (new, root) | Multi-stage: deps → build → `prod` stage (`node dist/app.js` + static client); `dev` stage (tsx watch + vite) |
| `docker/prowlarr/seed-indexers.json` | Committed export of the 5 homeserver indexers (no creds) |
| `docker/prowlarr/prowlarr-init.sh` | One-shot provisioning job: wait for API, read key from config.xml → shared env, POST indexers + FlareSolverr proxy + tag, idempotent |
| `docker/app-entrypoint.sh` | Source `/data/shared/prowlarr.env` if present, then `exec node dist/app.js` |
| `packages/server/src/createApp.ts` | Optional static serving + SPA fallback (gated on `CLIENT_DIST_DIR` exists & `NODE_ENV !== 'test'`) |
| `packages/client/vite.config.ts` | Proxy target from `VITE_PROXY_TARGET` (default `http://localhost:3001`) |
| `.env.example` | Add `COMPOSE_PROFILES`, `APP_PORT`; document `PROWLARR_API_KEY` auto-gen |
| `.gitignore` | Add `.data/` |

No changes to: metadata-service (bootstrap unchanged), shared package,
Prowlarr/FlareSolverr upstream images, auth/history logic, WebTorrent/streaming
logic, `metadataClient`/`prowlarr.ts` logic (URLs injected via env only).

## Testing

- `docker compose build` and `docker compose config` succeed.
- `docker compose up` → `curl http://localhost:3000` serves the app; `/api/search`
  returns results once metadata is up; `/health` 200; auth sign-in works.
- `docker compose --profile dev up` → vite at :3000 hot reloads; `/api` proxied
  to `app-dev:3001`.
- Prowlarr: from inside the network, `curl http://prowlarr:9696/api/v1/indexer`
  shows the 5 indexers + FlareSolverr proxy.
- Host flows unchanged: `pnpm dev`, `pnpm build`, `pnpm test` still pass on the
  host (dev/tests unaffected; `CLIENT_DIST_DIR` unset by default).
- Metadata bootstrap: fresh volume → entrypoint downloads + ingests; restart →
  skips.

## Out of scope

- TLS/HTTPS termination (host port is plain HTTP; user can front it with a
  reverse proxy).
- Removing/decommissioning the homeserver Prowlarr/FlareSolverr (stack is
  standalone; coexistence is the user's call).
- Traefik/Caddy ingress, observability stack, backups automation.
