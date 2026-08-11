# Player Track Likes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a heart/like button to the player that persists per-user track likes server-side, plus hearts on history rows to show and toggle liked state.

**Architecture:** A dedicated `track_likes` SQLite table mirrors the existing `play_history` pattern. A new `/api/likes` router (behind `requireAuth`) exposes list/like/unlike. A client `likesStore` holds the liked-track-id set in memory (optimistic toggles) and is loaded on sign-in; the Player and HistoryPage render hearts from it.

**Tech Stack:** Express 5, Drizzle ORM + better-sqlite3, Zustand, React 19, Tailwind 4, lucide-react `Heart`, vitest + supertest + testing-library.

## Global Constraints

- SQLite WAL mode with `foreign_keys = ON`; insert order matters only where FKs exist (`track_likes.user_id` → `user.id` ON DELETE CASCADE).
- Drizzle `schema.ts` must mirror raw-SQL indexes exactly (`initDb()` in `src/db/index.ts`).
- All API routes under `/api` are gated by `requireAuth`; new router must be mounted **after** `requireAuth` in `createApp.ts`.
- i18n: every new key in `en.json` must be added to **all 20 locale files** (`packages/client/src/i18n/locales/*.json`); non-en locales keep the English string value. The `__tests__/i18n.test.ts` parity test enforces key presence.
- Run tests from the repo root: `pnpm --filter @music-p2p/server test` and `pnpm --filter @music-p2p/client test`. Server tests run serially and share one temp SQLite file — do not run two server test files concurrently.
- Do not add code comments unless mirroring an existing explanatory comment.
- Drizzle upserts use `onConflictDoUpdate({ target, set })` with `.run()` or `.returning().get()` (see `src/services/metadata.ts:47`).
- `lint`: `pnpm --filter @music-p2p/server lint` and `pnpm --filter @music-p2p/client lint`.

---

### Task 1: Add `track_likes` table (Drizzle schema + raw SQL)

**Files:**
- Modify: `packages/server/src/db/schema.ts` (append `trackLikes` table after `playHistory`, ~line 184)
- Modify: `packages/server/src/db/index.ts` (append `CREATE TABLE` + indexes in `initDb()` after the `play_history` block, ~line 245; and mirror the `idx_play_history_user` index creation)
- Test: `packages/server/__tests__/db.test.ts` (append a case)

**Interfaces:**
- Consumes: existing `user` table (Drizzle `user.id`); `sql` already imported in `schema.ts` (line 2) and available in `index.ts` via the raw `database.exec`.
- Produces: Drizzle table `schema.trackLikes` with columns `id, userId, trackId, trackTitle, trackPosition, albumId, albumTitle, artistName, albumImageUrl, likedAt`, unique index `uq_track_likes_user_track` on `(userId, trackId)`, index `idx_track_likes_user` on `(userId, likedAt)`.

- [ ] **Step 1: Read the current tail of both files to anchor the edit**

Run: `pnpm --filter @music-p2p/server test __tests__/db.test.ts` — just confirm the existing db test passes before editing (Expected: PASS).
Then open `packages/server/src/db/schema.ts` (tail) and `packages/server/src/db/index.ts` (lines ~234-247) to see exact insertion points.

- [ ] **Step 2: Write the failing test**

Append to `packages/server/__tests__/db.test.ts`:

```ts
it('creates the track_likes table with a per-user unique index', () => {
  const db = getSqliteClient();
  const cols = db.prepare("PRAGMA table_info('track_likes')").all() as { name: string }[];
  const names = cols.map((c) => c.name);
  for (const expected of ['user_id', 'track_id', 'track_title', 'album_title', 'artist_name', 'liked_at']) {
    expect(names).toContain(expected);
  }
  const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='uq_track_likes_user_track'").all();
  expect(idx.length).toBe(1);
});
```

Check how `db.test.ts` imports `getSqliteClient` — if it only imports `getDb`, use the same import style it already uses (e.g. `getDb` then access the client via `getSqliteClient` or add the import). Read the file first and match its imports.

- [ ] **Step 3: Run the test to verify it fails**

Run: `pnpm --filter @music-p2p/server test __tests__/db.test.ts`
Expected: FAIL — `no such table: track_likes`.

- [ ] **Step 4: Add the Drizzle table to `schema.ts`**

Append after the `playHistory` definition in `packages/server/src/db/schema.ts`:

```ts
export const trackLikes = sqliteTable('track_likes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  trackId: text('track_id').notNull(),
  trackTitle: text('track_title').notNull(),
  trackPosition: integer('track_position'),
  albumId: text('album_id'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  albumImageUrl: text('album_image_url'),
  likedAt: text('liked_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => [
  uniqueIndex('uq_track_likes_user_track').on(t.userId, t.trackId),
  index('idx_track_likes_user').on(t.userId, t.likedAt),
]);
```

- [ ] **Step 5: Add the raw SQL to `initDb()`**

In `packages/server/src/db/index.ts`, right after the `CREATE TABLE IF NOT EXISTS play_history (...) ;` statement, add:

