# App-Data Storage Relocation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the SQLite DB, torrent downloads, and the metadata Docker volume out of the project/git into standard per-OS app-data dirs, with per-path env-var overrides.

**Architecture:** A single `packages/server/src/paths.ts` module is the source of truth for path resolution. It exports pure sync resolvers (`getDataDir`, `getDbPath`, `getDownloadsDir`) that honor per-path env vars before falling back to a root-relative default under `MUSIC_P2P_DATA_DIR`. The server DB + downloads consume them; `docker-compose.yml` reads the same env var for the metadata volume host mount; server tests run against a temp dir via a new vitest setup file so they never touch the real DB.

**Tech Stack:** Node (server), Docker Compose (metadata-service), vitest. No new dependencies.

## Global Constraints

- No behavior change to playback, search, or replication logic — only where data lands on disk.
- The metadata-service container keeps `MB_DATA_DIR=/data`; only the host-side Docker volume mount moves.
- `@music-p2p/shared` must build before client/server, but this plan only touches `packages/server`, `docker-compose.yml`, `.env.example`, and `AGENTS.md`.
- Server tests run with `fileParallelism: false`; do not change that. After running the server test suite, touch `packages/server/src/app.ts` to resync the dev DB handle.
- No new dependencies. Follow existing comment style (intent comments only).
- The tracked binary `packages/data/music-p2p.db` must leave git via `git rm --cached`.

---

### Task 1: `paths.ts` — env-configurable app-data resolvers

**Files:**
- Create: `packages/server/src/paths.ts`
- Create: `packages/server/__tests__/paths.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `getDataDir(env?): string`, `getDbPath(env?): string`, `getDownloadsDir(env?): string` exported from `paths.ts`. Each takes an optional `NodeJS.ProcessEnv` for testability and defaults to `process.env`.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/paths.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { getDataDir, getDbPath, getDownloadsDir } from '../src/paths.js';

describe('getDataDir', () => {
  it('honors MUSIC_P2P_DATA_DIR', () => {
    expect(getDataDir({ MUSIC_P2P_DATA_DIR: '/custom/root' } as NodeJS.ProcessEnv)).toBe('/custom/root');
  });

  it('uses the XDG data home on Linux when set', () => {
    expect(getDataDir({ XDG_DATA_HOME: '/xdg' } as NodeJS.ProcessEnv)).toBe('/xdg/music-p2p');
  });

  it('uses ~/.local/share/music-p2p on Linux when XDG is unset', () => {
    expect(getDataDir({ HOME: '/home/u' } as NodeJS.ProcessEnv)).toBe('/home/u/.local/share/music-p2p');
  });
});

describe('getDbPath', () => {
  it('honors MUSIC_P2P_DB_PATH over the root default', () => {
    expect(getDbPath({ MUSIC_P2P_DB_PATH: '/custom/db.sqlite', MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv))
      .toBe('/custom/db.sqlite');
  });

  it('falls back to root/music-p2p.db', () => {
    expect(getDbPath({ MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv)).toBe('/root/music-p2p.db');
  });
});

describe('getDownloadsDir', () => {
  it('honors MUSIC_P2P_DOWNLOADS_DIR over the root default', () => {
    expect(getDownloadsDir({ MUSIC_P2P_DOWNLOADS_DIR: '/custom/dl', MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv))
      .toBe('/custom/dl');
  });

  it('falls back to root/downloads', () => {
    expect(getDownloadsDir({ MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv)).toBe('/root/downloads');
  });
});
```

Note: `getDataDir` on the darwin platform uses `~/Library/Application Support/music-p2p`. In the test env, `process.platform` is whatever the host is — so the Linux-branch tests above rely on `MUSIC_P2P_DATA_DIR` or `XDG_DATA_HOME` being set (which bypasses the darwin branch). On a macOS host the `HOME`-only test above would hit the darwin branch and fail — gate that assertion to the platform or use `vi.stubEnv` with the non-darwin branch forced via `process.platform` override if your runner is macOS. A portable version:

```ts
it('uses ~/.local/share/music-p2p on Linux when XDG is unset', () => {
  const original = process.platform;
  // @ts-expect-error read-only
  process.platform = 'linux';
  try {
    expect(getDataDir({ HOME: '/home/u' } as NodeJS.ProcessEnv)).toBe('/home/u/.local/share/music-p2p');
  } finally {
    // @ts-expect-error read-only
    process.platform = original;
  }
});
```

Use the portable version if the plain assertion fails on your host.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test paths`
Expected: FAIL — `paths.js` does not exist.

- [ ] **Step 3: Create `packages/server/src/paths.ts`**

```ts
import os from 'os';
import path from 'path';

