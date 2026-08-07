# App-Data Storage Relocation Design

> **Status:** Approved by user on 2026-08-07. Moves all runtime data (SQLite DB, torrent downloads, metadata-service Docker volume) out of the project/git into standard per-OS application-data directories, with per-path env-var overrides.

**Goal:** Store the SQLite database, downloaded torrent media, and the metadata-service Docker volume (cover art + Postgres + replication dumps) outside the project/git tree, in standard application-data folders for macOS and Linux. Make every data-storage path configurable through env vars.

**Constraint:** No behavior change to playback, search, or replication logic — only where data lands on disk. The metadata-service container keeps `MB_DATA_DIR=/data`; only the host-side Docker volume mount moves.

---

## 1. Problem summary

1. **SQLite DB is tracked in git**: `packages/data/music-p2p.db` is a committed binary (only its `-wal`/`-shm` are gitignored). Every server test run dirties it, and it bloats the repo.
2. **Torrent downloads live inside the project**: `packages/server/downloads/` (recently fixed from the OS temp dir). Should live in app-data.
3. **Metadata-service Docker volume is outside git but not in a standard app-data location**: `~/Documents/app-data/MusicBrainz_volume/` (cover art, Postgres, replication dumps).
4. **Dead legacy data**: `packages/data/images/` (404 jpg files) has no code references — a leftover from a pre-Docker cover cache.

## 2. Standard locations

| Platform | Root data dir (`MUSIC_P2P_DATA_DIR`) |
|---|---|
| macOS | `~/Library/Application Support/music-p2p` |
| Linux | `$XDG_DATA_HOME/music-p2p`, else `~/.local/share/music-p2p` |

## 3. Architecture

A small `packages/server/src/paths.ts` module is the single source of truth for path resolution. It exposes pure, sync resolvers (cheap enough to call at module load) that honor per-path env overrides before falling back to a root-relative default. `docker-compose.yml` reads the same env var for the metadata volume host mount (compose YAML cannot auto-detect the OS, so the env var is the pinning mechanism there; the server auto-detects when unset).

## 4. Components and data flow

### 4a. `packages/server/src/paths.ts`

Three exported resolvers, each `(env = process.env) => string`:

| Resolver | Env override | Default |
|---|---|---|
| `getDataDir()` | `MUSIC_P2P_DATA_DIR` | macOS `~/Library/Application Support/music-p2p`; Linux `$XDG_DATA_HOME/music-p2p` or `~/.local/share/music-p2p` |
| `getDbPath()` | `MUSIC_P2P_DB_PATH` | `path.join(getDataDir(), 'music-p2p.db')` |
| `getDownloadsDir()` | `MUSIC_P2P_DOWNLOADS_DIR` | `path.join(getDataDir(), 'downloads')` |

Precedence per path: **explicit env var → root-relative default**. Setting `MUSIC_P2P_DATA_DIR` moves everything; setting a per-path var overrides just that one. All env vars accept an absolute path and are used as-is (no normalization beyond `path.resolve`).

Implementation sketch:

```ts
import os from 'os';
import path from 'path';

const APP_DIR = 'music-p2p';

function resolveRoot(env: NodeJS.ProcessEnv = process.env): string {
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

### 4b. Server DB wiring

- `packages/server/src/db/index.ts:13` `DB_PATH` becomes `getDbPath()`.
- `dbPathReset()` still unlinks `DB_PATH` and its `-wal`/`-shm` (unchanged logic; tests isolate via env, see §4e).
- **One-time DB migration** in `getDb()`: if the resolved DB file does not exist AND the legacy `packages/data/music-p2p.db` exists, copy it (plus any `-wal`/`-shm`) to the new location and log the move. Runs only on cold start; safe to skip if new file already exists.
- Remove the DB from git: `git rm --cached packages/data/music-p2p.db` (and ensure `-wal`/`-shm` stay ignored — already are).

### 4c. Server downloads wiring

- `packages/server/src/services/webtorrent-server.ts:40` `DOWNLOAD_DIR` becomes `getDownloadsDir()`.
- The client's `new WebTorrent({ maxConns: 100, path: DOWNLOAD_DIR })` already passes the path (recent fix); only the source of the path changes.
- `/tmp/webtorrent` legacy downloads are left as-is (temp, re-fetchable) per the approved scope.

### 4d. Docker volume relocation

In `docker-compose.yml`, replace the hardcoded `~/Documents/app-data/MusicBrainz_volume` host paths:

```yaml
services:
  metadata-db:
    volumes:
      - ${MUSIC_P2P_METADATA_DIR:-$HOME/.local/share/music-p2p/metadata}/pgdata:/var/lib/postgresql/data
  metadata:
    volumes:
      - ${MUSIC_P2P_METADATA_DIR:-$HOME/.local/share/music-p2p/metadata}:/data
