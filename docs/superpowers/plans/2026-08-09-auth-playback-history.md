# Auth, Users & Playback History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Better Auth (username + password) gating to every API/streaming route, seed a `demo`/`demo` user, and persist/play back per-user playback history with login, registration, and history pages.

**Architecture:** Better Auth is mounted on the existing Express 5 server at `/api/auth`, backed by the existing single better-sqlite3/Drizzle connection via `drizzleAdapter`. A `requireAuth` middleware gates everything else under `/api` and `/cover-art`. Client auth lives in a zustand store wrapping `better-auth/client` (same-origin through the Vite proxy, so cookies "just work"); a `play_history` table + endpoints record each `playTrack` as an event.

**Tech Stack:** better-auth (server + client), Express 5, Drizzle ORM (better-sqlite3), zustand, TanStack Router, vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-08-09-auth-playback-history-design.md`

## Global Constraints

- Express is **v5** — Better Auth must be mounted with `app.all("/api/auth/*splat", toNodeHandler(auth))` (named wildcard syntax). `"*"` does NOT match in Express 5.
- `express.json()` must be mounted **AFTER** the Better Auth handler, or auth requests hang forever ("pending").
- Server DB is a single SQLite connection (WAL). `getDb()`/`getSqliteClient()` are singletons; Better Auth's `drizzleAdapter` captures the drizzle instance at construction — in a test file that imports `../src/auth`, never call `closeDb()`/`dbPathReset()` between tests (it would orphan the adapter's connection). Vitest runs each file in its own isolated module context (`fileParallelism: false`), so each test file gets fresh singletons.
- Server tests use the temp-dir DB via `vitest.setup.ts` (`MUSIC_P2P_DATA_DIR` → `os.tmpdir()`). After running the server suite, touch `packages/server/src/app.ts` to resync the dev DB handle.
- Demo credentials: username `demo`, password `demo`.
- Password min length 4; username 3–20 chars.
- The shared package (`@music-p2p/shared`) is CommonJS and must build first (`pnpm build` handles order). Client pre-bundles it.
- Every new i18n key in `en.json` must exist (non-empty) in all 19 other locale files or the parity test fails.
- `@better-auth` API notes: sign-up server API is `auth.api.signUpEmail({ body: { username, email, password } })`; sign-in is `auth.api.signInUsername({ body: { username, password } })`; client uses `authClient.signUp.email({ username, email, password })` and `authClient.signIn.username({ username, password })`. The username plugin requires `emailAndPassword.enabled: true`.

---

### Task 1: Auth + history DB tables

**Files:**
- Modify: `packages/server/package.json` (deps)
- Modify: `packages/server/src/db/schema.ts` (add `user`, `session`, `account`, `verification`, `playHistory`)
- Modify: `packages/server/src/db/index.ts` (raw SQL `CREATE TABLE IF NOT EXISTS` + index in `initDb()`)
- Test: `packages/server/__tests__/auth-schema.test.ts`

**Interfaces:**
- Produces: Drizzle tables `schema.user`, `schema.session`, `schema.account`, `schema.verification`, `schema.playHistory` and the matching SQLite tables (`user`, `session`, `account`, `verification`, `play_history`) created by `initDb()`. The username plugin column `user.username` is unique; `play_history.user_id` FKs to `user.id` ON DELETE CASCADE.

- [ ] **Step 1: Install dependencies**

Run: `pnpm --filter @music-p2p/server add better-auth && pnpm --filter @music-p2p/server add -D supertest @types/supertest`

Verify `better-auth` appears in `packages/server/package.json` dependencies and `supertest`/`@types/supertest` in devDependencies.

- [ ] **Step 2: Write the failing schema test**

Create `packages/server/__tests__/auth-schema.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDb, getSqliteClient, initDb, closeDb, dbPathReset, schema } from '../src/db';

describe('auth schema', () => {
  beforeEach(() => { closeDb(); dbPathReset(); initDb(); });
  afterEach(() => { closeDb(); });

  it('creates the Better Auth tables and play_history', () => {
    const client = getSqliteClient();
    const tables = client.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[];
    const names = tables.map((t) => t.name);
    expect(names).toContain('user');
    expect(names).toContain('session');
    expect(names).toContain('account');
    expect(names).toContain('verification');
    expect(names).toContain('play_history');
  });

  it('enforces the play_history → user foreign key', () => {
    const db = getDb();
    expect(() => {
      db.insert(schema.playHistory).values({ userId: 'missing-user', trackId: 't', trackTitle: 'T' }).run();
    }).toThrow();
    db.insert(schema.user).values({ id: 'u1', name: 'U', email: 'u1@example.com', username: 'u1' }).run();
    const row = db.insert(schema.playHistory).values({ userId: 'u1', trackId: 't', trackTitle: 'T' }).returning().get();
    expect(row.id).toBeDefined();
  });

  it('enforces unique usernames', () => {
    const db = getDb();
    // NOTE: do NOT use 'demo' here. This test leaves its rows in the shared temp
    // DB file, and auth.test.ts expects a demo user it can sign in with — a raw
    // passwordless 'demo' row would make seedDemoUser skip seeding and break
    // the demo/demo sign-in assertion depending on file ordering.
    db.insert(schema.user).values({ id: 'u1', name: 'U', email: 'a@example.com', username: 'duo' }).run();
    expect(() => {
      db.insert(schema.user).values({ id: 'u2', name: 'U', email: 'b@example.com', username: 'duo' }).run();
    }).toThrow();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test -- auth-schema`
Expected: FAIL — "user", "session", etc. not found; `schema.playHistory` undefined.

- [ ] **Step 4: Add the Drizzle tables to `schema.ts`**

Append to `packages/server/src/db/schema.ts` (imports `sqliteTable, text, integer, index, uniqueIndex` and `sql` already exist):

```ts
const epochMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  username: text('username').unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  token: text('token').notNull().unique(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
}, (t) => [index('idx_session_user_id').on(t.userId)]);

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
}, (t) => [index('idx_account_user_id').on(t.userId)]);

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(epochMs),
}, (t) => [index('idx_verification_identifier').on(t.identifier)]);

export const playHistory = sqliteTable('play_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  trackId: text('track_id').notNull(),
  trackTitle: text('track_title').notNull(),
  trackPosition: integer('track_position'),
  albumId: text('album_id'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  albumImageUrl: text('album_image_url'),
  playedAt: text('played_at').default('CURRENT_TIMESTAMP'),
}, (t) => [index('idx_play_history_user').on(t.userId, t.playedAt)]);
```

- [ ] **Step 5: Add the raw SQL to `initDb()`**

In `packages/server/src/db/index.ts`, inside the big `database.exec(\`...\`)` block in `initDb()`, add BEFORE the existing `CREATE INDEX` statements (the auth tables must exist before `play_history` references `user`):

```sql
CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  username TEXT UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
  updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
  updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
);

CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at INTEGER,
  refresh_token_expires_at INTEGER,
  scope TEXT,
  password TEXT,
  created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
  updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
);

CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
  updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
);

CREATE TABLE IF NOT EXISTS play_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  track_title TEXT NOT NULL,
  track_position INTEGER,
  album_id TEXT,
  album_title TEXT,
  artist_name TEXT,
  album_image_url TEXT,
  played_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_play_history_user ON play_history(user_id, played_at DESC);
```

**Note on column/timestamp correctness:** these columns match the schema Better Auth's Drizzle adapter generates for sqlite (timestamps stored as INTEGER epoch-milliseconds, `email_verified` as boolean integer). The end-to-end sign-up/sign-in flow tests in Task 2 are the safety net: if the installed `better-auth` version expects a different shape (e.g. seconds), those tests fail and you fix the mode/defaults here to match the installed version.

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/server test -- auth-schema`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add packages/server/package.json pnpm-lock.yaml packages/server/src/db/schema.ts packages/server/src/db/index.ts packages/server/__tests__/auth-schema.test.ts
git commit -m "feat(server): add Better Auth + playback history tables"
```

---

### Task 2: Better Auth instance + demo user seed

**Files:**
- Create: `packages/server/src/auth.ts`
- Create: `packages/server/src/services/seed.ts`
- Modify: `.env.example` (new vars)
- Test: `packages/server/__tests__/auth.test.ts`

**Interfaces:**
- Consumes: `getDb()`, `schema` from `./db/index.js`; `getCorsOrigins()` from `./config.js`.
- Produces: `auth` (the Better Auth instance) and `seedDemoUser()` (async, idempotent). Later tasks import `auth` in `createApp.ts`/`requireAuth.ts` and call `seedDemoUser()` from `app.ts`.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/auth.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, schema } from '../src/db';
import { auth } from '../src/auth';
import { seedDemoUser } from '../src/services/seed';