const APP_DIR = 'music-p2p';

function resolveRoot(env: NodeJS.ProcessEnv): string {
  if (env.MUSIC_P2P_DATA_DIR) return path.resolve(env.MUSIC_P2P_DATA_DIR);
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', APP_DIR);
  }
  const xdg = env.XDG_DATA_HOME;
  return xdg ? path.join(xdg, APP_DIR) : path.join(os.homedir(), '.local', 'share', APP_DIR);
}

export function getDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return resolveRoot(env);
}

export function getDbPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.MUSIC_P2P_DB_PATH ? path.resolve(env.MUSIC_P2P_DB_PATH) : path.join(getDataDir(env), 'music-p2p.db');
}

export function getDownloadsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.MUSIC_P2P_DOWNLOADS_DIR ? path.resolve(env.MUSIC_P2P_DOWNLOADS_DIR) : path.join(getDataDir(env), 'downloads');
}
```

Note: `os.homedir()` reads from the real user env, not the injected `env` — acceptable since the tests that need a fixed home pass `HOME` on a non-darwin platform or use `MUSIC_P2P_DATA_DIR`/`XDG_DATA_HOME` which short-circuit before `os.homedir()`.

- [ ] **Step 4: Run it to verify it passes**

Run: `pnpm --filter @music-p2p/server test paths`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/paths.ts packages/server/__tests__/paths.test.ts
git commit -m "feat(server): env-configurable app-data path resolvers"
```

---

### Task 2: Wire the DB to `getDbPath()` + one-time migration + untrack the binary

**Files:**
- Modify: `packages/server/src/db/index.ts`
- Modify: `packages/server/__tests__/db.test.ts`

**Interfaces:**
- Consumes: `getDbPath` from `./paths.js`.
- Produces: `DB_PATH` resolves via `getDbPath()`. `getDb()` performs a one-time migration: if the new-path DB is absent and the legacy `packages/data/music-p2p.db` exists, copy it (and `-wal`/`-shm`) to the new path. The DB binary leaves git.

- [ ] **Step 1: Write the failing migration test**

Append to `packages/server/__tests__/db.test.ts`:

```ts
import { getDataDir, getDbPath } from '../src/paths.js';

it('migrates a legacy packages/data DB to the resolved data dir on first open', () => {
  closeDb();
  dbPathReset();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mbp-migrate-'));
  const legacyDir = path.join(process.cwd(), 'packages', 'data');
  const legacyPath = path.join(legacyDir, 'music-p2p.db');
  fs.mkdirSync(legacyDir, { recursive: true });
  // Seed a real legacy DB at the old location.
  const legacy = new Database(legacyPath);
  legacy.prepare('CREATE TABLE IF NOT EXISTS legacy (id INTEGER PRIMARY KEY)').run();
  legacy.prepare('INSERT INTO legacy (id) VALUES (1)').run();
  legacy.close();

  // Point the resolver at a fresh temp root; the legacy file must be copied in.
  process.env.MUSIC_P2P_DATA_DIR = tmp;
  const migrated = getDbPath();
  expect(fs.existsSync(migrated)).toBe(false);

  getDb();
  closeDb();

  expect(fs.existsSync(migrated)).toBe(true);
  const check = new Database(migrated);
  const row = check.prepare('SELECT id FROM legacy').get() as { id: number } | undefined;
  check.close();
  expect(row?.id).toBe(1);
  delete process.env.MUSIC_P2P_DATA_DIR;
  fs.rmSync(tmp, { recursive: true, force: true });
});
```

Add `import fs from 'fs';`, `import os from 'os';`, `import path from 'path';`, and `import Database from 'better-sqlite3';` to the test file's imports if not already present.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test db`
Expected: FAIL — with the current code, `getDbPath` doesn't exist; after wiring, the migration copy is not performed so the DB file is never created at the new path.

- [ ] **Step 3: Implement in `packages/server/src/db/index.ts`**

Replace the `DB_PATH` constant (line 13) and `getDb()`:

```ts
import { getDbPath } from './paths.js';

export const DB_PATH = getDbPath();

let client: Database.Database;
let db: BetterSQLite3Database<typeof schema>;
let migrationDone = false;

// One-time migration: copy a legacy repo-local DB (packages/data/music-p2p.db)
// to the resolved app-data path so existing users don't lose their cache.
function migrateLegacyDb(target: string): void {
  if (migrationDone) return;
  migrationDone = true;
  if (fs.existsSync(target)) return;
  const legacy = path.join(process.cwd(), 'packages', 'data', 'music-p2p.db');
  if (!fs.existsSync(legacy)) return;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      const src = legacy + suffix;
      if (fs.existsSync(src)) fs.copyFileSync(src, target + suffix);
    }
    log.info({ from: legacy, to: target }, 'Migrated legacy music-p2p.db');
  } catch (e) {
    log.warn({ err: (e as Error).message }, 'Legacy DB migration failed; starting fresh');
  }
}
```