```

- Container-side `MB_DATA_DIR=/data` is unchanged.
- `$HOME/.local/share/music-p2p/metadata` is the compose fallback; macOS users set `MUSIC_P2P_METADATA_DIR=~/Library/Application Support/music-p2p/metadata` (documented in `.env.example`).
- Existing cover-art/Postgres data stays put (re-fetched / re-loaded on demand per the approved scope — the metadata Postgres is already loaded in the old volume, so the user should copy the old `MusicBrainz_volume` to the new location if they want to avoid a full re-import; this is documented, not automated).

### 4e. Test isolation

The server DB tests currently share the real `packages/data/music-p2p.db`. Once the DB moves to the real app-data dir, tests must NOT wipe the user's real database. Add a `packages/server/vitest.setup.ts` (registered via `vitest.config.ts` `setupFiles`) that sets `process.env.MUSIC_P2P_DATA_DIR` to an `os.tmpdir()`-based temp dir BEFORE the `db` module is imported, so tests run isolated. `dbPathReset()` then operates on the temp dir.

### 4f. Config / env docs

- Update `packages/server/.env.example` (and root `.env.example` if it carries data-dir vars) with all four variables and macOS + Linux examples:

```
# MUSIC_P2P_DATA_DIR       # root data dir (macOS: ~/Library/Application Support/music-p2p, Linux: ~/.local/share/music-p2p)
# MUSIC_P2P_DB_PATH        # SQLite db file (default: $MUSIC_P2P_DATA_DIR/music-p2p.db)
# MUSIC_P2P_DOWNLOADS_DIR  # torrent media (default: $MUSIC_P2P_DATA_DIR/downloads)
# MUSIC_P2P_METADATA_DIR   # host path for the metadata Docker volume (default: ~/.local/share/music-p2p/metadata)
```

### 4g. Cleanup

- `packages/data/images/` is dead legacy (no code references) — leave gitignored, optionally delete.
- After migration, `packages/data/` contains only ignored leftovers; the tracked DB entry is removed.

## 5. Error handling

- Path resolvers are pure and cannot fail (env read + `path.resolve`).
- DB migration copy: wrapped in try/catch — if the legacy file can't be copied (missing/permission), log a warning and continue with a fresh DB at the new path.
- `getDb()`/`getDownloadsDir()` mkdir logic already creates parent dirs (existing `fs.mkdirSync(..., { recursive: true })` calls stay).

## 6. Testing

TDD per task. New tests:

- **`packages/server/__tests__/paths.test.ts`**: `getDataDir` (macOS/Linux/defaults via injected env), `getDbPath` (env override vs root default), `getDownloadsDir` (same), and that per-path overrides win over `MUSIC_P2P_DATA_DIR`.
- **`packages/server/__tests__/db.test.ts`**: existing tests still pass under the temp-dir isolation setup; add a migration test — seed a legacy `packages/data/music-p2p.db`, point `MUSIC_P2P_DATA_DIR` at a fresh temp dir, call `getDb()`, assert the new-path DB exists with the migrated content.
- Full run: `pnpm build && pnpm test`. Server suite runs serially (`fileParallelism: false`); after running it, touch `packages/server/src/app.ts` to resync the dev DB handle.
- Manual check: start the stack, confirm the DB and downloads appear under the app-data dir (or the configured env vars).

## 7. Docs

Update `AGENTS.md`:
- Data locations (DB, downloads, Docker volume) now live in the per-OS app-data dir; all four env vars documented.
- Server DB tests run against a temp dir via `vitest.setup.ts` (no longer touch a repo DB).
- Docker volume host path is `${MUSIC_P2P_METADATA_DIR:-~/.local/share/music-p2p/metadata}`.