describe('better-auth instance', () => {
  beforeAll(() => { initDb(); });
  afterAll(() => { closeDb(); });

  it('signs up a user with username and email', async () => {
    const res = await auth.api.signUpEmail({ body: { username: 'carol', email: 'carol@example.com', password: 'secret123' } });
    expect(res.user.username).toBe('carol');
    expect(res.user.email).toBe('carol@example.com');
  });

  it('signs in with username and returns a session cookie', async () => {
    const res = await auth.api.signInUsername({ body: { username: 'carol', password: 'secret123' } });
    const setCookie = (res.headers as Record<string, unknown>)['set-cookie'];
    expect(setCookie).toBeDefined();
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : String(setCookie)).split(';')[0];
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.username).toBe('carol');
  });

  it('seeds the demo user idempotently', async () => {
    await seedDemoUser();
    await seedDemoUser();
    const rows = getDb().select().from(schema.user).where(eq(schema.user.username, 'demo')).all();
    expect(rows).toHaveLength(1);
    const signin = await auth.api.signInUsername({ body: { username: 'demo', password: 'demo' } });
    expect((signin.headers as Record<string, unknown>)['set-cookie']).toBeDefined();
  });
});
```

**Critical:** do NOT call `closeDb()`/`dbPathReset()` inside this file — the `auth` singleton captured the drizzle connection at import time.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test -- auth`
Expected: FAIL — module `../src/auth` cannot be resolved (or sign-up errors before the tables support it).

- [ ] **Step 3: Create the auth instance**

Create `packages/server/src/auth.ts`:

```ts
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import { getDb, schema } from './db/index.js';
import { getCorsOrigins } from './config.js';

export const auth = betterAuth({
  appName: 'Music P2P',
  secret: process.env.BETTER_AUTH_SECRET || 'music-p2p-insecure-dev-secret',
  baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:3001',
  trustedOrigins: getCorsOrigins(),
  database: drizzleAdapter(getDb(), { provider: 'sqlite', schema }),
  session: { expiresIn: 60 * 60 * 24 * 7 },
  emailAndPassword: { enabled: true, minPasswordLength: 4 },
  plugins: [
    username({
      minUsernameLength: 3,
      maxUsernameLength: 20,
      emailEnabled: true,
    }),
  ],
});
```

If `emailEnabled` is not a recognized option in the installed version's types, drop it and keep the rest (the register page sends a placeholder email instead — Task 6 handles that).

- [ ] **Step 4: Create the demo seed**

Create `packages/server/src/services/seed.ts`:

```ts
import { eq } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import { auth } from '../auth.js';
import { createChild } from '../logger.js';

const log = createChild('seed');

export async function seedDemoUser(): Promise<void> {
  const existing = getDb().select().from(schema.user).where(eq(schema.user.username, 'demo')).get();
  if (existing) return;
  try {
    await auth.api.signUpEmail({
      body: { username: 'demo', email: 'demo@example.com', password: 'demo' },
    });
    log.info('Seeded demo user (demo/demo)');
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'Demo user seed failed');
  }
}
```

- [ ] **Step 5: Update `.env.example`**

Add to `.env.example`:

```bash
# Better Auth
BETTER_AUTH_SECRET=music-p2p-insecure-dev-secret
BETTER_AUTH_URL=http://localhost:3001
# Per-user playback history cap (entries kept, oldest pruned first)
PLAY_HISTORY_MAX=500
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/server test -- auth`
Expected: PASS (3 tests). If sign-up/sign-in fail on timestamp or column shape, compare against the installed version's generated schema (`npx @better-auth/cli generate --config packages/server/src/auth.ts --adapter drizzle --dialect sqlite --output /tmp/auth-schema.ts`) and fix Task 1's column definitions to match, then re-run.

- [ ] **Step 7: Commit**

```bash
git add packages/server/src/auth.ts packages/server/src/services/seed.ts packages/server/__tests__/auth.test.ts .env.example
git commit -m "feat(server): Better Auth instance + demo user seed"
```

---

### Task 3: Express wiring — `createApp()`, `requireAuth`, auth handler mount

**Files:**
- Create: `packages/server/src/createApp.ts`
- Create: `packages/server/src/middleware/requireAuth.ts`
- Create: `packages/server/src/types/express.d.ts`
- Modify: `packages/server/src/app.ts`
- Test: `packages/server/__tests__/gating.test.ts`

**Interfaces:**
- Consumes: `auth` from `../auth.js`; existing routers; `getCorsOrigins`/`getRateLimitConfig` from `./config.js`; `initDb`/`pruneTorrents` from `./db/index.js`.
- Produces: `createApp(): Express` (no listen — testable), `requireAuth` middleware (sets `res.locals.user` / `res.locals.session`). `app.ts` becomes the entry that calls `createApp()`, seeds, and listens.
- Note: `/api/history` router is added in Task 4 — do NOT import it here yet.

- [ ] **Step 1: Write the failing gating test**

Create `packages/server/__tests__/gating.test.ts`:

```ts
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/createApp';
import { closeDb } from '../src/db';
import type { Express } from 'express';

let app: Express;
let agent: ReturnType<typeof request.agent>;

beforeAll(() => { app = createApp(); agent = request.agent(app); });
afterAll(() => { closeDb(); });

describe('auth gating', () => {
  it('keeps /health and /api/auth public', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get('/api/auth/ok')).status).toBe(200);
  });

  it('returns 401 for gated routes without a session', async () => {
    const res = await request(app).get('/api/torrent/status');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Unauthorized');
  });

  it('serves gated routes after signing up', async () => {
    const signup = await agent.post('/api/auth/sign-up/email').send({
      username: 'alice',
      email: 'alice@example.com',
      password: 'secret123',
    });
    expect(signup.status).toBe(200);
    const res = await agent.get('/api/torrent/status');
    expect(res.status).toBe(200);
  });
});
```

**Critical:** do NOT call `closeDb()`/`dbPathReset()` mid-file (adapter captured the connection). `createApp()` calls `initDb()` itself.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test -- gating`
Expected: FAIL — `../src/createApp` cannot be resolved.

- [ ] **Step 3: Create the `requireAuth` middleware**

Create `packages/server/src/middleware/requireAuth.ts`:

```ts
import { fromNodeHeaders } from 'better-auth/node';
import type { Request, Response, NextFunction } from 'express';
import { auth } from '../auth.js';

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    res.locals.user = session.user;
    res.locals.session = session;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}
```

- [ ] **Step 4: Create the Express type augmentation**

Create `packages/server/src/types/express.d.ts`:

```ts
import type { Session, User } from 'better-auth';

declare global {
  namespace Express {
    interface Locals {
      user: User;
      session: Session;
    }
  }
}