Add `import { createChild } from '../logger.js';` and `const log = createChild('db');` at the top of the file (or reuse an existing logger import if the file already has one — it does not, so add it).

In `getDb()`, call the migration before opening:

```ts
export function getDb(): BetterSQLite3Database<typeof schema> {
  if (!db) {
    migrateLegacyDb(DB_PATH);
    const dbDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    client = new Database(DB_PATH);
    client.pragma('journal_mode = WAL');
    client.pragma('foreign_keys = ON');
    db = drizzle({ client, schema });
  }
  return db;
}
```

`dbPathReset()` stays unchanged (it operates on `DB_PATH`, which is now the resolved path).

- [ ] **Step 4: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS. (Tests still share the real DB path at this point — Task 3 isolates them. The migration test seeds + copies within its own temp dir, so it doesn't disturb the shared DB.)

- [ ] **Step 5: Untrack the DB binary**

```bash
git rm --cached packages/data/music-p2p.db
```

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/db/index.ts packages/server/__tests__/db.test.ts
git commit -m "feat(server): DB in app-data dir with legacy migration; untrack db binary"
```

---

### Task 3: Test isolation — server vitest runs against a temp data dir

**Files:**
- Create: `packages/server/vitest.setup.ts`
- Modify: `packages/server/vitest.config.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `setupFiles` registered in vitest config; before any `db` import, `MUSIC_P2P_DATA_DIR` is set to a per-run temp dir under `os.tmpdir()` so DB tests never touch the user's real app-data DB.

- [ ] **Step 1: Write the setup file**

Create `packages/server/vitest.setup.ts`:

```ts
import os from 'os';
import path from 'path';
import fs from 'fs';

// Isolate DB tests from the real app-data database: point the data dir at a
// fresh temp dir before any db module import. dbPathReset() then unlinks the
// temp file, never the user's real DB.
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-p2p-test-'));
process.env.MUSIC_P2P_DATA_DIR = tempDataDir;
```

- [ ] **Step 2: Register it in `packages/server/vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    fileParallelism: false,
    setupFiles: ['./vitest.setup.ts'],
  },
});
```

- [ ] **Step 3: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS. The `db.test.ts` migration test's own temp-dir logic still works (it overrides `MUSIC_P2P_DATA_DIR` again inside the test — verify it restores/cleans up).

- [ ] **Step 4: Verify the real DB is untouched**

Run: `git status --short`
Expected: no `packages/data/music-p2p.db` modification (tests ran against the temp dir). The legacy file may still exist on disk from the migration test's seed — that's created inside the test and cleaned up.

- [ ] **Step 5: Commit**

```bash
git add packages/server/vitest.setup.ts packages/server/vitest.config.ts
git commit -m "test(server): isolate DB tests in a temp data dir"
```

---

### Task 4: Wire downloads dir to `getDownloadsDir()`

**Files:**
- Modify: `packages/server/src/services/webtorrent-server.ts`

**Interfaces:**
- Consumes: `getDownloadsDir` from `./paths.js`.
- Produces: `DOWNLOAD_DIR = getDownloadsDir()`; the client is still created with `path: DOWNLOAD_DIR`.

- [ ] **Step 1: Implement**

In `packages/server/src/services/webtorrent-server.ts`, add the import and change line 40:

```ts
import { getDownloadsDir } from '../paths.js';

// Download directory
const DOWNLOAD_DIR = getDownloadsDir();
```

The `getClient()` logic is unchanged (it mkdirs `DOWNLOAD_DIR` and passes `path: DOWNLOAD_DIR` to `new WebTorrent(...)`).

- [ ] **Step 2: Build + test**

Run: `pnpm --filter @music-p2p/server build && pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add packages/server/src/services/webtorrent-server.ts
git commit -m "feat(server): torrent downloads into app-data downloads dir"
```

---

### Task 5: Docker volume relocation to `${MUSIC_P2P_METADATA_DIR}`

**Files:**
- Modify: `docker-compose.yml`
- Modify: `packages/server/.env.example`

**Interfaces:**
- Consumes: `MUSIC_P2P_METADATA_DIR` env var (host path for the metadata volume).
- Produces: the metadata-db and metadata services mount under `${MUSIC_P2P_METADATA_DIR:-$HOME/.local/share/music-p2p/metadata}`.

- [ ] **Step 1: Update `docker-compose.yml`**

Replace the two host volume paths:

```yaml
    volumes:
      - ${MUSIC_P2P_METADATA_DIR:-$HOME/.local/share/music-p2p/metadata}/pgdata:/var/lib/postgresql/data
```

and

```yaml
    volumes:
      - ${MUSIC_P2P_METADATA_DIR:-$HOME/.local/share/music-p2p/metadata}:/data
```

Container-side env stays `MB_DATA_DIR: /data`.

- [ ] **Step 2: Document the env vars in `packages/server/.env.example`**

Append:

```
# Data storage locations. MUSIC_P2P_DATA_DIR is the root (macOS:
# ~/Library/Application Support/music-p2p, Linux: $XDG_DATA_HOME/music-p2p or
# ~/.local/share/music-p2p). Per-path vars override individual locations.
# MUSIC_P2P_DATA_DIR=~/Library/Application Support/music-p2p
# MUSIC_P2P_DB_PATH=$MUSIC_P2P_DATA_DIR/music-p2p.db
# MUSIC_P2P_DOWNLOADS_DIR=$MUSIC_P2P_DATA_DIR/downloads
# MUSIC_P2P_METADATA_DIR=$MUSIC_P2P_DATA_DIR/metadata
```

- [ ] **Step 3: Validate compose**

Run: `docker compose config --quiet`
Expected: exit 0 (config parses; volumes resolve via the fallback). If docker isn't running, `docker compose config` still validates YAML/values — if it fails for environment reasons, record the exact error and proceed (the YAML change is mechanical).

- [ ] **Step 4: Commit**

```bash
git add docker-compose.yml packages/server/.env.example
git commit -m "feat(compose): metadata volume under MUSIC_P2P_METADATA_DIR"
```

---

### Task 6: Docs + full build/test + cleanup

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Run the full build + test**

Run: `pnpm build && pnpm test`
Expected: shared → client + server + metadata-service all compile; all tests pass (client, server, metadata-service).

- [ ] **Step 2: Update `AGENTS.md`**

Add/update the relevant bullets:

- Data locations: SQLite DB and torrent downloads live in the per-OS app-data dir (macOS `~/Library/Application Support/music-p2p`, Linux `$XDG_DATA_HOME/music-p2p` or `~/.local/share/music-p2p`), configurable via `MUSIC_P2P_DATA_DIR`, `MUSIC_P2P_DB_PATH`, `MUSIC_P2P_DOWNLOADS_DIR`. The metadata Docker volume mounts under `${MUSIC_P2P_METADATA_DIR:-$HOME/.local/share/music-p2p/metadata}`.
- One-time legacy migration: `getDb()` copies `packages/data/music-p2p.db` to the new path on first open; the binary is no longer tracked in git.
- Server DB tests run against a temp dir via `packages/server/vitest.setup.ts` (`MUSIC_P2P_DATA_DIR` pointed at `os.tmpdir()`), so they never touch the real DB.
- Path resolution lives in `packages/server/src/paths.ts` (`getDataDir`, `getDbPath`, `getDownloadsDir`).

- [ ] **Step 3: Cleanup (optional)**

The legacy `packages/data/` dir now contains only ignored leftovers (`images/`). If you want it gone from the working tree: `rm -rf packages/data` (it's gitignored except nothing tracked remains after Task 2). Confirm `git status --short` is clean of data files.

- [ ] **Step 4: Commit**

```bash
touch packages/server/src/app.ts
git add AGENTS.md
git commit -m "docs: note app-data storage relocation in AGENTS.md"
```

---

## Self-Review

**Spec coverage:** §4a → Task 1; §4b → Task 2; §4e → Task 3; §4c → Task 4; §4d/§4f → Task 5; §4g/§7 → Task 6. §5 (error handling) is folded into Task 2's try/catch migration. No gaps.

**Placeholder scan:** Every step carries concrete code. Task 1's test includes a portability note for the `process.platform` read-only override on macOS hosts, with the plain assertion as the first choice. Task 5's compose validation notes the docker-not-running fallback.

**Type consistency:** `getDataDir(env?)`, `getDbPath(env?)`, `getDownloadsDir(env?)` from Task 1 are consumed as `getDbPath()` / `getDownloadsDir()` in Tasks 2 and 4 with matching signatures. `DB_PATH = getDbPath()` in Task 2 is used by `dbPathReset()`/`getDb()` unchanged. `MUSIC_P2P_METADATA_DIR` in Task 5 matches the `.env.example` documentation. The `vitest.setup.ts` `MUSIC_P2P_DATA_DIR` temp-dir override is compatible with Task 2's migration test which re-overrides it inside the test.
