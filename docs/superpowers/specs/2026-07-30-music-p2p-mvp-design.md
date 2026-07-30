# Music P2P MVP Design

**Date:** 2026-07-30  
**Status:** Approved  
**Scope:** Complete MVP architecture — search, metadata, torrent discovery, playback, caching, UI

---

## Overview

A browser-based P2P music streaming application. Users search for artists, albums, or tracks. Results are powered by MusicBrainz/AudioDB metadata, cached on server (SQLite) and client (IndexedDB). Playback uses WebTorrent browser P2P as primary transport, with server HTTP streaming as fallback for ISP-blocked environments. Torrent discovery via Prowlarr with intelligent caching to minimize API calls.

---

## 1. Search Flow

### User Journey

1. User types in search bar (400ms debounce; Enter for immediate search)
2. Client searches IndexedDB cache in parallel with server request
3. Local cache results render immediately
4. Server response supplements and deduplicates results
5. "Still searching..." indicator displays while server request is pending

### Result Types (display order)

1. **Tracks** — Individual recordings with album cover, artist name, album name, duration
2. **Artists** — Artist image, name, genre/tag
3. **Albums** — Album cover, title, artist name, year, format, "Live" badge if applicable

### Server Search (`GET /api/search?q=`)

```
Query received
    ├→ Search SQLite: artists.name, albums.title, tracks.title (ILIKE)
    ├→ If DB has results → return cached
    ├→ MusicBrainz: parallel /artist/ + /release/ + /recording/ lookups
    ├→ Fallback: AudioDB search
    ├→ Cache all results to SQLite
    └→ Return unified SearchResult { tracks[], artists[], albums[] }
```

MusicBrainz `/recording/` endpoint is added to the existing provider chain for track-level search. Each provider's `searchMusic()` returns all three result types.

### Client Search Store

```typescript
interface SearchState {
  query: string;
  results: { tracks: Track[]; artists: Artist[]; albums: Album[] };
  isLoading: boolean;        // server request in flight
  isCacheOnly: boolean;      // results are from IndexedDB, server pending
  error: string | null;
}
```

Search action:
1. Clear previous results
2. Query IndexedDB → set results, `isCacheOnly: true`, `isLoading: true`
3. Fetch `/api/search` → merge with existing results (deduplicate by `id`), set `isCacheOnly: false`, `isLoading: false`

---

## 2. Playback Flow

### User Journey

1. User clicks play on a track (from search results, album view, or artist page)
2. Client checks IndexedDB for cached magnet link
3. Client checks active WebTorrent client for already-downloading torrents
4. Client requests `POST /api/torrent/play` with track metadata
5. Server resolves torrent (DB cache → Prowlarr search)
6. Server adds torrent to server-side WebTorrent (seeding for client)
7. Server returns `PlayResponse` with magnet URI, file list, selected file index
8. **Primary:** Browser WebTorrent adds magnet, downloads track, streams to `<audio>`
9. **Fallback:** If no peer progress after 10s, switch to server HTTP stream URL

### Server Torrent Resolution (`POST /api/torrent/play`)

```
Request received { trackId, albumId, trackTitle, artistName, albumTitle, trackPosition }
    ├→ Check track_torrent_map for direct track-level magnet
    ├→ Check album_torrent_map for album-level magnet
    ├→ Check torrents table for artist discography containing this album
    │   └→ If found → match album files → find track file_index → return
    ├→ Parallel Prowlarr searches:
    │   ├→ "{artist} {album}" (specific album)
    │   └→ "{artist}" (discography fallback)
    ├→ Filter: MP3 320/V0/V2, min 1 seeder, category 3000-4000
    ├→ Select: highest seeder count
    ├→ Save to torrents + album_torrent_map (or track_torrent_map)
    ├→ Server WebTorrent: add torrent, wait for metadata
    ├→ Match track to file in torrent (title matching + position fallback)
    └→ Return { serverSeed, streamUrl, magnetUri, torrentHash, files, selectedFileIndex }
```

### Browser P2P Playback (Primary)

```typescript
// In playerStore.ts playTrack():
client.add(magnetUri, { strategy: 'sequential' }, torrent => {
  const file = torrent.files[selectedFileIndex];
  file.renderTo(audioElement);
  
  // Background: prefetch 5% of sibling tracks
  torrent.files.forEach((f, i) => {
    if (i !== selectedFileIndex) {
      // f.select() takes piece indices, not byte offsets.
      // Calculate piece range for first 5% of file:
      const fivePercentByte = Math.floor(f.length * 0.05);
      const pieceLength = torrent.pieceLength;
      const endPiece = Math.min(
        Math.ceil(fivePercentByte / pieceLength),
        torrent.numPieces - 1
      );
      f.select(0, endPiece, 1);  // priority 1 = low (default is 0)
    }
  });
});

// Fallback after 10s if no progress:
setTimeout(() => {
  if (torrent.downloadSpeed === 0 && torrent.numPeers === 0) {
    audioElement.src = streamUrl;  // switch to server HTTP stream
  }
}, 10000);
```