export {};
```

If `Session`/`User` are not exported by the installed `better-auth` version, replace them with minimal local interfaces (`{ id: string; email: string; username?: string }` and `{ user: { id: string } }`) — adjust `requireAuth.ts`'s `res.locals` usage to match.

- [ ] **Step 5: Create `createApp.ts`**

Create `packages/server/src/createApp.ts`:

```ts
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './auth.js';
import { requireAuth } from './middleware/requireAuth.js';
import { getCorsOrigins, getRateLimitConfig } from './config.js';
import { initDb, pruneTorrents } from './db/index.js';
import { searchRouter } from './routes/search.js';
import { torrentRouter } from './routes/torrent.js';
import { streamRouter } from './routes/stream.js';
import { artistRouter } from './routes/artist.js';
import { coverArtRouter } from './routes/coverArt.js';
import { getActiveHashes, getTorrentStatus } from './services/webtorrent-server.js';
import { logger } from './logger.js';

export function createApp(): express.Express {
  const app = express();
  const { global: globalLimiter, play: playLimiter } = getRateLimitConfig();

  app.use(cors({ origin: getCorsOrigins() }));
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
  app.disable('etag');

  app.use('/api', rateLimit(globalLimiter));
  app.use('/cover-art', rateLimit(globalLimiter));
  app.use('/api/torrent/play', rateLimit(playLimiter));
  app.use('/api/torrent/preload', rateLimit(playLimiter));

  initDb();
  const pruned = pruneTorrents(parseInt(process.env.TORRENT_CACHE_TTL_DAYS || '30', 10));
  if (pruned > 0) logger.info({ pruned }, 'Pruned stale torrents');

  // Better Auth must be mounted BEFORE express.json() (body parsing conflicts).
  app.all('/api/auth/*splat', toNodeHandler(auth));

  app.use(express.json());

  app.use('/api', requireAuth);
  app.use('/cover-art', requireAuth);

  app.use('/api/search', searchRouter);
  app.use('/api/torrent', torrentRouter);
  app.use('/api/torrent/stream', streamRouter);
  app.use('/api/artists', artistRouter);
  app.use('/cover-art', coverArtRouter);

  // Debug: list active torrents. Moved here from old app.ts so the gating tests
  // (which assert /api/torrent/status returns 200 after sign-in) keep working.
  app.get('/api/torrent/status', (_req, res) => {
    const hashes = getActiveHashes();
    res.json(hashes.map((h) => getTorrentStatus(h)).filter(Boolean));
  });

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });

  return app;
}
```

- [ ] **Step 6: Rewrite `app.ts` as the entry point**

Replace the contents of `packages/server/src/app.ts`:

```ts
import 'dotenv/config'; // MUST stay first so .env vars (CORS_ORIGINS, BETTER_AUTH_SECRET, ...) load before servers start
import { createApp } from './createApp.js';
import http from 'http';
import { seedDemoUser } from './services/seed.js';
import { logger } from './logger.js';

process.on('uncaughtException', (err) => {
  logger.error({ err: err.message, stack: err.stack }, 'uncaughtException');
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  logger.error({ err: err instanceof Error ? err.message : String(err) }, 'unhandledRejection');
});

const app = createApp();
const server = http.createServer(app);
const PORT = parseInt(process.env.PORT || '3001', 10);

void seedDemoUser().catch(() => {});

server.listen(PORT, () => {
  logger.info({ port: PORT }, 'Server running');
});

export default app;
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/server test -- gating`
Expected: PASS (3 tests).

- [ ] **Step 8: Full server suite sanity check**

Run: `pnpm --filter @music-p2p/server test`
Expected: all existing + new tests pass. If an existing test imports `../src/app` (module-level side effects), it now hits the real auth wiring — fix any test that regresses by importing `createApp` from `../src/createApp` instead. After the suite, run `touch packages/server/src/app.ts` to resync the dev DB handle.

- [ ] **Step 9: Commit**

```bash
git add packages/server/src/createApp.ts packages/server/src/middleware/requireAuth.ts packages/server/src/types/express.d.ts packages/server/src/app.ts packages/server/__tests__/gating.test.ts
git commit -m "feat(server): gate all API routes behind a Better Auth session"
```

---

### Task 4: Playback history endpoints

**Files:**
- Create: `packages/server/src/routes/history.ts`
- Modify: `packages/server/src/createApp.ts` (mount `historyRouter` at `/api/history`)
- Test: `packages/server/__tests__/history.test.ts`

**Interfaces:**
- Consumes: `res.locals.user` (set by `requireAuth`), `schema.playHistory`, env `PLAY_HISTORY_MAX`.
- Produces: `historyRouter` with `POST /`, `GET /`, `DELETE /:id`, `DELETE /`. `createApp` mounts it — all history routes are already gated by `requireAuth`.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/history.test.ts`:

```ts
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/createApp';
import { closeDb } from '../src/db';
import type { Express } from 'express';

process.env.PLAY_HISTORY_MAX = '3';

let app: Express;

async function registerUser(agent: ReturnType<typeof request.agent>, username: string, email: string) {
  const res = await agent.post('/api/auth/sign-up/email').send({ username, email, password: 'secret123' });
  expect(res.status).toBe(200);
}

beforeAll(() => { app = createApp(); });
afterAll(() => { closeDb(); });

describe('playback history', () => {
  it('records a play event for the signed-in user and lists it newest-first', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'dave', 'dave@example.com');
    const created = await agent.post('/api/history').send({
      trackId: 't1', trackTitle: 'One', trackPosition: 1, albumId: 'a1', albumTitle: 'A', artistName: 'D',
    });
    expect(created.status).toBe(201);
    const list = await agent.get('/api/history');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].trackTitle).toBe('One');
  });

  it('requires auth and a valid body', async () => {
    expect((await request(app).post('/api/history').send({ trackId: 't', trackTitle: 'T' })).status).toBe(401);
    const agent = request.agent(app);
    await registerUser(agent, 'eve', 'eve@example.com');
    expect((await agent.post('/api/history').send({ trackId: 't' })).status).toBe(400);
  });

  it('isolates history between users', async () => {
    const alice = request.agent(app);
    const bob = request.agent(app);
    await registerUser(alice, 'alice2', 'alice2@example.com');
    await registerUser(bob, 'bob2', 'bob2@example.com');
    await alice.post('/api/history').send({ trackId: 't1', trackTitle: 'Secret' });
    const bobList = await bob.get('/api/history');
    expect(bobList.body.items).toHaveLength(0);
  });

  it('deletes a single owned entry and 404s on foreign ids', async () => {
    const owner = request.agent(app);
    await registerUser(owner, 'erin', 'erin@example.com');
    const created = await owner.post('/api/history').send({ trackId: 't', trackTitle: 'T' });
    const other = request.agent(app);
    await registerUser(other, 'frank', 'frank@example.com');
    expect((await other.delete(`/api/history/${created.body.id}`)).status).toBe(404);
    expect((await owner.delete(`/api/history/${created.body.id}`)).status).toBe(204);
  });

  it('prunes the oldest entries beyond PLAY_HISTORY_MAX', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'gina', 'gina@example.com');
    for (let i = 0; i < 5; i++) {
      await agent.post('/api/history').send({ trackId: `t${i}`, trackTitle: `T${i}` });
    }
    const list = await agent.get('/api/history');
    expect(list.body.items.map((i: { trackTitle: string }) => i.trackTitle)).toEqual(['T4', 'T3', 'T2']);
  });

  it('clears all history for the user', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'henry', 'henry@example.com');
    await agent.post('/api/history').send({ trackId: 't', trackTitle: 'T' });
    expect((await agent.delete('/api/history')).status).toBe(204);
    const list = await agent.get('/api/history');
    expect(list.body.items).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test -- history`
Expected: FAIL — `../src/routes/history` cannot be resolved.

- [ ] **Step 3: Create the history router**

Create `packages/server/src/routes/history.ts`:

