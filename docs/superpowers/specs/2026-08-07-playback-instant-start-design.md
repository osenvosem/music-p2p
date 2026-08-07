# Playback Instant-Start Design

> **Status:** Approved by user on 2026-08-07. Scope: playback-speed pass (Phase 1). Architecture/security/DB findings are deferred to Phase 2 (documented in §7).

**Goal:** Make click-to-play start near-instantly (<1s) for albums with a cached `.torrent` file, keep WebTorrent P2P as the primary playback path at all times, and eliminate every wasted server wait / duplicate roundtrip in the current playback pipeline. For never-seen albums (no cached torrent), the acceptable worst case stays at the current ~20–90s.

**Constraint:** P2P stays the primary path. The server HTTP range stream is only a fallback. No new dependencies.

---

## 1. Problem summary

Today a cached-album click-to-play can take up to ~30s because:

1. **`/play` blocks up to 30s seeding the server torrent** when only the synthetic Prowlarr `filesList` is cached (no `realFileList`, no `trackId`) — `playback.ts:58-75`. This wait exists only so the server can compute a correct `selectedFileIndex`.
2. **Warmed magnet-only torrents skip P2P entirely** — `playTrack` finds the existing-but-metadata-less torrent, `startP2P` sees `files.length === 0` and instantly falls back to the server stream (`playerStore.ts:200-203`), bypassing the 20s P2P window.
3. **`handlePlay` serializes `preloadAlbum → playTrackApi`** — two roundtrips on the critical path — and re-fires a duplicate `/preload` already done by the page mount.
4. **`/preload` re-searches Prowlarr** even when a valid torrent is cached-but-inactive.
5. **`playNext`/`playPrev` re-call `/play`** for every track switch instead of reusing the torrent already in the client.
6. `P2P_CANPLAY_TIMEOUT` **destroys** a still-fetching torrent on timeout, so a fallback that later resolves can't reuse it.

## 2. Architecture

The core shift: **the client owns file selection.** The browser's own WebTorrent add resolves real file metadata instantly when the cached `.torrent` file is used, so the client can compute the correct file index itself. The server stops blocking `/play` on its own seeding just to compute that index, and the stream fallback re-resolves the index against live files.

Key component additions:

- `@music-p2p/shared` gains a `matching` module (pure functions moved from `packages/server/src/services/matching.ts`), so client and server use one file-index matcher.
- Server `buildResponse` becomes fully non-blocking on seeding.
- Server stream route resolves the file index from `trackTitle`/`position` query params.
- Client store gains: wait-for-metadata on warm magnet torrents, title/position-based file selection in `startP2P`, keep-alive on canplay timeout, and stored `PlayTorrentData` for same-album next/prev.

## 3. Components and data flow

### 3a. Shared matching module

- Create `packages/shared/src/matching.ts` containing (moved verbatim from `packages/server/src/services/matching.ts`): `TorrentStreamFileLike`, `normalizeTrackTitle`, `stripLeadingTags`, `calculateMatchScore`, `commonPrefixOf`, `scoreTorrentForAlbum`, `findMatchingFileIndex`, `findFileIndex`.
- Re-export all from `packages/shared/src/index.ts`.
- Rewrite `packages/server/src/services/matching.ts` to re-export from `@music-p2p/shared` (keeps existing server imports and tests working unchanged).
- Client imports `findFileIndex` (and `normalizeTrackTitle` if needed) from `@music-p2p/shared`.

### 3b. `/play` never blocks on seeding

In `packages/server/src/services/playback.ts` `buildResponse`:

- Remove the `SEED_BOUND_MS = 30000` wait branch (`else if (knownFileIndex === undefined) { ... }` at lines 58–75).
- Keep the fire-and-forget `addTorrent(magnetUri)` (line 41).
- Compute `files` from `realFileList` → `filesList` → `[]` as today.
- `selectedFileIndex = knownFileIndex ?? findFileIndex(files, trackTitle, trackPosition)`.
- When the live-torrent branch resolves real files, persist `realFileList` as today.
- **Async cache-back (optional but desired):** after fire-and-forget seeding resolves and `realFileList` is not yet cached, persist it in the background so future `/play` calls hit the warm list without any wait. Use `.then()` on the `addTorrent` promise; swallow errors.

Effect: cached-album `/play` returns in ~1–5ms; first-play-after-search returns in ms too (client re-resolves the index via 3c/3d).

### 3c. Stream route re-resolves the index

In `packages/server/src/routes/stream.ts`:

- Accept optional `?trackTitle=` and `?position=` query params.
- After `waitForMetadata(torrent)` succeeds, if `trackTitle` is present, build `TorrentStreamFileLike[]` from `torrent.files` and compute `fileIndex = findFileIndex(realFiles, trackTitle, position)`. Fall back to the URL `:fileIndex` when matching returns a non-existent index.
- Otherwise behave exactly as today.

Effect: the fallback stream plays the correct file even when `/play` returned a synthetic/wrong index.

### 3d. `/preload` is cache-first

In `packages/server/src/routes/torrent.ts` `/preload`:

- After the existing "active torrent → `cached`" shortcut, add a DB-cache shortcut: if `getSavedTorrentLink(albumTitle, artist, '')` returns a link **and** the `torrents` row exists, seed it (fire-and-forget `addTorrent`, no Prowlarr call) and return `{ status: 'preload-cached', torrentHash, magnetUri, torrentFile }`.
- Search Prowlarr only when no cached link/row exists.

### 3e. Client: wait for metadata on warmed magnet torrents

In `packages/client/src/stores/playerStore.ts` `playTrack`:

- When an existing torrent is found (`existing`) but `!existing.files?.length`, wait for its `'ready'` / `'metadata'` event (and re-check `files`) up to `P2P_METADATA_TIMEOUT`. Implement a small `waitForTorrentMetadata(torrent, timeoutMs)` helper with a single timeout cleared on resolve; also listen for `'error'` to reject early.
- On success, proceed to `startP2P`. On timeout/error, fall back to the server stream as today (keep the torrent alive).

### 3f. Client: `startP2P` selects by title/position

In `packages/client/src/stores/playerStore.ts` `startP2P`:

- Replace `let file = files[fileIndex]` with: map `torrent.files` → `{ path: f.name, size: f.length, index: i }`, run shared `findFileIndex(realFiles, trackTitle, trackPosition)`, then use `torrent.files[resolvedIndex]`.
- Keep the existing audio-file fallback (`find(...)` / `files[0]`) when the resolved index is out of range.
- `startP2P` now needs `trackTitle` and `trackPosition`; thread them from `playTrack`.

### 3g. Client: keep torrent alive on canplay timeout

In `playerStore.ts` `startP2P` timer:

- Replace the `currentClient.remove(torrent, { destroy: true })` on `P2P_CANPLAY_TIMEOUT` with: `clearStatsCollection()`, `set({ torrentStats: null })`, then `attachStatsWhenReady(hash, fileIndex)` and `fallback()`. Do not destroy the torrent.
- This matches the treatment the 20s metadata-timeout path already uses.

### 3h. Client: same-album next/prev reuse in-hand torrent data

In `playerStore.ts`:

- Add `torrentData: PlayTorrentData | null` to `PlayerState`; set it in `playTrack`, clear in `stop`/`destroy`.
- In `playNext`/`playPrev`: if the target track exists and `get().torrentData` is set (always true within an album tracklist), call `get().playTrack(targetTrack, artistName, albumTitle, torrentData, tracklist, albumImageUrl)` directly — no `/play` network call. The torrent is already in the client; `startP2P` resolves the correct file.
- Keep the existing `/play` path as the fallback when `torrentData` is null.
- Pass `albumImageUrl` (fixes album art vanishing after next/prev).

