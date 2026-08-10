# Implementation Plan: Self-Contained Docker Stack

Spec: `docs/superpowers/specs/2026-08-10-dockerize-self-contained-stack-design.md` (approved, commit `9f3bdbc`)
Status: ready for review
Date: 2026-08-10

## Goal

One `docker compose up` boots the whole music-p2p stack on any Docker host with zero homeserver dependency: `metadata-db` + `metadata` (MusicBrainz bootstrap), `prowlarr` + `prowlarr-init` (indexers replicated from homeserver), `flaresolverr`, and the app. Only the app UI port is published. Dev mode (`--profile dev`) swaps in `app-dev` (tsx watch) + `client` (vite, port 3000), sharing the always-on infrastructure.

## What is NOT in scope

- Any change to metadata-service bootstrap internals (`entrypoint.sh`, Dockerfile builder already exists).
- Modifying the `lscr.io/linuxserver/prowlarr:latest` image (provisioning is an external one-shot job).
- Replicating `prowlarr.db` tables/files — indexers are recreated via the API.

## Verified facts (from repo exploration + homeserver)

- pnpm workspace: `shamefully-hoist=true`; root `node_modules/.pnpm` virtual store; per-package `node_modules/@music-p2p/shared` is a relative symlink to `../../../shared`. `corepack`-free; Docker uses `npm i -g pnpm` (metadata-service Dockerfile already does this).
- metadata-service Dockerfile pattern: `pnpm install --frozen-lockfile --filter <pkg> --filter @music-p2p/shared` → build shared then pkg → `pnpm --filter <pkg> deploy --legacy --prod /out`. This is the pattern the root Dockerfile will mirror for the server.
- Express 5.2.1 in server deps. Server entry: `dist/app.js`; `dotenv/config` imported at top of `src/app.ts` (and services read `process.env` directly).
- Server static serving currently does not exist; `createApp.ts` has `/health` at line 58 and mounts routers after `requireAuth`. `CLIENT_DIST_DIR` env var is free (not used today).
- Client dist build exists in repo (verified `dist/` with `index.html`, `assets/index-*.js/css`, `sw.min.js`); not needed in Docker — the Docker build stage reproduces it.
- `vite.config.ts` hardcodes proxy target `http://localhost:3001` for `/api` and `/cover-art`.
- Homeserver Prowlarr: API key `4317c6b107194f81af6f0795b2f36c66`, 5 indexers (1337x w/ flaresolverr tag, Knaben, TorrentDownload, The Pirate Bay, LimeTorrents), one FlareSolverr proxy (host `http://localhost:8191/`, requestTimeout 60), tag id 1 `flaresolverr`. Machine exports saved at `/tmp/prowlarr-indexers.json` (full) and `/tmp/seed-indexers.json` (trimmed POST-ready).
- Prowlarr `GET /api/v1/indexerproxy` serialization for the FlareSolverr proxy: `implementation` "FlareSolverr" with a `FlareSolverrSettings` block (`host`, `requestTimeout`). Field/select details to be confirmed against the live homeserver endpoint during Phase 0 before baking into the seed.

## File structure

```
Dockerfile                          (new, root, multi-stage: deps/build/prod/dev)
docker-compose.yml                  (REWRITE)
.dockerignore                       (new)
docker/app-entrypoint.sh            (new)
docker/prowlarr/prowlarr-init.sh    (new)
docker/prowlarr/seed-indexers.json  (new; content from /tmp/seed-indexers.json)
packages/server/src/createApp.ts    (edit: static + SPA fallback)
packages/server/src/__tests__/static-serving.test.ts  (new, TDD)
packages/client/vite.config.ts      (edit: VITE_PROXY_TARGET env)
.env.example                        (edit: COMPOSE_PROFILES, APP_PORT)
.gitignore                          (edit: .data/)
AGENTS.md                           (edit: docker ops section)
```

Volume layout under `./.data/` (gitignored): `pgdata/`, `metadata/`, `app-p2p/`, `prowlarr/`, `shared/`.

---

## Phase 0 — Prowlarr seed artifacts

Depends on: nothing. Produces the JSON + the one-shot script + the entrypoint.