```ts
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';

const router = Router();

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

// Read lazily so tests can override PLAY_HISTORY_MAX after module load.
function maxHistory(): number {
  return Math.max(parseInt(process.env.PLAY_HISTORY_MAX || '500', 10), 1);
}

function pruneForUser(userId: string): void {
  const db = getDb();
  const rows = db.select({ id: schema.playHistory.id }).from(schema.playHistory)
    .where(eq(schema.playHistory.userId, userId))
    .orderBy(desc(schema.playHistory.playedAt), desc(schema.playHistory.id))
    .all();
  if (rows.length <= maxHistory()) return;
  for (const row of rows.slice(maxHistory())) {
    db.delete(schema.playHistory).where(eq(schema.playHistory.id, row.id)).run();
  }
}

router.post('/', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const { trackId, trackTitle, trackPosition, albumId, albumTitle, artistName, albumImageUrl } = req.body ?? {};
  if (!trackId || !trackTitle) {
    res.status(400).json({ error: 'trackId and trackTitle are required' });
    return;
  }
  const row = getDb().insert(schema.playHistory).values({
    userId: user.id,
    trackId: String(trackId),
    trackTitle: String(trackTitle),
    trackPosition: trackPosition != null ? Number(trackPosition) : null,
    albumId: albumId ?? null,
    albumTitle: albumTitle ?? null,
    artistName: artistName ?? null,
    albumImageUrl: albumImageUrl ?? null,
  }).returning().get();
  pruneForUser(user.id);
  res.status(201).json({ id: row.id, playedAt: row.playedAt });
});

router.get('/', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const offset = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
  const db = getDb();
  const items = db.select().from(schema.playHistory)
    .where(eq(schema.playHistory.userId, user.id))
    .orderBy(desc(schema.playHistory.playedAt), desc(schema.playHistory.id))
    .limit(limit).offset(offset).all();
  const total = db.$count(schema.playHistory, eq(schema.playHistory.userId, user.id));
  res.json({ items, total });
});

router.delete('/', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  getDb().delete(schema.playHistory).where(eq(schema.playHistory.userId, user.id)).run();
  res.status(204).end();
});

router.delete('/:id', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) { res.status(400).json({ error: 'Invalid id' }); return; }
  const result = getDb().delete(schema.playHistory)
    .where(and(eq(schema.playHistory.id, id), eq(schema.playHistory.userId, user.id))).run();
  if (result.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.status(204).end();
});

export const historyRouter = router;
```

- [ ] **Step 4: Mount the router**

In `packages/server/src/createApp.ts`, add the import and mount (before `coverArtRouter`):

```ts
import { historyRouter } from './routes/history.js';
// ...
app.use('/api/history', historyRouter);
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/server test -- history`
Expected: PASS (6 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/routes/history.ts packages/server/src/createApp.ts packages/server/__tests__/history.test.ts
git commit -m "feat(server): per-user playback history endpoints with pruning"
```

---

### Task 5: Shared type + client auth client + auth store

**Files:**
- Modify: `packages/shared/src/types.ts` (`PlayHistoryEntry`)
- Modify: `packages/client/package.json` (add `better-auth`)
- Create: `packages/client/src/lib/auth-client.ts`
- Create: `packages/client/src/stores/authStore.ts`
- Test: `packages/client/__tests__/authStore.test.ts`

**Interfaces:**
- Consumes: `better-auth/client` (`createAuthClient`), `better-auth/client/plugins` (`usernameClient`).
- Produces: `PlayHistoryEntry` (shared), `authClient` (client singleton), and zustand `useAuthStore` with `{ user, isLoading }`, `ensureSessionLoaded()`, `signIn(username, password)`, `register(username, password, email?)`, `signOut()`. Used by router guards (Task 6), Header (Task 8).

- [ ] **Step 1: Add the shared type**

Add to `packages/shared/src/types.ts` (re-exported automatically by `index.ts`):

```ts
export interface PlayHistoryEntry {
  id: number;
  trackId: string;
  trackTitle: string;
  trackPosition: number | null;
  albumId: string | null;
  albumTitle: string | null;
  artistName: string | null;
  albumImageUrl: string | null;
  playedAt: string;
}
```

- [ ] **Step 2: Install the client dependency**

Run: `pnpm --filter @music-p2p/client add better-auth`

- [ ] **Step 3: Write the failing store test**

Create `packages/client/__tests__/authStore.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useAuthStore } from '@/stores/authStore';
import { authClient } from '@/lib/auth-client';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('@/lib/auth-client', () => ({
  authClient: {
    getSession: mocks.getSession,
    signIn: { username: mocks.signIn },
    signUp: { email: mocks.signUp },
    signOut: mocks.signOut,
  },
}));

const sessionUser = { id: 'u1', username: 'demo', email: 'demo@example.com' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue({ data: { user: sessionUser } });
  useAuthStore.setState({ user: null, isLoading: true });
});

describe('authStore', () => {
  it('loads the session once and exposes the user', async () => {
    await useAuthStore.getState().ensureSessionLoaded();
    expect(useAuthStore.getState().user?.username).toBe('demo');
    expect(useAuthStore.getState().isLoading).toBe(false);
    await useAuthStore.getState().ensureSessionLoaded();
    expect(mocks.getSession).toHaveBeenCalledTimes(1);
  });

  it('signs in with username and refreshes the session', async () => {
    mocks.signIn.mockResolvedValue(undefined);
    await useAuthStore.getState().signIn('demo', 'demo');
    expect(mocks.signIn).toHaveBeenCalledWith({ username: 'demo', password: 'demo' });
    expect(useAuthStore.getState().user?.username).toBe('demo');
  });

  it('registers with an optional email and auto-signs-in', async () => {
    mocks.signUp.mockResolvedValue(undefined);
    await useAuthStore.getState().register('newbie', 'secret123');
    expect(mocks.signUp).toHaveBeenCalledWith({ username: 'newbie', email: 'newbie@localhost', password: 'secret123' });
    expect(useAuthStore.getState().user?.username).toBe('demo');
  });

  it('signs out and clears the user', async () => {
    await useAuthStore.getState().ensureSessionLoaded();
    mocks.signOut.mockResolvedValue(undefined);
    await useAuthStore.getState().signOut();
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user).toBeNull();
  });
});
```

- [ ] **Step 4: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/client test -- authStore`
Expected: FAIL — `@/lib/auth-client` / `@/stores/authStore` cannot be resolved.

- [ ] **Step 5: Create the client auth client**

Create `packages/client/src/lib/auth-client.ts`:

```ts
import { createAuthClient } from 'better-auth/client';
import { usernameClient } from 'better-auth/client/plugins';

// baseURL is relative and same-origin: Vite proxies /api to the Express server,
// so the session cookie flows automatically.
export const authClient = createAuthClient({
  baseURL: '/api/auth',
  plugins: [usernameClient()],
});
```

- [ ] **Step 6: Create the auth store**

Create `packages/client/src/stores/authStore.ts`:

```ts
import { create } from 'zustand';
import { authClient } from '@/lib/auth-client';

interface AuthUser {
  id: string;
  email: string;
  name: string;
  username?: string;
}

interface AuthState {
  user: AuthUser | null;
  isLoading: boolean;
  ensureSessionLoaded: () => Promise<void>;
  signIn: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, email?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isLoading: true,

  ensureSessionLoaded: async () => {
    if (!get().isLoading) return;
    try {
      const { data } = await authClient.getSession();
      set({ user: (data?.user as AuthUser | undefined) ?? null });
    } catch {
      set({ user: null });
    } finally {
      set({ isLoading: false });
    }
  },

  signIn: async (username, password) => {
    await authClient.signIn.username({ username, password });
    // Re-arm the load flag: if the guard already loaded a (null) session once,
    // ensureSessionLoaded() would otherwise return immediately without
    // re-fetching and the user would never appear in the store.
    set({ isLoading: true });
    await get().ensureSessionLoaded();
  },

  register: async (username, password, email) => {
    await authClient.signUp.email({
      username,
      email: email || `${username}@localhost`,
      password,
    });
    set({ isLoading: true });
    await get().ensureSessionLoaded();
  },

  signOut: async () => {
    try { await authClient.signOut(); } catch { /* best-effort */ }
    set({ user: null });
  },
}));
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test -- authStore`
Expected: PASS (4 tests).