```sql
CREATE TABLE IF NOT EXISTS track_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  track_title TEXT NOT NULL,
  track_position INTEGER,
  album_id TEXT,
  album_title TEXT,
  artist_name TEXT,
  album_image_url TEXT,
  liked_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

And next to the existing `CREATE INDEX IF NOT EXISTS idx_play_history_user ...;` line, add:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS uq_track_likes_user_track ON track_likes(user_id, track_id);
CREATE INDEX IF NOT EXISTS idx_track_likes_user ON track_likes(user_id, liked_at DESC);
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm --filter @music-p2p/server test __tests__/db.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/server/src/db/schema.ts packages/server/src/db/index.ts packages/server/__tests__/db.test.ts
git commit -m "feat: add track_likes table for per-user likes"
```

---

### Task 2: Add `/api/likes` router (list, like/upsert, unlike)

**Files:**
- Create: `packages/server/src/routes/likes.ts`
- Modify: `packages/server/src/createApp.ts` (import + mount `likesRouter` after `historyRouter`)
- Test: `packages/server/__tests__/likes.test.ts`

**Interfaces:**
- Consumes: `schema.trackLikes` (Task 1), `res.locals.user` from `requireAuth`, `getDb()` from `../db/index.js`.
- Produces: `likesRouter` mounted at `/api/likes` with:
  - `GET /?limit=&offset=` → `{ items: TrackLikeEntry[], total }` newest-liked-first (default limit 100, max 500).
  - `POST /` body `{ trackId, trackTitle, trackPosition?, albumId?, albumTitle?, artistName?, albumImageUrl? }` → 201 `{ id, likedAt }`; upsert on `(user_id, track_id)`; 400 if `trackId`/`trackTitle` missing.
  - `DELETE /:trackId` → 204; 404 if not owned.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/likes.test.ts` (mirror `history.test.ts`):

```ts
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/createApp';
import { closeDb } from '../src/db';
import type { Express } from 'express';

let app: Express;

async function registerUser(agent: ReturnType<typeof request.agent>, username: string, email: string) {
  const res = await agent.post('/api/auth/sign-up/email').send({ username, email, password: 'secret123' });
  expect(res.status).toBe(200);
}

beforeAll(() => { app = createApp(); });
afterAll(() => { closeDb(); });

describe('track likes', () => {
  it('requires auth', async () => {
    expect((await request(app).post('/api/likes').send({ trackId: 't', trackTitle: 'T' })).status).toBe(401);
    expect((await request(app).get('/api/likes')).status).toBe(401);
  });

  it('likes a track, upserts on re-like, and lists newest-first', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'likea', 'likea@example.com');
    const created = await agent.post('/api/likes').send({ trackId: 't1', trackTitle: 'One', trackPosition: 1, albumId: 'a1', albumTitle: 'A', artistName: 'D' });
    expect(created.status).toBe(201);
    expect(Number.isNaN(Date.parse(String(created.body.likedAt)))).toBe(false);
    await agent.post('/api/likes').send({ trackId: 't1', trackTitle: 'One', trackPosition: 1, albumId: 'a1', albumTitle: 'A', artistName: 'D' });
    await agent.post('/api/likes').send({ trackId: 't2', trackTitle: 'Two', artistName: 'D' });
    const list = await agent.get('/api/likes');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((i: { trackId: string }) => i.trackId)).toEqual(['t2', 't1']);
  });

  it('rejects a body without trackId or trackTitle', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'likeb', 'likeb@example.com');
    expect((await agent.post('/api/likes').send({ trackId: 't' })).status).toBe(400);
    expect((await agent.post('/api/likes').send({ trackTitle: 'T' })).status).toBe(400);
  });

  it('isolates likes between users', async () => {
    const alice = request.agent(app);
    const bob = request.agent(app);
    await registerUser(alice, 'likec', 'likec@example.com');
    await registerUser(bob, 'liked', 'liked@example.com');
    await alice.post('/api/likes').send({ trackId: 'secret', trackTitle: 'Secret' });
    const bobList = await bob.get('/api/likes');
    expect(bobList.body.items).toHaveLength(0);
  });

  it('unlikes an owned track and 404s on foreign/unknown track ids', async () => {
    const owner = request.agent(app);
    await registerUser(owner, 'likee', 'likee@example.com');
    await owner.post('/api/likes').send({ trackId: 't', trackTitle: 'T' });
    const other = request.agent(app);
    await registerUser(other, 'likef', 'likef@example.com');
    expect((await other.delete('/api/likes/t')).status).toBe(404);
    expect((await owner.delete('/api/likes/t')).status).toBe(204);
    expect((await owner.delete('/api/likes/t')).status).toBe(404);
  });
});
```

Note: the unique-index conflict in the upsert test relies on `uq_track_likes_user_track` existing (Task 1). Each `it` registers a fresh user so users don't collide; do not add new users beyond those listed unless you change usernames to keep them unique across the whole file.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @music-p2p/server test __tests__/likes.test.ts`
Expected: FAIL — 404s (router not mounted) / `Cannot POST /api/likes`.

- [ ] **Step 3: Write the router**

Create `packages/server/src/routes/likes.ts`:

```ts
import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';

const router: Router = Router();

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

router.get('/', async (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const offset = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
  const db = getDb();
  const items = db.select().from(schema.trackLikes)
    .where(eq(schema.trackLikes.userId, user.id))
    .orderBy(desc(schema.trackLikes.likedAt), desc(schema.trackLikes.id))
    .limit(limit).offset(offset).all();
  const total = await db.$count(schema.trackLikes, eq(schema.trackLikes.userId, user.id));
  res.json({ items, total });
});

router.post('/', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const { trackId, trackTitle, trackPosition, albumId, albumTitle, artistName, albumImageUrl } = req.body ?? {};
  if (!trackId || !trackTitle) {
    res.status(400).json({ error: 'trackId and trackTitle are required' });
    return;
  }
  const values = {
    userId: user.id,
    trackId: String(trackId),
    trackTitle: String(trackTitle),
    trackPosition: trackPosition != null ? Number(trackPosition) : null,
    albumId: albumId ?? null,
    albumTitle: albumTitle ?? null,
    artistName: artistName ?? null,
    albumImageUrl: albumImageUrl ?? null,
  };
  const row = getDb().insert(schema.trackLikes).values(values)
    .onConflictDoUpdate({
      target: [schema.trackLikes.userId, schema.trackLikes.trackId],
      set: { ...values, likedAt: sql`CURRENT_TIMESTAMP` },
    })
    .returning().get();
  res.status(201).json({ id: row.id, likedAt: row.likedAt });
});

router.delete('/:trackId', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const result = getDb().delete(schema.trackLikes)
    .where(and(eq(schema.trackLikes.trackId, req.params.trackId), eq(schema.trackLikes.userId, user.id)))
    .run();
  if (result.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.status(204).end();
});

export { router as likesRouter };
```

- [ ] **Step 4: Mount the router in `createApp.ts`**

Add `import { likesRouter } from './routes/likes.js';` to the imports, and after the `app.use('/api/history', historyRouter);` line add:

```ts
app.use('/api/likes', likesRouter);
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @music-p2p/server test __tests__/likes.test.ts`
Expected: PASS.

- [ ] **Step 6: Run the existing auth/gating/history suites to check for regressions**

Run: `pnpm --filter @music-p2p/server test __tests__/gating.test.ts __tests__/history.test.ts`
Expected: PASS.

- [ ] **Step 7: Lint + commit**

Run: `pnpm --filter @music-p2p/server lint` (Expected: no errors for new files).
Then:

```bash
git add packages/server/src/routes/likes.ts packages/server/src/createApp.ts packages/server/__tests__/likes.test.ts
git commit -m "feat: add /api/likes router for per-user track likes"
```

---

### Task 3: Shared `TrackLikeEntry` type + client API functions