### 3i. Client: `handlePlay` drops the serialized preload

In `packages/client/src/components/album/AlbumPage.tsx` `handlePlay`:

- Remove `await preloadAlbum(...)` + `warmupTorrent(pre)` from the click path. Call `playTrackApi(...)` directly, then `playTrackAction(...)`.
- The mount-effect `preloadAlbum(...)` + `warmupTorrent` (AlbumPage.tsx:38-40) stays as the pre-warm path.

### 3j. Small correctness cleanups

- Clear `streamTimeout` in the audio `error` handler (playerStore.ts:181-195).

## 4. Error handling

- `/play`: unchanged behavior — 400 on missing title/artist, 404 when no torrent resolves, 500 on unexpected error.
- Stream fallback: unchanged 404/503/416 semantics; index re-resolution that fails simply keeps the URL-provided index.
- Warm-magnet metadata wait: bounded by `P2P_METADATA_TIMEOUT`; on timeout the server stream starts, torrent stays alive.
- Async `realFileList` cache-back: errors swallowed (logged at warn).

## 5. Testing

TDD per task (red → green). No new dependencies.

- **Server** — `playback.test.ts`: `/play` returns promptly (addTorrent never resolves, but the response still returns with the synthetic `filesList`); `stream.test.ts`: index re-resolution by `trackTitle`/`position`; `torrent.ts` route test: `/preload` cache-first returns without a Prowlarr call.
- **Shared** — existing server `matching.test.ts` / `matching-consolidation.test.ts` must still pass via the re-export shim.
- **Client** — new/extended `playerStore*` tests: warm-magnet waits for metadata instead of instantly falling back; `startP2P` picks the correct file by title/position; canplay-timeout keeps the torrent alive (no `remove`); same-album `playNext`/`playPrev` issue no `/play` call.

Full run: `pnpm build && pnpm test`. Server suite runs serially (`fileParallelism: false`); after running it, touch `packages/server/src/app.ts` to resync the dev DB handle.

## 6. Docs

Update `AGENTS.md` (client + server quirks) to reflect: non-blocking `/play`, stream re-resolution by title/position, cache-first `/preload`, client-side file selection via shared matcher, keep-alive on timeout, same-album next/prev reuse.

## 7. Deferred backlog (Phase 2, not in this pass)

Documented findings from the whole-project review, to be specced separately:

| Severity | Finding | Location |
|---|---|---|
| High | Dead, unauthenticated WS signaling server lets anyone force torrent seeding (DoS); client never uses it | `services/signaling.ts`, `app.ts:51` |
| Med | `album_torrent_map` grows unbounded: NULL `track_title` defeats the unique index; discography-shortcut inserts never dedupe | `db/index.ts:262`, `services/torrent.ts:78-87` |
| Med | `torrents` table (incl. base64 `.torrent` blobs) never pruned — unbounded growth | `services/prowlarr.ts:219-275` |
| Med | No rate limiting / helmet / auth; Prowlarr key + seeding exposed if port 3001 is reachable | `app.ts:24-51` |
| Med | `uncaughtException`/`unhandledRejection` logged but process continues in undefined state | `app.ts:17-22` |
| Low-Med | Env mismatch: `.env` sets `PROWLARR_API_URL`, code reads `PROWLARR_URL`; dead `MUSIC_BRAINZ_TOKEN` / `AUDIO_DB_API_KEY` | `prowlarr.ts:12` |
| Low-Med | `Promise.race` losing timers never cleared; WS streams not destroyed on disconnect | `signaling.ts`, `stream.ts:66-69` |
| Low | `LIKE '%…%'` full scans on `torrents` per `/play` miss; `LOWER(name)` defeats `artists(name)` index | `services/torrent.ts:54,166-176` |
| Low | Drizzle schema declares none of the raw-SQL indexes — drift risk | `db/schema.ts` vs `db/index.ts:138-156` |
