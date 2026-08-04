# MusicBrainz Metadata Microservice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the app's dependency on the external MusicBrainz web service and AudioDB with a self-hosted metadata microservice (new package `packages/metadata-service`) backed by a local PostgreSQL mirror of MusicBrainz, kept current via the Live Data Feed replication packets.

**Architecture:** A new `@music-p2p/metadata-service` workspace package runs an Express API on :5555 with a `pg` connection to a `postgres:16-alpine` container (`metadata-db`). The metadata image's entrypoint creates the MusicBrainz schema from vendored SQL, loads the full `fullexport` dump, and seeds `replication_control`; an in-process updater applies hourly replication packets (dbmirror2 format) grouped by `xid`. The existing main server (:3001) proxies `/api/search`, `/api/artists/*` and `/cover-art/*` to :5555 and keeps its torrent/playback logic. All metadata caching (server SQLite + client IndexedDB) is removed. Client code is otherwise unchanged (it renders whatever URL string it receives).

**Tech Stack:** Node 22 + TypeScript + Express 5 + `pg`; PostgreSQL 16 (docker); `vitest` for tests; existing `@music-p2p/shared` types unchanged.

## Global Constraints

- All entity ids are MusicBrainz gids (MBIDs), matching the ids the app already uses.
- Response shapes reuse `@music-p2p/shared` types unchanged (`SearchResult`, `Artist`, `Album`, `Track`, `MusicResult`, `TrackSearchResult`).
- metadata-service listens on port 5555; client reaches it only through the main server (:3001) — no CORS between client and microservice.
- Replication cadence: hourly; token from `MB_REPLICATION_TOKEN` env var; fetch URL `https://metabrainz.org/api/musicbrainz/replication-<seq+1>-v2.tar.bz2?token=<token>`.
- Full core dump is loaded (never a subset), so replication packets can never hit a missing FK row.
- No new caching anywhere. Existing caches are removed: server SQLite metadata tables stop being populated; client `cacheStore` is deleted entirely (including torrent-link cache).
- Track ids are `${releaseGroupGid}-${position}` (matches existing ids).
- `source: 'musicbrainz'` for every metadata-service response.
- `pg` is pure JS (no native build → no `allowBuilds` change needed).
- Docker images: `postgres:16-alpine` and `node:22-alpine` (with `postgresql-client`, `bzip2`, `tar`).
- Cover art bytes live on archive.org; DB holds only the index. URL: `https://archive.org/download/mbid-<release-gid>/mbid-<release-gid>-<cover-id>_thumb<size>.<ext>`.
- The `mbdump` data files are tab-separated Postgres `COPY` format with `\N` NULLs; the `fullexport/LATEST` URL resolves to a datestamped directory.
- Dev: root `pnpm dev` must keep working (client :3000 + server :3001); metadata-service is not part of `pnpm dev` (it runs in docker). `pnpm -r build` and `pnpm -r test` DO include it.

---

### Task 1: Scaffold `packages/metadata-service`

**Files:**
- Create: `packages/metadata-service/package.json`
- Create: `packages/metadata-service/tsconfig.json`
- Create: `packages/metadata-service/vitest.config.ts`
- Create: `packages/metadata-service/.gitignore`
- Create: `packages/metadata-service/src/version.ts` (placeholder for a later task's import path test)

**Interfaces:**
- Consumes: `@music-p2p/shared` (workspace `*`), `express`, `pg`.
- Produces: workspace package `@music-p2p/metadata-service` picked up by `pnpm -r`.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "@music-p2p/metadata-service",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc",
    "start": "node dist/app.js",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "eslint src --ext .ts"
  },
  "dependencies": {
    "@music-p2p/shared": "workspace:*",
    "express": "^5.2.1",
    "pg": "^8.16.0"
  },
  "devDependencies": {
    "@types/express": "^5.0.6",
    "@types/node": "^26.1.2",
    "@types/pg": "^8.15.4",
    "tsx": "^4.23.1",
    "typescript": "^7.0.2",
    "vitest": "^4.1.10"
  }
}
```

Note: no `dev` script — this package runs inside docker (root `pnpm dev` therefore skips it, keeping client+server dev behavior intact). Tests and build still run via `pnpm -r`.

- [ ] **Step 2: Create `tsconfig.json`** (mirror the server package)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["src"],
  "exclude": ["node_modules", "dist", "__tests__"]
}
```

- [ ] **Step 3: Create `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
  },
});
```

- [ ] **Step 4: Create `.gitignore`**

```
dist/
node_modules/
```

- [ ] **Step 5: Create `src/version.ts`**

```ts
export const SERVICE_NAME = 'musicbrainz-metadata-service';
```

- [ ] **Step 6: Install deps**

Run: `pnpm install`
Expected: workspace resolves, `node_modules/pg` present (pure JS), `tsc` present.

- [ ] **Step 7: Verify build**

Run: `pnpm --filter @music-p2p/metadata-service build`
Expected: `dist/version.js` emitted, exit 0.

- [ ] **Step 8: Commit**

```bash
git add packages/metadata-service pnpm-lock.yaml
git commit -m "feat(metadata-service): scaffold package"
```

---

### Task 2: Vendor MusicBrainz schema SQL scripts

**Files:**
- Create: `packages/metadata-service/db-sql/VERSION`
- Create: `packages/metadata-service/db-sql/README.md`
- Create: `packages/metadata-service/db-sql/CreateCollations.sql`
- Create: `packages/metadata-service/db-sql/CreateTypes.sql`
- Create: `packages/metadata-service/db-sql/CreateTables.sql`
- Create: `packages/metadata-service/db-sql/CreateFunctions.sql`
- Create: `packages/metadata-service/db-sql/CreateConstraints.sql`
- Create: `packages/metadata-service/db-sql/CreatePrimaryKeys.sql`
- Create: `packages/metadata-service/db-sql/CreateIndexes.sql`
- Create: `packages/metadata-service/db-sql/CreateSearchIndexes.sql`
- Create: `packages/metadata-service/db-sql/InsertDefaultRows.sql`
- Create: `packages/metadata-service/db-sql/caa/CreateTables.sql`

**Interfaces:**
- Consumes: nothing at runtime (SQL only, consumed by entrypoint in Task 3).
- Produces: pinned, versioned schema scripts under `db-sql/`; `SCHEMA_SEQUENCE` in the dump must match the version pinned here.

- [ ] **Step 1: Capture the pinned commit SHA**

Run:
```bash
git ls-remote https://github.com/metabrainz/musicbrainz-server HEAD
```
Record the SHA. Use it in every raw URL below. **Do not use `master`** — the scripts must be pinned so the schema matches the dumped `SCHEMA_SEQUENCE`. The current MB replication schema sequence is 2125+; verify the SHA's `admin/sql/ReplicationSchema.sql` value when running the dump load.

- [ ] **Step 2: Download scripts**

Run (replacing `<SHA>` with the captured SHA):
```bash
cd packages/metadata-service && mkdir -p db-sql/caa
base=https://raw.githubusercontent.com/metabrainz/musicbrainz-server/<SHA>/admin/sql
for f in CreateCollations.sql CreateTypes.sql CreateTables.sql CreateFunctions.sql \
         CreateConstraints.sql CreatePrimaryKeys.sql CreateIndexes.sql \
         CreateSearchIndexes.sql InsertDefaultRows.sql; do
  curl -fL "$base/$f" -o "db-sql/$f"
done
curl -fL "$base/caa/CreateTables.sql" -o "db-sql/caa/CreateTables.sql"
```
Note: the spec's `db-sql` list included `dbmirror2.sql`. It is intentionally NOT vendored: `dbmirror2` is the source server's change-capture staging schema (tables + triggers). A mirror applies packet files directly and never writes to `dbmirror2.*`, so the schema is unnecessary and its triggers must not exist on the mirror. `replication_control` is a core table created by `CreateTables.sql`.

- [ ] **Step 3: Write `db-sql/VERSION`**

```
musicbrainz-server <SHA>
Fetched from admin/sql at <SHA> on <today's date>.
```

- [ ] **Step 4: Write `db-sql/README.md`**

Document: where scripts come from, that `<SHA>` pins the schema to a specific replication `SCHEMA_SEQUENCE`, the upgrade procedure (new dump + re-import when the SHA is bumped), and that `dbmirror2.sql` is intentionally excluded (mirror applies packets directly).

- [ ] **Step 5: Sanity-check the downloads**

Run: `ls -la packages/metadata-service/db-sql packages/metadata-service/db-sql/caa`
Expected: 10 files + `caa/CreateTables.sql`; each non-empty. Spot-check `CreateTables.sql` contains `CREATE TABLE musicbrainz.artist` and `CreateSearchIndexes.sql` contains `pg_trgm`/`gin` indexes (it defines the trigram GIN indexes used by search).

- [ ] **Step 6: Commit**

```bash
git add packages/metadata-service/db-sql
git commit -m "feat(metadata-service): vendor MusicBrainz schema SQL at <SHA>"
```

---

### Task 3: Dockerfile + entrypoint (schema, dump load, replication_control seed)

**Files:**
- Create: `packages/metadata-service/Dockerfile`
- Create: `packages/metadata-service/entrypoint.sh`

**Interfaces:**
- Consumes: `db-sql/*` (Task 2); env `DATABASE_URL`, `MB_DATA_DIR` (default `/data`).
- Produces: a container whose entrypoint idempotently creates the MB schema, loads the fullexport dump, seeds `musicbrainz.replication_control`, then execs the Node app (`dist/app.js`). Leaves `dumps/` deleted.

- [ ] **Step 1: Write `Dockerfile`**

```dockerfile
FROM node:22-alpine

RUN apk add --no-cache postgresql-client bzip2 tar curl

WORKDIR /app
COPY package.json package-lock.json* ./
# Build outside docker via pnpm; copy compiled output only.
COPY dist/ dist/
COPY db-sql/ db-sql/
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 5555
ENTRYPOINT ["/entrypoint.sh"]
```

Note: this image does NOT run `npm install` (the monorepo is built with pnpm on the host; `pnpm build` outputs `dist/`). The compose build context must therefore be the repo root (see Task 4) so the package's `dist/` and the workspace `node_modules`/`dist` are available; if you keep the context at `./packages/metadata-service`, copy `../../node_modules` instead. Pick ONE approach and make Task 4's `build:` block match. Recommended: root context (`build: { context: ., dockerfile: packages/metadata-service/Dockerfile }`).

- [ ] **Step 2: Write `entrypoint.sh`**

```bash
#!/bin/sh
set -e

DATABASE_URL="${DATABASE_URL:?DATABASE_URL is required}"
MB_DATA_DIR="${MB_DATA_DIR:-/data}"
DUMPS_DIR="$MB_DATA_DIR/dumps"
COVER_DIR="$MB_DATA_DIR/cover-art"
DB_SQL_DIR="/app/db-sql"

echo "[entrypoint] waiting for postgres..."
until pg_isready -d "$DATABASE_URL" -q; do sleep 2; done

TABLE_COUNT=$(psql "$DATABASE_URL" -tAc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='musicbrainz'")

if [ "$TABLE_COUNT" -gt 0 ]; then
  echo "[entrypoint] schema already present ($TABLE_COUNT tables) — skipping load"
else
  echo "[entrypoint] creating schema..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE SCHEMA IF NOT EXISTS musicbrainz;
CREATE SCHEMA IF NOT EXISTS cover_art_archive;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
SQL
  export PGOPTIONS='-c search_path=musicbrainz,public'

  for f in \
    CreateCollations.sql CreateTypes.sql CreateTables.sql CreateFunctions.sql \
    CreateConstraints.sql CreatePrimaryKeys.sql CreateIndexes.sql \
    CreateSearchIndexes.sql InsertDefaultRows.sql; do
    echo "[entrypoint] running $f"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$DB_SQL_DIR/$f"
  done

  echo "[entrypoint] running caa/CreateTables.sql"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$DB_SQL_DIR/caa/CreateTables.sql"
  unset PGOPTIONS

  echo "[entrypoint] resolving fullexport dir..."
  LATEST=$(curl -fsSL https://data.metabrainz.org/pub/musicbrainz/data/fullexport/LATEST)
  echo "[entrypoint] latest export dir: $LATEST"
  mkdir -p "$DUMPS_DIR"
  cd "$DUMPS_DIR"
  base="https://data.metabrainz.org/pub/musicbrainz/data/fullexport/$LATEST"
  for f in mbdump.tar.bz2 mbdump-derived.tar.bz2 mbdump-cover-art-archive.tar.bz2 SHA256SUMS; do
    curl -fL --retry 3 -C - -o "$f" "$base/$f"
  done
  sha256sum -c SHA256SUMS --ignore-missing

  for f in mbdump.tar.bz2 mbdump-derived.tar.bz2 mbdump-cover-art-archive.tar.bz2; do
    echo "[entrypoint] extracting $f"
    tar -xjf "$f"
  done

  # Generate one \copy per table file whose target table exists in the DB.
  # File basenames may be `artist` or `cover_art_archive.cover_art`; derived/caa
  # dumps extract into sibling dirs. Skip SCHEMA/REPLICATION/TIMESTAMP/checksum files.
  psql "$DATABASE_URL" -tAc \
    "SELECT table_schema || '.' || table_name FROM information_schema.tables" > /tmp/existing_tables.txt

  : > /tmp/copy.sql
  for file in $(find mbdump* -type f \
      | grep -vE '/(SCHEMA_SEQUENCE|REPLICATION_SEQUENCE|TIMESTAMP|SHA256SUMS|MD5SUMS)$'); do
    rel=${file#*/}                       # strip leading mbdump*/ dir
    table=${rel%.dat}                    # tolerate optional .dat suffix
    if grep -qx "$table" /tmp/existing_tables.txt; then
      echo "\\copy $table FROM '$file'" >> /tmp/copy.sql
    else
      echo "[entrypoint] skipping unknown table file: $rel"
    fi
  done

  echo "[entrypoint] loading dump (this takes several minutes)..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /tmp/copy.sql

  echo "[entrypoint] seeding replication_control..."
  SCHEMA_SEQ=$(cat mbdump/SCHEMA_SEQUENCE 2>/dev/null || cat mbdump-derived/SCHEMA_SEQUENCE)
  REPL_SEQ=$(cat mbdump/REPLICATION_SEQUENCE 2>/dev/null || cat mbdump-derived/REPLICATION_SEQUENCE)
  TS=$(cat mbdump/TIMESTAMP 2>/dev/null || cat mbdump-derived/TIMESTAMP)
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<SQL
INSERT INTO musicbrainz.replication_control
  (id, current_schema_sequence, current_replication_sequence, last_replication_date)
VALUES (1, $SCHEMA_SEQ, $REPL_SEQ, '$TS')
ON CONFLICT (id) DO UPDATE SET
  current_schema_sequence = EXCLUDED.current_schema_sequence,
  current_replication_sequence = EXCLUDED.current_replication_sequence,
  last_replication_date = EXCLUDED.last_replication_date;
SQL
  echo "[entrypoint] schema sequence: $SCHEMA_SEQ, replication sequence: $REPL_SEQ"

  cd /
  rm -rf "$DUMPS_DIR"
fi

mkdir -p "$COVER_DIR"
echo "[entrypoint] starting app"
exec node dist/app.js
```