- [ ] **Step 8: Build shared + client to catch type errors**

Run: `pnpm --filter @music-p2p/shared build && pnpm --filter @music-p2p/client build`
Expected: builds without errors.

- [ ] **Step 9: Commit**

```bash
git add packages/shared/src/types.ts packages/client/package.json pnpm-lock.yaml packages/client/src/lib/auth-client.ts packages/client/src/stores/authStore.ts packages/client/__tests__/authStore.test.ts
git commit -m "feat(client): auth client + auth store + shared PlayHistoryEntry type"
```

---

### Task 6: Router gating + login/register pages

**Files:**
- Create: `packages/client/src/lib/routeGuards.ts`
- Create: `packages/client/src/components/auth/LoginPage.tsx`
- Create: `packages/client/src/components/auth/RegisterPage.tsx`
- Modify: `packages/client/src/router.tsx` (guards + new routes)
- Test: `packages/client/__tests__/LoginPage.test.tsx`, `packages/client/__tests__/RegisterPage.test.tsx`

**Interfaces:**
- Consumes: `useAuthStore` (`ensureSessionLoaded`, `signIn`, `register`), UI atoms (`Button`, `Input`, `Card*`), `showError`.
- Produces: routes `/login`, `/register`; `requireAuthBeforeLoad()` and `guestOnlyBeforeLoad()` guard functions used by `router.tsx`.
- Note: guards are applied **per protected route** (not on the root route) — a root-level guard would redirect unauthenticated users to `/login` from `/login` itself (redirect loop).

- [ ] **Step 1: Write the failing login page test**

Create `packages/client/__tests__/LoginPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LoginPage } from '@/components/auth/LoginPage';

const mocks = vi.hoisted(() => ({ signIn: vi.fn() }));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ signIn: mocks.signIn }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ history: { push: vi.fn() } }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('LoginPage', () => {
  it('signs in with the entered username and password', async () => {
    mocks.signIn.mockResolvedValue(undefined);
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'demo' } });
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'demo' } });
    fireEvent.click(screen.getByRole('button', { name: 'auth.signIn' }));
    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledWith('demo', 'demo'));
  });

  it('fills the demo credentials when the demo button is clicked', () => {
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'auth.useDemo' }));
    expect((screen.getByLabelText('auth.username') as HTMLInputElement).value).toBe('demo');
    expect((screen.getByLabelText('auth.password') as HTMLInputElement).value).toBe('demo');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/client test -- LoginPage`
Expected: FAIL — module not resolved.

- [ ] **Step 3: Create the route guards**

Create `packages/client/src/lib/routeGuards.ts`:

```ts
import { useAuthStore } from '@/stores/authStore';

export async function requireAuthBeforeLoad() {
  await useAuthStore.getState().ensureSessionLoaded();
  if (!useAuthStore.getState().user) {
    return { redirect: { to: '/login' } };
  }
}

export async function guestOnlyBeforeLoad() {
  await useAuthStore.getState().ensureSessionLoaded();
  if (useAuthStore.getState().user) {
    return { redirect: { to: '/' } };
  }
}
```

- [ ] **Step 4: Create the Login page**

Create `packages/client/src/components/auth/LoginPage.tsx`:

```tsx
import { useState } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/stores/authStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { showError } from '@/lib/toast';

export function LoginPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const signIn = useAuthStore((s) => s.signIn);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setSubmitting(true);
    try {
      await signIn(username.trim(), password);
      router.history.push('/');
    } catch {
      showError(t('auth.invalidCredentials'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t('auth.loginTitle')}</CardTitle>
          <CardDescription>{t('auth.login')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              aria-label={t('auth.username')}
              placeholder={t('auth.username')}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
            />
            <Input
              aria-label={t('auth.password')}
              placeholder={t('auth.password')}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
            <Button type="submit" className="w-full" disabled={submitting}>{t('auth.signIn')}</Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => { setUsername('demo'); setPassword('demo'); }}>
              {t('auth.useDemo')}
            </Button>
          </form>
          <p className="mt-4 text-sm text-muted-foreground">
            {t('auth.noAccount')}{' '}
            <Link to="/register" className="text-foreground underline">{t('auth.createOne')}</Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
```

- [ ] **Step 5: Create the Register page**

Create `packages/client/src/components/auth/RegisterPage.tsx`:

```tsx
import { useState } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/stores/authStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { showError } from '@/lib/toast';

export function RegisterPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const register = useAuthStore((s) => s.register);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    if (password !== confirm) {
      showError(t('auth.passwordsDontMatch'));
      return;
    }
    setSubmitting(true);
    try {
      await register(username.trim(), password, email.trim() || undefined);
      router.history.push('/');
    } catch {
      showError(t('auth.usernameTaken'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t('auth.registerTitle')}</CardTitle>
          <CardDescription>{t('auth.register')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              aria-label={t('auth.username')}
              placeholder={t('auth.username')}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
            />
            <Input
              aria-label={t('auth.emailOptional')}
              placeholder={t('auth.emailOptional')}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
            <Input
              aria-label={t('auth.password')}
              placeholder={t('auth.password')}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
            <Input
              aria-label={t('auth.confirmPassword')}
              placeholder={t('auth.confirmPassword')}
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
            <Button type="submit" className="w-full" disabled={submitting}>{t('auth.signUp')}</Button>
          </form>
          <p className="mt-4 text-sm text-muted-foreground">
            {t('auth.haveAccount')}{' '}
            <Link to="/login" className="text-foreground underline">{t('auth.logInInstead')}</Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
```

- [ ] **Step 6: Register the routes + guards**

Replace `packages/client/src/router.tsx` with:

```tsx
import { createRouter, createRoute } from '@tanstack/react-router';
import { Route as rootRoute } from './__root';
import { SearchPage } from './components/search/SearchPage';
import { ArtistPage } from './components/artist/ArtistPage';
import { AlbumPage } from './components/album/AlbumPage';
import { SettingsPage } from './components/settings/SettingsPage';
import { LoginPage } from './components/auth/LoginPage';
import { RegisterPage } from './components/auth/RegisterPage';
import { HistoryPage } from './components/history/HistoryPage';
import { requireAuthBeforeLoad, guestOnlyBeforeLoad } from './lib/routeGuards';

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', beforeLoad: requireAuthBeforeLoad, component: SearchPage });
const artistRoute = createRoute({ getParentRoute: () => rootRoute, path: 'artist/$id', beforeLoad: requireAuthBeforeLoad, component: ArtistPage });
const albumRoute = createRoute({ getParentRoute: () => rootRoute, path: 'album/$id', beforeLoad: requireAuthBeforeLoad, component: AlbumPage });
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: 'settings', beforeLoad: requireAuthBeforeLoad, component: SettingsPage });
const historyRoute = createRoute({ getParentRoute: () => rootRoute, path: 'history', beforeLoad: requireAuthBeforeLoad, component: HistoryPage });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: 'login', beforeLoad: guestOnlyBeforeLoad, component: LoginPage });
const registerRoute = createRoute({ getParentRoute: () => rootRoute, path: 'register', beforeLoad: guestOnlyBeforeLoad, component: RegisterPage });

const routeTree = rootRoute.addChildren([indexRoute, artistRoute, albumRoute, settingsRoute, historyRoute, loginRoute, registerRoute]);

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export { router, artistRoute, albumRoute, settingsRoute };
```

This references `HistoryPage` before it exists — create a minimal stub first so the router compiles:

Create `packages/client/src/components/history/HistoryPage.tsx` (stub; full implementation in Task 8):

```tsx
export function HistoryPage() {
  return null;
}
```

If TypeScript complains that `beforeLoad`'s return type (`{ redirect } | undefined`) is not assignable, annotate each guard's return as `ReturnType<typeof requireAuthBeforeLoad> | Promise<ReturnType<typeof requireAuthBeforeLoad>>` in the route options, or cast at the call site with `as Parameters<typeof createRoute>[0]['beforeLoad']`-compatible types — resolve to whatever the installed TanStack Router version accepts.

