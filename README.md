<p align="center">
  <img src="packages/client/public/logo.svg" alt="Music P2P logo" width="120" height="120" />
</p>

# Music P2P

Search, pick, and stream music from the BitTorrent network — with a self-hosted MusicBrainz metadata mirror, no external services required. P2P playback in the browser (WebTorrent) with an automatic server-side HTTP fallback when no peers are reachable.

The whole stack runs on your own Docker host with `docker compose up` — no homeserver, no third-party music APIs, only the app's port is exposed.

> **🤖 AI-engineered** — this entire project was designed, written, and tested by AI coding agents. Every line of code, from the Docker orchestration to the P2P streaming engine to the metadata mirror, was produced and iterated on by AI.

## Screenshots

| | |
|---|---|
| [![Search](docs/screenshots/search.png)](docs/screenshots/search.png) | [![Album](docs/screenshots/album.png)](docs/screenshots/album.png) |
| [![Artist](docs/screenshots/artist.png)](docs/screenshots/artist.png) | [![History](docs/screenshots/history.png)](docs/screenshots/history.png) |
| [![Settings](docs/screenshots/settings.png)](docs/screenshots/settings.png) | [![Login](docs/screenshots/login.png)](docs/screenshots/login.png) |

## Features

- **MusicBrainz catalog** — search songs, artists, and albums against a self-hosted mirror of MusicBrainz (full database, hourly replication feed; no public API dependency).
- **P2P playback** — torrents are streamed directly in the browser via WebTorrent; torrents are matched to albums by title, with cached `.torrent` files for instant metadata.
- **Automatic fallback** — when a swarm has no reachable peers, the server streams the file over HTTP Range requests instead.
- **Multi-user accounts** — Better Auth email/password with username logins, session cookies, and per-user playback history.
- **Theme & language** — system/light/dark theming and 20 UI locales.

## Getting started (Docker)

The only requirement is Docker with Compose. `docker compose up` boots everything: the MusicBrainz mirror (PostgreSQL + importer), Prowlarr + FlareSolverr for torrent search, and the app itself.

```bash
cp .env.example .env    # set MB_DB_PASSWORD and MB_REPLICATION_TOKEN
docker compose up -d
```

Open <http://localhost:3000> and sign in with the seeded demo account (`demo` / `demo`).

> **First boot** — the metadata service downloads and imports the full MusicBrainz dump (≈7 GB) before search returns results. Subsequent boots start instantly; hourly replication keeps it current.

### What gets deployed

| Service | Purpose |
| --- | --- |
| `metadata-db` | PostgreSQL holding the MusicBrainz mirror |
| `metadata` | MusicBrainz mirror + search/artist/album/cover-art API (internal :5555) |
| `prowlarr` | Torrent indexer aggregation (internal :9696) |
| `prowlarr-init` | One-shot job: provisions the API key, FlareSolverr proxy, and 5 indexers |
| `flaresolverr` | Cloudflare bypass for 1337x |
| `app` | The web app — serves the built SPA + API (only exposed port, `${APP_PORT:-3000}`) |

All inter-service traffic stays on a private `appnet` Docker network; only the app UI port is published. Data (PostgreSQL, mirror dumps, the SQLite DB and torrent cache, Prowlarr config) persists under `./.data/` which is gitignored.

## Development mode

Run the backend (`tsx watch`) and the Vite frontend (hot reload) against the same self-hosted infrastructure:

```bash
docker compose --profile dev up
```

Vite serves on :3000 and proxies `/api` and `/cover-art` to the `tsx watch` server. A plain `docker compose up` (with `COMPOSE_PROFILES=prod` in `.env`) always returns to the production stack.

### Running without Docker

```bash
pnpm install
pnpm build                       # shared → client + server
docker compose up -d metadata    # metadata mirror needed for search
pnpm dev                         # vite :3000 + tsx watch :3001
```

## Configuration

Copy `.env.example` to `.env` and adjust:

| Variable | Default | Description |
| --- | --- | --- |
| `COMPOSE_PROFILES` | `prod` | Which stack profile a bare `docker compose up` runs |
| `APP_PORT` | `3000` | Host port for the app UI |
| `MB_DB_PASSWORD` | — | PostgreSQL password for the musicbrainz mirror (required) |
| `MB_REPLICATION_TOKEN` | — | MusicBrainz live-data-feed token for hourly replication (required) |
| `BETTER_AUTH_SECRET` | dev-only | Session signing secret — set a random one in production |
| `BETTER_AUTH_URL` | `http://localhost:${APP_PORT}` | Public app URL used by the auth flow |
| `PLAY_HISTORY_MAX` | `500` | Per-user playback history cap (oldest pruned first) |
| `MUSIC_P2P_METADATA_DIR` | `./.data/metadata` | Where mirror + PostgreSQL data live |

Prowlarr's API key is auto-generated on first boot and exported to `./.data/shared/prowlarr.env` — no configuration needed.

## Architecture

pnpm monorepo with four packages under `packages/`:

- **`shared/`** — TypeScript types shared by client and server (including torrent/track matching).
- **`client/`** — React 19 + Vite + Tailwind 4 + TanStack Router + Zustand + WebTorrent. Routes: `/`, `/artist/:id`, `/album/:id`, `/settings`, `/history`, `/login`, `/register`.
- **`server/`** — Express 5 API. Owns torrent search/matching, WebTorrent seeding, HTTP-range streaming fallback, auth, and playback history. SQLite (better-sqlite3, WAL mode).
- **`metadata-service/`** — Express + PostgreSQL mirror of MusicBrainz (importer, replication, search, artist/album/cover-art endpoints).

## Commands

```
pnpm dev          # parallel: vite :3000 + tsx watch :3001
pnpm build        # shared → client (tsc+vite) + server (tsc)
pnpm test         # vitest across all packages
pnpm -r <cmd>     # run in every workspace package
```

## Project layout

```
├── Dockerfile              # multi-stage: deps/build/prod/dev
├── docker-compose.yml      # the full self-contained stack
├── docker/                 # prowlarr provisioning + app entrypoint
├── packages/
│   ├── shared/             # shared TypeScript types
│   ├── client/             # React frontend
│   ├── server/             # Express API + torrent engine
│   └── metadata-service/   # MusicBrainz mirror
└── .data/                  # runtime state (gitignored)
```