1. **T0.1 Confirm proxy contract.** Read `GET http://<homeserver>:9696/api/v1/indexerproxy` (via `ssh homeserver` `bash`) and record the exact `FlareSolverrSettings` field keys. Adjust `/tmp/seed-indexers.json` if the fields differ from the trimmed draft. Also confirm the `flaresolverrproxy` *field name* and whether its value is the proxy **id** or **name** (affects the init script).
2. **T0.2 Commit seed.** Copy the finalized `seed-indexers.json` to `docker/prowlarr/seed-indexers.json`. Each entry: `name, implementation, configContract, enable: true, redirect: false, priority, appProfileId: 1, protocol: 'torrent', tags: [<flaresolverr-tag>], fields`. Field values drop empty strings (`queryLimit`/`grabLimit`/`seedTime` were empty in the draft; only include non-empty values).
3. **T0.3 Write `docker/prowlarr/prowlarr-init.sh`** (alpine `sh`, `set -euo pipefail`, needs `curl` + `jq` — install via `apk add` in the service):
   - Wait loop: `curl -sf http://prowlarr:9696/api/v1/health` (or `/ping`) until 200 (max ~120s).
   - Read `ApiKey` from `/data/prowlarr/config.xml` via grep/sed; write `PROWLARR_API_KEY=<key>` to `/data/shared/prowlarr.env` (idempotent).
   - Idempotently create the FlareSolverr proxy if one named `FlareSolverr` is absent (`GET /api/v1/indexerproxy` contains it → skip; else `POST /api/v1/indexerproxy` `{name, implementation:'FlareSolverr', fields:[host, requestTimeout], tags:[flare-id]}`). Log the resulting id.
   - Idempotently create tag `flaresolverr` if absent (`POST /api/v1/tag`), get/create its id.
   - For each seed indexer: `GET /api/v1/indexer` → skip when any existing indexer `name` matches; else `POST /api/v1/indexer` with fields from the seed (substitute the flaresolverr proxy/tag id where required). 1337x gets the flaresolverr tag + proxy field; others stay untagged.
   - Exit 0. After this, `app`/`app-dev` may boot (`depends_on: condition: service_completed_successfully`).
4. **T0.4 Write `docker/app-entrypoint.sh`**: if `/data/shared/prowlarr.env` exists, `source` it; then exec. Runtime branch (prod upper layer) chosen via `APP_MODE` from the compose service.

Verification: `docker run --rm -v $PWD/docker/prowlarr:/s alpine:3.20 sh -n /s/prowlarr-init.sh` (syntax); `sh -n docker/app-entrypoint.sh`.

## Phase 1 — Server static serving (TDD)

Depends on: none. Small, testable change.

1. **T1.1 Write failing test** `packages/server/src/__tests__/static-serving.test.ts` (supertest against `createApp()`):
   - `NODE_ENV=test` + `CLIENT_DIST_DIR` set → static NOT mounted (index.html request falls through to 404). This preserves the existing test seam.
   - `CLIENT_DIST_DIR` pointing at a temp fixture dir (controlled per-test via env, restored in `afterEach`) → `GET /` serves the fixture `index.html`; `GET /artist/abc` (SPA deep link) also serves `index.html`; `GET /api/search?q=x` hits an API route, not the fixture; `GET /cover-art/...` falls through; `GET /health` stays JSON.
2. **T1.2 Implement in `createApp.ts`** after the `/health` route and after all routers are mounted:
   ```ts
   const clientDistDir = process.env.CLIENT_DIST_DIR;
   const mountsDist = clientDistDir && fs.existsSync(clientDistDir) && process.env.NODE_ENV !== 'test';
   if (mountsDist) {
     app.use(express.static(clientDistDir));
     app.use((req, res, next) => {
       if (req.path.startsWith('/api') || req.path.startsWith('/cover-art') || req.path === '/health' || req.method !== 'GET') return next();
       res.sendFile(path.join(clientDistDir, 'index.html'));
     });
   }
   ```
   Note: `requireAuth` and routers are mounted before this, so `/api`/`/cover-art` are already handled; the SPA fallback is necessarily last.
3. **T1.3** Run `pnpm --filter @music-p2p/server test`. Ensure the existing auth/gating/history tests still pass unchanged (they rely on `NODE_ENV=test` → no mount).

## Phase 2 — Client proxy target via env

Depends on: nothing.

1. **T2.1** In `packages/client/vite.config.ts` replace the hardcoded `http://localhost:3001` with `const proxyTarget = process.env.VITE_PROXY_TARGET || 'http://localhost:3001'` (documented Vite convention; env read at config load). Applies to both `/api` and `/cover-art` entries. Dev compose sets `VITE_PROXY_TARGET=http://app-dev:3001`.
2. **T2.2** Run `pnpm --filter @music-p2p/client build` to confirm the config change doesn't break the build (default still applies locally).

## Phase 3 — Root Dockerfile + .dockerignore

Depends on: Phases 1–2 (so the built image contains their code).

Stages:

- **`deps`** — `FROM node:22-alpine`; `RUN npm i -g pnpm`; `WORKDIR /repo`; copy `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`; copy the three `package.json` files into their package dirs (`shared`, `server`, `client`); `RUN pnpm install --frozen-lockfile`. (Better-sqlite3 + webtorrent native modules compile against alpine here; keep build tools via `apk add --no-cache python3 make g++` in this stage.)
- **`build`** — `FROM deps`; copy full `packages/` source; `RUN pnpm --filter @music-p2p/shared build && pnpm --filter @music-p2p/server build && pnpm --filter @music-p2p/client build`. (Client build script already runs `build:sw` → `sw.min.js`.)
- **`prod`** — `FROM node:22-alpine`; `apk add --no-cache ca-certificates` (+ `python3 make g++` only if native modules need runtime compile — decide during T7 build; prefer prebuilds); copy `pnpm-lock.yaml`+manifests; `pnpm install --frozen-lockfile --filter @music-p2p/server --filter @music-p2p/shared`; copy `packages/server/dist` and `packages/shared/dist`; `pnpm --filter @music-p2p/server deploy --legacy --prod /out`; `COPY --from=build /repo/packages/client/dist /app/public` (build stage produced it); `WORKDIR /out`; copy `docker/app-entrypoint.sh` to `/entrypoint.sh`, `chmod +x`, `ENTRYPOINT ["/entrypoint.sh"]`, `EXPOSE 3001`, `ENV APP_MODE=prod`; default `CMD ["/entrypoint.sh","prod"]` (falls back to `node dist/app.js`).
- **`dev`** — `FROM build` (full dev deps + built shared); `ENV APP_MODE=dev`; `CMD ["/entrypoint.sh","dev"]` → `pnpm --filter @music-p2p/server dev` (`tsx watch`).

`.dockerignore`: `.git`, `node_modules`, `**/dist`, `.data`, `*.log`, `.opencode`, `.superpowers`, `.env`, `.DS_Store`.

Verify: `docker build .` reaches `prod` stage (Phase 6 does the full boot).

## Phase 4 — docker-compose.yml rewrite

Depends on: Phase 0 scripts + Phases 1–3.

Single `docker-compose.yml`, private `networks: appnet` (default, no `bridge` exposure of non-published services). All DB/app state under `./.data/`.

1. **`metadata-db`** (always): `postgres:16-alpine`; env `POSTGRES_DB/POSTGRES_USER/POSTGRES_PASSWORD=${MB_DB_PASSWORD}`; volume `./.data/pgdata:/var/lib/postgresql/data`; healthcheck `pg_isready -U musicbrainz`.
2. **`metadata`** (always): `build: ./packages/metadata-service`; env `DATABASE_URL=postgres://musicbrainz:${MB_DB_PASSWORD}@metadata-db:5432/musicbrainz`, `MB_REPLICATION_TOKEN`, `MB_DATA_DIR=/data`; volume `./.data/metadata:/data`; `depends_on: metadata-db (healthy)`. **No published port.** (Unchanged logic; this builds the existing Dockerfile.)
3. **`prowlarr`** (always): `lscr.io/linuxserver/prowlarr:latest`; linuxserver env `PUID/PGID` (default 1000); volume `./.data/prowlarr:/config`; healthcheck `wget -qO- http://localhost:9696/ping` (or `/api/v1/health`); **no published port**.
4. **`prowlarr-init`** (always, one-shot): `alpine:3.20` image override with `entrypoint: /bin/sh /scripts/prowlarr-init.sh`; volumes `./.data/prowlarr:/data/prowlarr:ro`, `./.data/shared:/data/shared`, `./docker/prowlarr:/scripts:ro`; `depends_on: prowlarr (healthy)`; `restart: "no"`.
5. **`flaresolverr`** (always): `ghcr.io/flaresolverr/flaresolverr:latest`; **no published port**.
6. **`app`** (profile `prod`): `build: {context: ., target: prod}`; ports `${APP_PORT:-3000}:3001`; env `METADATA_SERVICE_URL=http://metadata:5555`, `PROWLARR_URL=http://prowlarr:9696`, `MUSIC_P2P_DATA_DIR=/data/app-p2p`, `CLIENT_DIST_DIR=/app/public`, `PORT=3001`, `APP_MODE=prod`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL=http://localhost:${APP_PORT:-3000}`, `CORS_ORIGINS=http://localhost:${APP_PORT:-3000}`, `PLAY_HISTORY_MAX`; volumes `./.data/app-p2p:/data/app-p2p`, `./.data/shared:/data/shared` (shared needed for `PROWLARR_API_KEY` runtime resolution); `depends_on: prowlarr-init (completed), metadata-db (healthy)`; healthcheck `wget -qO- http://localhost:3001/health`.
7. **`app-dev`** (profile `dev`): `build: {context: ., target: dev}`; no publish; env as `app` but `PORT=3001`, `APP_MODE=dev`, `CLIENT_DIST_DIR` unset; bind-mounts `./packages/server/src:/repo/packages/server/src` + `./packages/shared/src:/repo/packages/shared/src`, plus `./.data/*` + shared; `depends_on: prowlarr-init (completed)`.
8. **`client`** (profile `dev`): `build: {context: ., target: dev}`; ports `3000:3000`; env `VITE_PROXY_TARGET=http://app-dev:3001`; command `pnpm --filter @music-p2p/client dev --host 0.0.0.0`; bind-mounts `./packages/client/src` + `./packages/shared/src`; `depends_on: app-dev (started)`.