- [ ] **Step 7: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test -- LoginPage`
Expected: PASS (2 tests).

- [ ] **Step 8: Register page test**

Create `packages/client/__tests__/RegisterPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RegisterPage } from '@/components/auth/RegisterPage';

const mocks = vi.hoisted(() => ({ register: vi.fn() }));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ register: mocks.register }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ history: { push: vi.fn() } }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('RegisterPage', () => {
  it('registers with username, email and matching passwords', async () => {
    mocks.register.mockResolvedValue(undefined);
    render(<RegisterPage />);
    fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'newbie' } });
    fireEvent.change(screen.getByLabelText('auth.emailOptional'), { target: { value: 'n@example.com' } });
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'secret123' } });
    fireEvent.change(screen.getByLabelText('auth.confirmPassword'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'auth.signUp' }));
    await waitFor(() => expect(mocks.register).toHaveBeenCalledWith('newbie', 'secret123', 'n@example.com'));
  });

  it('blocks submission when passwords do not match', async () => {
    render(<RegisterPage />);
    fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'newbie' } });
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'secret123' } });
    fireEvent.change(screen.getByLabelText('auth.confirmPassword'), { target: { value: 'different' } });
    fireEvent.click(screen.getByRole('button', { name: 'auth.signUp' }));
    await waitFor(() => expect(mocks.register).not.toHaveBeenCalled());
  });
});
```

Run: `pnpm --filter @music-p2p/client test -- RegisterPage`
Expected: PASS (2 tests).

- [ ] **Step 9: Typecheck + commit**

Run: `pnpm --filter @music-p2p/client build`
Expected: builds.

```bash
git add packages/client/src/lib/routeGuards.ts packages/client/src/components/auth/LoginPage.tsx packages/client/src/components/auth/RegisterPage.tsx packages/client/src/components/history/HistoryPage.tsx packages/client/src/router.tsx packages/client/__tests__/LoginPage.test.tsx packages/client/__tests__/RegisterPage.test.tsx
git commit -m "feat(client): login/register pages + per-route auth guards"
```

---

### Task 7: Record playback history from the player

**Files:**
- Modify: `packages/client/src/api/index.ts` (add `recordPlayEvent`)
- Modify: `packages/client/src/stores/playerStore.ts` (call it in `playTrack`)
- Modify: existing playerStore tests that invoke `playTrack` and don't already mock `@/api`
- Test: `packages/client/__tests__/playerStore.test.ts` (extend)

**Interfaces:**
- Consumes: `Track` fields (`id`, `title`, `position`), `artistName`/`albumTitle` params already in `playTrack` scope, `get().albumImageUrl`.
- Produces: `recordPlayEvent(data): void` (fire-and-forget) in `@/api`; every `playTrack` invocation emits one history event.

- [ ] **Step 1: Write the failing assertion**

In `packages/client/__tests__/playerStore.test.ts`, at the top add the mock (the file currently does not mock `@/api`):

```ts
const recordPlayEvent = vi.hoisted(() => vi.fn());
vi.mock('@/api', () => ({ playTrack: vi.fn(), preloadAlbum: vi.fn(), recordPlayEvent }));
```

Then add a test inside the existing `describe` block (match the file's existing fixture style for building a `playTrack` call — reuse the same `FakeWebTorrent`/client setup the other tests use):

```ts
it('records a play event when a track starts', async () => {
  // reuse the same setup as the existing playTrack tests in this file
  // (client initialized, torrentData fixture), then:
  await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track], 'img.png');
  expect(recordPlayEvent).toHaveBeenCalledWith(expect.objectContaining({ trackTitle: track.title }));
});
```

Do the same for the other playerStore test files that invoke `playTrack` and lack an `@/api` mock — `playerStoreP2P.test.ts`, `playerStoreTorrentFile.test.ts` (and `playerStoreNextPrev.test.ts` already mocks `@/api`, so just add `recordPlayEvent` to its mock factory). For each, add the `vi.hoisted`/`vi.mock` lines above and (optionally) the same assertion.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/client test -- playerStore`
Expected: FAIL — `recordPlayEvent is not a function` (or the spy is never called).

- [ ] **Step 3: Add `recordPlayEvent` to the API module**

In `packages/client/src/api/index.ts`, add:

```ts
export interface RecordPlayEventInput {
  trackId: string;
  trackTitle: string;
  trackPosition?: number | null;
  albumId?: string | null;
  albumTitle?: string | null;
  artistName?: string | null;
  albumImageUrl?: string | null;
}

export function recordPlayEvent(data: RecordPlayEventInput): void {
  try {
    void api.post('/history', data).catch(() => {});
  } catch {
    /* never block playback */
  }
}
```

- [ ] **Step 4: Call it from `playTrack`**

In `packages/client/src/stores/playerStore.ts`:
- Add to the imports: `import { recordPlayEvent } from '@/api';`
- At the very top of `playTrack` (before any `await`), after computing `index`:

```ts
recordPlayEvent({
  trackId: track.id,
  trackTitle: track.title,
  trackPosition: track.position,
  albumId: (track as { albumId?: string }).albumId ?? null,
  albumTitle,
  artistName: artist,
  albumImageUrl: get().albumImageUrl ?? null,
});
```

(No albumId is required — the history row stores it as NULL when absent.)

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test -- playerStore`
Expected: PASS (all playerStore suites, including the new assertion).

- [ ] **Step 6: Commit**

```bash
git add packages/client/src/api/index.ts packages/client/src/stores/playerStore.ts packages/client/__tests__/playerStore.test.ts packages/client/__tests__/playerStoreP2P.test.ts packages/client/__tests__/playerStoreTorrentFile.test.ts packages/client/__tests__/playerStoreNextPrev.test.ts
git commit -m "feat(client): record playback history on every track start"
```

---

### Task 8: History page + header user menu

**Files:**
- Modify: `packages/client/src/components/history/HistoryPage.tsx` (replace stub)
- Modify: `packages/client/src/api/index.ts` (add `getHistory`, `deleteHistoryEntry`, `clearHistory`)
- Modify: `packages/client/src/components/layout/Header.tsx` (history link + user menu)
- Test: `packages/client/__tests__/HistoryPage.test.tsx`

**Interfaces:**
- Consumes: `PlayHistoryEntry` (shared), `getHistory()`/`deleteHistoryEntry(id)`/`clearHistory()` from `@/api`, `usePlayerStore.playTrack`, `playTrackApi` from `@/api`.
- Produces: `/history` page (list + replay + delete + clear) and a Header history link + username/sign-out.

- [ ] **Step 1: Write the failing history page test**

Create `packages/client/__tests__/HistoryPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { HistoryPage } from '@/components/history/HistoryPage';

const mocks = vi.hoisted(() => ({
  getHistory: vi.fn(),
  deleteHistoryEntry: vi.fn(),
  clearHistory: vi.fn(),
  playTrack: vi.fn(),
  playTrackAction: vi.fn(),
}));

vi.mock('@/api', () => ({
  getHistory: mocks.getHistory,
  deleteHistoryEntry: mocks.deleteHistoryEntry,
  clearHistory: mocks.clearHistory,
  playTrack: mocks.playTrack,
  PlayError: class PlayError extends Error {},
}));
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: (selector: (s: unknown) => unknown) => selector({ playTrack: mocks.playTrackAction }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

const entry = {
  id: 1, trackId: 't1', trackTitle: 'Song One', trackPosition: 1,
  albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', albumImageUrl: null, playedAt: '2026-08-09 10:00:00',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getHistory.mockResolvedValue({ items: [entry], total: 1 });
});

