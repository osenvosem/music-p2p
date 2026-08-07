# Search Reliability, Band Covers & Search-Page UI Design

**Date:** 2026-08-07
**Status:** Approved (brainstorming)

## Problem Statement

E2E testing on Judas Priest / King Crimson / Pink Floyd / Deep Purple / Megadeth / Sting exposed four issues:

1. **Search ranking buries the right result.** Both the primary and the multi-term fallback searches in `metadata-service` order matches alphabetically with small `LIMIT`s. `battery metallica` returns 10 junk tracks but not "Battery" by Metallica (the real match is 1 of 1302 alphabetical matches, cut off by `LIMIT 10`). `pink floyd` and `sting` return tribute bands first; the real band is position ~22+ alphabetically and never surfaces.
2. **Playback is slow/fragile because `.torrent` files are rarely cached.** Only 6/101 cached torrents have a `.torrent` file. When the chosen torrent's swarm is unreachable, client P2P waits 20s for metadata and the server stream waits 30s then fails "Torrent metadata unavailable". With a cached `.torrent` file, metadata is instant on both paths.
3. **Band covers are empty.** The artist header image is derived from the *earliest* album in the discography (Judas Priest → 1971 "Mind Conception" demo, no cover). Album covers themselves mostly work.
4. **Search-page albums render as a vertical list**, unlike songs/artists which are horizontal scrolling cards.

## Constraints

- No new dependencies.
- `@music-p2p/shared` must build before client/server.
- Preserve existing matching normalization regexes; extending is fine, changing behavior is not.
- Metadata-service runs in Docker (port 5555), server proxies to it. The mirror has `pg_trgm` installed with trigram GIN indexes on `artist.name`, `recording.name`, `release_group.name`.
- Keep the P2P-first playback path. Server stream is only a fallback.
- No code comments unless the surrounding block already documents intent.

## Section 1: Search ranking fix (metadata-service)

### Files
- Modify: `packages/metadata-service/src/search.ts`
- Test: `packages/metadata-service/__tests__/search.test.ts`

### Design

**Primary search** — for each of artist / album / track, change the `ORDER BY` from alphabetical to relevance:

```sql
ORDER BY
  (lower(name) = lower($query)) DESC,
  (lower(name) LIKE lower($query) || '%') DESC,
  word_similarity($query, name) DESC,
  name
LIMIT n
```

- Exact match first, then prefix, then trigram word similarity, then alphabetical tiebreak.
- Validated: `pink floyd` → "Pink Floyd" #1 (was buried); `sting` → "Sting" #1; ~37ms on the 39M-row artist table.
- Keeps the existing trigram-index-friendly `WHERE name ILIKE '%query%'` anchor.

**Multi-term fallback** (runs when all primary types return zero, e.g. `battery metallica`) — replace `ORDER BY name` on the track/album queries with a relevance score:

```sql
ORDER BY (
  sum over terms of (word_similarity(term, <name col>) + word_similarity(term, ac.name))
  + (lower(<name col>) = lower(<first term>))::int * 2
) DESC,
<name col>
```

- For tracks: `<name col>` = `rec.name`; for albums: `rg.name`. Artist column `ac.name` is already joined in both `trackFrom()` and `albumFrom()`.
- The exact-title bonus uses the first query term.
- Validated: `battery metallica` → "Battery"/Metallica scores 4.0, tops covers/remixes at 2.0–2.25; ~400ms on the fallback joinset.
- The `nameAnchor`/`andTerm` WHERE structure stays unchanged (index-friendly BitmapOr + trigram).

Notes:
- `word_similarity(a, b)` is asymmetric: it measures how well the *query words* appear in the target. Pass `(query, name)` order.
- The fallback artist query keeps its current `name OR sort_name` AND structure; only the ORDER BY changes similarly.

## Section 2: Playback reliability — aggressive `.torrent` caching

### Files
- Modify: `packages/server/src/services/prowlarr.ts`
- Modify: `packages/server/src/services/webtorrent-server.ts`
- Modify: `packages/server/src/routes/torrent.ts`
- Test: `packages/server/__tests__/playback.test.ts`, `packages/server/__tests__/webtorrent-cache.test.ts`

### Design