### Partial Download Strategy

- **Current track:** Full download at high priority (`file.select()` entire range)
- **Sibling tracks:** First 5% buffer at low priority (`file.select(0, 5%, 1)`)
- **On track change:** Deselect previous track, select new track at high priority
- **5% buffer purpose:** Enough to decode MP3 frame headers and start playback within ~1 second

### Server Seeding

Server WebTorrent client maintains active torrents to ensure the browser client has at least one peer. Server downloads via TCP/UDP (faster than WebRTC), then shares pieces over WebRTC to browser clients.

Server is NOT the primary transport — it exists to bootstrap P2P swarms and serve as fallback.

---

## 3. Database Schema

### Modified Tables

#### `torrents`

| Column | Type | Notes |
|--------|------|-------|
| `hash` | TEXT PK | Info hash |
| `name` | TEXT | Torrent title |
| `size` | INTEGER | Total size in bytes |
| `seeders` | INTEGER | From Prowlarr |
| `leechers` | INTEGER | From Prowlarr |
| `scope` | TEXT | 'album' \| 'discography' \| 'single' (replaces content_type) |
| `files_list` | TEXT JSON | Synthetic file list from Prowlarr |
| `real_file_list` | TEXT JSON | NEW: Actual files after torrent metadata resolved |
| `magnet_uri` | TEXT | Magnet link |
| `metadata_source` | TEXT | 'prowlarr', 'manual' |
| `album_title` | TEXT | For album-scoped torrents |
| `artist_name` | TEXT | For lookup |
| `artist_id` | TEXT FK → artists | NEW: Link to artist for discography matching |
| `cached_at` | DATETIME | When cached |

#### `album_torrent_map`

| Column | Type | Notes |
|--------|------|-------|
| `id` | INTEGER PK | Autoincrement |
| `album_id` | TEXT FK → albums | Album reference |
| `track_id` | TEXT FK → tracks | NULL if album-level link |
| `torrent_hash` | TEXT FK → torrents | Torrent reference |
| `magnet_uri` | TEXT | Copy of magnet for quick access |
| `metadata_source` | TEXT | Source of this link |
| `track_file_index` | INTEGER | NEW: File index in torrent for this track |
| `album_file_start` | INTEGER | NEW: First file index for album (discography torrents) |
| `album_file_end` | INTEGER | NEW: Last file index for album (discography torrents) |
| `created_at` | DATETIME | When created |

Removed: `album_title`, `artist_name`, `track_title` — redundant with FKs. Use JOINs instead.

#### New: `track_torrent_map`

| Column | Type | Notes |
|--------|------|-------|
| `id` | INTEGER PK | Autoincrement |
| `track_id` | TEXT FK → tracks | Track reference |
| `torrent_hash` | TEXT FK → torrents | Torrent reference |
| `file_index` | INTEGER | File index in torrent for this track |
| `magnet_uri` | TEXT | Magnet link |
| `metadata_source` | TEXT | Source |
| `created_at` | DATETIME | When created |

For caching direct track-level magnets (single track torrents, or when we know the exact file).

### Indexes

```sql
CREATE INDEX idx_torrents_artist_id ON torrents(artist_id);
CREATE INDEX idx_torrents_scope ON torrents(scope);
CREATE INDEX idx_album_torrent_map_album_id ON album_torrent_map(album_id);
CREATE INDEX idx_album_torrent_map_torrent_hash ON album_torrent_map(torrent_hash);
CREATE INDEX idx_track_torrent_map_track_id ON track_torrent_map(track_id);
CREATE INDEX idx_track_torrent_map_torrent_hash ON track_torrent_map(torrent_hash);
CREATE INDEX idx_tracks_title ON tracks(title);
```

### Insert Order (FK constraints)

```
artists → albums → tracks → torrents → album_torrent_map → track_torrent_map
```

---

## 4. Client-Side IndexedDB Cache

### Library

`idb` — Lightweight Promise-based IndexedDB wrapper (~2KB).

### Database Structure

```typescript
interface MusicCacheDB {
  'artists': { id: string; name: string; image_url?: string; cached_at: number };
  'albums': { id: string; title: string; artist_id: string; artist_name: string; year?: number; image_url?: string; cached_at: number };
  'tracks': { id: string; title: string; album_id: string; position: number; duration?: number; cached_at: number };
  'search-results': { query: string; results: SearchResult; cached_at: number };
  'torrent-links': { key: string; magnetUri: string; torrentHash: string; fileIndex: number; cached_at: number };
}
```

Key format for `torrent-links`: `{artistName}:{albumTitle}:{trackTitle}` (lowercased, trimmed).