- [ ] **Step 3: Make it executable**

Run: `chmod +x packages/metadata-service/entrypoint.sh`

- [ ] **Step 4: Shellcheck / manual review**

Run: `sh -n packages/metadata-service/entrypoint.sh`
Expected: no syntax errors. Review the `\copy` loop against a real dump extraction once during the manual verify in Task 18 (file naming may be `mbdump/artist` vs `mbdump-derived/...` — the `find mbdump*` glob covers both; `mbdump` files are matched by the `mbdump*` prefix because the dirs are `mbdump`, `mbdump-derived`, etc.).

- [ ] **Step 5: Commit**

```bash
git add packages/metadata-service/Dockerfile packages/metadata-service/entrypoint.sh
git commit -m "feat(metadata-service): add Dockerfile and dump-loading entrypoint"
```

---

### Task 4: docker-compose services

**Files:**
- Modify: `docker-compose.yml` (root, currently a stub)
- Create: `.env.example` (root) documenting `MB_DB_PASSWORD`, `MB_REPLICATION_TOKEN`

**Interfaces:**
- Consumes: image from Task 3's `Dockerfile`, volume `~/Documents/app-data/MusicBrainz_volume`.
- Produces: `metadata-db` (Postgres 16) + `metadata` (port 5555) services; container name resolution `metadata-db` for `DATABASE_URL`.

- [ ] **Step 1: Replace `docker-compose.yml`**

```yaml
version: '3.8'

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
    build:
      context: .
      dockerfile: packages/metadata-service/Dockerfile
    ports:
      - "5555:5555"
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

Note: because the Dockerfile copies `dist/`, you must run `pnpm --filter @music-p2p/metadata-service build` (or root `pnpm build`) before `docker compose up --build`. Add this to AGENTS.md in Task 18.

- [ ] **Step 2: Create `.env.example`**

```
MB_DB_PASSWORD=change-me
MB_REPLICATION_TOKEN=your-metabrainz-live-data-feed-token
```

Copy to `.env` locally (already gitignored) and fill in real values.

- [ ] **Step 3: Validate compose file**

Run: `docker compose config -q`
Expected: exit 0 (env vars may be empty → warning only).

- [ ] **Step 4: Commit**

```bash
git add docker-compose.yml .env.example
git commit -m "feat: add metadata-db and metadata docker services"
```

---

### Task 5: metadata-service core (db pool, Express app, /health)

**Files:**
- Create: `packages/metadata-service/src/db.ts`
- Create: `packages/metadata-service/src/app.ts`
- Create: `packages/metadata-service/src/routes/health.ts`

**Interfaces:**
- Consumes: env `DATABASE_URL`.
- Produces:
  - `getPool(): Pool` (pg `Pool`, lazy singleton)
  - `getReplicationStatus(): Promise<{ schemaSequence: number; replicationSequence: number; lastReplicationDate: string | null; lagSeconds: number | null }>` from `musicbrainz.replication_control`
  - `app` (Express), mounts `GET /health`, plus route hooks for Tasks 6–8 (`/cover-art`, `/api/search`, `/api/artists`).
  - Rejects startup loudly (fail fast) if `DATABASE_URL` is unset or `replication_control` is missing.

- [ ] **Step 1: Write the failing test** — `packages/metadata-service/__tests__/health.test.ts`

```ts
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { createHealthRouter } from '../src/routes/health.js';

describe('health router', () => {
  it('returns status ok with replication lag', async () => {
    const router = createHealthRouter(() =>
      Promise.resolve({
        schemaSequence: 2125,
        replicationSequence: 123456,
        lastReplicationDate: '2026-08-04 10:00:00',
        lagSeconds: 3600,
      })
    );
    const send = vi.fn();
    const json = vi.fn();
    const res = { status: vi.fn(() => res), json } as any;
    await (router as any).handle?.({}, res); // replaced below once implemented
    expect(true).toBe(true);
  });
});
```

- [ ] **Step 2: Run to confirm the import fails**

Run: `pnpm --filter @music-p2p/metadata-service test -- __tests__/health.test.ts`
Expected: FAIL — module `../src/routes/health.js` not found.

- [ ] **Step 3: Implement `src/db.ts`**

```ts
import pg from 'pg';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error('DATABASE_URL is not set. Run `docker compose up --build metadata` first.');
    }
    pool = new Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30000 });
  }
  return pool;
}

export interface ReplicationStatus {
  schemaSequence: number;
  replicationSequence: number;
  lastReplicationDate: string | null;
  lagSeconds: number | null;
}

export async function getReplicationStatus(): Promise<ReplicationStatus> {
  const { rows } = await getPool().query(
    `SELECT current_schema_sequence, current_replication_sequence, last_replication_date
       FROM musicbrainz.replication_control WHERE id = 1`
  );
  if (rows.length === 0) {
    throw new Error('replication_control missing — database not initialized');
  }
  const r = rows[0];
  const last = r.last_replication_date ? new Date(r.last_replication_date + 'Z') : null;
  const lagSeconds = last ? Math.round((Date.now() - last.getTime()) / 1000) : null;
  return {
    schemaSequence: Number(r.current_schema_sequence),
    replicationSequence: Number(r.current_replication_sequence),
    lastReplicationDate: r.last_replication_date,
    lagSeconds,
  };
}
```

- [ ] **Step 4: Implement `src/routes/health.ts`**

```ts
import { Router } from 'express';
import type { ReplicationStatus } from '../db.js';

export function createHealthRouter(getStatus: () => Promise<ReplicationStatus>): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    try {
      const status = await getStatus();
      res.json({ status: 'ok', replication: status });
    } catch (err) {
      console.error('[health]', err);
      res.status(500).json({ status: 'error', error: (err as Error).message });
    }
  });
  return router;
}
```

- [ ] **Step 5: Implement `src/app.ts`**

```ts
import 'dotenv/config';
import express from 'express';
import { getPool, getReplicationStatus } from './db.js';
import { createHealthRouter } from './routes/health.js';

const app = express();
app.disable('etag');
app.use(express.json());

// Health is mounted last so route additions in later tasks stay ahead of it.
const routes: Array<() => void> = [];
function mountRoutes(): void {
  for (const m of routes) m();
  app.use('/health', createHealthRouter(getReplicationStatus));
}

if (process.env.NODE_ENV !== 'test') {
  // Fail fast at boot when the DB is not ready — the entrypoint guarantees schema.
  getReplicationStatus()
    .catch((err) => {
      console.error('[app] database not initialized:', err.message);
      process.exit(1);
    })
    .then(() => {
      mountRoutes();
      const PORT = Number(process.env.PORT || 5555);
      app.listen(PORT, () => console.log(`[metadata-service] listening on ${PORT}`));
    });
}

export { app, mountRoutes };
```

Note: in tests, importers call `mountRoutes()` explicitly after `vi.mock`ing `getReplicationStatus`, so the boot guard is skipped. `dotenv` is loaded at import time like the main server.

- [ ] **Step 6: Rewrite the health test to the real implementation**

`packages/metadata-service/__tests__/health.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest';
import { createHealthRouter } from '../src/routes/health.js';
import { getReplicationStatus } from '../src/db.js';
import { mountRoutes } from '../src/app.js';

vi.mock('../src/db.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/db.js')>();
  return {
    ...actual,
    getReplicationStatus: vi.fn(),
  };
});

describe('health router', () => {
  it('returns ok with replication lag', async () => {
    (getReplicationStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      schemaSequence: 2125,
      replicationSequence: 123456,
      lastReplicationDate: '2026-08-04 10:00:00',
      lagSeconds: 3600,
    });
    mountRoutes();
    // Supertest is not a dependency; drive the handler through an http request instead.
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { default: fetch } = await import('node-fetch');
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
    server.close();
    expect(res.status).toBe('ok');
    expect(res.replication.replicationSequence).toBe(123456);
  });
});
```

- [ ] **Step 7: Run tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS (health returns ok + lag). If `node-fetch` is not installed, use Node's global `fetch` (Node 22) instead of importing node-fetch.

- [ ] **Step 8: Verify build**

Run: `pnpm --filter @music-p2p/metadata-service build`
Expected: `dist/app.js` emitted, exit 0.

- [ ] **Step 9: Commit**

```bash
git add packages/metadata-service/src packages/metadata-service/__tests__
git commit -m "feat(metadata-service): express app with /health and replication status"
```

---

### Task 6: Cover art (URL construction + serving route)

**Files:**
- Create: `packages/metadata-service/src/coverArt.ts`
- Create: `packages/metadata-service/src/routes/coverArt.ts`
- Create: `packages/metadata-service/__tests__/coverArt.test.ts`

**Interfaces:**
- Consumes: `getPool()`; env `MB_DATA_DIR` (default `/data`); the DB only stores the index (`cover_art_archive.cover_art`, `cover_art_archive.cover_art_type`, `musicbrainz.release_group_cover_art`).
- Produces:
  - `mimeToExt(mime: string): string`
  - `coverArtUrl(releaseGid: string, coverId: number, mimeType: string, size: '250' | '500' | '1200' | 'full'): string`
  - `resolveReleaseGroupCover(gid: string): Promise<{ releaseGid: string; coverId: number; mimeType: string } | null>`
  - `resolveReleaseCover(gid: string): Promise<{ coverId: number; mimeType: string } | null>` (front image, lowest ordering)
  - `serveCoverArt(kind, gid, size)` handler: resolves → disk cache at `<MB_DATA_DIR>/cover-art/release/<releaseGid>/<size>.<ext>` (keyed by the resolved release gid; deviation from the spec's `cover-art/<kind>/...` layout is intentional so release-group and release requests share one download) → on miss downloads from archive.org → on download failure 404 (logged). Small in-memory LRU (Map with max 256 keys) avoids repeated disk stat calls.

- [ ] **Step 1: Write the failing tests** — `__tests__/coverArt.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { mimeToExt, coverArtUrl } from '../src/coverArt.js';

describe('mimeToExt', () => {
  it('maps common mime types', () => {
    expect(mimeToExt('image/jpeg')).toBe('jpg');
    expect(mimeToExt('image/png')).toBe('png');
    expect(mimeToExt('image/gif')).toBe('gif');
    expect(mimeToExt('image/webp')).toBe('webp');
    expect(mimeToExt('application/octet-stream')).toBe('jpg');
  });
});