**Files:**
- Modify: `packages/shared/src/types.ts` (add `TrackLikeEntry` after `PlayHistoryEntry`, ~line 161)
- Modify: `packages/client/src/api/index.ts` (add `RecordLikeInput`, `LikesListResult`, `getLikes`, `likeTrack`, `unlikeTrack`; import `TrackLikeEntry`)
- Test: `packages/client/__tests__/likesStore.test.ts` will exercise these indirectly in Task 4; for this task, add a tiny direct test of the new api module functions.

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `TrackLikeEntry` in `@music-p2p/shared` (auto-exported via `src/index.ts` `export * from './types'`).
  - `RecordLikeInput` (exported from `@/api`): `{ trackId, trackTitle, trackPosition?: number | null, albumId?: string | null, albumTitle?: string | null, artistName?: string | null, albumImageUrl?: string | null }`.
  - `getLikes(limit?: number, offset?: number): Promise<{ items: TrackLikeEntry[]; total: number }>`
  - `likeTrack(data: RecordLikeInput): Promise<void>`
  - `unlikeTrack(trackId: string): Promise<void>`

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/likesApi.test.ts`. The `@/api` module builds its instance with `axios.create()` at import time, so mock `axios`'s `default` export with a factory whose `create()` returns stubbed get/post/delete methods, captured in a hoisted object:

```ts
import { describe, it, expect, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('axios', () => ({
  default: { create: vi.fn(() => ({ get: mocks.get, post: mocks.post, delete: mocks.delete })) },
}));

import { getLikes, likeTrack, unlikeTrack } from '@/api';

describe('likes api', () => {
  it('getLikes hits GET /likes with limit/offset', async () => {
    mocks.get.mockResolvedValueOnce({ data: { items: [], total: 0 } });
    await getLikes(500, 0);
    expect(mocks.get).toHaveBeenCalledWith('/likes', { params: { limit: 500, offset: 0 } });
  });

  it('likeTrack posts to /likes and unlikeTrack deletes by trackId', async () => {
    mocks.post.mockResolvedValueOnce({ data: {} });
    mocks.delete.mockResolvedValueOnce({ data: {} });
    await likeTrack({ trackId: 't1', trackTitle: 'One' });
    await unlikeTrack('t1');
    expect(mocks.post).toHaveBeenCalledWith('/likes', { trackId: 't1', trackTitle: 'One' });
    expect(mocks.delete).toHaveBeenCalledWith('/likes/t1');
  });
});
```

The `@/api` module also imports `i18n` (`import i18n from '@/i18n'`) — `vitest.setup.ts` already imports `./src/i18n`, so that resolves fine in tests (see `searchStore.test.ts`, which imports `@/api` successfully).

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @music-p2p/client test __tests__/likesApi.test.ts`
Expected: FAIL — `getLikes is not a function`.

- [ ] **Step 3: Add the shared type**

In `packages/shared/src/types.ts` after `PlayHistoryEntry`:

```ts
export interface TrackLikeEntry {
  id: number;
  trackId: string;
  trackTitle: string;
  trackPosition: number | null;
  albumId: string | null;
  albumTitle: string | null;
  artistName: string | null;
  albumImageUrl: string | null;
  likedAt: string;
}
```

- [ ] **Step 4: Add the client API functions**

In `packages/client/src/api/index.ts`, change the import line to include `TrackLikeEntry`:

```ts
import type { PlayHistoryEntry, TrackLikeEntry } from '@music-p2p/shared';
```

Append at the end of the file:

```ts
export interface RecordLikeInput {
  trackId: string;
  trackTitle: string;
  trackPosition?: number | null;
  albumId?: string | null;
  albumTitle?: string | null;
  artistName?: string | null;
  albumImageUrl?: string | null;
}

export interface LikesListResult {
  items: TrackLikeEntry[];
  total: number;
}

export async function getLikes(limit = 500, offset = 0): Promise<LikesListResult> {
  const response = await api.get('/likes', { params: { limit, offset } });
  return response.data as LikesListResult;
}

export async function likeTrack(data: RecordLikeInput): Promise<void> {
  await api.post('/likes', data);
}

export async function unlikeTrack(trackId: string): Promise<void> {
  await api.delete(`/likes/${encodeURIComponent(trackId)}`);
}
```

- [ ] **Step 5: Build shared so the client type resolves**

Run: `pnpm --filter @music-p2p/shared build` (shared is CommonJS output; the client imports from `@music-p2p/shared`).

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm --filter @music-p2p/client test __tests__/likesApi.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/shared/src/types.ts packages/client/src/api/index.ts packages/client/__tests__/likesApi.test.ts
git commit -m "feat: add shared TrackLikeEntry type and client likes api"
```

---

### Task 4: `likesStore` (Zustand) with optimistic toggle

**Files:**
- Create: `packages/client/src/stores/likesStore.ts`
- Test: `packages/client/__tests__/likesStore.test.ts`

**Interfaces:**
- Consumes: `getLikes`, `likeTrack`, `unlikeTrack`, `RecordLikeInput` from `@/api`; `showError` from `@/lib/toast`; `i18n` default export from `@/i18n` (same import style as `playerStore.ts`).
- Produces:
  - `useLikesStore` with state `{ likedIds: Set<string>, loaded: boolean, userId: string | null }`.
  - `ensureLoaded(userId: string): Promise<void>`
  - `reset(): void`
  - `isLiked(trackId: string): boolean`
  - `toggleLike(input: RecordLikeInput): Promise<boolean>` (returns the new liked state)

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/likesStore.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useLikesStore } from '../src/stores/likesStore';
import { getLikes, likeTrack, unlikeTrack } from '@/api';
import { showError } from '@/lib/toast';

vi.mock('@/api', () => ({ getLikes: vi.fn(), likeTrack: vi.fn(), unlikeTrack: vi.fn() }));
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

const getLikesMock = getLikes as unknown as ReturnType<typeof vi.fn>;
const likeTrackMock = likeTrack as unknown as ReturnType<typeof vi.fn>;
const unlikeTrackMock = unlikeTrack as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  useLikesStore.getState().reset();
});

describe('likesStore', () => {
  it('loads liked ids for a user and is idempotent per user', async () => {
    getLikesMock.mockResolvedValue({
      items: [{ id: 1, trackId: 't1', trackTitle: 'One', trackPosition: null, albumId: null, albumTitle: null, artistName: null, albumImageUrl: null, likedAt: 'x' }],
      total: 1,
    });
    await useLikesStore.getState().ensureLoaded('u1');
    expect(useLikesStore.getState().isLiked('t1')).toBe(true);
    expect(useLikesStore.getState().isLiked('t2')).toBe(false);
    expect(useLikesStore.getState().loaded).toBe(true);
    getLikesMock.mockClear();
    await useLikesStore.getState().ensureLoaded('u1');
    expect(getLikesMock).not.toHaveBeenCalled();
  });

  it('relies on a non-fatal load failure', async () => {
    getLikesMock.mockRejectedValue(new Error('boom'));
    await useLikesStore.getState().ensureLoaded('u1');
    expect(useLikesStore.getState().loaded).toBe(true);
    expect(useLikesStore.getState().isLiked('t1')).toBe(false);
  });

  it('toggles optimistically and rolls back on failure', async () => {
    getLikesMock.mockResolvedValue({ items: [], total: 0 });
    await useLikesStore.getState().ensureLoaded('u1');

    likeTrackMock.mockResolvedValue(undefined);
    const liked = await useLikesStore.getState().toggleLike({ trackId: 't1', trackTitle: 'One' });
    expect(liked).toBe(true);
    expect(useLikesStore.getState().isLiked('t1')).toBe(true);
    expect(likeTrackMock).toHaveBeenCalledWith({ trackId: 't1', trackTitle: 'One' });

    unlikeTrackMock.mockRejectedValue(new Error('boom'));
    const now = await useLikesStore.getState().toggleLike({ trackId: 't1', trackTitle: 'One' });
    expect(now).toBe(true);
    expect(useLikesStore.getState().isLiked('t1')).toBe(true);
    expect(showError).toHaveBeenCalled();
  });

  it('reset clears liked ids', async () => {
    getLikesMock.mockResolvedValue({ items: [], total: 0 });
    await useLikesStore.getState().ensureLoaded('u1');
    useLikesStore.getState().toggleLike({ trackId: 't1', trackTitle: 'One' });
    useLikesStore.getState().reset();
    expect(useLikesStore.getState().isLiked('t1')).toBe(false);
    expect(useLikesStore.getState().loaded).toBe(false);
    expect(useLikesStore.getState().userId).toBeNull();
  });
});
```

Note: `toggleLike` is async but internally optimistic; the `await` resolves after the network call settles. Because `likeTrackMock` resolves, the `await` in the test resolves and the rollback path isn't hit. For the unlike-rollback assertion, `unlikeTrackMock.mockRejectedValue` causes `toggleLike` to roll back — but since the awaited promise rejects, `toggleLike` must catch it internally (it does; see Step 3) so the test's `await` does not throw.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @music-p2p/client test __tests__/likesStore.test.ts`
Expected: FAIL — cannot find module `@/stores/likesStore` (or `useLikesStore is not a function`).

- [ ] **Step 3: Write the store**

Create `packages/client/src/stores/likesStore.ts`:

```ts
import { create } from 'zustand';
import { getLikes, likeTrack, unlikeTrack, type RecordLikeInput } from '@/api';
import { showError } from '@/lib/toast';
import i18n from '@/i18n';

interface LikesState {
  likedIds: Set<string>;
  loaded: boolean;
  userId: string | null;
  ensureLoaded: (userId: string) => Promise<void>;
  reset: () => void;
  isLiked: (trackId: string) => boolean;
  toggleLike: (input: RecordLikeInput) => Promise<boolean>;
}

export const useLikesStore = create<LikesState>((set, get) => ({
  likedIds: new Set<string>(),
  loaded: false,
  userId: null,

  ensureLoaded: async (userId) => {
    if (get().loaded && get().userId === userId) return;
    try {
      const { items } = await getLikes(500, 0);
      set({ likedIds: new Set(items.map((i) => i.trackId)), loaded: true, userId });
    } catch {
      set({ loaded: true, userId });
    }
  },

  reset: () => {
    set({ likedIds: new Set<string>(), loaded: false, userId: null });
  },

  isLiked: (trackId) => get().likedIds.has(trackId),

  toggleLike: async (input) => {
    const { likedIds } = get();
    const id = input.trackId;
    const wasLiked = likedIds.has(id);
    const next = new Set(likedIds);
    if (wasLiked) next.delete(id);
    else next.add(id);
    set({ likedIds: next });
    try {
      if (wasLiked) await unlikeTrack(id);
      else await likeTrack(input);
      return !wasLiked;
    } catch {
      set({ likedIds });
      showError(i18n.t('error.saveLike'));
      return wasLiked;
    }
  },
}));
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @music-p2p/client test __tests__/likesStore.test.ts`
Expected: PASS.

- [ ] **Step 5: Lint + commit**

Run: `pnpm --filter @music-p2p/client lint` (Expected: no errors).
Then:

```bash
git add packages/client/src/stores/likesStore.ts packages/client/__tests__/likesStore.test.ts
git commit -m "feat: add likes store with optimistic toggle"
```

---

### Task 5: i18n keys across all 20 locales

**Files:**
- Modify: `packages/client/src/i18n/locales/en.json` (add keys under `player` and `error`)
- Modify: all 19 other locale files under `packages/client/src/i18n/locales/*.json`
- Test: `packages/client/__tests__/i18n.test.ts` (parity test; no new test code needed)

**Interfaces:**
- Consumes: existing `player` and `error` sections.
- Produces: keys `player.like`, `player.liked`, `error.loadLikes`, `error.saveLike` present in every locale with a non-empty string value.

- [ ] **Step 1: Update `en.json`**

In `packages/client/src/i18n/locales/en.json`:
- In the `"player"` object (line 60-76), after `"live": "Live"` add:

```json
    "like": "Like",
    "liked": "Liked"
```

- In the `"error"` object (line 77-85), after `"loadHistory"` add:

```json
    "loadLikes": "Failed to load likes",
    "saveLike": "Failed to save like"
```

Mind the trailing commas — the last key in each object must not end with a comma.

- [ ] **Step 2: Update the other 19 locale files**

For each of the 19 files under `packages/client/src/i18n/locales/` (all except `en.json`), add the same four keys with **English values** into their existing `player` and `error` objects, keeping JSON valid:

```json
"like": "Like",
"liked": "Liked",
```

in `player`, and:

```json
"loadLikes": "Failed to load likes",
"saveLike": "Failed to save like",
```

in `error`. Every locale already has a `player` and `error` object (the files mirror en.json). Do not translate — English values match the existing convention.

- [ ] **Step 3: Run the i18n parity test**

Run: `pnpm --filter @music-p2p/client test __tests__/i18n.test.ts`
Expected: PASS (every locale contains at least the en keys; values non-empty).

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/i18n/locales/
git commit -m "feat: add like-related i18n keys across all locales"
```

---

### Task 6: Player like button

**Files:**
- Modify: `packages/client/src/components/player/Player.tsx`
- Test: `packages/client/__tests__/playerLikeButton.test.tsx`

**Interfaces:**
- Consumes: `useAuthStore` (`user`), `useLikesStore` (`isLiked`, `toggleLike`), `usePlayerStore` state already destructured (`currentTrack`, `artistName`, `albumTitle`, `albumImageUrl`), i18n keys `player.like` / `player.liked`.
- Produces: a signed-in-only heart button in the player's left track-info group.

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/playerLikeButton.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Player } from '@/components/player/Player';

const mocks = vi.hoisted(() => ({
  user: { id: 'u1', email: 'a@b.c', name: 'a' },
  isLiked: vi.fn(),
  toggleLike: vi.fn(),
  playerState: { currentTrack: { id: 't1', title: 'One', position: 1, type_: 'track' as const }, artistName: 'Artist', albumTitle: 'Album', albumImageUrl: null },
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ user: mocks.user }),
}));
vi.mock('@/stores/likesStore', () => ({
  useLikesStore: (selector: (s: unknown) => unknown) => selector({ isLiked: mocks.isLiked, toggleLike: mocks.toggleLike }),
}));
// Player.tsx calls usePlayerStore() with NO selector, so the mock must return
// the whole state object regardless of arguments.
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: () => ({
    ...mocks.playerState,
    isPlaying: false, progress: 0, duration: 100, buffered: 0, shuffle: false, repeat: 'off', torrentStats: null,
    togglePause: vi.fn(), playNext: vi.fn(), playPrev: vi.fn(), toggleShuffle: vi.fn(), toggleRepeat: vi.fn(), seek: vi.fn(),
  }),
}));
vi.mock('react-i18next', () => {
  const t = (k: string) => k;
  return { useTranslation: () => ({ t }) };
});
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isLiked.mockReturnValue(false);
  mocks.toggleLike.mockResolvedValue(true);
});

describe('Player like button', () => {
  it('renders a heart when signed in and toggles like on click', async () => {
    render(<Player />);
    const heart = screen.getByRole('button', { name: 'player.like' });
    expect(heart).toBeInTheDocument();
    fireEvent.click(heart);
    await waitFor(() => expect(mocks.toggleLike).toHaveBeenCalledWith({
      trackId: 't1', trackTitle: 'One', trackPosition: 1,
      albumId: null, albumTitle: 'Album', artistName: 'Artist', albumImageUrl: null,
    }));
  });

  it('labels the heart "liked" when the current track is liked', () => {
    mocks.isLiked.mockReturnValue(true);
    render(<Player />);
    expect(screen.getByRole('button', { name: 'player.liked' })).toBeInTheDocument();
  });
});
```

Note: verify the exact snapshot passed to `toggleLike` — if `currentTrack` in the real store has an `albumId` (cast from `Track`), the Player passes `null` for albumId; if the mocked `playerState` changes, adjust. The mock for `usePlayerStore` must return every selector a subscribed component reads; the Tooltip/network button requires `torrentStats`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @music-p2p/client test __tests__/playerLikeButton.test.tsx`
Expected: FAIL — no button with accessible name `player.like` found.

- [ ] **Step 3: Implement the button**

In `packages/client/src/components/player/Player.tsx`:

- Add `Heart` to the `lucide-react` import on line 1.
- Add imports:

```tsx
import { useAuthStore } from '@/stores/authStore';
import { useLikesStore } from '@/stores/likesStore';
```

- In the component body, after the existing destructure from `usePlayerStore`, add:

```tsx
const user = useAuthStore((s) => s.user);
const isLiked = useLikesStore((s) => s.isLiked);
const toggleLike = useLikesStore((s) => s.toggleLike);
```

- Compute the liked state and a handler (after `const RepeatIcon = ...` on line 41):

```tsx
const liked = user ? isLiked(currentTrack.id) : false;
const handleLike = () => {
  if (!user) return;
  const { albumId } = currentTrack as { albumId?: string };
  void toggleLike({
    trackId: currentTrack.id,
    trackTitle: currentTrack.title,
    trackPosition: currentTrack.position,
    albumId: albumId ?? null,
    albumTitle,
    artistName,
    albumImageUrl: albumImageUrl || null,
  });
};
```

- In the left track-info group (`<div className="flex items-center gap-3 min-w-0 w-1/4">`), after the `min-w-0` title/artist block and before the closing `</div>` of the group, add:

```tsx
{user && (
  <button
    onClick={handleLike}
    aria-label={liked ? t('player.liked') : t('player.like')}
    title={liked ? t('player.liked') : t('player.like')}
    className={`shrink-0 transition-colors ${liked ? 'text-accent-green' : 'text-muted-foreground hover:text-foreground'}`}
  >
    <Heart size={16} className={liked ? 'fill-current' : ''} />
  </button>
)}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @music-p2p/client test __tests__/playerLikeButton.test.tsx`
Expected: PASS.

- [ ] **Step 5: Run the existing player/App tests to check for regressions**

Run: `pnpm --filter @music-p2p/client test __tests__/playerStore.test.ts __tests__/App.test.tsx`
Expected: PASS.

- [ ] **Step 6: Lint + commit**

Run: `pnpm --filter @music-p2p/client lint` (Expected: no errors).
Then:

```bash
git add packages/client/src/components/player/Player.tsx packages/client/__tests__/playerLikeButton.test.tsx
git commit -m "feat: add like button to the player"
```

---

### Task 7: HistoryPage heart toggles

**Files:**
- Modify: `packages/client/src/components/history/HistoryPage.tsx`
- Test: `packages/client/__tests__/HistoryPage.test.tsx` (extend existing file)

**Interfaces:**
- Consumes: `useLikesStore` (`isLiked`, `toggleLike`), i18n keys `player.like` / `player.liked`, existing `PlayHistoryEntry` shape.
- Produces: a heart toggle button per history row between the replay button and the trash button.

- [ ] **Step 1: Write the failing test**

Append to `packages/client/__tests__/HistoryPage.test.tsx`:

```tsx
const likesMocks = vi.hoisted(() => ({
  isLiked: vi.fn(),
  toggleLike: vi.fn(),
}));

vi.mock('@/stores/likesStore', () => ({
  useLikesStore: (selector: (s: unknown) => unknown) => selector({
    isLiked: likesMocks.isLiked,
    toggleLike: likesMocks.toggleLike,
  }),
}));

describe('HistoryPage hearts', () => {
  beforeEach(() => {
    likesMocks.isLiked.mockReset().mockReturnValue(false);
    likesMocks.toggleLike.mockReset().mockResolvedValue(true);
  });

  it('shows a heart per row and toggles like with the entry snapshot', async () => {
    render(<HistoryPage />);
    await screen.findByText('Song One');
    fireEvent.click(screen.getByRole('button', { name: 'player.like' }));
    await waitFor(() => expect(likesMocks.toggleLike).toHaveBeenCalledWith({
      trackId: 't1', trackTitle: 'Song One', trackPosition: 1,
      albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', albumImageUrl: null,
    }));
  });

  it('marks the heart liked when the track is liked', async () => {
    likesMocks.isLiked.mockReturnValue(true);
    render(<HistoryPage />);
    await screen.findByText('Song One');
    expect(screen.getByRole('button', { name: 'player.liked' })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @music-p2p/client test __tests__/HistoryPage.test.tsx`
Expected: FAIL — no button with accessible name `player.like` found.

- [ ] **Step 3: Implement the hearts**

In `packages/client/src/components/history/HistoryPage.tsx`:

- Add imports:

```tsx
import { Heart } from 'lucide-react';
import { useLikesStore } from '@/stores/likesStore';
```

- In the component body, after `const playTrackAction = usePlayerStore((s) => s.playTrack);`, add:

```tsx
const isLiked = useLikesStore((s) => s.isLiked);
const toggleLike = useLikesStore((s) => s.toggleLike);
```

- Inside the `items.map((entry) => ...)` row, between the replay `<button className="flex-1 text-start">` and the trash `<Button ...>`, insert a heart button. `entry` is `PlayHistoryEntry`, so it has `trackId`, `trackTitle`, `trackPosition`, `albumId`, `albumTitle`, `artistName`, `albumImageUrl`:

```tsx
{(() => {
  const liked = isLiked(entry.trackId);
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={liked ? t('player.liked') : t('player.like')}
      title={liked ? t('player.liked') : t('player.like')}
      onClick={() => void toggleLike({
        trackId: entry.trackId,
        trackTitle: entry.trackTitle,
        trackPosition: entry.trackPosition,
        albumId: entry.albumId,
        albumTitle: entry.albumTitle,
        artistName: entry.artistName,
        albumImageUrl: entry.albumImageUrl,
      })}
    >
      <Heart className={`h-4 w-4 ${liked ? 'fill-current text-accent-green' : ''}`} />
    </Button>
  );
})()}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @music-p2p/client test __tests__/HistoryPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Lint + commit**

Run: `pnpm --filter @music-p2p/client lint` (Expected: no errors).
Then:

```bash
git add packages/client/src/components/history/HistoryPage.tsx packages/client/__tests__/HistoryPage.test.tsx
git commit -m "feat: show and toggle track likes on history rows"
```

---

### Task 8: Load likes on sign-in via `App.tsx`

**Files:**
- Modify: `packages/client/src/App.tsx`
- Test: `packages/client/__tests__/App.test.tsx` (extend; check how it currently mocks stores and router)

**Interfaces:**
- Consumes: `useAuthStore` (`user`), `useLikesStore` (`ensureLoaded`, `reset`).
- Produces: when a `user` becomes present, `ensureLoaded(user.id)` runs; when it becomes null (sign-out), `reset()` runs.

- [ ] **Step 1: Read the existing App test**

`packages/client/__tests__/App.test.tsx` currently tests `Header`, not `App`. Create the likes-loading test as a **separate file** so the Header mocks don't collide: `packages/client/__tests__/appLikes.test.tsx` below.

- [ ] **Step 2: Write the failing test**

Create `packages/client/__tests__/appLikes.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import App from '../src/App';

const mocks = vi.hoisted(() => ({
  initClient: vi.fn(),
  destroy: vi.fn(),
  ensureLoaded: vi.fn().mockResolvedValue(undefined),
  reset: vi.fn(),
  user: { id: 'u1', email: 'a@b.c', name: 'a' },
}));

vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: () => ({ initClient: mocks.initClient, destroy: mocks.destroy }),
}));
vi.mock('@/lib/useTheme', () => ({ useThemeEffect: vi.fn() }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({ user: mocks.user }),
}));
vi.mock('@/stores/likesStore', () => ({
  useLikesStore: (selector: (s: unknown) => unknown) => selector({
    ensureLoaded: mocks.ensureLoaded,
    reset: mocks.reset,
  }),
}));
vi.mock('@/router', () => ({ router: {} }));
vi.mock('@tanstack/react-router', () => ({
  RouterProvider: () => <div>router</div>,
}));

beforeEach(() => { vi.clearAllMocks(); });

describe('App likes loading', () => {
  it('loads likes for the signed-in user', () => {
    render(<App />);
    expect(mocks.ensureLoaded).toHaveBeenCalledWith('u1');
  });

  it('resets likes when signed out', () => {
    mocks.user = null;
    render(<App />);
    expect(mocks.reset).toHaveBeenCalled();
  });
});
```

`App` also imports the real `@/i18n` module — that loads fine in jsdom (it is already imported by `vitest.setup.ts`). The `TooltipProvider` from `@/components/ui/tooltip` renders fine unmocked.

- [ ] **Step 3: Run the test to verify it fails**

Run: `pnpm --filter @music-p2p/client test __tests__/appLikes.test.tsx`
Expected: FAIL — `ensureLoaded` not called (or not a function).

- [ ] **Step 4: Implement the effect**

In `packages/client/src/App.tsx`:

- Add imports:

```tsx
import { useAuthStore } from './stores/authStore';
import { useLikesStore } from './stores/likesStore';
```

- In the `App` component, after `const { destroy, initClient } = usePlayerStore();` add:

```tsx
const user = useAuthStore((s) => s.user);
const ensureLikesLoaded = useLikesStore((s) => s.ensureLoaded);
const resetLikes = useLikesStore((s) => s.reset);
```

- Add an effect (after the `initClient` effect):

```tsx
useEffect(() => {
  if (user) {
    void ensureLikesLoaded(user.id);
  } else {
    resetLikes();
  }
}, [user, ensureLikesLoaded, resetLikes]);
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @music-p2p/client test __tests__/appLikes.test.tsx`
Expected: PASS.

- [ ] **Step 6: Run the full client suite**

Run: `pnpm --filter @music-p2p/client test`
Expected: all PASS (including i18n parity, HistoryPage, player tests).

- [ ] **Step 7: Lint + commit**

Run: `pnpm --filter @music-p2p/client lint` (Expected: no errors).
Then:

```bash
git add packages/client/src/App.tsx packages/client/__tests__/appLikes.test.tsx
git commit -m "feat: load track likes on sign-in"
```

---

### Task 9: Final verification

**Files:** none (verification only).

- [ ] **Step 1: Run all server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: all PASS.

- [ ] **Step 2: Run all client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: all PASS.

- [ ] **Step 3: Run both lint commands**

Run: `pnpm --filter @music-p2p/server lint && pnpm --filter @music-p2p/client lint`
Expected: no errors.

- [ ] **Step 4: Typecheck the affected packages**

Run: `pnpm --filter @music-p2p/shared build && pnpm --filter @music-p2p/server build && pnpm --filter @music-p2p/client build`
Expected: all build without type errors.

- [ ] **Step 5: Manual smoke test (optional but recommended)**

Start the stack (`docker compose --profile dev up` for metadata-service, then `pnpm dev`), sign in, play a track, click the heart in the player, reload the page, confirm the heart stays filled; open History, toggle a heart, reload, confirm it persists.

- [ ] **Step 6: Update AGENTS.md if the repo changed significantly**

If the implementation introduced structural changes worth documenting (new table, new route, new store), add brief notes to `AGENTS.md` under the relevant sections and commit:

```bash
git add AGENTS.md
git commit -m "docs: note track_likes table and /api/likes route"
```

Skip this step if nothing structural changed beyond what's already documented.