### Cache Operations

- **Write:** UPSERT on every server response. Store `cached_at` as `Date.now()`.
- **Read (search):** Query `search-results` for exact query match first. If miss or stale (>24h), query individual stores: split query into words, match each word against `name`/`title` using includes() (not prefix-only). Score results by number of words matched. Return top 20 per type.
- **Read (playback):** Query `torrent-links` by composite key.
- **Eviction:** On write, if store exceeds 500 entries, delete oldest 10% by `cached_at`.

### Initialization

Open IndexedDB on app startup. If first visit, all stores empty — search will hit server directly.

---

## 5. Prowlarr Search Strategy

### Search Queries (Parallel)

When resolving a torrent for `{artist, album, track}`:

1. **`{artist} {album}`** — Specific album search
2. **`{artist}`** — Discography search (runs in parallel)

Both execute simultaneously. Results are processed: specific album results first, then discography results scanned for the album.

### Result Selection

1. Filter: MP3 320/V0/V2 only, category 3000-4000, min 1 seeder
2. Prefer album-scoped results over discography (smaller download)
3. Among same scope: highest seeder count wins
4. Live albums are included but marked with "Live" badge in UI

### DB Shortcut

Before any Prowlarr search:
1. Check `torrents` table for `scope = 'discography'` + matching `artist_id`
2. If found, parse `real_file_list` (JSON array of `{ path, length }` objects)
3. Group files by album: discography torrents typically use folder structure `Album Name/Track.mp3`. Extract album names from file paths, match against requested `albumTitle` using fuzzy matching (case-insensitive, strip year/quality tags).
4. Once album files are identified, store `album_file_start` and `album_file_end` in `album_torrent_map` for future instant lookups
5. Match track within album files using `findMatchingFileIndex()` (title matching + position fallback)
6. Return immediately — no API call needed

If multiple discography torrents exist for the artist, prefer the one with highest seeder count and `real_file_list` that contains the requested album.

### Quality Filters

```typescript
function isMp3320(title: string): boolean {
  const lower = title.toLowerCase();
  return lower.includes('mp3') && (
    lower.includes('320') || 
    lower.includes(' v0 ') || lower.includes('v0 ') ||
    lower.includes(' v2 ') || lower.includes('v2 ')
  );
}

function isLive(title: string): boolean {
  return /[\s(][Ll]ive[\s)]/.test(title);
}
```

---

## 6. Frontend Design

### Theme

Dark glassmorphism with editorial typography.

- **Background:** `#0a0a0a` base with subtle gradient overlays
- **Cards:** Semi-transparent (`rgba(255,255,255,0.04)`) with backdrop blur (`blur(20px)`) and 1px border (`rgba(255,255,255,0.08)`)
- **Text:** White primary (`#fff`), gray secondary (`rgba(255,255,255,0.6)`), caption (`rgba(255,255,255,0.4)`)
- **Accent:** Single accent color for interactive states (`#fff` with opacity variations)
- **Shadows:** None — depth communicated through glass layers and blur

### Typography

- **Headings:** System font stack, 24px/32px, weight 600, tracking -0.02em
- **Body:** 16px/24px, weight 400
- **Captions:** 14px/20px, weight 400, color secondary
- **Labels:** 12px/16px, weight 500, uppercase, tracking 0.05em

### Search Page

- Centered search bar on empty state (full viewport height)
- Search bar: 48px height, rounded-2xl, glass background, 20px blur
- Results sections with sticky headers
- Track cards: Horizontal scroll, 160px width, album cover + title + artist
- Artist grid: 2-6 columns responsive, square image + name below
- Album list: 80px cover + metadata + play button
- "Still searching..." pulse at bottom of results while server pending

### Album View

- Hero: Album cover (300px) + title + artist + year
- Tracklist: Numbered rows (40px height), hover glass highlight
- Columns: `#` | Title | Duration
- Currently playing: Glass glow border-left accent
- Play button on each row (appears on hover)

### Player Bar

- Fixed bottom, 72px height, glass background
- Top edge: 2px progress bar (white gradient)
- Left: Track title + artist (truncated)
- Center: Play/pause + stop buttons
- Right: Time display (hidden <768px)
- Click to expand: Slide-up panel with album cover, full track info, queue

### Animations

- Search results: Fade-in + translateY(8px) → 0, 200ms ease-out, staggered 50ms per item
- Player: Slide-up from bottom on first play, 300ms ease-out
- Cover hover: Scale 1.02, 150ms ease-out
- Section transitions: Fade + slide, 200ms
- Button press: Scale 0.95, 100ms

### Live Badge

Small pill badge on album covers: 1px white border, 12px text, positioned top-right of cover image.

---

## 7. State Management

### Stores

#### `searchStore` (Zustand)