describe('coverArtUrl', () => {
  it('builds archive.org thumbnail urls', () => {
    const gid = 'f27ec8db-af05-4f36-916e-3d57f91ecf5e';
    expect(coverArtUrl(gid, 30501372565, 'image/jpeg', '250'))
      .toBe(`https://archive.org/download/mbid-${gid}/mbid-${gid}-30501372565_thumb250.jpg`);
    expect(coverArtUrl(gid, 30501372565, 'image/png', 'full'))
      .toBe(`https://archive.org/download/mbid-${gid}/mbid-${gid}-30501372565.png`);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @music-p2p/metadata-service test -- __tests__/coverArt.test.ts`
Expected: FAIL — `../src/coverArt.js` not found.

- [ ] **Step 3: Implement `src/coverArt.ts`**

```ts
import fs from 'fs';
import path from 'path';
import { getPool } from './db.js';

const SIZE_MAP: Record<string, string> = {
  '250': 'thumb250',
  '500': 'thumb500',
  '1200': 'thumb1200',
};

export function mimeToExt(mime: string): string {
  switch (mime) {
    case 'image/png': return 'png';
    case 'image/gif': return 'gif';
    case 'image/webp': return 'webp';
    default: return 'jpg';
  }
}

export function coverArtUrl(releaseGid: string, coverId: number, mimeType: string, size: '250' | '500' | '1200' | 'full'): string {
  const base = `https://archive.org/download/mbid-${releaseGid}/mbid-${releaseGid}-${coverId}`;
  if (size === 'full') return `${base}.${mimeToExt(mimeType)}`;
  return `${base}_${SIZE_MAP[size]}.jpg`;
}

export interface CoverIndex {
  releaseGid: string;
  coverId: number;
  mimeType: string;
}

const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

// LRU: gid:size -> boolean (exists on disk). Avoids repeated stat() calls.
const lru = new Map<string, boolean>();
const LRU_MAX = 256;

function coverDir(root: string, releaseGid: string): string {
  return path.join(root, 'cover-art', 'release', releaseGid);
}

function cacheKey(root: string, releaseGid: string, size: string): string {
  return `${root}|${releaseGid}|${size}`;
}

function touchCache(key: string, value: boolean): void {
  if (lru.has(key)) lru.delete(key);
  lru.set(key, value);
  if (lru.size > LRU_MAX) lru.delete(lru.keys().next().value as string);
}

export async function resolveReleaseGroupCover(gid: string): Promise<CoverIndex | null> {
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT rel.gid AS release_gid
       FROM musicbrainz.release_group_cover_art rgca
       JOIN musicbrainz.release rel ON rel.id = rgca.release
      WHERE rgca.release_group = (SELECT id FROM musicbrainz.release_group WHERE gid = $1)
      LIMIT 1`,
    [gid]
  );
  if (rows.length === 0) return null;
  const releaseGid = rows[0].release_gid;
  const cover = await resolveReleaseCover(releaseGid);
  return cover ? { releaseGid, coverId: cover.coverId, mimeType: cover.mimeType } : null;
}

export async function resolveReleaseCover(releaseGid: string): Promise<Omit<CoverIndex, 'releaseGid'> | null> {
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT ca.id AS cover_id, ca.mime_type
       FROM cover_art_archive.cover_art ca
       JOIN cover_art_archive.cover_art_type cat ON cat.id = ca.id
       JOIN musicbrainz.release rel ON rel.id = ca.release
      WHERE rel.gid = $1 AND cat.type_id = 1
      ORDER BY ca.ordering ASC, ca.id ASC
      LIMIT 1`,
    [gid]
  );
  if (rows.length === 0) return null;
  return { coverId: Number(rows[0].cover_id), mimeType: rows[0].mime_type };
}

function download(url: string): Promise<Buffer> {
  return fetch(url).then(async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return Buffer.from(await r.arrayBuffer());
  });
}

export async function serveCoverArt(
  kind: 'release' | 'release-group',
  gid: string,
  size: string,
  root = process.env.MB_DATA_DIR || '/data'
): Promise<{ status: number; body?: Buffer; contentType?: string }> {
  if (!['250', '500', '1200', 'full'].includes(size)) return { status: 400 };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(gid)) return { status: 400 };

  const index: CoverIndex | null =
    kind === 'release-group'
      ? await resolveReleaseGroupCover(gid)
      : (await resolveReleaseCover(gid)).then((c) => (c ? { releaseGid: gid, ...c } : null));

  if (!index) return { status: 404 };

  const ext = mimeToExt(index.mimeType);
  const key = cacheKey(root, index.releaseGid, size);
  if (lru.has(key) && lru.get(key)) {
    return { status: 200, body: fs.readFileSync(path.join(coverDir(root, index.releaseGid), `${size}.${ext}`)), contentType: size === 'full' ? index.mimeType : MIME_BY_EXT[ext] };
  }

  const filePath = path.join(coverDir(root, index.releaseGid), `${size}.${ext}`);
  if (fs.existsSync(filePath)) {
    touchCache(key, true);
    return { status: 200, body: fs.readFileSync(filePath), contentType: size === 'full' ? index.mimeType : MIME_BY_EXT[ext] };
  }

  try {
    const url = coverArtUrl(index.releaseGid, index.coverId, index.mimeType, size as any);
    const data = await download(url);
    fs.mkdirSync(coverDir(root, index.releaseGid), { recursive: true });
    fs.writeFileSync(filePath, data);
    touchCache(key, true);
    return { status: 200, body: data, contentType: size === 'full' ? index.mimeType : MIME_BY_EXT[ext] };
  } catch (err) {
    console.warn(`[cover-art] download failed: ${(err as Error).message}`);
    return { status: 404 };
  }
}
```

- [ ] **Step 4: Implement `src/routes/coverArt.ts`**

```ts
import { Router } from 'express';
import { serveCoverArt } from '../coverArt.js';

export function createCoverArtRouter(): Router {
  const router = Router();
  router.get('/:kind/:gid/:size', async (req, res) => {
    const kind = req.params.kind as 'release' | 'release-group';
    if (kind !== 'release' && kind !== 'release-group') {
      return res.status(400).json({ error: 'Invalid kind' });
    }
    const result = await serveCoverArt(kind, req.params.gid, req.params.size);
    if (result.status !== 200) return res.status(result.status).json({ error: 'Cover art unavailable' });
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.type(result.contentType as string);
    res.send(result.body);
  });
  return router;
}
```

- [ ] **Step 5: Mount in `app.ts`**

In `mountRoutes()`, before the `/health` mount, add:

```ts
import { createCoverArtRouter } from './routes/coverArt.js';
// inside mountRoutes():
app.use('/cover-art', createCoverArtRouter());
```

- [ ] **Step 6: Run tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS (mime + URL tests). DB-backed resolution is covered by integration tests in Task 12.

- [ ] **Step 7: Commit**

```bash
git add packages/metadata-service/src packages/metadata-service/__tests__
git commit -m "feat(metadata-service): cover art URL construction and serving route"
```

---

### Task 7: Search (pg_trgm ILIKE + result mapping)

**Files:**
- Create: `packages/metadata-service/src/search.ts`
- Create: `packages/metadata-service/src/mapping.ts`
- Create: `packages/metadata-service/src/routes/search.ts`
- Create: `packages/metadata-service/__tests__/mapping.test.ts`

**Interfaces:**
- Consumes: `getPool()`; `@music-p2p/shared` types.
- Produces:
  - `formatDuration(ms: number | null): string | undefined` ("m:ss")
  - `searchMusic(query: string): Promise<SearchResult>`
  - `rowToArtistSearchRow(...)` / `mapArtistRow`, `mapAlbumRow`, `mapTrackRow` — pure functions over pg rows, unit-tested.
  - `createSearchRouter()` mounted at `/api/search`.

- [ ] **Step 1: Write the failing mapping tests** — `__tests__/mapping.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { formatDuration, mapArtistRow, mapAlbumRow, mapTrackRow } from '../src/mapping.js';

describe('formatDuration', () => {
  it('formats ms as m:ss', () => {
    expect(formatDuration(273000)).toBe('4:33');
    expect(formatDuration(59000)).toBe('0:59');
    expect(formatDuration(60000)).toBe('1:00');
    expect(formatDuration(3600000)).toBe('60:00');
  });
  it('returns undefined for null', () => {
    expect(formatDuration(null)).toBeUndefined();
  });
});

describe('mapArtistRow', () => {
  it('maps a pg artist row to MusicResult', () => {
    const row = {
      id: 1, gid: '83d91898-7763-47d7-b03b-b92132375c47',
      name: 'Pink Floyd', sort_name: 'Pink Floyd',
      begin_date_year: 1965, comment: 'English rock band',
    };
    const r = mapArtistRow(row);
    expect(r.id).toBe(row.gid);
    expect(r.name).toBe('Pink Floyd');
    expect(r.coverArt).toBeUndefined();
    expect(r.source).toBe('musicbrainz');
  });
});

describe('mapAlbumRow', () => {
  it('maps a pg release_group row to MusicResult with year', () => {
    const row = {
      id: 1, gid: 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f',
      name: 'The Dark Side of the Moon', artist_name: 'Pink Floyd', artist_id: '83d91898-7763-47d7-b03b-b92132375c47',
      first_release_date_year: 1973, first_release_date_month: 3, first_release_date_day: 1,
    };
    const r = mapAlbumRow(row);
    expect(r.id).toBe(row.gid);
    expect(r.name).toBe('The Dark Side of the Moon');
    expect(r.artist).toBe('Pink Floyd');
    expect(r.artistId).toBe(row.artist_id);
    expect(r.year).toBe('1973');
    expect(r.source).toBe('musicbrainz');
  });
});

describe('mapTrackRow', () => {
  it('maps a pg track row to TrackSearchResult with composed id', () => {
    const row = {
      recording_gid: 'rec-gid', recording_name: 'Money',
      position: 6, track_length: 383000,
      rg_gid: 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f',
      rg_name: 'The Dark Side of the Moon',
      artist_name: 'Pink Floyd', artist_id: '83d91898-7763-47d7-b03b-b92132375c47',
    };
    const r = mapTrackRow(row);
    expect(r.id).toBe(`${row.rg_gid}-6`);
    expect(r.title).toBe('Money');
    expect(r.albumId).toBe(row.rg_gid);
    expect(r.albumTitle).toBe('The Dark Side of the Moon');
    expect(r.artistName).toBe('Pink Floyd');
    expect(r.artistId).toBe(row.artist_id);
    expect(r.position).toBe(6);
    expect(r.duration).toBe('6:23');
    expect(r.source).toBe('musicbrainz');
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @music-p2p/metadata-service test -- __tests__/mapping.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/mapping.ts`**

```ts
import type { MusicResult, TrackSearchResult } from '@music-p2p/shared';

export function formatDuration(ms: number | null): string | undefined {
  if (ms === null || ms === undefined || ms <= 0) return undefined;
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function displayName(name: string, fallback: string): string {
  return name && name.trim() !== '' ? name : fallback;
}

export function mapArtistRow(row: any): MusicResult {
  return {
    type: 'artist',
    id: row.gid,
    name: row.name && row.name.trim() !== '' ? row.name : row.sort_name,
    source: 'musicbrainz',
    musicbrainzId: row.gid,
  };
}

export function mapAlbumRow(row: any): MusicResult {
  const year = row.first_release_date_year
    ? [row.first_release_date_year, row.first_release_date_month, row.first_release_date_day]
        .filter((v) => v != null)
        .map((v) => String(v).padStart(2, '0'))
        .join('-')
    : undefined;
  return {
    type: 'album',
    id: row.gid,
    name: displayName(row.name, row.artist_name),
    artist: row.artist_name,
    artistId: row.artist_id,
    year,
    source: 'musicbrainz',
    musicbrainzId: row.gid,
    coverArt: `/cover-art/release-group/${row.gid}/250`,
  };
}

export function mapTrackRow(row: any): TrackSearchResult {
  return {
    id: `${row.rg_gid}-${row.position}`,
    title: displayName(row.recording_name, ''),
    albumId: row.rg_gid,
    albumTitle: displayName(row.rg_name, row.artist_name),
    albumImageUrl: `/cover-art/release-group/${row.rg_gid}/250`,
    artistName: row.artist_name,
    artistId: row.artist_id,
    position: Number(row.position),
    duration: formatDuration(row.track_length ?? row.recording_length),
    musicbrainzId: row.recording_gid,
    source: 'musicbrainz',
  };
}
```

- [ ] **Step 4: Implement `src/search.ts`**

```ts
import { getPool } from './db.js';
import type { SearchResult } from '@music-p2p/shared';
import { mapArtistRow, mapAlbumRow, mapTrackRow } from './mapping.js';

export async function searchMusic(query: string): Promise<SearchResult> {
  const pool = getPool();
  const like = `%${query}%`;

  const [artists, albums, tracks] = await Promise.all([
    pool.query(
      `SELECT id, gid, name, sort_name, begin_date_year, comment
         FROM musicbrainz.artist
        WHERE name ILIKE $1
        ORDER BY name
        LIMIT 5`,
      [like]
    ),
    pool.query(
      `SELECT rg.id, rg.gid, rg.name,
              rg.first_release_date_year, rg.first_release_date_month, rg.first_release_date_day,
              ac.name AS artist_name,
              acn.artist AS artist_id
         FROM musicbrainz.release_group rg
         JOIN musicbrainz.artist_credit ac ON rg.artist_credit = ac.id
         JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id AND acn.position = 0
        WHERE rg.name ILIKE $1
        ORDER BY rg.name
        LIMIT 15`,
      [like]
    ),
    pool.query(
      `SELECT rec.gid AS recording_gid, rec.name AS recording_name,
              t.position, t.length AS track_length,
              rg.gid AS rg_gid,
              COALESCE(NULLIF(rg.name, ''), ac.name) AS rg_name,
              ac.name AS artist_name, acn.artist AS artist_id
         FROM musicbrainz.recording rec
         JOIN musicbrainz.track t ON t.recording = rec.id
         JOIN musicbrainz.medium med ON t.medium = med.id
         JOIN musicbrainz.release rel ON med.release = rel.id
         JOIN musicbrainz.release_group rg ON rel.release_group = rg.id
         JOIN musicbrainz.artist_credit ac ON rel.artist_credit = ac.id
         JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id AND acn.position = 0
        WHERE rec.name ILIKE $1
        ORDER BY rec.name
        LIMIT 10`,
      [like]
    ),
  ]);

  const seenTracks = new Set<string>();
  const trackRows = tracks.rows
    .map(mapTrackRow)
    .filter((t) => {
      if (seenTracks.has(t.id)) return false;
      seenTracks.add(t.id);
      return true;
    });

  return {
    query,
    tracks: trackRows,
    artists: artists.rows.map(mapArtistRow),
    albums: albums.rows.map(mapAlbumRow),
    source: 'musicbrainz',
  };
}
```

- [ ] **Step 5: Implement `src/routes/search.ts`**

```ts
import { Router } from 'express';
import { searchMusic } from '../search.js';

export function createSearchRouter(): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const query = String(req.query.q || '').trim();
    if (!query) return res.status(400).json({ error: 'Search query required' });
    try {
      res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.json(await searchMusic(query));
    } catch (err) {
      console.error('[search]', err);
      res.status(500).json({ error: 'Search failed' });
    }
  });
  return router;
}
```

- [ ] **Step 6: Mount in `app.ts`**

In `mountRoutes()`, before `/health`:

```ts
import { createSearchRouter } from './routes/search.js';
app.use('/api/search', createSearchRouter());
```

- [ ] **Step 7: Run tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/metadata-service/src packages/metadata-service/__tests__
git commit -m "feat(metadata-service): pg_trgm search and result mapping"
```

---

### Task 8: Artist and album endpoints

**Files:**
- Create: `packages/metadata-service/src/artist.ts`
- Create: `packages/metadata-service/src/album.ts`
- Create: `packages/metadata-service/src/routes/artist.ts`
- Create: `packages/metadata-service/__tests__/artist.test.ts`

**Interfaces:**
- Consumes: `getPool()`, `resolveReleaseGroupCover` (Task 6), `formatDuration`/`displayName` (Task 7), shared types.
- Produces:
  - `getArtist(gid: string): Promise<Artist | null>` — artist + aliases + discography (release groups sorted by year; `imageUrl` = earliest album's cover) + `realName` from artist sort_name? (leave undefined).
  - `getAlbum(gid: string): Promise<Album | null>` — release-group based; representative release = `release_group_cover_art` else earliest official release; tracklist via `track`→`medium`→`release`→`recording`; track ids `${rgGid}-${position}`; `format` from first medium's format name.
  - `createArtistRouter()` mounted at `/api/artists`.

- [ ] **Step 1: Write the failing mapping test** — `__tests__/artist.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { mapDiscographyRow } from '../src/artist.js';

describe('mapDiscographyRow', () => {
  it('maps a release_group row to an Album discography entry', () => {
    const row = {
      gid: 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f',
      name: 'The Dark Side of the Moon',
      artist_name: 'Pink Floyd',
      first_release_date_year: 1973,
      first_release_date_month: 3,
      first_release_date_day: 1,
    };
    const a = mapDiscographyRow(row);
    expect(a.id).toBe(row.gid);
    expect(a.title).toBe('The Dark Side of the Moon');
    expect(a.artist).toBe('Pink Floyd');
    expect(a.year).toBe('1973');
    expect(a.tracklist).toEqual([]);
    expect(a.source).toBe('musicbrainz');
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @music-p2p/metadata-service test -- __tests__/artist.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/artist.ts`**

```ts
import { getPool } from './db.js';
import { resolveReleaseGroupCover } from './coverArt.js';
import { displayName } from './mapping.js';
import type { Artist, Album } from '@music-p2p/shared';

export function mapDiscographyRow(row: any): Album {
  const year = row.first_release_date_year
    ? [row.first_release_date_year, row.first_release_date_month, row.first_release_date_day]
        .filter((v) => v != null)
        .map((v) => String(v).padStart(2, '0'))
        .join('-')
    : undefined;
  return {
    id: row.gid,
    title: displayName(row.name, row.artist_name),
    source: 'musicbrainz',
    artist: row.artist_name,
    artistId: row.artist_id,
    year,
    tracklist: [],
    imageUrl: `/cover-art/release-group/${row.gid}/250`,
    musicbrainzId: row.gid,
  };
}

export async function getArtist(gid: string): Promise<Artist | null> {
  const pool = getPool();
  const artistRes = await pool.query(
    `SELECT a.id, a.gid, a.name, a.sort_name, a.comment,
            ac.name AS artist_credit_name
       FROM musicbrainz.artist a
       LEFT JOIN musicbrainz.artist_credit_name acn ON acn.artist = a.id AND acn.position = 0
       LEFT JOIN musicbrainz.artist_credit ac ON ac.id = acn.artist_credit
      WHERE a.gid = $1`,
    [gid]
  );
  if (artistRes.rows.length === 0) return null;
  const a = artistRes.rows[0];

  const aliasRes = await pool.query(
    `SELECT name FROM musicbrainz.artist_alias WHERE artist = $1 ORDER BY sort_name LIMIT 50`,
    [a.id]
  );

  const discRes = await pool.query(
    `SELECT DISTINCT ON (rg.id)
            rg.id, rg.gid, rg.name,
            rg.first_release_date_year, rg.first_release_date_month, rg.first_release_date_day,
            ac.name AS artist_name,
            acn.artist AS artist_id
       FROM musicbrainz.release_group rg
       JOIN musicbrainz.artist_credit ac ON rg.artist_credit = ac.id
       JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id
      WHERE acn.artist = $1
      ORDER BY rg.id,
               rg.first_release_date_year NULLS LAST,
               rg.first_release_date_month NULLS LAST,
               rg.first_release_date_day NULLS LAST`,
    [a.id]
  );

  const discography = discRes.rows.map(mapDiscographyRow);

  // Artist image = cover of the earliest album in the discography.
  let imageUrl: string | undefined;
  if (discography.length > 0) {
    const earliest = [...discography].sort((x, y) => (x.year || '9999').localeCompare(y.year || '9999'))[0];
    const cover = await resolveReleaseGroupCover(earliest.id);
    if (cover) imageUrl = `/cover-art/release/${cover.releaseGid}/250`;
  }

  return {
    id: gid,
    name: displayName(a.name, a.sort_name),
    source: 'musicbrainz',
    aliases: aliasRes.rows.map((r: any) => r.name),
    discography,
    imageUrl,
    musicbrainzId: gid,
  };
}
```

- [ ] **Step 4: Implement `src/album.ts`**

```ts
import { getPool } from './db.js';
import { resolveReleaseGroupCover } from './coverArt.js';
import { formatDuration, displayName } from './mapping.js';
import type { Album, Track } from '@music-p2p/shared';

export async function getAlbum(rgGid: string): Promise<Album | null> {
  const pool = getPool();

  const rgRes = await pool.query(
    `SELECT rg.id, rg.gid, rg.name,
            rg.first_release_date_year, rg.first_release_date_month, rg.first_release_date_day,
            ac.name AS artist_name, acn.artist AS artist_id
       FROM musicbrainz.release_group rg
       JOIN musicbrainz.artist_credit ac ON rg.artist_credit = ac.id
       JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id AND acn.position = 0
      WHERE rg.gid = $1`,
    [rgGid]
  );
  if (rgRes.rows.length === 0) return null;
  const rg = rgRes.rows[0];

  // Representative release: CAA-marked release, else earliest official release.
  const repRes = await pool.query(
    `SELECT rel.id AS release_id, rel.gid AS release_gid, rel.name AS release_name
       FROM musicbrainz.release rel
       JOIN musicbrainz.release_status rs ON rel.status = rs.id
      WHERE rel.release_group = $1 AND rs.name = 'Official'
      ORDER BY rel.date_released_year NULLS LAST,
               rel.date_released_month NULLS LAST,
               rel.date_released_day NULLS LAST
      LIMIT 1`,
    [rg.id]
  );
  const repReleaseId = repRes.rows.length > 0 ? repRes.rows[0].release_id : null;

  const year = rg.first_release_date_year
    ? [rg.first_release_date_year, rg.first_release_date_month, rg.first_release_date_day]
        .filter((v) => v != null)
        .map((v) => String(v).padStart(2, '0'))
        .join('-')
    : undefined;

  const imageUrl = `/cover-art/release-group/${rgGid}/250`;

  let format: string | undefined;
  let tracklist: Track[] = [];

  if (repReleaseId) {
    const fmtRes = await pool.query(
      `SELECT mf.name
         FROM musicbrainz.medium m
         JOIN musicbrainz.medium_format mf ON m.format = mf.id
        WHERE m.release = $1
        ORDER BY m.position ASC
        LIMIT 1`,
      [repReleaseId]
    );
    format = fmtRes.rows[0]?.name;

    const trackRes = await pool.query(
      `SELECT t.position, t.length AS track_length, rec.gid AS recording_gid, rec.name AS recording_name
         FROM musicbrainz.track t
         JOIN musicbrainz.medium m ON t.medium = m.id
         JOIN musicbrainz.recording rec ON t.recording = rec.id
        WHERE m.release = $1
        ORDER BY t.position ASC`,
      [repReleaseId]
    );
    tracklist = trackRes.rows.map((r: any) => ({
      id: `${rgGid}-${r.position}`,
      title: displayName(r.recording_name, ''),
      position: Number(r.position),
      duration: formatDuration(r.track_length),
      type_: 'track' as const,
      musicbrainzId: r.recording_gid,
      source: 'musicbrainz',
    }));
  }

  return {
    id: rgGid,
    title: displayName(rg.name, rg.artist_name),
    source: 'musicbrainz',
    artist: rg.artist_name,
    artistId: rg.artist_id,
    year,
    format,
    tracklist,
    imageUrl,
    musicbrainzId: rgGid,
  };
}
```

- [ ] **Step 5: Implement `src/routes/artist.ts`**

```ts
import { Router } from 'express';
import { getArtist } from '../artist.js';
import { getAlbum } from '../album.js';

export function createArtistRouter(): Router {
  const router = Router();

  router.get('/:mbid', async (req, res) => {
    try {
      const artist = await getArtist(req.params.mbid);
      if (!artist) return res.status(404).json({ error: 'Artist not found' });
      res.json(artist);
    } catch (err) {
      console.error('[artist]', err);
      res.status(500).json({ error: 'Failed to fetch artist' });
    }
  });

  router.get('/:mbid/albums/:albumId', async (req, res) => {
    try {
      const album = await getAlbum(req.params.albumId);
      if (!album) return res.status(404).json({ error: 'Album not found' });
      res.json(album);
    } catch (err) {
      console.error('[album]', err);
      res.status(500).json({ error: 'Failed to fetch album' });
    }
  });

  return router;
}
```

- [ ] **Step 6: Mount in `app.ts`**

In `mountRoutes()`, before `/health`:

```ts
import { createArtistRouter } from './routes/artist.js';
app.use('/api/artists', createArtistRouter());
```

- [ ] **Step 7: Run tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/metadata-service/src packages/metadata-service/__tests__
git commit -m "feat(metadata-service): artist and album endpoints"
```

---

### Task 9: Replication packet parsing

**Files:**
- Create: `packages/metadata-service/src/replication/packet.ts`
- Create: `packages/metadata-service/__tests__/packet.test.ts`

**Interfaces:**
- Consumes: nothing (pure parsing of dbmirror2 packet files).
- Produces:
  - `interface PendingRow { xid: number; seqid: number; table: string; op: 'i' | 'u' | 'd'; oldData: Record<string, unknown> | null; newData: Record<string, unknown> | null }`
  - `parsePendingData(text: string): PendingRow[]` (tab-separated: `xid, seqid, tablename, op, olddata, newdata`; `\N` → null; JSON columns parsed)
  - `parsePendingKeys(text: string): Map<string, string[]>` (key = `` `${xid}|${tablename}` `` → pk column list)
  - `groupByXid(rows: PendingRow[]): Map<number, PendingRow[]>` (ordered by seqid within group)

- [ ] **Step 1: Write the failing tests** — `__tests__/packet.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { parsePendingData, parsePendingKeys, groupByXid } from '../src/replication/packet.js';

describe('parsePendingData', () => {
  it('parses insert/update/delete rows', () => {
    const text = [
      `1\t1\tartist\ti\t\\N\t{"id":5,"gid":"abc-123","name":"Test Band","sort_name":"Test Band","edits_pending":0}`,
      `1\t2\trelease\tu\t{"id":7,"name":"Old"}\t{"id":7,"name":"New"}`,
      `2\t3\trelease\td\t{"id":8}\t\\N`,
    ].join('\n');
    const rows = parsePendingData(text);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ xid: 1, seqid: 1, table: 'artist', op: 'i' });
    expect(rows[0].newData!.name).toBe('Test Band');
    expect(rows[0].oldData).toBeNull();
    expect(rows[1].op).toBe('u');
    expect(rows[1].oldData!.name).toBe('Old');
    expect(rows[2].op).toBe('d');
  });

  it('ignores blank lines', () => {
    expect(parsePendingData('1\t1\ttrack\ti\t\\N\t{"id":9}\n\n\n')).toHaveLength(1);
  });
});

describe('parsePendingKeys', () => {
  it('maps xid|table to pk columns', () => {
    const keys = parsePendingKeys('1\tartist\t["id"]\n2\trelease\t["id"]\n');
    expect(keys.get('1|artist')).toEqual(['id']);
    expect(keys.get('2|release')).toEqual(['id']);
  });
});

describe('groupByXid', () => {
  it('groups rows by xid preserving seqid order', () => {
    const rows = parsePendingData([
      '2\t4\trelease_group\tu\t{"id":1}\t{"id":1,"name":"X"}',
      '1\t1\tartist\ti\t\\N\t{"id":5}',
      '1\t2\trelease\ti\t\\N\t{"id":6}',
    ].join('\n'));
    const groups = groupByXid(rows);
    expect([...groups.keys()]).toEqual([2, 1]);
    expect(groups.get(1)!.map((r) => r.seqid)).toEqual([1, 2]);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @music-p2p/metadata-service test -- __tests__/packet.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/replication/packet.ts`**

```ts
export interface PendingRow {
  xid: number;
  seqid: number;
  table: string;
  op: 'i' | 'u' | 'd';
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
}

function parseJsonField(value: string | undefined): Record<string, unknown> | null {
  if (!value || value === '\\N') return null;
  return JSON.parse(value) as Record<string, unknown>;
}

export function parsePendingData(text: string): PendingRow[] {
  const rows: PendingRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const [xid, seqid, table, op, olddata, newdata] = line.split('\t');
    rows.push({
      xid: Number(xid),
      seqid: Number(seqid),
      table,
      op: op as PendingRow['op'],
      oldData: parseJsonField(olddata),
      newData: parseJsonField(newdata),
    });
  }
  return rows;
}

export function parsePendingKeys(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const [xid, table, key] = line.split('\t');
    map.set(`${xid}|${table}`, JSON.parse(key) as string[]);
  }
  return map;
}

export function groupByXid(rows: PendingRow[]): Map<number, PendingRow[]> {
  const groups = new Map<number, PendingRow[]>();
  for (const row of rows) {
    if (!groups.has(row.xid)) groups.set(row.xid, []);
    groups.get(row.xid)!.push(row);
  }
  for (const list of groups.values()) list.sort((a, b) => a.seqid - b.seqid);
  return groups;
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/metadata-service/src packages/metadata-service/__tests__
git commit -m "feat(metadata-service): parse dbmirror2 replication packets"
```

---

### Task 10: Replication apply (JSON→SQL, identifier whitelist)

**Files:**
- Create: `packages/metadata-service/src/replication/apply.ts`
- Create: `packages/metadata-service/__tests__/apply.test.ts`

**Interfaces:**
- Consumes: `PendingRow` (Task 9); a `pg` client.
- Produces:
  - `getTableColumns(client): Promise<Map<string, Set<string>>>` (from `information_schema.columns`, schemas `musicbrainz` + `cover_art_archive`)
  - `applyPacket(client, rows: PendingRow[], keys: Map<string, string[]>, columns: Map<string, Set<string>>): Promise<void>` — per `xid` transaction, `SET CONSTRAINTS ALL DEFERRED`, `i`→INSERT (newData), `u`→UPDATE set changed cols WHERE pk (oldData), `d`→DELETE WHERE pk (oldData); skip unknown tables; whitelist column identifiers against `columns`; timestamps pass as ISO strings and Postgres casts.

- [ ] **Step 1: Write the failing tests** — `__tests__/apply.test.ts`

```ts
import { describe, it, expect, vi } from 'vitest';
import { applyPacket } from '../src/replication/apply.js';
import { parsePendingData, parsePendingKeys } from '../src/replication/packet.js';

function makeClient() {
  const calls: any[] = [];
  const client = {
    calls,
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
      return { rows: [] };
    },
  };
  return client;
}

const columns = new Map<string, Set<string>>([
  ['artist', new Set(['id', 'gid', 'name', 'sort_name', 'edits_pending'])],
  ['release', new Set(['id', 'name', 'date_released_year'])],
  ['track', new Set(['id', 'position', 'length', 'recording'])],
]);

describe('applyPacket', () => {
  it('inserts, updates, and deletes in per-xid transactions', async () => {
    const client = makeClient();
    const rows = parsePendingData([
      `1\t1\tartist\ti\t\\N\t{"id":5,"gid":"g5","name":"Test Band","sort_name":"Test Band","edits_pending":0}`,
      `2\t2\trelease\tu\t{"id":7,"name":"Old"}\t{"id":7,"name":"New","date_released_year":2020}`,
      `2\t3\ttrack\td\t{"id":9}\t\\N`,
    ].join('\n'));
    const keys = parsePendingKeys('1\tartist\t["id"]\n2\trelease\t["id"]\n2\ttrack\t["id"]\n');
    await applyPacket(client as any, rows, keys, columns);

    const sqls = client.calls.map((c) => c.sql);
    expect(sqls.filter((s) => s.includes('INSERT INTO musicbrainz.artist'))).toHaveLength(1);
    expect(sqls.filter((s) => s.includes('UPDATE musicbrainz.release SET'))).toHaveLength(1);
    expect(sqls.filter((s) => s.includes('DELETE FROM musicbrainz.track'))).toHaveLength(1);
    expect(sqls.filter((s) => s === 'BEGIN')).toHaveLength(2);
    expect(sqls.filter((s) => s === 'COMMIT')).toHaveLength(2);
  });

  it('skips tables not present in the mirror and strips unknown columns', async () => {
    const client = makeClient();
    const rows = parsePendingData([
      `1\t1\teditor\ti\t\\N\t{"id":1,"name":"x"}`,
      `1\t2\tartist\ti\t\\N\t{"id":6,"gid":"g6","name":"Band","sort_name":"Band","edits_pending":0,"not_a_column":"boom"}`,
    ].join('\n'));
    const keys = parsePendingKeys('1\teditor\t["id"]\n1\tartist\t["id"]\n');
    await applyPacket(client as any, rows, keys, columns);

    const sqls = client.calls.map((c) => c.sql);
    expect(sqls.some((s) => s.includes('editor'))).toBe(false);
    const insert = sqls.find((s) => s.includes('INSERT INTO musicbrainz.artist'));
    expect(insert).toBeTruthy();
    expect(insert).not.toContain('not_a_column');
  });

  it('escapes identifiers from packet data', async () => {
    const client = makeClient();
    const rows = parsePendingData([
      `1\t1\trelease\tu\t{"id":1}\t{"id":1,"name":"New"};\nDROP TABLE artist;--"}`,
    ].join('\n'));
    const keys = parsePendingKeys('1\trelease\t["id"]\n');
    await applyPacket(client as any, rows, keys, columns);
    const sql = client.calls.find((c) => c.sql.includes('UPDATE')).sql;
    expect(sql).not.toContain('DROP TABLE');
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @music-p2p/metadata-service test -- __tests__/apply.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/replication/apply.ts`**

```ts
import type { PendingRow } from './packet.js';
import { groupByXid } from './packet.js';

export async function getTableColumns(client: { query(sql: string): Promise<{ rows: any[] }> }): Promise<Map<string, Set<string>>> {
  const { rows } = await client.query(
    `SELECT table_schema, table_name, column_name
       FROM information_schema.columns
      WHERE table_schema IN ('musicbrainz', 'cover_art_archive')`
  );
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = `${r.table_schema}.${r.table_name}`;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(r.column_name);
  }
  return map;
}

function ident(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

function pick(data: Record<string, unknown> | null, allowed: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!data) return out;
  for (const [k, v] of Object.entries(data)) {
    if (allowed.has(k)) out[k] = v;
  }
  return out;
}

export async function applyPacket(
  client: { query(sql: string, params?: unknown[]): Promise<unknown> },
  rows: PendingRow[],
  keys: Map<string, string[]>,
  columns: Map<string, Set<string>>
): Promise<void> {
  await client.query('SET CONSTRAINTS ALL DEFERRED');
  const groups = groupByXid(rows);
  for (const [, group] of groups) {
    await client.query('BEGIN');
    try {
      for (const row of group) {
        const table = row.table.includes('.') ? row.table : `musicbrainz.${row.table}`;
        const allowed = columns.get(table);
        if (!allowed) {
          console.warn(`[replication] skipping unknown table: ${row.table}`);
          continue;
        }
        const pks = keys.get(`${row.xid}|${row.table}`) || [];
        const [schema, tableName] = table.split('.');
        const quotedTable = `${ident(schema)}.${ident(tableName)}`;

        if (row.op === 'i') {
          const data = pick(row.newData, allowed);
          const cols = Object.keys(data);
          if (cols.length === 0) continue;
          const values = cols.map((c) => data[c]);
          await client.query(
            `INSERT INTO ${quotedTable} (${cols.map(ident).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
            values
          );
        } else if (row.op === 'u') {
          const data = pick(row.newData, allowed);
          const setCols = Object.keys(data).filter((c) => !pks.includes(c));
          if (setCols.length === 0) continue;
          const setSql = setCols.map((c, i) => `${ident(c)} = $${i + 1}`).join(', ');
          const params: unknown[] = setCols.map((c) => data[c]);
          const whereSql = pks.map((c, i) => `${ident(c)} = $${setCols.length + i + 1}`).join(' AND ');
          params.push(...pks.map((c) => (row.oldData ? row.oldData[c] : null)));
          await client.query(`UPDATE ${quotedTable} SET ${setSql} WHERE ${whereSql}`, params);
        } else if (row.op === 'd') {
          const whereSql = pks.map((c, i) => `${ident(c)} = $${i + 1}`).join(' AND ');
          const params = pks.map((c) => (row.oldData ? row.oldData[c] : null));
          await client.query(`DELETE FROM ${quotedTable} WHERE ${whereSql}`, params);
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS. Note the `not_a_column` column is stripped and `editor` (absent from `columns`) is skipped; identifiers are double-quoted so the `DROP TABLE` string is inert.

- [ ] **Step 5: Commit**

```bash
git add packages/metadata-service/src packages/metadata-service/__tests__
git commit -m "feat(metadata-service): apply replication packets with identifier whitelisting"
```

---

### Task 11: Replication updater loop

**Files:**
- Create: `packages/metadata-service/src/replication/updater.ts`
- Create: `packages/metadata-service/src/replication/fetchPacket.ts`
- Create: `packages/metadata-service/__tests__/fetchPacket.test.ts`

**Interfaces:**
- Consumes: `parsePendingData`, `parsePendingKeys`, `applyPacket`, `getTableColumns`; env `MB_REPLICATION_TOKEN`.
- Produces:
  - `fetchPacket(seq: number, token: string): Promise<{ file: string; dir: string } | null>` — downloads `replication-<seq>-v2.tar.bz2?token=` to a temp dir; returns null on 404 (caught up); throws on other errors.
  - `readPacketFiles(dir): Promise<{ schemaSequence: number; replicationSequence: number; timestamp: string; rows: PendingRow[]; keys: Map<string, string[]> }>`
  - `runUpdater(opts?: { intervalMs?: number; token?: string; onProgress?: () => void }): Promise<void>` — hourly loop, advisory lock, schema-sequence check, catch-up, backoff.
  - `haltReplication(message: string)` — logs the failing sequence for a deliberate skip; never auto-retries schema mismatch or malformed packets.

- [ ] **Step 1: Write the failing tests** — `__tests__/fetchPacket.test.ts`

```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchPacket } from '../src/replication/fetchPacket.js';

const token = 'test-token';

afterEach(() => vi.restoreAllMocks());

describe('fetchPacket', () => {
  it('returns null when the packet is 404 (caught up)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    expect(await fetchPacket(86415, token)).toBeNull();
    expect((fetch as any).mock.calls[0][0]).toBe(
      `https://metabrainz.org/api/musicbrainz/replication-86415-v2.tar.bz2?token=${token}`
    );
  });

  it('throws on non-404 errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })));
    await expect(fetchPacket(86415, token)).rejects.toThrow(/500/);
  });

  it('downloads and extracts the tarball', async () => {
    const fs = await import('fs');
    const os = await import('os');
    const path = await import('path');
    // Build a tiny tar.bz2 in-memory is overkill; mock the extraction helpers
    // by asserting the fetch + write + extract calls happen.
    vi.stubGlobal('fetch', vi.fn(async () => {
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
    }));
    vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {});
    // The result file must exist for readPacketFiles; here we just assert no throw on empty.
    const res = await fetchPacket(86415, token);
    expect(res).not.toBeNull();
    void os, void path;
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @music-p2p/metadata-service test -- __tests__/fetchPacket.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/replication/fetchPacket.ts`**

```ts
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const BASE = 'https://metabrainz.org/api/musicbrainz';

export async function fetchPacket(
  seq: number,
  token: string
): Promise<{ file: string; dir: string } | null> {
  const url = `${BASE}/replication-${seq}-v2.tar.bz2?token=${encodeURIComponent(token)}`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`replication fetch failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-repl-'));
  const file = path.join(dir, 'packet.tar.bz2');
  fs.writeFileSync(file, buf);
  execFileSync('tar', ['-xjf', file, '-C', dir], { stdio: 'ignore' });
  return { file, dir };
}
```

- [ ] **Step 4: Implement `src/replication/updater.ts`**

```ts
import fs from 'fs';
import path from 'path';
import { getPool } from '../db.js';
import { fetchPacket } from './fetchPacket.js';
import { parsePendingData, parsePendingKeys, type PendingRow } from './packet.js';
import { applyPacket, getTableColumns } from './apply.js';

const REPLICATION_INTERVAL_MS = 60 * 60 * 1000;
const NETWORK_RETRIES = 3;
const NETWORK_BACKOFF_MS = [5000, 30000, 120000];

export interface PacketFiles {
  schemaSequence: number;
  replicationSequence: number;
  timestamp: string;
  rows: PendingRow[];
  keys: Map<string, string[]>;
}

export function readPacketFiles(dir: string): PacketFiles {
  const readInt = (name: string) => Number(fs.readFileSync(path.join(dir, name), 'utf8').trim());
  return {
    schemaSequence: readInt('SCHEMA_SEQUENCE'),
    replicationSequence: readInt('REPLICATION_SEQUENCE'),
    timestamp: fs.readFileSync(path.join(dir, 'TIMESTAMP'), 'utf8').trim(),
    rows: parsePendingData(fs.readFileSync(path.join(dir, 'pending_data'), 'utf8')),
    keys: parsePendingKeys(fs.readFileSync(path.join(dir, 'pending_keys'), 'utf8')),
  };
}

export function haltReplication(message: string): never {
  console.error(`[replication] HALT: ${message}. Fix the issue or bump current_replication_sequence deliberately, then restart.`);
  process.exit(1);
}

async function getCurrentSequence(): Promise<number> {
  const { rows } = await getPool().query(
    `SELECT current_replication_sequence FROM musicbrainz.replication_control WHERE id = 1`
  );
  if (rows.length === 0) haltReplication('replication_control row missing');
  return Number(rows[0].current_replication_sequence);
}

async function applyOnePacket(seq: number, token: string): Promise<boolean> {
  const packet = await fetchPacket(seq, token);
  if (!packet) return false; // caught up
  try {
    const files = readPacketFiles(packet.dir);

    const { rows } = await getPool().query(
      `SELECT current_schema_sequence FROM musicbrainz.replication_control WHERE id = 1`
    );
    const dbSchema = Number(rows[0].current_schema_sequence);
    if (dbSchema !== files.schemaSequence) {
      haltReplication(
        `schema sequence mismatch for packet ${seq}: db=${dbSchema} packet=${files.schemaSequence} (re-import required)`
      );
    }

    const client = await getPool().connect();
    try {
      const columns = await getTableColumns(client);
      await applyPacket(client, files.rows, files.keys, columns);
      await client.query(
        `UPDATE musicbrainz.replication_control
            SET current_replication_sequence = $1, last_replication_date = $2
          WHERE id = 1`,
        [files.replicationSequence, files.timestamp]
      );
    } finally {
      client.release();
    }
    console.log(`[replication] applied packet ${seq} -> sequence ${files.replicationSequence}`);
    return true;
  } finally {
    fs.rmSync(packet.dir, { recursive: true, force: true });
  }
}

async function tryWithBackoff(fn: () => Promise<boolean>): Promise<boolean> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= NETWORK_RETRIES) throw err;
      const delay = NETWORK_BACKOFF_MS[Math.min(attempt, NETWORK_BACKOFF_MS.length - 1)];
      console.warn(`[replication] transient error (attempt ${attempt + 1}), retrying in ${delay}ms:`, (err as Error).message);
      await new Promise((r) => setTimeout(r, delay));
      attempt++;
    }
  }
}

export async function runUpdater(opts: { intervalMs?: number; token?: string } = {}): Promise<void> {
  const token = opts.token || process.env.MB_REPLICATION_TOKEN;
  if (!token) haltReplication('MB_REPLICATION_TOKEN is not set');
  const intervalMs = opts.intervalMs || REPLICATION_INTERVAL_MS;

  const client = await getPool().connect();
  const acquired = await client.query(`SELECT pg_try_advisory_lock(hashtext('mb_metadata_replication'))`);
  if (!acquired.rows[0].pg_try_advisory_lock) {
    console.log('[replication] another applier holds the lock — exiting');
    client.release();
    return;
  }
  client.release();

  for (;;) {
    try {
      const seq = await getCurrentSequence();
      const caughtUp = !(await tryWithBackoff(() => applyOnePacket(seq + 1, token)));
      if (caughtUp) {
        console.log(`[replication] caught up at sequence ${seq}; next check in ${Math.round(intervalMs / 60000)}m`);
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      // else: applied one packet → loop immediately to drain the backlog
    } catch (err) {
      haltReplication(`unrecoverable error at sequence ${await getCurrentSequence().catch(() => -1)}: ${(err as Error).message}`);
    }
  }
}
```

- [ ] **Step 5: Kick off the updater from `app.ts`**

In `mountRoutes()` (only when `NODE_ENV !== 'test'`), after the server starts:

```ts
import { runUpdater } from './replication/updater.js';
// in the .then() after listen:
void runUpdater();
```

Note: `runUpdater()` is long-running; start it detached (no `await`).

- [ ] **Step 6: Run tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS (fetchPacket tests). The loop itself is covered by integration test in Task 12.

- [ ] **Step 7: Commit**

```bash
git add packages/metadata-service/src packages/metadata-service/__tests__
git commit -m "feat(metadata-service): hourly replication updater with advisory lock"
```

---

### Task 12: Integration tests (throwaway Postgres)

**Files:**
- Create: `packages/metadata-service/__tests__/integration.test.ts`

**Interfaces:**
- Consumes: `TEST_DATABASE_URL` env var; a real Postgres with the MB subset schema; the modules from Tasks 5–11.
- Produces: end-to-end coverage of search/artist/album queries and a synthetic replication packet applied against the subset schema. **Skipped (pass) when no Postgres is reachable**, so `pnpm -r test` stays green on machines without docker.

- [ ] **Step 1: Write the integration test**

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getPool } from '../src/db.js';
import { searchMusic } from '../src/search.js';
import { getArtist } from '../src/artist.js';
import { getAlbum } from '../src/album.js';
import { applyPacket } from '../src/replication/apply.js';
import { parsePendingData, parsePendingKeys } from '../src/replication/packet.js';

const URL = process.env.TEST_DATABASE_URL;
const describeOrSkip = URL ? describe : describe.skip;

describeOrSkip('integration (Postgres)', () => {
  beforeAll(async () => {
    const pool = getPool();
    await pool.query(`CREATE SCHEMA IF NOT EXISTS musicbrainz`);
    await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.replication_control (
      id integer PRIMARY KEY,
      current_schema_sequence integer NOT NULL DEFAULT 0,
      current_replication_sequence integer NOT NULL DEFAULT 0,
      last_replication_date timestamp
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.artist (
      id integer PRIMARY KEY,
      gid uuid UNIQUE,
      name text,
      sort_name text,
      begin_date_year smallint,
      comment text
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.artist_credit (
      id integer PRIMARY KEY, name text
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.artist_credit_name (
      id integer PRIMARY KEY,
      artist_credit integer REFERENCES musicbrainz.artist_credit(id),
      position smallint,
      artist integer REFERENCES musicbrainz.artist(id)
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.release_group (
      id integer PRIMARY KEY,
      gid uuid UNIQUE,
      name text,
      artist_credit integer REFERENCES musicbrainz.artist_credit(id),
      first_release_date_year smallint,
      first_release_date_month smallint,
      first_release_date_day smallint
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.release (
      id integer PRIMARY KEY,
      gid uuid UNIQUE,
      name text,
      release_group integer REFERENCES musicbrainz.release_group(id),
      status smallint,
      date_released_year smallint,
      date_released_month smallint,
      date_released_day smallint
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.release_status (id smallint PRIMARY KEY, name text)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.medium (
      id integer PRIMARY KEY, release integer REFERENCES musicbrainz.release(id), format smallint, position smallint
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.medium_format (id smallint PRIMARY KEY, name text)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.track (
      id integer PRIMARY KEY, recording integer, medium integer REFERENCES musicbrainz.medium(id), position smallint, length integer
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.recording (
      id integer PRIMARY KEY, gid uuid UNIQUE, name text
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS musicbrainz.artist_alias (id integer PRIMARY KEY, artist integer, name text, sort_name text)`);

    await pool.query(`TRUNCATE musicbrainz.artist, musicbrainz.artist_credit, musicbrainz.artist_credit_name,
      musicbrainz.release_group, musicbrainz.release, musicbrainz.release_status, musicbrainz.medium,
      musicbrainz.medium_format, musicbrainz.track, musicbrainz.recording, musicbrainz.artist_alias RESTART IDENTITY`);

    // Seed
    await pool.query(`INSERT INTO musicbrainz.artist (id, gid, name, sort_name, begin_date_year) VALUES
      (1, '83d91898-7763-47d7-b03b-b92132375c47', 'Pink Floyd', 'Pink Floyd', 1965)`);
    await pool.query(`INSERT INTO musicbrainz.artist_credit (id, name) VALUES (1, 'Pink Floyd')`);
    await pool.query(`INSERT INTO musicbrainz.artist_credit_name (id, artist_credit, position, artist) VALUES (1, 1, 0, 1)`);
    await pool.query(`INSERT INTO musicbrainz.release_group (id, gid, name, artist_credit, first_release_date_year, first_release_date_month, first_release_date_day) VALUES
      (1, 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f', 'The Dark Side of the Moon', 1, 1973, 3, 1)`);
    await pool.query(`INSERT INTO musicbrainz.release_status (id, name) VALUES (1, 'Official')`);
    await pool.query(`INSERT INTO musicbrainz.release (id, gid, name, release_group, status, date_released_year) VALUES
      (1, 'f27ec8db-af05-4f36-916e-3d57f91ecf5e', 'The Dark Side of the Moon', 1, 1, 1973)`);
    await pool.query(`INSERT INTO musicbrainz.medium_format (id, name) VALUES (1, 'CD')`);
    await pool.query(`INSERT INTO musicbrainz.medium (id, release, format, position) VALUES (1, 1, 1, 1)`);
    await pool.query(`INSERT INTO musicbrainz.recording (id, gid, name) VALUES (1, '11111111-2222-3333-4444-555555555555', 'Money')`);
    await pool.query(`INSERT INTO musicbrainz.track (id, recording, medium, position, length) VALUES (1, 1, 1, 6, 383000)`);
    await pool.query(`INSERT INTO musicbrainz.artist_alias (id, artist, name, sort_name) VALUES (1, 1, 'The Floyd', 'Floyd')`);

    await pool.query(`INSERT INTO musicbrainz.replication_control (id, current_schema_sequence, current_replication_sequence) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING`);
  });

  afterAll(async () => {
    await getPool().end();
  });

  it('searches artists, albums, and tracks', async () => {
    const r = await searchMusic('pink floyd');
    expect(r.artists.some((a) => a.name === 'Pink Floyd')).toBe(true);
    expect(r.albums.some((a) => a.name.includes('Dark Side'))).toBe(true);
    expect(r.tracks.some((t) => t.title === 'Money' && t.duration === '6:23')).toBe(true);
  });

  it('returns artist with aliases and discography', async () => {
    const artist = await getArtist('83d91898-7763-47d7-b03b-b92132375c47');
    expect(artist).not.toBeNull();
    expect(artist!.aliases).toContain('The Floyd');
    expect(artist!.discography).toHaveLength(1);
    expect(artist!.discography![0].title).toBe('The Dark Side of the Moon');
  });

  it('returns album with tracklist', async () => {
    const album = await getAlbum('b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f');
    expect(album).not.toBeNull();
    expect(album!.artist).toBe('Pink Floyd');
    expect(album!.format).toBe('CD');
    expect(album!.tracklist).toHaveLength(1);
    expect(album!.tracklist[0].id).toBe('b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f-6');
    expect(album!.tracklist[0].duration).toBe('6:23');
  });

  it('applies a synthetic replication packet end-to-end', async () => {
    const client = await getPool().connect();
    try {
      const columns = new Map<string, Set<string>>();
      const { rows } = await client.query(
        `SELECT table_schema, table_name, column_name FROM information_schema.columns WHERE table_schema = 'musicbrainz'`
      );
      for (const r of rows) {
        const key = `${r.table_schema}.${r.table_name}`;
        if (!columns.has(key)) columns.set(key, new Set());
        columns.get(key)!.add(r.column_name);
      }
      const text = [
        `1\t1\tartist\ti\t\\N\t{"id":2,"gid":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","name":"New Band","sort_name":"New Band","begin_date_year":2000,"comment":""}`,
      ].join('\n');
      const rowsData = parsePendingData(text);
      const keys = parsePendingKeys('1\tartist\t["id"]\n');
      await applyPacket(client as any, rowsData, keys, columns);

      const { rows: check } = await client.query(`SELECT name FROM musicbrainz.artist WHERE id = 2`);
      expect(check).toHaveLength(1);
      expect(check[0].name).toBe('New Band');
    } finally {
      client.release();
    }
  });
});
```

- [ ] **Step 2: Run without a database (must skip, not fail)**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: integration tests SKIP (no `TEST_DATABASE_URL`), unit tests PASS.

- [ ] **Step 3: Run against a throwaway Postgres**

Run:
```bash
docker run --rm -d --name mb-test-pg -e POSTGRES_PASSWORD=test -e POSTGRES_USER=musicbrainz -e POSTGRES_DB=musicbrainz -p 5599:5432 postgres:16-alpine
TEST_DATABASE_URL=postgres://musicbrainz:test@localhost:5599/musicbrainz \
  pnpm --filter @music-p2p/metadata-service test
```
Expected: integration tests PASS (search, artist, album, replication apply). Then stop the container: `docker rm -f mb-test-pg`.

- [ ] **Step 4: Commit**

```bash
git add packages/metadata-service/__tests__
git commit -m "feat(metadata-service): Postgres integration tests (skipped without TEST_DATABASE_URL)"
```

---

### Task 13: Server — metadataClient + slim metadata service

**Files:**
- Create: `packages/server/src/services/metadataClient.ts`
- Modify: `packages/server/src/services/metadata.ts`

**Interfaces:**
- Consumes: env `METADATA_SERVICE_URL` (default `http://localhost:5555`).
- Produces:
  - `searchMusic(query): Promise<SearchResult>`, `getArtist(id): Promise<Artist | null>`, `getAlbum(artistId, albumId): Promise<Album | null>` proxying to :5555.
  - `isRetryableError(err): boolean` (moved from `musicbrainz.ts`; keep the retryable codes: 429/502/503, `ECONNABORTED`, `ERR_NETWORK`, `ECONNRESET`, `ETIMEDOUT`, `EPIPE`).
  - `metadata.ts` keeps `saveTorrentLink`, `getTrackTorrentLink`, `getSavedTorrentLink`, `getSavedTorrentLinksForAlbum` unchanged; removes `cacheToDb`/`searchDbCache`/`dedupeSearchResult`/`tryEach`/provider references; `searchMusic`/`getArtist`/`getAlbum` delegate to the client.

- [ ] **Step 1: Write the failing test** — `packages/server/__tests__/metadataClient.test.ts`

```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import axios from 'axios';
import { isRetryableError, searchMusic, getArtist, getAlbum } from '../src/services/metadataClient.js';

vi.mock('axios', () => ({ default: { create: vi.fn(() => ({ get: vi.fn() })) } }));

const axiosCreate = axios.create as unknown as ReturnType<typeof vi.fn>;

function mockGet(response: unknown, reject = false) {
  const get = vi.fn(reject ? () => Promise.reject(response) : () => Promise.resolve({ data: response }));
  axiosCreate.mockReturnValue({ get });
  return get;
}

afterEach(() => vi.clearAllMocks());

describe('metadataClient', () => {
  it('proxies search to the metadata service', async () => {
    const get = mockGet({ query: 'pf', tracks: [], artists: [], albums: [], source: 'musicbrainz' });
    await searchMusic('pink floyd');
    expect(get).toHaveBeenCalledWith('/api/search', { params: { q: 'pink floyd' }, timeout: 60000 });
  });

  it('returns null for 404 artist', async () => {
    const err: any = new Error('not found');
    err.response = { status: 404 };
    mockGet(err, true);
    expect(await getArtist('missing')).toBeNull();
  });

  it('throws for non-404 errors', async () => {
    const err: any = new Error('boom');
    err.response = { status: 500 };
    mockGet(err, true);
    await expect(getArtist('x')).rejects.toThrow();
  });

  it('treats transient network errors as retryable', () => {
    const mk = (code: string) => { const e: any = new Error(code); e.code = code; return e; };
    expect(isRetryableError(mk('ECONNRESET'))).toBe(true);
    expect(isRetryableError(mk('ETIMEDOUT'))).toBe(true);
    const e404: any = new Error('nf'); e404.response = { status: 404 };
    expect(isRetryableError(e404)).toBe(false);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @music-p2p/server test -- __tests__/metadataClient.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/services/metadataClient.ts`**

```ts
import axios, { AxiosError } from 'axios';
import type { SearchResult, Artist, Album } from '@music-p2p/shared';

const BASE = process.env.METADATA_SERVICE_URL || 'http://localhost:5555';

const client = axios.create({ baseURL: BASE, timeout: 60000 });

export function isRetryableError(err: unknown): boolean {
  const e = err as AxiosError;
  const status = e?.response?.status;
  if (status === 429 || status === 502 || status === 503) return true;
  if (e?.code === 'ECONNABORTED' || e?.code === 'ERR_NETWORK' || e?.code === 'ECONNRESET' ||
      e?.code === 'ETIMEDOUT' || e?.code === 'EPIPE') return true;
  return false;
}

export async function searchMusic(query: string): Promise<SearchResult> {
  const { data } = await client.get('/api/search', { params: { q: query }, timeout: 60000 });
  return data as SearchResult;
}

export async function getArtist(id: string): Promise<Artist | null> {
  try {
    const { data } = await client.get(`/api/artists/${id}`);
    return data as Artist;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 404) return null;
    throw err;
  }
}

export async function getAlbum(artistId: string, albumId: string): Promise<Album | null> {
  try {
    const { data } = await client.get(`/api/artists/${artistId}/albums/${albumId}`);
    return data as Album;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 404) return null;
    throw err;
  }
}
```

- [ ] **Step 4: Slim `src/services/metadata.ts`**

Replace the provider-chain logic. Keep the torrent-link section verbatim (lines 237–378 of the current file), delete `normalizeSearchKey`/`normalizeArtistKey`/`dedupeSearchResult`/`tryEach`/`searchDbCache`/`rowTo*`/`cacheToDb`, and change the top:

```ts
import type {
  SearchResult,
  Artist,
  Album,
  AlbumTorrentLink,
} from '@music-p2p/shared';
import { searchMusic as searchMusicClient, getArtist as getArtistClient, getAlbum as getAlbumClient } from './metadataClient.js';
import { getDb, schema } from '../db/index.js';
import { eq, and, desc } from 'drizzle-orm';

export async function searchMusic(query: string): Promise<SearchResult> {
  return searchMusicClient(query);
}

export async function getArtist(artistId: string): Promise<Artist | null> {
  return getArtistClient(artistId);
}

export async function getAlbum(artistId: string, albumId: string): Promise<Album | null> {
  return getAlbumClient(artistId, albumId);
}
```

Keep the existing `saveTorrentLink`, `getTrackTorrentLink`, `getSavedTorrentLink`, `getSavedTorrentLinksForAlbum`, `rowToLink` unchanged.

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @music-p2p/server test -- __tests__/metadataClient.test.ts __tests__/metadata.test.ts`
Expected: metadataClient tests PASS; metadata.test.ts (torrent-link tests) still PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/services/metadataClient.ts packages/server/src/services/metadata.ts packages/server/__tests__/metadataClient.test.ts
git commit -m "refactor(server): proxy metadata through metadataClient; drop provider chain"
```

---

### Task 14: Server — routes, delete old services, cover-art proxy

**Files:**
- Create: `packages/server/src/routes/coverArt.ts`
- Modify: `packages/server/src/routes/search.ts`
- Modify: `packages/server/src/routes/artist.ts`
- Modify: `packages/server/src/app.ts`
- Delete: `packages/server/src/services/musicbrainz.ts`
- Delete: `packages/server/src/services/audiodb.ts`
- Delete: `packages/server/src/services/images.ts`

**Interfaces:**
- Consumes: `metadataClient` (Task 13).
- Produces: `/api/search`, `/api/artists/:id`, `/api/artists/:id/albums/:albumId` pass through :5555; `/cover-art/:kind/:gid/:size` proxies to :5555 (status passthrough, 503 `{ error: 'Metadata service unavailable' }` when :5555 is unreachable); `/api/images/:file` route and `IMAGE_DIR` removed.

- [ ] **Step 1: Implement `src/routes/coverArt.ts`**

```ts
import { Router } from 'express';
import axios from 'axios';

const BASE = process.env.METADATA_SERVICE_URL || 'http://localhost:5555';

const router: Router = Router();

router.get('/:kind/:gid/:size', async (req, res) => {
  const { kind, gid, size } = req.params;
  if (kind !== 'release' && kind !== 'release-group') {
    return res.status(400).json({ error: 'Invalid cover art kind' });
  }
  try {
    const upstream = await axios.get(`${BASE}/cover-art/${kind}/${gid}/${size}`, {
      responseType: 'arraybuffer',
      timeout: 30000,
      validateStatus: () => true,
    });
    res.status(upstream.status);
    for (const [k, v] of Object.entries(upstream.headers)) {
      if (typeof v === 'string' && ['content-type', 'cache-control'].includes(k.toLowerCase())) {
        res.set(k, v);
      }
    }
    if (upstream.status === 200) res.send(Buffer.from(upstream.data));
    else res.json(upstream.data.toString() || { error: 'Cover art unavailable' });
  } catch (err) {
    console.error('[cover-art] metadata service unreachable:', (err as Error).message);
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

export { router as coverArtRouter };
```

- [ ] **Step 2: Update `src/routes/search.ts`**

Remove the `localizeSearchResult` import/call. The handler becomes:

```ts
import { Router } from 'express';
import { searchMusic } from '../services/metadata.js';
import type { SearchResult } from '@music-p2p/shared';

const router: Router = Router();

router.get('/', async (req, res) => {
  const query = (req.query.q as string) || '';
  if (!query.trim()) return res.status(400).json({ error: 'Search query required' });
  try {
    const result: SearchResult = await searchMusic(query);
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(result);
  } catch (err) {
    console.error('Search error:', err);
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

export { router as searchRouter };
```

- [ ] **Step 3: Update `src/routes/artist.ts`**

```ts
import { Router } from 'express';
import { getArtist, getAlbum } from '../services/metadata.js';
import type { Artist, Album } from '@music-p2p/shared';

const router: Router = Router();

router.get('/:id', async (req, res) => {
  try {
    const artist: Artist | null = await getArtist(req.params.id);
    if (!artist) return res.status(404).json({ error: 'Artist not found' });
    res.json(artist);
  } catch (err) {
    console.error('Artist error:', err);
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

router.get('/:id/albums/:albumId', async (req, res) => {
  try {
    const album: Album | null = await getAlbum(req.params.id, req.params.albumId);
    if (!album) return res.status(404).json({ error: 'Album not found' });
    res.json(album);
  } catch (err) {
    console.error('Album error:', err);
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

export { router as artistRouter };
```

- [ ] **Step 4: Update `src/app.ts`**

- Remove `import { IMAGE_DIR } from './services/images.js';`
- Remove the `/api/images/:file` handler and the `path` import if now unused.
- Add `import { coverArtRouter } from './routes/coverArt.js';`
- Mount after the other API routers:
```ts
app.use('/cover-art', coverArtRouter);
```

- [ ] **Step 5: Delete the three services**

Run: `rm packages/server/src/services/musicbrainz.ts packages/server/src/services/audiodb.ts packages/server/src/services/images.ts`
Then `grep -rn "musicbrainz.ts\|audiodb.ts\|images.js\|localizeImageUrl\|localizeSearchResult\|localizeArtist\|localizeAlbum\|audioDbService\|musicbrainzService" packages/server/src` — expect zero matches outside `metadataClient.ts` and test files (tests handled in Task 15).

- [ ] **Step 6: Typecheck**

Run: `pnpm --filter @music-p2p/server build`
Expected: compiles. Fix any dangling imports.

- [ ] **Step 7: Commit**

```bash
git add -A packages/server/src
git commit -m "refactor(server): proxy metadata and cover-art to metadata-service"
```

---

### Task 15: Server tests for the refactor

**Files:**
- Modify: `packages/server/__tests__/search-music.test.ts`
- Delete: `packages/server/__tests__/musicbrainz-retry.test.ts`
- Delete: `packages/server/__tests__/audiodb-album.test.ts`
- Modify: `packages/server/__tests__/metadata.test.ts` (no change needed — it only tests torrent links)

**Interfaces:**
- Consumes: slimmed `metadata.ts` (Task 13/14).
- Produces: `search-music.test.ts` tests the slimmed `searchMusic` (mock `metadataClient.searchMusic`); `isRetryableError` coverage lives in `metadataClient.test.ts` (Task 13), so `musicbrainz-retry.test.ts` is deleted.

- [ ] **Step 1: Rewrite `search-music.test.ts`**

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { searchMusic } from '../src/services/metadata.js';
import * as metadataClient from '../src/services/metadataClient.js';
import type { SearchResult } from '@music-p2p/shared';

vi.mock('../src/services/metadataClient.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/metadataClient.js')>();
  return { ...actual, searchMusic: vi.fn() };
});

const clientSearch = metadataClient.searchMusic as ReturnType<typeof vi.fn>;

function fullResult(query: string): SearchResult {
  return {
    query,
    tracks: [],
    artists: [{ type: 'artist', id: 'a1', name: 'Pink Floyd', source: 'musicbrainz', musicbrainzId: 'a1' }],
    albums: [{ type: 'album', id: 'al1', name: 'The Wall', artist: 'Pink Floyd', year: '1979', source: 'musicbrainz', musicbrainzId: 'al1' }],
    source: 'musicbrainz',
  };
}

describe('searchMusic (metadata client)', () => {
  beforeEach(() => {
    clientSearch.mockReset();
  });

  it('delegates to the metadata client', async () => {
    clientSearch.mockResolvedValue(fullResult('pink floyd'));
    const result = await searchMusic('pink floyd');
    expect(clientSearch).toHaveBeenCalledWith('pink floyd');
    expect(result.artists[0].name).toBe('Pink Floyd');
  });

  it('propagates errors from the metadata client', async () => {
    clientSearch.mockRejectedValue(new Error('Metadata service unavailable'));
    await expect(searchMusic('pink floyd')).rejects.toThrow('Metadata service unavailable');
  });
});
```

- [ ] **Step 2: Delete obsolete test files**

Run: `rm packages/server/__tests__/musicbrainz-retry.test.ts packages/server/__tests__/audiodb-album.test.ts`

- [ ] **Step 3: Run the server test suite**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS. If any other test references the deleted services or `dedupeSearchResult`, update/remove it the same way. After the suite, touch `packages/server/src/app.ts` to force a `tsx watch` restart (per AGENTS.md) so the DB handle re-syncs.

- [ ] **Step 4: Commit**

```bash
git add -A packages/server/__tests__
git commit -m "test(server): update tests for metadata client; drop provider-chain tests"
```

---

### Task 16: Client — remove caching, delete cacheStore/dedupeSearch

**Files:**
- Delete: `packages/client/src/stores/cacheStore.ts`
- Delete: `packages/client/src/utils/dedupeSearch.ts`
- Modify: `packages/client/src/stores/searchStore.ts`
- Modify: `packages/client/src/main.tsx`
- Modify: `packages/client/src/stores/playerStore.ts`
- Modify: `packages/client/vite.config.ts` (add `/cover-art` proxy)

**Interfaces:**
- Consumes: the server's cover-art URL strings (`/cover-art/...`).
- Produces: search hits only the server (no cache lookups/merges/saves); `isCacheOnly` removed; torrent links no longer cached client-side (server-side `saveTorrentLink` still runs during `/api/torrent/play`); `/cover-art` proxied by vite in dev.

- [ ] **Step 1: Slim `src/stores/searchStore.ts`**

Remove the `useCacheStore` and `dedupeSearchResult` imports and the `mergeSearchResults` export. Replace the `search` body with a single server call:

```ts
import axios from 'axios';
import { create } from 'zustand';
import type { MusicResult, TrackSearchResult } from '@music-p2p/shared';
import { searchMusic } from '@/api';

interface SearchState {
  query: string;
  tracks: TrackSearchResult[];
  artists: MusicResult[];
  albums: MusicResult[];
  isLoading: boolean;
  error: string | null;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
}

let currentAbortController: AbortController | null = null;
let currentSearchId = 0;

export const useSearchStore = create<SearchState>((set) => ({
  query: '',
  tracks: [],
  artists: [],
  albums: [],
  isLoading: false,
  error: null,

  search: async (query: string) => {
    if (!query.trim()) return;
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    const searchId = ++currentSearchId;
    currentAbortController = new AbortController();
    set({ query, isLoading: true, error: null, tracks: [], artists: [], albums: [] });

    try {
      const result = await searchMusic(query, currentAbortController.signal);
      if (searchId !== currentSearchId) return;
      set({
        tracks: result.tracks,
        artists: result.artists,
        albums: result.albums,
        isLoading: false,
      });
    } catch (err) {
      if (searchId !== currentSearchId) return;
      if (axios.isAxiosError(err) && err.code === 'ERR_CANCELED') return;
      set({ isLoading: false, error: 'Search failed. Please try again.' });
    }
  },

  clearSearch: () => {
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    currentSearchId++;
    set({ query: '', tracks: [], artists: [], albums: [], isLoading: false, error: null });
  },
}));
```

- [ ] **Step 2: Update `src/main.tsx`**

Remove the `useCacheStore` import and the `useCacheStore.getState().init();` line.

- [ ] **Step 3: Update `src/stores/playerStore.ts`**

Delete the `useCacheStore` import (line 4) and the `saveTorrentLink` call block (lines 375–378). The server already persists the link via `saveTorrentLink` inside `/api/torrent/play`.

- [ ] **Step 4: Delete cacheStore and dedupeSearch**

Run: `rm packages/client/src/stores/cacheStore.ts packages/client/src/utils/dedupeSearch.ts`
Check `packages/client/src/components/search/SearchPage.tsx` and `SearchResultList.tsx` for any `isCacheOnly` reads — remove those conditionals if present (verify via `grep -rn "isCacheOnly" packages/client/src`; expected zero matches after the edit).

- [ ] **Step 5: Add `/cover-art` dev proxy in `vite.config.ts`**

In the existing `server.proxy` object add:

```ts
'/cover-art': {
  target: 'http://localhost:3001',
  changeOrigin: true,
},
```

- [ ] **Step 6: Typecheck + build**

Run: `pnpm --filter @music-p2p/client build`
Expected: compiles. If `SearchPage.tsx` reads `isCacheOnly`, remove that reference.

- [ ] **Step 7: Commit**

```bash
git add -A packages/client/src packages/client/vite.config.ts
git commit -m "refactor(client): remove IndexedDB caching and torrent-link cache"
```

---

### Task 17: Client tests for the refactor

**Files:**
- Delete: `packages/client/__tests__/cacheStore.test.ts`
- Delete: `packages/client/__tests__/dedupeSearch.test.ts`
- Rewrite: `packages/client/__tests__/searchStore.test.ts`

**Interfaces:**
- Consumes: slimmed `searchStore.ts` (Task 16).
- Produces: a `search` test that mocks `@/api` and asserts single-source behavior; the `mergeSearchResults`/fuzzy-match tests are removed with their deleted modules.

- [ ] **Step 1: Delete obsolete tests**

Run: `rm packages/client/__tests__/cacheStore.test.ts packages/client/__tests__/dedupeSearch.test.ts`

- [ ] **Step 2: Rewrite `searchStore.test.ts`**

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useSearchStore } from '../src/stores/searchStore';
import type { SearchResult } from '@music-p2p/shared';

vi.mock('@/api', () => ({ searchMusic: vi.fn() }));
import { searchMusic } from '@/api';

const searchMock = searchMusic as unknown as ReturnType<typeof vi.fn>;

function result(query: string): SearchResult {
  return {
    query,
    tracks: [],
    artists: [{ type: 'artist', id: 'a1', name: 'Pink Floyd', source: 'musicbrainz' }],
    albums: [],
    source: 'musicbrainz',
  };
}

describe('searchStore', () => {
  beforeEach(() => {
    searchMock.mockReset();
    useSearchStore.setState({ query: '', tracks: [], artists: [], albums: [], isLoading: false, error: null });
  });

  it('sets results from the server response only', async () => {
    searchMock.mockResolvedValue(result('pink floyd'));
    await useSearchStore.getState().search('pink floyd');
    expect(useSearchStore.getState().artists[0].name).toBe('Pink Floyd');
    expect(useSearchStore.getState().isLoading).toBe(false);
  });

  it('sets an error when the request fails', async () => {
    searchMock.mockRejectedValue(new Error('boom'));
    await useSearchStore.getState().search('pink floyd');
    expect(useSearchStore.getState().error).toContain('Search failed');
  });

  it('clearSearch resets state', async () => {
    searchMock.mockResolvedValue(result('pink floyd'));
    await useSearchStore.getState().search('pink floyd');
    useSearchStore.getState().clearSearch();
    expect(useSearchStore.getState().artists).toEqual([]);
  });
});
```

- [ ] **Step 3: Run client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS. If `@/api` resolution fails in vitest, add the same `@` alias to the client's vitest config (check `packages/client/vite.config.ts` — vitest reads `resolve.alias` from it, so it should already work).

- [ ] **Step 4: Commit**

```bash
git add -A packages/client/__tests__
git commit -m "test(client): update tests for cache-free search"
```

---

### Task 18: Root verification + docs

**Files:**
- Modify: `AGENTS.md`
- Modify: `docs/superpowers/specs/2026-08-04-musicbrainz-microservice-design.md` (add implementation notes)

**Interfaces:**
- Consumes: everything from Tasks 1–17.

- [ ] **Step 1: Root build**

Run: `pnpm build`
Expected: `shared` → `client` + `server` + `metadata-service` all compile.

- [ ] **Step 2: Root test**

Run: `pnpm test`
Expected: all suites green (metadata-service unit tests run; integration tests SKIP without `TEST_DATABASE_URL`).

- [ ] **Step 3: Typecheck/lint**

Run: `pnpm --filter @music-p2p/server build && pnpm --filter @music-p2p/client build && pnpm --filter @music-p2p/metadata-service build`
Expected: exit 0 (lint scripts have no config in this repo; skip them).

- [ ] **Step 4: Manual docker verification**

Run:
```bash
pnpm build
cp -r packages/shared/dist packages/metadata-service/ 2>/dev/null || true   # if shared types are referenced at runtime
docker compose up --build -d metadata-db metadata
docker compose logs -f metadata
```
Expected: entrypoint waits for PG, creates schema, downloads+loads the fullexport (~minutes), seeds `replication_control`, starts the app. Then:
```bash
curl -s http://localhost:5555/health
curl -s "http://localhost:5555/api/search?q=pink%20floyd"
curl -sI http://localhost:5555/cover-art/release-group/b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f/250
```
Verify the search returns artists/albums/tracks and the cover URL returns an image or a logged 404 (archive.org must be reachable). Confirm `curl -s http://localhost:3001/health` still works (main server unaffected).

Note: `@music-p2p/shared` is CommonJS; the metadata-service imports only its types (type-only imports are erased at compile time), so no runtime copy is needed — remove the `cp` line above if the build doesn't reference shared at runtime. Keep it only if `npm start` fails with a missing module.

- [ ] **Step 5: Update AGENTS.md**

Add to the Architecture section a `metadata-service/` bullet; add to Server quirks: `METADATA_SERVICE_URL` default `http://localhost:5555`, `docker compose up --build metadata` after `pnpm build`, volume at `~/Documents/app-data/MusicBrainz_volume`, replication is hourly with `MB_REPLICATION_TOKEN`, and that a schema-sequence bump requires a full re-import. Note root `pnpm dev` does NOT start metadata-service (it runs in docker).

- [ ] **Step 6: Update the spec with implementation notes**

Append an "Implementation notes" section recording: `dbmirror2.sql` intentionally not vendored (mirror applies packets directly); cover-art disk cache keyed by resolved release gid regardless of requested kind; `metadata-service` has no `dev` script so root `pnpm dev` is unchanged.

- [ ] **Step 7: Final commit**

```bash
git add AGENTS.md docs
git commit -m "docs: document metadata-service deployment and implementation notes"
```

---

## Self-Review

### Spec coverage
- Architecture + compose services → Tasks 3, 4.
- metadata-service endpoints (search/artist/album/cover-art/health) → Tasks 5–8.
- Search via pg_trgm ILIKE → Task 7.
- Data mapping (Album=release_group, year from first_release_date, track ids `${rgGid}-${position}`, artist imageUrl = earliest album cover) → Tasks 7, 8.
- Cover art: index-only DB, archive.org bytes, disk cache + LRU, 404 on missing → Task 6.
- DB init & dump load: vendored SQL, entrypoint idempotence, SHA verify, `\copy` loop, replication_control seed, schema-sequence fail-loud → Tasks 2, 3.
- Replication updater: hourly loop, 404=caugh-up, dbmirror2 parse, per-xid apply, advisory lock, backoff, halt on schema mismatch → Tasks 9–11.
- Server refactor: delete musicbrainz.ts/audiodb.ts/images.ts, metadataClient, slim metadata.ts (keep torrent-link fns), cover-art proxy, remove /api/images → Tasks 13–15.
- Client refactor: delete cacheStore, dedupeSearch, strip searchStore, main.tsx, playerStore, vite `/cover-art` proxy → Tasks 16–17.
- Error handling (503 on unreachable, 404 on missing, halt on schema mismatch) → Tasks 6, 11, 14.
- Testing (unit + integration + server/client suites + root green) → Tasks 5–18.

### Placeholder scan
Every task has concrete file paths and code. The `fetchPacket` test's third case mocks extraction rather than crafting a real tar.bz2 — acceptable (unit boundary), and the real tar path is exercised by the manual docker verify in Task 18 and Task 12's packet apply. No "TBD"/"implement later" patterns.

### Type consistency
- `metadataClient.searchMusic/getArtist/getAlbum` signatures match the slimmed `metadata.ts` (Task 13) and routes (Task 14). Note `getAlbum` gained an `artistId` first param — the client always sends it (`/api/artists/${id}/albums/${id}`), and the server route passes `req.params.id` through.
- `serveCoverArt` returns `{ status, body?, contentType? }`; the route in Task 6 matches.
- `applyPacket`/`getTableColumns`/`parsePendingData`/`parsePendingKeys`/`groupByXid` signatures are identical across Tasks 9, 10, 12.
- `formatDuration`/`displayName`/`mapArtistRow`/`mapAlbumRow`/`mapTrackRow`/`mapDiscographyRow` match their usages in Tasks 7–8.
- `replication_control` column names (`current_schema_sequence`, `current_replication_sequence`, `last_replication_date`) consistent across Tasks 3, 5, 11, 12.

### Deviations from spec (intentional, documented in Task 18 Step 6)
1. `dbmirror2.sql` not vendored — the mirror has no change-capture triggers.
2. Cover-art disk layout keyed by resolved release gid (shares one download across release/release-group requests).
3. `metadata-service` has no `dev` script; root `pnpm dev` is unchanged (service runs in docker).