describe('HistoryPage', () => {
  it('renders history newest-first and the empty state', async () => {
    render(<HistoryPage />);
    expect(await screen.findByText('Song One')).toBeInTheDocument();
    mocks.getHistory.mockResolvedValue({ items: [], total: 0 });
    render(<HistoryPage />);
    expect(await screen.findAllByText('history.empty')).not.toHaveLength(0);
  });

  it('replays a track via the player', async () => {
    mocks.playTrack.mockResolvedValue({ torrentHash: 'h', files: [], selectedFileIndex: 0, magnetUri: '' });
    render(<HistoryPage />);
    await screen.findByText('Song One');
    fireEvent.click(screen.getByText('Song One'));
    await waitFor(() => expect(mocks.playTrack).toHaveBeenCalledWith('t1', 'a1', 'Song One', 'Artist', 'Album', 1));
  });

  it('deletes an entry optimistically', async () => {
    mocks.deleteHistoryEntry.mockResolvedValue(undefined);
    render(<HistoryPage />);
    await screen.findByText('Song One');
    fireEvent.click(screen.getByRole('button', { name: 'history.remove' }));
    await waitFor(() => expect(mocks.deleteHistoryEntry).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.queryByText('Song One')).not.toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/client test -- HistoryPage`
Expected: FAIL — `getHistory` missing / stub returns nothing.

- [ ] **Step 3: Add history API helpers**

In `packages/client/src/api/index.ts`, add:

```ts
import type { PlayHistoryEntry } from '@music-p2p/shared';

export interface HistoryListResult {
  items: PlayHistoryEntry[];
  total: number;
}

export async function getHistory(limit = 100, offset = 0): Promise<HistoryListResult> {
  const response = await api.get('/history', { params: { limit, offset } });
  return response.data as HistoryListResult;
}

export async function deleteHistoryEntry(id: number): Promise<void> {
  await api.delete(`/history/${id}`);
}

export async function clearHistory(): Promise<void> {
  await api.delete('/history');
}
```

- [ ] **Step 4: Implement the History page**

Replace the stub in `packages/client/src/components/history/HistoryPage.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PlayHistoryEntry } from '@music-p2p/shared';
import { getHistory, deleteHistoryEntry, clearHistory, playTrack as playTrackApi, PlayError } from '@/api';
import { usePlayerStore } from '@/stores/playerStore';
import { Button } from '@/components/ui/button';
import { showError } from '@/lib/toast';
import { Trash2 } from 'lucide-react';

export function HistoryPage() {
  const { t } = useTranslation();
  const playTrackAction = usePlayerStore((s) => s.playTrack);
  const [items, setItems] = useState<PlayHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getHistory();
      setItems(res.items);
    } catch {
      showError(t('error.loadHistory'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void refresh(); }, [refresh]);

  const replay = async (entry: PlayHistoryEntry) => {
    try {
      const torrentData = await playTrackApi(
        entry.trackId,
        entry.albumId ?? '',
        entry.trackTitle,
        entry.artistName ?? '',
        entry.albumTitle ?? '',
        entry.trackPosition ?? undefined
      );
      await playTrackAction(
        { id: entry.trackId, title: entry.trackTitle, position: entry.trackPosition ?? 0, type_: 'track' as const },
        entry.artistName ?? '',
        entry.albumTitle ?? '',
        torrentData,
        undefined,
        entry.albumImageUrl ?? undefined
      );
    } catch (err) {
      if (err instanceof PlayError) showError(err.message);
    }
  };

  const remove = async (id: number) => {
    try { await deleteHistoryEntry(id); } catch { /* keep the row */ }
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const clearAll = async () => {
    if (!window.confirm(t('history.clearConfirm'))) return;
    try { await clearHistory(); } catch { /* keep the rows */ }
    setItems([]);
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('history.title')}</h1>
        {items.length > 0 && (
          <Button variant="ghost" onClick={() => void clearAll()}>{t('history.clear')}</Button>
        )}
      </div>
      {loading ? (
        <p className="text-sm text-muted-foreground">{t('search.searching')}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('history.empty')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((entry) => (
            <li key={entry.id} className="flex items-center gap-3 py-2.5">
              <button className="flex-1 text-start" onClick={() => void replay(entry)} aria-label={t('history.replay')}>
                <span className="block text-sm font-medium">{entry.trackTitle}</span>
                <span className="block text-xs text-muted-foreground">
                  {[entry.artistName, entry.albumTitle].filter(Boolean).join(' · ')}
                </span>
              </button>
              <Button variant="ghost" size="icon" aria-label={t('history.remove')} onClick={() => void remove(entry.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Add the error i18n key**

Add `"loadHistory": "Failed to load playback history"` under the existing `error` object in `en.json` (Task 9 copies it to the other locales).

- [ ] **Step 6: Update the Header**

Replace `packages/client/src/components/layout/Header.tsx`:

```tsx
import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useSearchStore } from '@/stores/searchStore';
import { useAuthStore } from '@/stores/authStore';
import { History, Music, Settings, LogOut } from 'lucide-react';

export function Header() {
  const { t } = useTranslation();
  const { clearSearch } = useSearchStore();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);

  const handleSignOut = async () => {
    await signOut();
    navigate({ to: '/login' });
  };

  return (
    <header className="sticky top-0 z-50 w-full glass-strong">
      <div className="flex h-16 items-center px-6 lg:px-8">
        <Link
          to="/"
          onClick={clearSearch}
          className="flex items-center gap-2.5 text-foreground hover:opacity-80 transition-opacity"
        >
          <Music className="h-5 w-5" strokeWidth={1.5} />
          <span className="text-sm font-semibold tracking-tight">Music P2P</span>
        </Link>
        <div className="ms-auto flex items-center gap-1">
          <Link
            to="/history"
            className="p-2 text-muted-foreground hover:text-foreground transition-colors"
            aria-label={t('nav.history')}
          >
            <History className="h-5 w-5" strokeWidth={1.5} />
          </Link>
          <Link
            to="/settings"
            className="p-2 text-muted-foreground hover:text-foreground transition-colors"
            aria-label={t('nav.settings')}
          >
            <Settings className="h-5 w-5" strokeWidth={1.5} />
          </Link>
          <div className="ms-2 flex items-center gap-1 border-s border-border ps-3">
            <span className="text-sm text-muted-foreground">{user?.username}</span>
            <button
              onClick={() => void handleSignOut()}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors"
              aria-label={t('auth.signOut')}
              title={t('auth.signOut')}
            >
              <LogOut className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test -- HistoryPage`
Expected: PASS (3 tests). Also run `pnpm --filter @music-p2p/client test` — the Header/router changes must not break `App.test.tsx`; if they do, mock `@/stores/authStore` in that test (as `useAuthStore` returning `{ user: { username: 'demo' }, signOut: vi.fn() }`).

- [ ] **Step 8: Commit**

```bash
git add packages/client/src/api/index.ts packages/client/src/components/history/HistoryPage.tsx packages/client/src/components/layout/Header.tsx packages/client/__tests__/HistoryPage.test.tsx
git commit -m "feat(client): history page with replay/delete/clear + header user menu"
```

---

### Task 9: i18n keys across all 20 locales

**Files:**
- Modify: `packages/client/src/i18n/locales/en.json` (add keys)
- Modify: the other 19 locale files (add identical keys)
- Test: `packages/client/__tests__/i18n.test.ts` (existing parity test)

**Interfaces:**
- Produces: `nav.history`, `auth.*`, `history.*`, `error.loadHistory` keys in every locale file. The parity test requires every key present in `en.json` to exist (non-empty) in all locales.

- [ ] **Step 1: Add keys to `en.json`**

In `packages/client/src/i18n/locales/en.json`:
- Add `"history": "History"` to the existing `nav` object.
- Add `"loadHistory": "Failed to load playback history"` to the existing `error` object.
- Add the following new top-level objects:

```json
  "auth": {
    "loginTitle": "Welcome back",
    "registerTitle": "Create an account",
    "username": "Username",
    "password": "Password",
    "confirmPassword": "Confirm password",
    "emailOptional": "Email (optional)",
    "login": "Log in",
    "register": "Register",
    "signIn": "Sign in",
    "signUp": "Sign up",
    "signOut": "Sign out",
    "useDemo": "Use demo account",
    "noAccount": "No account?",
    "createOne": "Create one",
    "haveAccount": "Already have an account?",
    "logInInstead": "Log in instead",
    "invalidCredentials": "Invalid username or password",
    "usernameTaken": "That username is already taken",
    "passwordsDontMatch": "Passwords do not match"
  },
  "history": {
    "title": "Playback history",
    "empty": "No playback history yet",
    "clear": "Clear history",
    "clearConfirm": "Clear all playback history?",
    "remove": "Remove entry",
    "replay": "Play again"
  }
```

(Ensure commas line up with the existing last key before the closing `}`.)

- [ ] **Step 2: Copy the same keys into the other 19 locales**

For each of `ar, bn, de, es, fr, hi, id, ja, ko, mr, pt, ru, sw, ta, te, tr, ur, vi, zh`, open the JSON file and add the identical `auth` and `history` objects plus the `nav.history` and `error.loadHistory` keys (English values are acceptable — the parity test only checks key presence and non-empty values).

- [ ] **Step 3: Run the parity test**

Run: `pnpm --filter @music-p2p/client test -- i18n`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/i18n/locales
git commit -m "feat(i18n): auth and history strings in all 20 locales"
```

---

### Task 10: Docs, full build, end-to-end verification

**Files:**
- Modify: `AGENTS.md` (new "Auth & history" section)
- No code tests (verification task)

- [ ] **Step 1: Update AGENTS.md**

Add a section (mirroring the existing bullet style) covering: Better Auth mounted at `/api/auth/*splat` with the Drizzle adapter on the shared SQLite connection; `requireAuth` gating `/api` + `/cover-art`; `express.json()` must stay after the auth handler; `createApp()` test seam; demo user seed (`demo`/`demo`); `play_history` table + endpoints; client auth store/router guards; `recordPlayEvent` fire-and-forget; `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL`/`PLAY_HISTORY_MAX` env vars.

- [ ] **Step 2: Full build**

Run: `pnpm build`
Expected: `shared` → `client` + `server` all compile.

- [ ] **Step 3: Full test suite**

Run: `pnpm test`
Expected: all suites pass. After the server suite, run `touch packages/server/src/app.ts` to resync the dev DB handle.

- [ ] **Step 4: Manual smoke test**

Start dependencies (`docker compose up --build metadata` if needed for metadata) and run `pnpm dev`. In the browser (or via curl):
1. `curl -i http://localhost:3001/api/search?q=test` → `401 Unauthorized` without a cookie.
2. Sign up: `curl -i -c /tmp/cj -H 'Content-Type: application/json' -d '{"username":"demo","email":"demo@example.com","password":"demo"}' http://localhost:3001/api/auth/sign-up/email` → 200 (or sign in if the demo user already exists from a previous boot: `curl -i -c /tmp/cj -H 'Content-Type: application/json' -d '{"username":"demo","password":"demo"}' http://localhost:3001/api/auth/sign-in/username`).
3. `curl -i -b /tmp/cj http://localhost:3001/api/search?q=metallica` → 200.
4. Open `http://localhost:3000` in a browser → lands on `/login`; sign in with demo/demo; confirm search works, playback records history, and `/history` lists/replays it.

Stop any processes you started.

- [ ] **Step 5: Commit**

```bash
git add AGENTS.md
git commit -m "docs: auth and playback history notes"
```

---

## Self-Review Notes

- **Spec coverage:** every spec section maps to a task — auth schema (T1), Better Auth instance + demo seed (T2), gating (T3), history endpoints + pruning (T4), shared type + auth client/store (T5), login/register + guards (T6), history recording (T7), history page + header (T8), i18n (T9), docs/env (T10). The spec's "root-level beforeLoad" was changed to per-route guards to avoid a `/login` redirect loop (noted in Task 6).
- **Timestamps:** the schema uses `timestamp_ms` (epoch ms) matching the current Better Auth Drizzle schema; the T2/T3 auth-flow tests are the correctness gate, with a documented remediation if the installed version differs.
- **Type consistency:** `res.locals.user/session` typed via `types/express.d.ts`; `recordPlayEvent`/`getHistory`/`deleteHistoryEntry`/`clearHistory` signatures are defined once (Task 7/8) and consumed by the pages/store; `ensureSessionLoaded/signIn/register/signOut` are defined once in Task 5 and consumed by guards/pages/Header.
---

### Task 11: Fix `.default('CURRENT_TIMESTAMP')` schema bug (added after Task 10 whole-branch smoke test)

**Files:**
- Modify: `packages/server/src/db/schema.ts` (replace quoted-default pattern)
- Modify: `packages/server/__tests__/history.test.ts` (add a timestamp assertion)
- Test: `packages/server/__tests__/history.test.ts` (extend)

**Interfaces:**
- Consumes: `schema.playHistory` (server), `play_history` table.
- Produces: real timestamps in `created_at`/`cached_at`/`played_at` on Drizzle inserts.

- [ ] **Step 1: Reproduce**

The Task 10 smoke test stored the literal text `"CURRENT_TIMESTAMP"` in `play_history.played_at` (verified via `sqlite3`). Root cause: `packages/server/src/db/schema.ts` uses `.default('CURRENT_TIMESTAMP')` on text columns — Drizzle injects the quoted string literal into INSERTs that omit the column, so SQLite stores the text `CURRENT_TIMESTAMP` instead of the DB default. The raw SQL defaults in `initDb()` are correct.

Columns affected (all use `.default('CURRENT_TIMESTAMP')`):
- `artists.createdAt`, `albums.createdAt`, `tracks.createdAt` (text)
- `torrents.cachedAt` (text)
- `album_torrent_map.createdAt`, `track_torrent_map.createdAt` (text)
- `play_history.playedAt` (text)

- [ ] **Step 2: Write the failing test**

In `packages/server/__tests__/history.test.ts`, extend the existing POST test (or add one) so that after a successful `POST /api/history`, `created.body.playedAt` is NOT equal to the literal `'CURRENT_TIMESTAMP'` and looks like a timestamp (e.g. parses as a `Date`, or matches an ISO/datetime regex, or is a truthy non-`CURRENT_TIMESTAMP` string). Expected: this test FAILS against the current schema.

- [ ] **Step 3: Fix the schema**

In `packages/server/src/db/schema.ts`, replace every `.default('CURRENT_TIMESTAMP')` with a real SQL default. Two viable options (pick one, be consistent across all 7):

Option A — `sql` expression default (keeps the `text` column type):
```ts
import { sql } from 'drizzle-orm';
createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
```
This emits the unquoted SQL keyword so SQLite applies the real `CURRENT_TIMESTAMP`.

Option B — `defaultNow()` (Drizzle's timestamp helper):
```ts
createdAt: text('created_at').defaultNow(),
```
`defaultNow()` in drizzle-orm/sqlite-core resolves to the SQL `CURRENT_TIMESTAMP` default.

Verify with the existing test DB (`dbPathReset()` already points at a temp dir via `vitest.setup.ts`) that inserts omit the column and `returning()` carries a real timestamp.

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: history + auth-schema + all server tests PASS. The new timestamp assertion must be GREEN after the fix.

- [ ] **Step 5: Run full suite + build**

Run: `pnpm test` (all packages) and `pnpm build`. After the server suite, `touch packages/server/src/app.ts` to resync the dev DB handle.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/db/schema.ts packages/server/__tests__/history.test.ts
git commit -m "fix(server): use real CURRENT_TIMESTAMP default so created_at/played_at store timestamps"
```
(Also add any other test file you modified for the timestamp assertion.)

**Repo hygiene:** only `packages/server/src/db/schema.ts` and the test file(s) you touched. The pre-existing WIP (matching.test.ts, stream.ts, playback.ts, prowlarr.ts, torrent.ts, shared matching, `.env.bak`) is NOT yours — do not stage it.
