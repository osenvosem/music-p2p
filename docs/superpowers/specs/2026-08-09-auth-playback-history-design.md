# Auth, Users, and Playback History Design

> **Status:** Approved by user on 2026-08-09. Additive to the existing playback pipeline.

**Goal:** Add real users and authentication via [Better Auth](https://better-auth.com), gate every API/streaming endpoint behind a session, and persist per-user playback history. Ships with a seeded demo account (`demo` / `demo`), login + registration pages, and a dedicated history page.

**Constraint:** "Gate everything" — no anonymous use. All `/api/*` and `/cover-art` routes require an authenticated session (except Better Auth's own `/api/auth` endpoints and `/health`). Login/registration pages are the only public client routes.

---

## 1. Requirements (recap of approved decisions)

1. **Auth = gating.** Every API and streaming endpoint requires a session. Unauthenticated visitors are redirected to `/login`.
2. **Better Auth** with the **username plugin**: sign in / register with username + password (email optional, placeholder auto-generated). Demo user `demo` / `demo` seeded idempotently on boot.
3. **History = play events.** Each track put on the player records one entry (timestamp + track/album/artist titles + artwork URL). Same track played twice = two entries, newest first.
4. **Dedicated `/history` route** (new nav entry), clickable to replay, with per-entry delete and clear-all.
5. Architecture chosen: **Approach A** — Better Auth mounted on the Express server at `/api/auth`, backed by the existing single better-sqlite3/Drizzle connection via the Drizzle adapter.

## 2. Architecture

```
client (Vite :3000)  ──/api, /cover-art──▶  Vite dev proxy  ──▶  Express (:3001)
  createAuthClient('/api/auth')
  authStore (zustand)                        │
  Login/Register/History pages               │
                                             v
                                   /api/auth/*  →  betterAuth handler (public)
                                   /api, /cover-art → requireAuth middleware
                                                     └─ auth.api.getSession(headers)
                                   /api/history*  →  historyRouter (gated)
```

Everything stays same-origin for the browser (Vite proxies `/api` and `/cover-art` to :3001), so the session cookie flows with every request — including the `<audio>` element's range requests to `/api/torrent/stream/:hash/:fileIndex`.

The DB is one SQLite file (WAL) with a single Drizzle connection. Better Auth's tables are created by the existing raw-SQL `initDb` (matching the project's migration pattern) and mirror-registered in the Drizzle schema so the adapter can query them.

## 3. Components and data flow

### 3a. Dependency changes

- **server** — add `better-auth` (Drizzle adapter `better-auth/adapters/drizzle`, `username` plugin `better-auth/plugins`, `better-auth/node` all ship in that one package).
- **client** — add `better-auth` (for `createAuthClient` from `better-auth/client`).
- **shared** — add a `PlayHistoryEntry` type. No other shared changes.

### 3b. DB schema (raw SQL in `initDb` + mirror in `schema.ts`)

Better Auth core tables, created with `CREATE TABLE IF NOT EXISTS` in `packages/server/src/db/index.ts` `initDb()`:

```sql
CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  username TEXT UNIQUE,
  -- optional display_username for case-preserving display
);
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES user(id)
);
CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id),
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at INTEGER,
  refresh_token_expires_at INTEGER,
  scope TEXT,
  password TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER,
  updated_at INTEGER
);
```

- Column/type details above are the known Better Auth defaults; exact columns are confirmed from `generateSchema` at implementation time (see 3d). `user`, `session`, `account`, `verification` are Better Auth reserved table names — the auth handler and adapter default to lowercase singular names.
- The username plugin adds `username` (unique) to `user`; Better Auth fills `user.name` from the username on registration.

New app table (same migration block):

```sql
CREATE TABLE IF NOT EXISTS play_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES user(id),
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

`schema.ts` mirrors the five tables (matching the existing "schema.ts mirrors raw-SQL indexes" convention) and imports `/ Drizzle schema of `play_history` with the FK to `user.id`.

### 3c. Auth instance — `packages/server/src/auth.ts`

```ts
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import { getDb } from './db/index.js';
import { authSchema } from './db/auth-schema.js';

export const auth = betterAuth({
  appName: 'Music P2P',
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:3001',
  trustedOrigins: getCorsOrigins(), // reused CORS allowlist
  database: drizzleAdapter(getDb(), { provider: 'sqlite', schema: authSchema }),
  session: { expiresIn: 60 * 60 * 24 * 7 }, // 7 days
  emailAndPassword: { enabled: true, minPasswordLength: 4 },
  plugins: [
    username({
      minUsernameLength: 3,
      maxUsernameLength: 20,
      emailEnabled: true, // allow sign-up without email (placeholder generated)
    }),
  ],
});
```

The `secret` falls back to a clearly-labeled dev default when `BETTER_AUTH_SECRET` is unset (log a warning). `.env.example` documents `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`.

### 3d. Auth schema generation

Better Auth ships a `generateSchema` utility (from `better-auth/adapters/drizzle`) that derives the exact table definitions (including username-plugin columns) from the configured plugins. The implementation uses it as the source of truth:

- `packages/server/src/db/auth-schema.ts` computes the auth tables at module load: `generateSchema({ sqliteTable-ish creator }, { ... })`→ a schema object passed to `drizzleAdapter` as `schema`.
- The raw-SQL `CREATE TABLE IF NOT EXISTS` in `initDb` mirrors those columns. The implementation step verifies the generated column names/types match the SQL block in 3b and adjusts the SQL if Better Auth's schema differs (e.g. timestamps stored as INTEGER epoch).

### 3e. Demo user seed

`packages/server/src/services/seed.ts` ran once at boot after `initDb`:

- If a user with `username === 'demo'` exists, do nothing (idempotent).
- Otherwise call `auth.api.signUpEmail({ body: { username: 'demo', email: 'demo@localhost', password: 'demo' } })` inside a try/catch; log success/failure. This is the documented Better Auth server API for creating a user.

`.env.example` documents demo / demo and how to rotate the password.

### 3f. Gating middleware — `packages/server/src/middleware/requireAuth.ts`

An async Express middleware used at the app level:

```ts
export async function requireAuth(req, res, next) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session) return res.status(401).json({ error: 'Unauthorized' });
  res.locals.user = session.user;
  res.locals.session = session;
  next();
}
```

Mounting in `app.ts` (order matters — auth handler first, then the gate, then existing routers):

```ts
app.use('/api', rateLimit(globalLimiter));
app.use('/cover-art', rateLimit(globalLimiter));
app.use(express.json());
app.use('/api/auth', toNodeHandler(auth));      // public
app.use('/api', requireAuth);                     // gate everything else
app.use('/cover-art', requireAuth);
// existing routers unchanged: /api/search, /api/torrent, /api/torrent/stream, /api/artists, /api/history
```

- `/health` stays public (docker healthcheck) — it is not mounted under `/api`.
- `/api/torrent/status` (debug) becomes gated automatically.
- The audio element's stream requests carry the same-origin session cookie, so they pass the gate without any client change.

### 3g. Playback history endpoints — `packages/server/src/routes/history.ts`

Gated (they mount under `/api`):

- **`POST /api/history`** — body `{ trackId, trackTitle, trackPosition?, albumId?, albumTitle?, artistName?, albumImageUrl? }`. Inserts a row for `res.locals.user.id`. On insert, prunes this user's rows beyond `PLAY_HISTORY_MAX` (default 500, env-configurable). Returns `201 { id, playedAt }`.
- **`GET /api/history?limit=100&offset=0`** — the session user's rows, `ORDER BY played_at DESC`, capped. Returns `{ items, total }`.
- **`DELETE /api/history/:id`** — delete one row iff it belongs to the session user. 204.
- **`DELETE /api/history`** — clear all rows for the session user. 204.

### 3h. Demo/guest behavior & rate limits

- The Better Auth handler lives under the existing global `/api` rate limiter (300/15min); sign-in/up from a few users on a LAN is far under that. Better Auth's own rate limiting (`rateLimit` plugin) is **not** enabled in this pass.

## 4. Client

### 4a. Auth client — `packages/client/src/lib/auth-client.ts`

```ts
import { createAuthClient } from 'better-auth/client';
export const authClient = createAuthClient({
  baseURL: '/api/auth',   // same-origin via Vite proxy; cookies just work
});
```

### 4b. Auth store — `packages/client/src/stores/authStore.ts` (zustand)

Holds `{ user: User | null, session: Session | null, isLoading: boolean }` plus:

- `ensureSessionLoaded()` — await `authClient.getSession()` once on boot; resolves a promise shared by multiple callers; sets `isLoading` false. Safe for the router guard to await.
- `signIn(username, password)` — `authClient.signIn.username`; returns/thrown for page-level error display.
- `register(username, email?, password)` — `authClient.signUp.email({ username, email, password })` (email optional; Better Auth auto-signs-in the new user).
- `signOut()` — `authClient.signOut()`, then reset state and surface a `SignedOut` event (the registry subscription updates state).

Exported `useAuthStore`.

The client is gated via TanStack Router `beforeLoad` — see §4c.

### 4c. Router & route gating — `packages/client/src/router.tsx`

- Root route `beforeLoad`: `await ensureSessionLoaded()`; if not authenticated, return `redirect: { to: '/login' }`.
- New routes:
  - `/login` → `LoginPage`
  - `/register` → `RegisterPage`
  - `/history` → `HistoryPage`
- `/login` and `/register` have their own `beforeLoad`: if already authenticated, redirect to `/`.
- `__root.tsx` renders the `Header` outside the `<Outlet>`.

Because the router is code-based (not file-based), these are plain `createRoute` additions plus a `beforeLoad` on the existing indexRoute/artistRoute/albumRoute/settingsRoute/historyRoute — a shared `requireAuthBeforeLoad` imported into each.

Simplest correct approach: root-level `beforeLoad` on `rootRoute` (or a `layout` route) that redirects to `/login`; the login/register routes opt out at the child level. Implementation will pick whichever TanStack Router version enforces cleanly.

### 4d. Login page — `src/components/auth/LoginPage.tsx`

- Fields: username, password.
- Submit → `authStore.signIn(...)`; on error show localized message.
- "Use demo account" button that fills `demo` / `demo`.
- Link to `/register`. On success → `router.history.push('/')`.
- Mirrors the existing monochrome editorial card styling (per DESIGN.md).

### 4e. Register page — `src/components/auth/RegisterPage.tsx`

- Fields: username, password, password-confirm, optional email.
- Submit → `authStore.register(...)` (validates password-confirm client-side). On error (username taken / too short) show localized message.
- Link to `/login`.

### 4f. History page — `src/components/history/HistoryPage.tsx`

- On mount: `GET /api/history` (default limit 100).
- Renders newest-first rows: track title (link → replay), artist · album · played-at (relative time via existing format/time utilities + `i18n`).
- Click row → replay: call `/api/torrent/play` (`playTrackApi`) → `playerStore.playTrack(track, artist, albumTitle, torrentData)` (same flow as `AlbumPage.handlePlay`, refactored into a shared helper if needed).
- Per-row delete (trash button → `DELETE /api/history/:id`, optimistic removal).
- "Clear history" button → `DELETE /api/history` with confirm.
- Empty state: "No playback history yet".

### 4g. Header — `packages/client/src/components/layout/Header.tsx`

- Add a History icon (lucide `History`) linking to `/history`, next to Settings.
- Trailing user area: show signed-in username; dropdown with "Sign out". Sign-out → `authStore.signOut()` → redirect to `/login`.

### 4h. History recording — `packages/client/src/stores/playerStore.ts`

In `playTrack`, after the play response arrives and just before/after starting the audio, fire a **fire-and-forget** record:

```ts
recordPlayEvent({
  trackId, trackTitle: track.title, trackPosition: track.position,
  albumId, albumTitle, artistName,
  albumImageUrl: get().albumImageUrl ?? undefined,
});   // .catch(noop); never awaited
```

- Implement `recordPlayEvent` in `src/api/index.ts` (`POST /api/history`).
- Because every `playTrack` call (initial, next, prev, replay) runs this, each track put on the player is one history entry, exactly as approved.

### 4i. i18n

- New `nav.history`, `auth.*` (login/register fields, submit, demo, validation messages), `history.*` (page, empty, clear, delete), `error.*` keys added to `en.json` (source of truth).
- All other 19 locale files updated to keep the parity test (`__tests__/i18n.test.ts`) green. Untranslated locales may repeat the English string if preferred — parity is on keys, not values.

## 5. Error handling

| Case | Behavior |
|---|---|
| No/invalid session on a gated route | `401 { error: 'Unauthorized' }`; client redirects to `/login` on 401. |
| Session expired mid-stream | Stream returns 401; client shows the login flow on next navigation. |
| Duplicate username at register | Better Auth 4xx with a code the page maps to a localized "username already taken" message. |
| History POST failure | Swallowed (fire-and-forget with `.catch`); playback is unaffected. |
| Demo seed failure | Warning log; boot continues (users can still register). |
| Unauthorized delete (someone else's history id) | 404 (not 403) to avoid leaking row existence. |

## 6. Testing

TDD (red → green). Server suite stays in the temp-dir DB (`MUSIC_P2P_DATA_DIR` → `os.tmpdir()`, `fileParallelism: false`).

- **Server**
  - `auth.test.ts`: Better Auth tables created by `initDb`; demo user seeded once (second seed is a no-op); `requireAuth` returns 401 without a cookie and 200 with a valid session (create a session via `auth.api.signIn` server-side, pass the `Set-Cookie` header through).
  - `history.test.ts`: POST inserts one row; GET returns newest-first and only the session user's rows (user-isolation: user B never sees user A's rows); DELETE by id 404s on foreign ids / returns 204 on own; clear-all empties; user-safe pruning beyond `PLAY_HISTORY_MAX` (override to a tiny number in test).
- **Client**
  - `authStore.test.ts`: ensureSessionLoaded resolves once; signIn/signUp/signOut transitions; unauthenticated pre-guard.
  - `LoginPage` / `RegisterPage` component tests: renders, validation, error path, demo-fill.
  - `HistoryPage` component test: renders newest-first rows, empty state, delete + clear interactions (mock `/api/history`).
  - `playerStore` playback already covered; assert a record call goes out on play (mock `POST /api/history`).
  - i18n parity test stays green (all locale files updated).

Full run: `pnpm build && pnpm test`. Server suite warning: after tests, touch `packages/server/src/app.ts` to resync the dev DB handle.

## 7. Docs

- `.env.example`: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `PLAY_HISTORY_MAX`.
- `AGENTS.md`: new "Auth & history" section — Better Auth wiring, gating middleware, demo seed, history endpoints/table, client auth store + router gating + history recording.

## 8. Out of scope (validated during design, deferred)

- Email verification / password reset (no mail infra in a LAN tool).
- Social/OAuth providers.
- Admin/user-management UI (Better Auth admin plugin later).
- Production TLS / cross-origin production serving (dev is the primary deployment; single-origin cookie flow covers both).