`.env` defaults: `COMPOSE_PROFILES=prod` (so plain `up` = prod), `APP_PORT=3000`. `docker compose --profile dev up` still overrides to dev (verified via /tmp/compose-test). `networks` block defines `appnet`. No service sets `container_name` (multiple hosts could conflict) — reference by service name only.

## Phase 5 — Env surface + hygiene

1. **T5.1** `.env.example`: document `COMPOSE_PROFILES=prod`, `APP_PORT=3000`, keep existing (MB_DB_PASSWORD, MB_REPLICATION_TOKEN, BETTER_AUTH_SECRET, PLAY_HISTORY_MAX, PROWLARR_). Add note: `PROWLARR_API_KEY` is auto-generated into `./.data/shared/prowlarr.env` on first boot.
2. **T5.2** `.gitignore`: add `.data/`.
3. **T5.3** `AGENTS.md`: add a short "Docker ops" subsection (the compose table, port notes, `.data` layout, bootstrap-once behavior, dev/prod profile switching).

## Phase 6 — Build & boot verification

Depends on: all phases.

1. **T6.1** `pnpm test` (all packages) — nothing regresses.
2. **T6.2** `docker compose build` — all four images build; capture native-module behavior (musk/glibc prebuild vs compile) from the output; adjust `apk` build-tools in `prod` stage if better-sqlite3/node-datachannel cannot compile offline.
3. **T6.3** Fresh boot, prod: `rm -rf .data` (dev machine only), `docker compose up -d`. Assert:
   - `docker compose ps` healthy: metadata-db, prowlarr, flaresolverr, app; `prowlarr-init` exited 0.
   - `curl localhost:3000/health` → `{status:'ok'}`.
   - `curl -s localhost:3000/` returns the SPA HTML (`<div id="root">`); `curl localhost:3000/artist/<x>` returns `index.html` (SPA fallback); `curl -s localhost:3000/api/auth/sign-in/username` responds (not SPA).
   - `./.data/shared/prowlarr.env` contains `PROWLARR_API_KEY`.
   - From inside the network, `docker compose exec prowlarr-init`-style check not needed: verify via `docker compose exec app wget -qO- http://prowlarr:9696/api/v1/system/status -H "X-Api-Key: <key>"` or simpler — assert the server's Prowlarr search succeeds: browse a search in the UI once metadata is up (`app` returns 503 only until `metadata` finishes its bootstrap download).
   - Metadata bootstrap kicks off (`docker compose logs metadata` shows download/import once, then healthy API on :5555 internally).
   - UI login flow works in a headless pass (vite-proxied `/api/auth`), history records.
4. **T6.4** Dev profile: `docker compose --profile dev up -d --build`. Assert `localhost:3000` serves vite (HMR), API proxied to `app-dev` (sign-in roundtrip), and a second `up` (no flags) returns to prod profile.
5. **T6.5** Idempotency: restart `prowlarr-init` (`docker compose up prowlarr-init`) twice → still exit 0, indexers not duplicated.

## Risks / fallbacks

- **native modules in alpine prod image**: if better-sqlite3 / node-datachannel refuse to build in `prod` stage, pin `prod`/`deps`/`dev` to `node:22` (Debian, glibc) which has prebuilds; metadata stays alpine.
- **pnpm deploy + shared**: if `deploy --legacy` doesn't carry `share`’s `dist`, copy `packages/shared/dist` explicitly into `/out/node_modules/@music-p2p/shared/dist` in the prod stage.
- **prowlarr API contract drift**: field keys confirmed in T0.1 against the live homeserver before writing the seed; `health` ping endpoint fallback (`/ping` vs `/api/v1/health`) checked during boot.
- **metadata first-boot duration**: UI shows 503 for search/cover until the ~7GB import completes — same as today, documented in AGENTS.md.

## Definition of done

- `pnpm test` green.
- `docker compose up` (no args) on a clean host → app on `:3000` serving SPA + working auth/search/history, all deps self-hosted, nothing published except `:3000`.
- `docker compose --profile dev up` → vite HMR + proxied API.
- Idempotent `prowlarr-init`; indexers match homeserver's five.
- AGENTS.md + `.env.example` document the workflow.