```typescript
interface SearchStore {
  query: string;
  results: { tracks: Track[]; artists: Artist[]; albums: Album[] };
  isLoading: boolean;
  isCacheOnly: boolean;
  error: string | null;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
}
```

#### `playerStore` (Zustand)

```typescript
interface PlayerStore {
  currentTrack: Track | null;
  artistName: string;
  albumTitle: string;
  isPlaying: boolean;
  progress: number;
  duration: number;
  volume: number;
  torrentHash: string | null;
  selectedFileIndex: number;
  playbackMode: 'p2p' | 'server-stream';
  error: string | null;
  loading: boolean;
  client: WebTorrent.Client | null;
  
  initClient: () => Promise<void>;
  playTrack: (track, artist, albumTitle, torrentData) => Promise<void>;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setVolume: (v: number) => void;
  destroy: () => void;
}
```

New field: `playbackMode` to track whether playback is P2P or server-stream fallback.

#### `cacheStore` (Zustand + IndexedDB)

```typescript
interface CacheStore {
  db: IDBPDatabase<MusicCacheDB> | null;
  init: () => Promise<void>;
  saveSearchResults: (query: string, results: SearchResult) => Promise<void>;
  saveTorrentLink: (key: string, link: TorrentLink) => Promise<void>;
  getTorrentLink: (key: string) => Promise<TorrentLink | null>;
  searchCache: (query: string) => Promise<SearchResult>;
  evictOld: () => Promise<void>;
}
```

---

## 8. Error Handling

### Search Errors

- MusicBrainz rate limit (429): Wait 1.1s, retry once. If still failing, try AudioDB.
- Both providers fail: Show error message, offer retry button. Still show cached results if available.
- Network error: Show "Check connection" message. Display cached results.

### Playback Errors

- No torrent found: Show "No torrent available for this track" with retry button.
- P2P timeout (10s no peers): Silent fallback to server stream. Log warning.
- Server stream fails: Show error in player bar. Offer retry.
- WebTorrent client init fails: Show one-time banner: "P2P unavailable, using server streaming."

### Torrent Matching Errors

- Track not found in torrent files: Try position-based fallback. If still fails, try next best torrent from Prowlarr results.
- File is not MP3: Skip to next `.mp3` file in torrent. Log warning.

---

## 9. API Contract Changes

### `GET /api/search?q=`

Response adds `tracks` array:

```typescript
interface SearchResponse {
  tracks: Array<{
    id: string;
    title: string;
    album_id: string;
    album_title: string;
    album_image_url?: string;
    artist_name: string;
    position: number;
    duration?: number;
    isLive?: boolean;
  }>;
  artists: Artist[];
  albums: Album[];
}
```

### `POST /api/torrent/play`

Response adds `scope` and `isLive`:

```typescript
interface PlayResponse {
  serverSeed: boolean;
  streamUrl?: string;
  magnetUri: string;
  torrentHash: string;
  files: TorrentStreamFile[];
  selectedFileIndex: number;
  scope: 'album' | 'discography' | 'single';
  isLive?: boolean;
}
```

---

## 10. Testing Strategy

### Unit Tests

- Track title normalization and match scoring (existing, extend for discography files)
- MP3 320 quality filtering
- Live album detection
- IndexedDB cache operations (mock `idb`)
- Torrent file matching with discography scope

### Integration Tests

- Search → DB cache → response round-trip
- Playback: DB cache hit → skip Prowlarr
- Playback: Discography shortcut → correct file matching
- P2P fallback to server stream (mock timeout)

### E2E Tests

- Search for artist → see results → click album → play track → audio plays
- Search for track → see track at top → play → correct track streams

---

## 11. Migration Plan

### Database Migration

1. Add `scope` column to `torrents` (default 'album')
2. Add `real_file_list` column to `torrents`
3. Add `artist_id` column to `torrents` (nullable FK)
4. Add `track_file_index`, `album_file_start`, `album_file_end` to `album_torrent_map`
5. Create `track_torrent_map` table
6. Add new indexes
7. Migrate existing `album_torrent_map` rows: remove denormalized text columns

### Client Migration

1. Add `idb` dependency to client package
2. Create `cacheStore` with IndexedDB initialization
3. Modify `searchStore.search()` to query cache in parallel
4. Modify `playerStore.playTrack()` for P2P-first with fallback
5. Update UI components for dark glassmorphism theme
6. Add track results to search page
7. Add "Still searching..." indicator
8. Add "Live" badge component

### Backend Migration

1. Add `/recording/` search to MusicBrainz and AudioDB providers
2. Implement parallel Prowlarr search in `torrent.ts`
3. Add discography shortcut logic
4. Update `album_torrent_map` save/read functions for new schema
5. Add `track_torrent_map` CRUD functions
6. Update `PlayResponse` to include `scope` and `isLive`
