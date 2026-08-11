# Player Track Likes

## Goal

Add a like button to the player section that persists per-user track likes, and surface the liked state on playback-history rows so users can see and toggle which tracks they've liked. The like button is hidden when signed out.

## Decisions (from brainstorming)

- Like target: the currently playing **track**.
- Signed-out behavior: button **hidden**.
- No dedicated Likes page. Liked state is shown as **hearts on history rows** (toggle like/unlike in place).
- Approach: dedicated `track_likes` table + `/api/likes` router + client `likesStore` (mirrors the `play_history` pattern).

## 1. Data model

New `track_likes` table (SQLite, mirrors `play_history`):

| column | type |
|---|---|
| `id` | INTEGER PRIMARY KEY AUTOINCREMENT |
| `user_id` | TEXT NOT NULL REFERENCES `user(id)` ON DELETE CASCADE |
| `track_id` | TEXT NOT NULL |
| `track_title` | TEXT NOT NULL |
| `track_position` | INTEGER |
| `album_id` | TEXT |
| `album_title` | TEXT |
| `artist_name` | TEXT |
| `album_image_url` | TEXT |
| `liked_at` | DATETIME DEFAULT CURRENT_TIMESTAMP |

- Unique index `uq_track_likes_user_track` on `(user_id, track_id)`.
- Index `idx_track_likes_user` on `(user_id, liked_at DESC)`.
- Added to Drizzle `packages/server/src/db/schema.ts` and to `initDb()` raw SQL in `packages/server/src/db/index.ts`. Brand-new table — no rebuild migrations needed.

## 2. API

New router `packages/server/src/routes/likes.ts` mounted at `/api/likes` in `createApp.ts` **after** `requireAuth` (same position as `/api/history`).

- `GET /?limit=&offset=` → `{ items: TrackLikeEntry[], total }`, newest-liked-first. Limit clamp: default 100, min 1, max 500 (mirrors `history.ts`).
- `POST /` body `{ trackId, trackTitle, trackPosition?, albumId?, albumTitle?, artistName?, albumImageUrl? }` → 201 with created row. **Upsert** `ON CONFLICT (user_id, track_id) DO UPDATE` so re-liking refreshes metadata and `liked_at`; idempotent. 400 if `trackId`/`trackTitle` missing.
- `DELETE /:trackId` → 204; 404 if the like is not owned by the caller.

## 3. Shared + client API

- `TrackLikeEntry` interface in `packages/shared/src/types.ts` (fields mirror `PlayHistoryEntry` but with `likedAt` instead of `playedAt`; exported via `src/index.ts`).
- `RecordLikeInput` in `packages/client/src/api/index.ts`: `{ trackId, trackTitle, trackPosition?, albumId?, albumTitle?, artistName?, albumImageUrl? }` (the same shape as the POST body).
- `packages/client/src/api/index.ts`:
  - `getLikes(limit?, offset?)` → `{ items, total }`
  - `likeTrack(data: RecordLikeInput)` → POST
  - `unlikeTrack(trackId: string)` → DELETE

## 4. Client state

New `packages/client/src/stores/likesStore.ts` (Zustand):

- State: `likedIds: Set<string>`, `loaded: boolean`, `userId: string | null`.
- `ensureLoaded()` — no-ops if already loaded for the same `userId`; otherwise `GET /api/likes` with the max limit (500) in a single request and populate the `Set`. Non-fatal on failure (`loaded` set, empty set).
- `reset()` — clears state on sign-out.
- `isLiked(trackId)` → boolean.
- `toggleLike(snapshot)` — **optimistic**: flip the id locally, fire `likeTrack`/`unlikeTrack`; on failure roll back and `showError(i18n.t('error.saveLike'))`. Returns the new liked state.

Load lifecycle: an effect in `App.tsx` watching `authStore.user` → `ensureLoaded()` when a user is present, `reset()` when null. (Session itself loads lazily via route guards; likes ride along after sign-in.)

## 5. UI

### Player — `packages/client/src/components/player/Player.tsx`

- Heart button (`lucide-react` `Heart`) in the left track-info group, after the title/artist block.
- Rendered **only when signed in** (`useAuthStore`).
- Filled (accent-green) when `isLiked(currentTrack.id)`, outline muted otherwise.
- `onClick` → `toggleLike({ trackId, trackTitle, trackPosition, albumId, albumTitle, artistName, albumImageUrl })` built from `currentTrack` + player store's `artistName`/`albumTitle`/`albumImageUrl`.

### HistoryPage — `packages/client/src/components/history/HistoryPage.tsx`

- Heart toggle button per row between the replay button and the trash button.
- State from `isLiked(entry.trackId)`; snapshot from the history entry fields.
- Like-state reflects immediately via the shared `likesStore`.

## 6. i18n

New keys in `en.json` and **all 20 locales** (parity test enforces presence; non-en locales keep English values, matching existing behavior):

- `player.like` — "Like" (aria-label/title when not liked)
- `player.liked` — "Liked" (aria-label/title when liked)
- `error.loadLikes` — "Failed to load likes"
- `error.saveLike` — "Failed to save like"

## 7. Error handling

- Like/unlike: optimistic update with rollback + toast on failure.
- `GET /api/likes` load failure: non-fatal, button renders unliked.

## 8. Testing

- Server `packages/server/__tests__/likes.test.ts` (mirrors `history.test.ts`): auth required, like creates/upserts, list newest-first, delete owned/404 foreign, user isolation, 400 on missing body fields.
- Client `packages/client/__tests__/likesStore.test.ts`: load populates set, toggle is optimistic and rolls back on failure.
- Client HistoryPage test: heart renders from store and toggles on click.

## Out of scope

- Dedicated Likes page/route.
- Liking albums or artists.
- Any UI on artist/album pages beyond the player and history rows.