1. **Persist `downloadUrl`.** In `prowlarr.ts doSearch`, write the release's `downloadUrl` (when http/https, not magnet) into `torrents.download_url` on both the insert and update paths (the magnet-only branch too — `release.downloadUrl` is often present alongside `magnetUrl`). The column already exists but is never populated (currently always NULL).
2. **Backfill `.torrent` files on demand.** Add a helper in `webtorrent-server.ts` (or `prowlarr.ts`) — `cacheTorrentFileForHash(hash)` — that: looks up the row's `download_url`; if a `downloadUrl` exists, no `torrent_file` is cached, and the hash matches the URL, calls the existing `downloadAndCacheTorrentFile(downloadUrl)` and writes the resulting buffer into `torrents.torrent_file`. Fire-and-forget (`.catch(() => {})`).
   - In `/preload` (`routes/torrent.ts`): after resolving a torrent, if `torrent_file` is null and `download_url` is set, kick off `cacheTorrentFileForHash(hash)` in the background so the *next* play/preload is instant.
   - In `/play` (`services/playback.ts` `buildResponse`): same — background backfill when `torrentFile` is null but `download_url` exists.
3. **Search-time caching stays** (the `idx === 0` `.torrent` download already exists); extend the "download .torrent for best result" guard so it also fires when `download_url` is set but no `torrent_file` yet (already does via `!existing?.torrentFile`).
4. The existing magnet→`torrent_file` backfill in `addTorrent` (on metadata resolve) is unchanged.

Result: first play may still need swarm metadata, but the cached `.torrent` file makes every subsequent play instant on both P2P (client adds the buffer) and server stream (seeds from buffer), and removes the unreachable-swarm failure for torrents we've downloaded once.

## Section 3: Band covers (album-cover-first, hybrid)

### Files
- Modify: `packages/metadata-service/src/artist.ts`
- Test: `packages/metadata-service/__tests__/artist.test.ts`

### Design

Replace the "earliest album cover" selection in `getArtist` with a best-cover walk:

1. Sort the discography: prefer `type === 'album'` (studio), then by year ascending. (The existing `byYearThenTitle` sort already orders by year; add a type-priority key.)
2. Iterate the sorted list and return the first album whose `resolveReleaseGroupCover(id)` resolves to a real cover.
3. Fall back to the previous earliest-album behavior if none has a cover.

Extract the "artist image" decision into a small named helper (e.g. `resolveArtistImage(discography)`) so a future external band-photo API (Deezer/Last.fm keyed by MBID) can slot in behind the same function without restructuring. Do not build the API path now.

Validated target: Judas Priest → "Rocka Rolla" (1974, has cover) instead of "Mind Conception" (1971, none).

## Section 4: Search-page albums as horizontal cards

### Files
- Modify: `packages/client/src/components/search/SearchResultList.tsx`

### Design

Replace the vertical album list (`<div className="space-y-1">` of full-width rows) with the same horizontal scroll row the songs use:

```jsx
<div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 relative z-0">
  {albums.map((album, i) => (
    <AlbumCard key={album.id} album={album} index={i} />
  ))}
</div>
```

`AlbumCard`: square cover card matching `TrackCard` (w-40, `aspect-square`, cover image with placeholder, `animate-fade-in` with staggered `animationDelay`), title + artist below. Link navigates to `/album/$id`. Album metadata (year/format) rendered as a small subtitle line under the artist.

## Acceptance Criteria

- [ ] `battery metallica` returns "Battery" by Metallica in the top tracks.
- [ ] `pink floyd` returns the real "Pink Floyd" band as the #1 artist.
- [ ] `sting` returns the real "Sting" artist in the top artists.
- [ ] `master of puppets` surfaces "Master of Puppets" by Metallica near the top of tracks/albums.
- [ ] Album covers for the tested bands still load on artist/album pages.
- [ ] Band header image on Judas Priest's artist page shows "Rocka Rolla" art (not the demo).
- [ ] `/play` and `/preload` background-backfill `torrent_file` when a `download_url` exists; a second `/play` for the same torrent returns a `torrentFile` payload.
- [ ] Search-page albums render as horizontal square cards.
- [ ] `pnpm build` + `pnpm test` pass across all packages.
