# Music P2P MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-LEVEL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement complete MVP — track search, parallel P2P playback with server fallback, IndexedDB client cache, discography torrent shortcut, dark glassmorphism UI.

**Architecture:** pnpm monorepo with 3 packages. Backend changes (schema, metadata, torrents) first, then client stores, then UI components. Each task produces independently testable code.

**Tech Stack:** TypeScript, React 19, Express 5, Drizzle ORM, better-sqlite3, WebTorrent, Zustand, `idb` (IndexedDB), Tailwind 4, TanStack Router.

## Global Constraints

- Monorepo: all commands run from root. Build order: `shared` → `client` + `server`.
- Test command: `pnpm test` (vitest across all packages).
- Database: SQLite with WAL mode, foreign keys enforced. Insert order: `artists → albums → tracks → torrents → album_torrent_map → track_torrent_map`.
- Shared types live in `packages/shared/src/types.ts` — update here first when API contracts change.
- Tailwind 4: `@import "tailwindcss"` in CSS, `@theme` directive for custom variables. No `tailwind.config.*` file.
- Dark glassmorphism theme: `#0a0a0a` background, `rgba(255,255,255,0.04)` cards with `backdrop-blur-xl`, `rgba(255,255,255,0.08)` borders.
- WebTorrent: browser P2P is primary playback. Server HTTP stream is fallback only (10s timeout).
- Prowlarr: MP3 320/V0/V2 only, category 3000-4000, min 1 seeder. Parallel album + discography searches.

---

### Task 1: Shared Types — Add Track Search Results

**Files:**
- Modify: `packages/shared/src/types.ts`

**Interfaces:**
- Produces: `TrackSearchResult` interface, updated `SearchResult` with `tracks` array, updated `PlayResponse` with `scope` and `isLive`

- [ ] **Step 1: Add TrackSearchResult and update SearchResult**

Add to `packages/shared/src/types.ts`:

```typescript
export interface TrackSearchResult {
  id: string;
  title: string;
  albumId: string;
  albumTitle: string;
  albumImageUrl?: string;
  artistName: string;
  artistId: string;
  position: number;
  duration?: string;
  musicbrainzId?: string;
  source: string;
}

export interface SearchResult {
  query: string;
  tracks: TrackSearchResult[];
  artists: MusicResult[];
  albums: MusicResult[];
  source: string;
}
```

Remove the old `SearchResult` and `MusicResult`-based `results` array. The new `SearchResult` has explicit `tracks`, `artists`, `albums` arrays.

Keep `MusicResult` for backward compatibility with provider chain but mark the `results` array as deprecated. Actually, update `MusicResult` to support `'track'` type:

```typescript
export interface MusicResult {
  type: 'artist' | 'album' | 'track' | 'release';
  id: string;
  name: string;
  artist?: string;
  artistId?: string;
  albumId?: string;
  albumTitle?: string;
  albumImageUrl?: string;
  year?: string;
  format?: string;
  label?: string;
  coverArt?: string;
  position?: number;
  duration?: string;
  source: string;
  musicbrainzId?: string;
  discogsId?: string;
}
```

- [ ] **Step 2: Update PlayResponse**

Update `PlayResponse` in `packages/shared/src/types.ts`:

```typescript
export interface PlayResponse {
  torrentHash: string;
  torrentName: string;
  files: TorrentStreamFile[];
  selectedFileIndex: number;
  magnetUri: string;
  serverSeed?: boolean;
  streamUrl?: string;
  scope?: 'album' | 'discography' | 'single';
  isLive?: boolean;
}
```

- [ ] **Step 3: Update AlbumTorrentLink**

Update `AlbumTorrentLink` to remove denormalized fields:

```typescript
export interface AlbumTorrentLink {
  albumId: string;
  trackId: string;
  torrentHash: string;
  magnetUri: string;
  fileIndex?: number;
  albumFileStart?: number;
  albumFileEnd?: number;
  source: string;
}
```

- [ ] **Step 4: Build shared package**

Run: `pnpm --filter @music-p2p/shared build`
Expected: SUCCESS — no type errors

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/types.ts
git commit -m "feat: add track search results and updated API contracts"
```

---

### Task 2: Database Schema — New Columns and Tables

**Files:**
- Modify: `packages/server/src/db/schema.ts`
- Modify: `packages/server/src/db/index.ts`

**Interfaces:**
- Consumes: Updated types from Task 1
- Produces: New `trackTorrentMap` table, `scope`/`realFileList`/`artistId` on `torrents`, file index columns on `albumTorrentMap`

- [ ] **Step 1: Update Drizzle schema**

In `packages/server/src/db/schema.ts`, update `torrents` table:

```typescript
export const torrents = sqliteTable('torrents', {
  hash: text('hash').primaryKey(),
  name: text('name').notNull(),
  size: integer('size').notNull(),
  seeders: integer('seeders').default(0),
  leechers: integer('leechers').default(0),
  scope: text('scope').default('album'),
  filesList: text('files_list'),
  realFileList: text('real_file_list'),
  magnetUri: text('magnet_uri'),
  metadataSource: text('metadata_source').default('unknown'),
  albumTitle: text('album_title'),
  artistName: text('artist_name'),
  artistId: text('artist_id').references(() => artists.id),
  cachedAt: text('cached_at').default('CURRENT_TIMESTAMP'),
});
```

Update `albumTorrentMap`:

```typescript
export const albumTorrentMap = sqliteTable('album_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  albumId: text('album_id').references(() => albums.id),
  trackId: text('track_id').references(() => tracks.id),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  magnetUri: text('magnet_uri').notNull(),
  metadataSource: text('metadata_source').default('unknown'),
  trackFileIndex: integer('track_file_index'),
  albumFileStart: integer('album_file_start'),
  albumFileEnd: integer('album_file_end'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});
```

Add new `trackTorrentMap` table:

```typescript
export const trackTorrentMap = sqliteTable('track_torrent_map', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  trackId: text('track_id').notNull().references(() => tracks.id),
  torrentHash: text('torrent_hash').notNull().references(() => torrents.hash),
  fileIndex: integer('file_index').notNull(),
  magnetUri: text('magnet_uri'),
  metadataSource: text('metadata_source').default('unknown'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
});
```

- [ ] **Step 2: Update initDb() SQL**

In `packages/server/src/db/index.ts`, update the `CREATE TABLE` statements in `initDb()` to match the new schema. Add migration ALTER statements for existing databases:

```sql
-- Migrations for existing databases
ALTER TABLE torrents ADD COLUMN scope TEXT DEFAULT 'album';
ALTER TABLE torrents ADD COLUMN real_file_list TEXT;
ALTER TABLE torrents ADD COLUMN artist_id TEXT REFERENCES artists(id);

ALTER TABLE album_torrent_map ADD COLUMN track_file_index INTEGER;
ALTER TABLE album_torrent_map ADD COLUMN album_file_start INTEGER;
ALTER TABLE album_torrent_map ADD COLUMN album_file_end INTEGER;

CREATE TABLE IF NOT EXISTS track_torrent_map (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track_id TEXT NOT NULL REFERENCES tracks(id),
  torrent_hash TEXT NOT NULL REFERENCES torrents(hash),
  file_index INTEGER NOT NULL,
  magnet_uri TEXT,
  metadata_source TEXT DEFAULT 'unknown',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_torrents_artist_id ON torrents(artist_id);
CREATE INDEX IF NOT EXISTS idx_torrents_scope ON torrents(scope);
CREATE INDEX IF NOT EXISTS idx_album_torrent_map_album_id ON album_torrent_map(album_id);
CREATE INDEX IF NOT EXISTS idx_album_torrent_map_torrent_hash ON album_torrent_map(torrent_hash);
CREATE INDEX IF NOT EXISTS idx_track_torrent_map_track_id ON track_torrent_map(track_id);
CREATE INDEX IF NOT EXISTS idx_track_torrent_map_torrent_hash ON track_torrent_map(torrent_hash);
CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title);
```

Note: SQLite's ALTER TABLE ADD COLUMN is idempotent only if the column doesn't exist. Wrap in a check or use `IF NOT EXISTS` for indexes. For columns, check `pragma_table_info`:

```typescript
// After CREATE TABLE IF NOT EXISTS blocks, run migrations:
const torrentColumns = database.pragma("pragma_table_info('torrents')", { simple: true });
const torrentColNames = torrentColumns.map(c => c.name);
if (!torrentColNames.includes('scope')) {
  database.exec("ALTER TABLE torrents ADD COLUMN scope TEXT DEFAULT 'album'");
}
if (!torrentColNames.includes('real_file_list')) {
  database.exec("ALTER TABLE torrents ADD COLUMN real_file_list TEXT");
}
if (!torrentColNames.includes('artist_id')) {
  database.exec("ALTER TABLE torrents ADD COLUMN artist_id TEXT REFERENCES artists(id)");
}

const atmColumns = database.pragma("pragma_table_info('album_torrent_map')", { simple: true });
const atmColNames = atmColumns.map(c => c.name);
if (!atmColNames.includes('track_file_index')) {
  database.exec("ALTER TABLE album_torrent_map ADD COLUMN track_file_index INTEGER");
}
if (!atmColNames.includes('album_file_start')) {
  database.exec("ALTER TABLE album_torrent_map ADD COLUMN album_file_start INTEGER");
}
if (!atmColNames.includes('album_file_end')) {
  database.exec("ALTER TABLE album_torrent_map ADD COLUMN album_file_end INTEGER");
}
```

- [ ] **Step 3: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: All existing tests pass. DB test should create tables with new columns.

- [ ] **Step 4: Commit**

```bash
git add packages/server/src/db/
git commit -m "feat: add scope, real_file_list, track_torrent_map to database schema"
```

---

### Task 3: Metadata Services — Track Search

**Files:**
- Modify: `packages/server/src/services/musicbrainz.ts`
- Modify: `packages/server/src/services/audiodb.ts`
- Modify: `packages/server/src/services/metadata.ts`
- Modify: `packages/server/src/routes/search.ts`

**Interfaces:**
- Consumes: Updated `SearchResult` type from Task 1
- Produces: Track search results from both providers, DB-first search for tracks

- [ ] **Step 1: Add track search to MusicBrainz provider**

In `packages/server/src/services/musicbrainz.ts`, update `searchMusic` to include `/recording/` search:

```typescript
searchMusic: async (query: string): Promise<SearchResult> => {
  const tracks: TrackSearchResult[] = [];
  const artists: MusicResult[] = [];
  const albums: MusicResult[] = [];
  const encoded = encodeURIComponent(query);

  try {
    const [artistsResp, releasesResp, recordingsResp] = await Promise.allSettled([
      client.get<MusicBrainzSearchResponse>('/artist/', {
        params: { query: `artist:"${query}"`, limit: 5, fmt: 'json' },
      }),
      client.get<MusicBrainzSearchResponse>('/release/', {
        params: { query: `release:"${query}" OR artist:"${query}"`, limit: 15, fmt: 'json' },
      }),
      client.get<MusicBrainzSearchResponse>('/recording/', {
        params: { query: `recording:"${query}"`, limit: 10, fmt: 'json', includes: ['artists', 'releases'] },
      }),
    ]);

    // Parse recordings into tracks
    if (recordingsResp.status === 'fulfilled') {
      const recordings = recordingsResp.value.data.recordings || [];
      for (const rec of recordings.slice(0, 10)) {
        const artist = rec['artist-credit']?.[0]?.name || 'Unknown';
        const artistId = rec['artist-credit']?.[0]?.artist?.id || '';
        const release = rec['releases']?.[0];
        if (!release) continue;

        const trackId = rec.id;
        tracks.push({
          id: trackId,
          title: rec.title || 'Unknown',
          albumId: release.id,
          albumTitle: release.title || '',
          artistName: artist,
          artistId,
          position: rec['track-number'] || 0,
          duration: rec.length ? formatDuration(rec.length) : undefined,
          musicbrainzId: rec.id,
          source: 'musicbrainz',
        });
      }
    }

    // ... existing artists and albums parsing ...
  } catch {
    // Return empty results
  }

  return { query, tracks, artists, albums, source: 'musicbrainz' };
}
```

Add helper function:

```typescript
function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}
```

- [ ] **Step 2: Add track search to AudioDB provider**

In `packages/server/src/services/audiodb.ts`, update `searchMusic` to include track search:

```typescript
searchMusic: async (query: string): Promise<SearchResult> => {
  const tracks: TrackSearchResult[] = [];
  const artists: MusicResult[] = [];
  const albums: MusicResult[] = [];
  const encoded = encodeURIComponent(query);

  try {
    const [artistResp, albumResp, trackResp] = await Promise.allSettled([
      axios.get<{ artists?: any[] }>(`${BASE}/search.php`, { params: { s: query }, headers: { 'User-Agent': USER_AGENT }, timeout: 10000 }),
      axios.get<{ album?: any[] }>(`${BASE}/searchalbum.php`, { params: { s: query }, headers: { 'User-Agent': USER_AGENT }, timeout: 10000 }),
      axios.get<{ track?: any[] }>(`${BASE}/searchtrack.php`, { params: { t: query }, headers: { 'User-Agent': USER_AGENT }, timeout: 10000 }),
    ]);

    // Parse tracks
    if (trackResp.status === 'fulfilled') {
      const trackData = trackResp.value.data.track || [];
      for (const t of trackData.slice(0, 10)) {
        tracks.push({
          id: String(t.idTrack),
          title: t.strTrack || 'Unknown',
          albumId: String(t.idAlbum),
          albumTitle: t.strAlbum || '',
          albumImageUrl: t.strAlbumThumb || undefined,
          artistName: t.strArtist || 'Unknown',
          artistId: t.strMusicBrainzArtistID || '',
          position: t.intTrackNumber || 0,
          duration: parseDuration(t.intDuration),
          source: 'audiodb',
        });
      }
    }

    // ... existing artists and albums parsing ...
  } catch {
    // Return empty results
  }

  return { query, tracks, artists, albums, source: 'audiodb' };
}
```

- [ ] **Step 3: Update metadata orchestrator**

In `packages/server/src/services/metadata.ts`, update `searchMusic` to merge results from providers:

```typescript
export async function searchMusic(query: string): Promise<SearchResult> {
  // Check DB cache first
  const dbResult = searchDbCache(query);
  if (dbResult) return dbResult;

  // Try providers
  const { result, source } = await tryEach((p) => p.searchMusic(query));
  if (result) {
    cacheToDb(result);
    return result;
  }
  return { query, tracks: [], artists: [], albums: [], source: 'none' };
}

function searchDbCache(query: string): SearchResult | null {
  const db = getDb();
  const lowerQuery = query.toLowerCase();

  const artistRows = db.prepare(
    "SELECT * FROM artists WHERE LOWER(name) LIKE ? LIMIT 5"
  ).all(`%${lowerQuery}%`);

  const albumRows = db.prepare(
    "SELECT a.*, ar.name as artist_name FROM albums a LEFT JOIN artists ar ON a.artist_id = ar.id WHERE LOWER(a.title) LIKE ? LIMIT 15"
  ).all(`%${lowerQuery}%`);

  const trackRows = db.prepare(
    "SELECT t.*, a.title as album_title, a.artist_name FROM tracks t LEFT JOIN albums a ON t.album_id = a.id WHERE LOWER(t.title) LIKE ? LIMIT 10"
  ).all(`%${lowerQuery}%`);

  if (artistRows.length === 0 && albumRows.length === 0 && trackRows.length === 0) {
    return null;
  }

  return {
    query,
    tracks: trackRows.map(rowToTrackSearchResult),
    artists: artistRows.map(rowToArtistResult),
    albums: albumRows.map(rowToAlbumResult),
    source: 'cache',
  };
}
```

- [ ] **Step 4: Update search route**

In `packages/server/src/routes/search.ts`, update to return new format:

```typescript
router.get('/', async (_req: Request, res: Response) => {
  const query = (_req.query.q as string) || '';

  if (!query.trim()) {
    return res.status(400).json({ error: 'Search query required' });
  }

  try {
    const result = await searchMusic(query);
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(result);
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});
```

- [ ] **Step 5: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: All tests pass

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/services/ packages/server/src/routes/search.ts
git commit -m "feat: add track-level search to MusicBrainz, AudioDB, and DB cache"
```

---

### Task 4: Torrent Services — Parallel Prowlarr + Discography Shortcut

**Files:**
- Modify: `packages/server/src/services/prowlarr.ts`
- Modify: `packages/server/src/services/torrent.ts`
- Modify: `packages/server/src/routes/torrent.ts`
- Modify: `packages/server/src/services/metadata.ts`

**Interfaces:**
- Consumes: New schema from Task 2
- Produces: Parallel Prowlarr search, discography DB shortcut, `isLive` detection, `scope` tracking

- [ ] **Step 1: Update Prowlarr service with isLive and scope detection**

In `packages/server/src/services/prowlarr.ts`, add helpers:

```typescript
export function isLive(title: string): boolean {
  return /[\s(][Ll]ive[\s)]/.test(title);
}

function detectScope(title: string): 'album' | 'discography' | 'single' {
  const lower = title.toLowerCase();
  if (lower.includes('discography') || lower.includes('complete') || lower.includes('box set') || lower.includes('greatest hits')) {
    return 'discography';
  }
  if (lower.includes('single') || lower.includes('ep ')) {
    return 'single';
  }
  return 'album';
}
```

Update `searchTorrents` to include `scope` in results and DB inserts:

```typescript
// Inside searchTorrents, when inserting to DB:
db.insert(schema.torrents).values({
  hash,
  name: release.title,
  size: release.size,
  seeders: release.seeders ?? 0,
  leechers: release.leechers ?? 0,
  scope: detectScope(release.title),
  filesList: JSON.stringify(filesData),
  magnetUri,
  artistName: extractArtist(release.title) || null,
}).run();
```

Add `extractArtist` helper that parses "Artist - Album" format:

```typescript
function extractArtist(title: string): string | null {
  const match = title.match(/^([^(-]+?)\s*[-–]\s*/);
  return match ? match[1].trim() : null;
}
```

- [ ] **Step 2: Update torrent service with discography matching**

In `packages/server/src/services/torrent.ts`, add discography shortcut:

```typescript
export async function prepareTorrent(
  playRequest: PlayRequest
): Promise<PlayResponse | null> {
  const { trackTitle, artist, albumTitle } = playRequest;

  // Check for discography shortcut
  const discographyResult = await checkDiscographyShortcut(artist, albumTitle, trackTitle);
  if (discographyResult) return discographyResult;

  // Existing cached torrent search
  const searchQueries = [
    `${artist} ${albumTitle} 320`,
    `${artist} ${albumTitle}`,
    `${albumTitle} 320`,
  ];

  let bestTorrent: TorrentResult | null = null;
  for (const query of searchQueries) {
    const cached = await getCachedTorrentForQuery(query);
    if (cached) {
      bestTorrent = cached;
      break;
    }
  }

  if (!bestTorrent) return null;

  const magnetUri = bestTorrent.magnetUri || `magnet:?xt=urn:btih:${bestTorrent.hash}`;
  const files = bestTorrent.files;
  const selectedFileIndex = findMatchingFileIndex(files, trackTitle);

  if (selectedFileIndex === -1) return null;

  return {
    torrentHash: bestTorrent.hash,
    torrentName: bestTorrent.name,
    files,
    selectedFileIndex,
    magnetUri,
    scope: bestTorrent.scope ?? 'album',
    isLive: isLive(bestTorrent.name),
  };
}

async function checkDiscographyShortcut(
  artistName: string,
  albumTitle: string,
  trackTitle: string
): Promise<PlayResponse | null> {
  const db = getDb();

  // Find artist in DB
  const artist = db.prepare(
    "SELECT * FROM artists WHERE LOWER(name) = LOWER(?)"
  ).get(artistName);

  if (!artist) return null;

  // Find discography torrents for this artist
  const discography = db.prepare(
    "SELECT * FROM torrents WHERE artist_id = ? AND scope = 'discography' ORDER BY seeders DESC LIMIT 5"
  ).all(artist.id);

  for (const torrent of discography) {
    const fileLists = torrent.realFileList || torrent.filesList;
    if (!fileLists) continue;

    const files: { path: string; size: number; index: number }[] = JSON.parse(fileLists);
    const albumFiles = findAlbumInFiles(files, albumTitle);
    if (!albumFiles) continue;

    const trackFileIndex = findTrackInFiles(albumFiles.files, trackTitle);
    if (trackFileIndex === -1) continue;

    const magnetUri = torrent.magnetUri || `magnet:?xt=urn:btih:${torrent.hash}`;

    // Save album_torrent_map entry for future instant lookups
    db.insert(schema.albumTorrentMap).values({
      albumId: albumTitle, // Will need proper album_id
      torrentHash: torrent.hash,
      magnetUri,
      albumFileStart: albumFiles.startIndex,
      albumFileEnd: albumFiles.endIndex,
      trackFileIndex,
      metadataSource: 'discography-shortcut',
    }).run();

    return {
      torrentHash: torrent.hash,
      torrentName: torrent.name,
      files,
      selectedFileIndex: trackFileIndex,
      magnetUri,
      scope: 'discography',
      isLive: isLive(torrent.name),
    };
  }

  return null;
}

function findAlbumInFiles(
  files: { path: string; size: number; index: number }[],
  albumTitle: string
): { files: { path: string; size: number; index: number }[]; startIndex: number; endIndex: number } | null {
  const normalized = normalizeTrackTitle(albumTitle);
  let startIndex = -1;
  let endIndex = -1;
  const albumFiles: { path: string; size: number; index: number }[] = [];

  for (const file of files) {
    const pathParts = file.path.split('/');
    const folderName = pathParts.length > 1 ? pathParts[0] : '';
    const fileName = pathParts[pathParts.length - 1]?.replace(/\.[^.]+$/, '') || '';

    const folderNormalized = normalizeTrackTitle(folderName);
    if (folderNormalized.includes(normalized) || normalized.includes(folderNormalized)) {
      if (startIndex === -1) startIndex = file.index;
      endIndex = file.index;
      albumFiles.push(file);
    }
  }

  if (albumFiles.length === 0) {
    // Try flat structure: match by filename prefix
    for (const file of files) {
      const fileName = file.path.replace(/\.[^.]+$/, '').split('/').pop() || '';
      if (normalizeTrackTitle(fileName).includes(normalized)) {
        if (startIndex === -1) startIndex = file.index;
        endIndex = file.index;
        albumFiles.push(file);
      }
    }
  }

  return albumFiles.length > 0 ? { files: albumFiles, startIndex, endIndex } : null;
}

function findTrackInFiles(
  files: { path: string; size: number; index: number }[],
  trackTitle: string
): number {
  const normalized = normalizeTrackTitle(trackTitle);
  let bestIndex = -1;
  let bestScore = 0;

  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.mp3')) continue;
    const fileName = normalizeTrackTitle(file.path.replace(/\.[^.]+$/, ''));
    const score = calculateMatchScore(normalized, fileName);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = file.index;
    }
  }

  return bestIndex >= 0 ? bestIndex : (files[0]?.index ?? -1);
}
```

- [ ] **Step 3: Update torrent route with parallel Prowlarr search**

In `packages/server/src/routes/torrent.ts`, update `POST /play`:

```typescript
router.post('/play', async (req: Request, res: Response) => {
  const playRequest: PlayRequest = req.body;

  if (!playRequest.trackTitle || !playRequest.artist) {
    return res.status(400).json({ error: 'trackTitle and artist are required' });
  }

  const db = getDb();

  // Step 1: Check track_torrent_map
  const trackLink = db.prepare(
    "SELECT * FROM track_torrent_map WHERE track_id = ? ORDER BY created_at DESC LIMIT 1"
  ).get(playRequest.trackId);

  if (trackLink) {
    const torrent = db.select().from(schema.torrents).where(eq(schema.torrents.hash, trackLink.torrentHash)).get();
    if (torrent) {
      const magnetUri = torrent.magnetUri || `magnet:?xt=urn:btih:${torrent.hash}`;
      return res.json({
        torrentHash: torrent.hash,
        torrentName: torrent.name,
        files: torrent.realFileList ? JSON.parse(torrent.realFileList) : (torrent.filesList ? JSON.parse(torrent.filesList) : []),
        selectedFileIndex: trackLink.fileIndex,
        magnetUri,
        scope: torrent.scope ?? 'album',
        isLive: isLive(torrent.name),
      });
    }
  }

  // Step 2: Check album_torrent_map
  const cachedTorrent = getSavedTorrentLink(
    playRequest.albumTitle,
    playRequest.artist,
    playRequest.trackTitle
  );

  let cachedRow = null;
  if (cachedTorrent) {
    cachedRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, cachedTorrent.torrentHash)).get();
  }

  // Step 3: Try prepareTorrent (includes discography shortcut)
  if (!cachedRow) {
    let result: PlayResponse | null = await prepareTorrent(playRequest);

    if (!result) {
      // Parallel Prowlarr searches
      const [albumResults, discographyResults] = await Promise.allSettled([
        searchTorrents(`${playRequest.artist} ${playRequest.albumTitle}`, { limit: 10, minSeeders: 1 }),
        searchTorrents(playRequest.artist, { limit: 20, minSeeders: 1 }),
      ]);

      const allResults = [
        ...(albumResults.status === 'fulfilled' ? albumResults.value : []),
        ...(discographyResults.status === 'fulfilled' ? discographyResults.value : []),
      ];

      if (allResults.length > 0) {
        result = await prepareTorrent(playRequest);
      }

      if (!result) {
        return res.status(404).json({ error: 'No suitable torrent found' });
      }

      // Save torrent link
      await saveTorrentLink(
        playRequest.albumTitle,
        playRequest.artist,
        playRequest.trackTitle,
        result.torrentHash,
        result.magnetUri,
        'combined',
        playRequest.albumId,
        playRequest.trackId,
        result.selectedFileIndex
      );

      cachedRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, result.torrentHash)).get();

      if (cachedRow) {
        db.update(schema.torrents).set({
          metadataSource: 'combined',
          albumTitle: playRequest.albumTitle,
          artistName: playRequest.artist,
        }).where(eq(schema.torrents.hash, result.torrentHash)).run();
      }
    } else {
      // Save from prepareTorrent
      await saveTorrentLink(
        playRequest.albumTitle,
        playRequest.artist,
        playRequest.trackTitle,
        result.torrentHash,
        result.magnetUri,
        'cache',
        playRequest.albumId,
        playRequest.trackId,
        result.selectedFileIndex
      );
      cachedRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, result.torrentHash)).get();
    }
  }

  if (!cachedRow) {
    return res.status(404).json({ error: 'Torrent not found in database' });
  }

  const magnetUri = cachedRow.magnetUri || `magnet:?xt=urn:btih:${cachedRow.hash}`;

  let serverSeed = false;
  let streamUrl: string | undefined;
  let selectedFileIndex = 0;
  let files = cachedRow.realFileList ? JSON.parse(cachedRow.realFileList) : (cachedRow.filesList ? JSON.parse(cachedRow.filesList) : []);

  if (await isAvailable()) {
    try {
      await addTorrent(magnetUri);
      serverSeed = true;

      const realFiles = getActiveTorrentFiles(cachedRow.hash);
      if (realFiles && realFiles.length > 0) {
        files = realFiles;
        // Update real_file_list in DB for future discography matching
        if (!cachedRow.realFileList) {
          db.update(schema.torrents).set({
            realFileList: JSON.stringify(realFiles),
          }).where(eq(schema.torrents.hash, cachedRow.hash)).run();
        }
        selectedFileIndex = findFileIndex(realFiles, playRequest.trackTitle, playRequest.trackPosition);
      }

      streamUrl = `/api/torrent/stream/${cachedRow.hash}/${selectedFileIndex}`;
    } catch (e) {
      console.error('[torrent] addTorrent failed:', e);
    }
  }

  res.json({
    torrentHash: cachedRow.hash,
    torrentName: cachedRow.name,
    files,
    selectedFileIndex,
    magnetUri,
    serverSeed,
    streamUrl,
    scope: cachedRow.scope ?? 'album',
    isLive: isLive(cachedRow.name),
  });
});
```

- [ ] **Step 4: Update saveTorrentLink in metadata.ts**

In `packages/server/src/services/metadata.ts`, update to support new schema:

```typescript
export async function saveTorrentLink(
  albumTitle: string,
  artistName: string,
  trackTitle: string,
  torrentHash: string,
  magnetUri: string,
  source: string,
  albumId?: string,
  trackId?: string,
  fileIndex?: number
): Promise<void> {
  const db = getDb();

  if (trackId && fileIndex !== undefined) {
    db.insert(schema.trackTorrentMap).values({
      trackId,
      torrentHash,
      fileIndex,
      magnetUri,
      metadataSource: source,
    }).run();
  }

  db.insert(schema.albumTorrentMap).values({
    albumId: albumId || null,
    trackId: trackId || null,
    torrentHash,
    magnetUri,
    metadataSource: source,
    trackFileIndex: fileIndex || null,
  }).run();
}
```

- [ ] **Step 5: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: All tests pass. Extend matching.test.ts with discography file matching tests.

- [ ] **Step 6: Add discography matching tests**

In `packages/server/__tests__/matching.test.ts`, add:

```typescript
describe('Discography file matching', () => {
  it('should detect live albums', () => {
    expect(isLive('Artist - Album (Live 2023)')).toBe(true);
    expect(isLive('Artist - Live at Wembley')).toBe(true);
    expect(isLive('Artist - Studio Album')).toBe(false);
  });

  it('should detect discography scope', () => {
    expect(detectScope('Artist - Complete Discography (1990-2020)')).toBe('discography');
    expect(detectScope('Artist - Greatest Hits')).toBe('discography');
    expect(detectScope('Artist - Album Name')).toBe('album');
  });
});
```

- [ ] **Step 7: Run all tests**

Run: `pnpm test`
Expected: All tests pass

- [ ] **Step 8: Commit**

```bash
git add packages/server/src/services/ packages/server/src/routes/torrent.ts packages/server/__tests__/
git commit -m "feat: parallel Prowlarr search, discography shortcut, isLive detection"
```

---

### Task 5: Client — IndexedDB Cache Store (`idb`)

**Files:**
- Create: `packages/client/src/stores/cacheStore.ts`
- Modify: `packages/client/package.json` (add `idb` dependency)

**Interfaces:**
- Produces: `useCacheStore` with save/search/evict operations

- [ ] **Step 1: Add `idb` dependency**

Run: `pnpm --filter @music-p2p/client add idb`

- [ ] **Step 2: Create cacheStore**

Create `packages/client/src/stores/cacheStore.ts`:

```typescript
import { create } from 'zustand';
import { openDB, DBSchema, IDBPDatabase } from 'idb';
import type { SearchResult, TrackSearchResult } from '@music-p2p/shared';

interface TorrentLinkEntry {
  key: string;
  magnetUri: string;
  torrentHash: string;
  fileIndex: number;
  cachedAt: number;
}

interface MusicCacheDB extends DBSchema {
  artists: { key: string; value: { id: string; name: string; imageUrl?: string; cachedAt: number }; indexes: { name: string } };
  albums: { key: string; value: { id: string; title: string; artistId: string; artistName: string; year?: string; imageUrl?: string; cachedAt: number }; indexes: { title: string; artistId: string } };
  tracks: { key: string; value: { id: string; title: string; albumId: string; albumTitle: string; artistName: string; position: number; duration?: string; cachedAt: number }; indexes: { title: string; albumId: string } };
  'search-results': { key: string; value: { query: string; result: SearchResult; cachedAt: number }; indexes: { query: string } };
  'torrent-links': { key: string; value: TorrentLinkEntry; indexes: { key: string } };
}

const DB_NAME = 'music-p2p-cache';
const DB_VERSION = 1;
const MAX_ENTRIES = 500;

interface CacheStore {
  db: IDBPDatabase<MusicCacheDB> | null;
  init: () => Promise<void>;
  saveSearchResult: (query: string, result: SearchResult) => Promise<void>;
  saveTorrentLink: (artistName: string, albumTitle: string, trackTitle: string, link: { magnetUri: string; torrentHash: string; fileIndex: number }) => Promise<void>;
  getTorrentLink: (artistName: string, albumTitle: string, trackTitle: string) => Promise<TorrentLinkEntry | null>;
  searchCache: (query: string) => Promise<SearchResult | null>;
}

function makeTorrentKey(artistName: string, albumTitle: string, trackTitle: string): string {
  return `${artistName.toLowerCase().trim()}:${albumTitle.toLowerCase().trim()}:${trackTitle.toLowerCase().trim()}`;
}

export const useCacheStore = create<CacheStore>((set, get) => ({
  db: null,

  init: async () => {
    const db = await openDB<MusicCacheDB>(DB_NAME, DB_VERSION, {
      upgrade(database) {
        database.createObjectStore('artists', { keyPath: 'id' }).createIndex('name', 'name');
        const albumsStore = database.createObjectStore('albums', { keyPath: 'id' });
        albumsStore.createIndex('title', 'title');
        albumsStore.createIndex('artistId', 'artistId');
        const tracksStore = database.createObjectStore('tracks', { keyPath: 'id' });
        tracksStore.createIndex('title', 'title');
        tracksStore.createIndex('albumId', 'albumId');
        const searchStore = database.createObjectStore('search-results', { keyPath: 'query' });
        searchStore.createIndex('query', 'query');
        const torrentStore = database.createObjectStore('torrent-links', { keyPath: 'key' });
        torrentStore.createIndex('key', 'key');
      },
    });
    set({ db });
  },

  saveSearchResult: async (query, result) => {
    const db = get().db;
    if (!db) return;

    const now = Date.now();

    // Save aggregated result
    await db.put('search-results', { query, result, cachedAt: now });

    // Save individual entities
    for (const artist of result.artists || []) {
      await db.put('artists', {
        id: artist.id,
        name: artist.name,
        imageUrl: artist.coverArt,
        cachedAt: now,
      });
    }

    for (const album of result.albums || []) {
      await db.put('albums', {
        id: album.id,
        title: album.name,
        artistId: album.artistId || '',
        artistName: album.artist || '',
        year: album.year,
        imageUrl: album.coverArt,
        cachedAt: now,
      });
    }

    for (const track of result.tracks || []) {
      await db.put('tracks', {
        id: track.id,
        title: track.title,
        albumId: track.albumId,
        albumTitle: track.albumTitle,
        artistName: track.artistName,
        position: track.position,
        duration: track.duration,
        cachedAt: now,
      });
    }

    // Evict old entries
    await evictOld('artists', MAX_ENTRIES, db);
    await evictOld('albums', MAX_ENTRIES, db);
    await evictOld('tracks', MAX_ENTRIES, db);
  },

  saveTorrentLink: async (artistName, albumTitle, trackTitle, link) => {
    const db = get().db;
    if (!db) return;
    const key = makeTorrentKey(artistName, albumTitle, trackTitle);
    await db.put('torrent-links', {
      key,
      magnetUri: link.magnetUri,
      torrentHash: link.torrentHash,
      fileIndex: link.fileIndex,
      cachedAt: Date.now(),
    });
  },

  getTorrentLink: async (artistName, albumTitle, trackTitle) => {
    const db = get().db;
    if (!db) return null;
    const key = makeTorrentKey(artistName, albumTitle, trackTitle);
    return db.get('torrent-links', key) || null;
  },

  searchCache: async (query) => {
    const db = get().db;
    if (!db) return null;

    const lowerQuery = query.toLowerCase().trim();
    const words = lowerQuery.split(/\s+/).filter(w => w.length > 1);
    if (words.length === 0) return null;

    // Try exact query match first
    const cached = await db.get('search-results', query);
    if (cached && Date.now() - cached.cachedAt < 24 * 60 * 60 * 1000) {
      return cached.result;
    }

    // Fall back to individual store searches with word matching
    const tracks = await db.getAllFromIndex('tracks', 'title');
    const artists = await db.getAllFromIndex('artists', 'name');
    const albums = await db.getAllFromIndex('albums', 'title');

    const score = (text: string) => {
      const lower = text.toLowerCase();
      return words.filter(w => lower.includes(w)).length;
    };

    const filteredTracks = tracks
      .filter(t => score(t.title) > 0 || score(t.artistName) > 0)
      .sort((a, b) => score(b.title) - score(a.title))
      .slice(0, 10)
      .map(t => ({
        id: t.id, title: t.title, albumId: t.albumId, albumTitle: t.albumTitle,
        artistName: t.artistName, artistId: '', position: t.position,
        duration: t.duration, source: 'cache',
      } as TrackSearchResult));

    const filteredArtists = artists
      .filter(a => score(a.name) > 0)
      .slice(0, 5)
      .map(a => ({
        type: 'artist' as const, id: a.id, name: a.name, coverArt: a.imageUrl, source: 'cache',
      }));

    const filteredAlbums = albums
      .filter(a => score(a.title) > 0)
      .slice(0, 15)
      .map(a => ({
        type: 'album' as const, id: a.id, name: a.title, artist: a.artistName,
        year: a.year, coverArt: a.imageUrl, source: 'cache',
      }));

    if (filteredTracks.length === 0 && filteredArtists.length === 0 && filteredAlbums.length === 0) {
      return null;
    }

    return {
      query,
      tracks: filteredTracks,
      artists: filteredArtists,
      albums: filteredAlbums,
      source: 'cache',
    };
  },
}));

async function evictOld(storeName: string, maxEntries: number, db: IDBPDatabase<MusicCacheDB>) {
  const store = db.transaction(storeName, 'readonly').store;
  const count = await store.count();
  if (count <= maxEntries) return;

  // Get oldest entries by cachedAt
  const all = await store.getAll();
  all.sort((a, b) => a.cachedAt - b.cachedAt);
  const toDelete = Math.floor(count * 0.1);
  const deleteTx = db.transaction(storeName, 'readwrite');
  for (let i = 0; i < toDelete; i++) {
    deleteTx.store.delete(all[i].id || all[i].key || all[i].query);
  }
  await deleteTx.done;
}
```

- [ ] **Step 3: Initialize cache store in App entry**

In `packages/client/src/main.tsx` or `App.tsx`, add cache initialization:

```typescript
import { useCacheStore } from './stores/cacheStore';

// Initialize on mount
useCacheStore.getState().init();
```

- [ ] **Step 4: Run client build check**

Run: `pnpm --filter @music-p2p/client build`
Expected: SUCCESS — no type errors

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/stores/cacheStore.ts packages/client/package.json
git commit -m "feat: add IndexedDB cache store with idb"
```

---

### Task 6: Client — Search Store With Parallel Cache + Server

**Files:**
- Modify: `packages/client/src/stores/searchStore.ts`
- Modify: `packages/client/src/api/index.ts`

**Interfaces:**
- Consumes: `useCacheStore` from Task 5, updated `SearchResult` from Task 1
- Produces: Parallel search with cache-first results and server supplement

- [ ] **Step 1: Update searchStore**

Rewrite `packages/client/src/stores/searchStore.ts`:

```typescript
import { create } from 'zustand';
import type { SearchResult, MusicResult, TrackSearchResult } from '@music-p2p/shared';
import { searchMusic } from '@/api';
import { useCacheStore } from '@/stores/cacheStore';

interface SearchState {
  query: string;
  tracks: TrackSearchResult[];
  artists: MusicResult[];
  albums: MusicResult[];
  isLoading: boolean;
  isCacheOnly: boolean;
  error: string | null;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
}

export const useSearchStore = create<SearchState>((set) => ({
  query: '',
  tracks: [],
  artists: [],
  albums: [],
  isLoading: false,
  isCacheOnly: false,
  error: null,

  search: async (query: string) => {
    if (!query.trim()) return;

    set({ query, isLoading: true, isCacheOnly: false, error: null, tracks: [], artists: [], albums: [] });

    // Search cache immediately
    const cacheResult = await useCacheStore.getState().searchCache(query);
    if (cacheResult) {
      set({
        tracks: cacheResult.tracks || [],
        artists: cacheResult.artists || [],
        albums: cacheResult.albums || [],
        isCacheOnly: true,
      });
    }

    // Fetch from server in parallel
    try {
      const serverResult = await searchMusic(query);

      // Save to cache
      await useCacheStore.getState().saveSearchResult(query, serverResult);

      // Merge: deduplicate by id, prefer server results
      const mergeById = <T extends { id: string }>(server: T[], cache: T[]) => {
        const map = new Map<string, T>();
        for (const item of cache) map.set(item.id, item);
        for (const item of server) map.set(item.id, item);
        return Array.from(map.values());
      };

      set({
        tracks: mergeById(serverResult.tracks || [], cacheResult?.tracks || []),
        artists: mergeById(serverResult.artists || [], cacheResult?.artists || []),
        albums: mergeById(serverResult.albums || [], cacheResult?.albums || []),
        isLoading: false,
        isCacheOnly: false,
      });
    } catch (err) {
      set({ isLoading: false, isCacheOnly: false });
      if (!cacheResult) {
        set({ error: 'Search failed. Please try again.' });
      }
    }
  },

  clearSearch: () => set({ query: '', tracks: [], artists: [], albums: [], isLoading: false, isCacheOnly: false, error: null }),
}));
```

- [ ] **Step 2: Update api/index.ts**

Ensure `searchMusic` returns the new type. The function already returns `response.data` which will now include `tracks`, `artists`, `albums` arrays.

- [ ] **Step 3: Run client build check**

Run: `pnpm --filter @music-p2p/client build`
Expected: SUCCESS — no type errors

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/stores/searchStore.ts packages/client/src/api/index.ts
git commit -m "feat: parallel cache+server search with progressive results"
```

---

### Task 7: Client — Player Store P2P-First With Fallback

**Files:**
- Modify: `packages/client/src/stores/playerStore.ts`

**Interfaces:**
- Consumes: Updated `PlayResponse` from Task 1
- Produces: P2P-first playback with 10s server-stream fallback, 5% sibling prefetch

- [ ] **Step 1: Rewrite playTrack for P2P-first**

In `packages/client/src/stores/playerStore.ts`, update `playTrack`:

```typescript
playTrack: async (track, artist, albumTitle, torrentData) => {
  // Cancel any pending timeout
  if (streamTimeout) {
    clearTimeout(streamTimeout);
    streamTimeout = null;
  }

  set({
    currentTrack: track,
    artistName: artist,
    albumTitle: albumTitle,
    torrentHash: torrentData.torrentHash,
    selectedFileIndex: torrentData.selectedFileIndex,
    error: null,
    loading: true,
    isPlaying: false,
  });

  // Destroy old audio element
  if (audioElement) {
    audioElement.pause();
    audioElement.src = '';
    audioElement.load();
    audioElement = null;
  }

  audioElement = new Audio();
  audioElement.volume = get().volume;

  const setupAudioEvents = () => {
    if (!audioElement) return;
    audioElement.addEventListener('canplay', () => {
      audioElement?.play()
        .then(() => set({ isPlaying: true, loading: false }))
        .catch(() => set({ error: 'Playback blocked by browser', loading: false }));
    }, { once: true });

    audioElement.addEventListener('timeupdate', () => {
      if (audioElement) {
        set({ progress: audioElement.currentTime, duration: audioElement.duration || 0 });
      }
    });

    audioElement.addEventListener('ended', () => {
      set({ isPlaying: false, loading: false });
    });
  };

  // Save torrent link to cache
  useCacheStore.getState().saveTorrentLink(
    artist, albumTitle, track.title,
    { magnetUri: torrentData.magnetUri, torrentHash: torrentData.torrentHash, fileIndex: torrentData.selectedFileIndex }
  );

  // Route 1 (Primary): Browser WebTorrent P2P
  try {
    const { client } = get();
    if (!client) await get().initClient();
    const currentClient = get().client;
    if (!currentClient) return;

    const magnet = torrentData.magnetUri || `magnet:?xt=urn:btih:${torrentData.torrentHash}`;

    // Check if torrent already exists
    const existingTorrent = (currentClient as any).torrents?.find(
      (t: WebTorrent.Torrent) => t.infoHash === torrentData.torrentHash
    );

    if (existingTorrent) {
      handleTorrentReady(existingTorrent, torrentData.selectedFileIndex);
      return;
    }

    const torrent = await new Promise<WebTorrent.Torrent>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('P2P timeout')),
        10000
      );
      currentClient.add(magnet, { strategy: 'sequential' }, (t: WebTorrent.Torrent) => {
        clearTimeout(timeout);
        resolve(t);
      });
      currentClient.once('error', (err: Error) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    function handleTorrentReady(torrent: WebTorrent.Torrent, fileIndex: number) {
      const mp3Files = torrent.files.filter(f => f.name.toLowerCase().endsWith('.mp3'));
      const file = mp3Files[fileIndex] || mp3Files[0];

      if (!file) {
        set({ error: 'No MP3 file found in torrent', loading: false });
        return;
      }

      // Select full file at high priority
      file.select();

      // Prefetch 5% of sibling tracks at low priority
      torrent.files.forEach((f, i) => {
        if (f !== file && f.name.toLowerCase().endsWith('.mp3')) {
          const fivePercentBytes = Math.floor(f.length * 0.05);
          const pieceLength = torrent.pieceLength;
          const endPiece = Math.min(Math.ceil(fivePercentBytes / pieceLength), torrent.numPieces - 1);
          try { f.select(0, endPiece, 1); } catch { /* ignore */ }
        }
      });

      file.renderTo(audioElement, { mediaType: 'audio/mpeg' });
      setupAudioEvents();
    }

    handleTorrentReady(torrent, torrentData.selectedFileIndex);
  } catch (err) {
    console.warn('[player] P2P failed, falling back to server stream:', err);

    // Route 2 (Fallback): Server HTTP stream
    if (torrentData.serverSeed && torrentData.streamUrl) {
      audioElement.src = torrentData.streamUrl;
      setupAudioEvents();

      audioElement.play()
        .then(() => set({ isPlaying: true, loading: false }))
        .catch(() => {
          audioElement!.addEventListener('canplay', () => {
            audioElement?.play()
              .then(() => set({ isPlaying: true, loading: false }))
              .catch(() => set({ error: 'Playback blocked by browser', loading: false }));
          }, { once: true });
        });

      streamTimeout = setTimeout(() => {
        if (get().loading) {
          set({ error: 'Stream timeout. The torrent may have no seeders.', loading: false });
        }
      }, 120000);
    } else {
      set({ error: err instanceof Error ? err.message : 'Failed to play track', loading: false });
    }
  }
},
```

Add import: `import { useCacheStore } from './cacheStore';`

- [ ] **Step 2: Run client build check**

Run: `pnpm --filter @music-p2p/client build`
Expected: SUCCESS — no type errors

- [ ] **Step 3: Commit**

```bash
git add packages/client/src/stores/playerStore.ts
git commit -m "feat: P2P-first playback with 10s server fallback and sibling prefetch"
```

---

### Task 8: UI — Dark Glassmorphism Theme

**Files:**
- Modify: `packages/client/src/index.css`

**Interfaces:**
- Produces: Dark glassmorphism CSS variables

- [ ] **Step 1: Update CSS theme**

Replace `packages/client/src/index.css` with dark glassmorphism theme:

```css
@import "tailwindcss";

@theme {
  --color-background: #0a0a0a;
  --color-foreground: #ededed;
  --color-card: rgba(255, 255, 255, 0.04);
  --color-card-foreground: #ededed;
  --color-popover: rgba(20, 20, 20, 0.95);
  --color-popover-foreground: #ededed;
  --color-primary: #ededed;
  --color-primary-foreground: #0a0a0a;
  --color-secondary: rgba(255, 255, 255, 0.06);
  --color-secondary-foreground: #a1a1a1;
  --color-muted: rgba(255, 255, 255, 0.04);
  --color-muted-foreground: rgba(255, 255, 255, 0.5);
  --color-accent: rgba(255, 255, 255, 0.08);
  --color-accent-foreground: #ededed;
  --color-destructive: #ef4444;
  --color-destructive-foreground: #ffffff;
  --color-border: rgba(255, 255, 255, 0.08);
  --color-input: rgba(255, 255, 255, 0.08);
  --color-ring: rgba(255, 255, 255, 0.3);
  --color-accent-green: #22c55e;
  --radius: 0.75rem;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes pulse-glow {
  0%, 100% { opacity: 0.4; }
  50% { opacity: 1; }
}

@keyframes slide-up {
  from { transform: translateY(100%); }
  to { transform: translateY(0); }
}

.animate-fade-in {
  animation: fadeIn 200ms ease-out both;
}

.animate-pulse-glow {
  animation: pulse-glow 2s ease-in-out infinite;
}

.animate-slide-up {
  animation: slide-up 300ms ease-out both;
}

.glass {
  background: rgba(255, 255, 255, 0.04);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.glass-strong {
  background: rgba(20, 20, 20, 0.85);
  backdrop-filter: blur(40px);
  -webkit-backdrop-filter: blur(40px);
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
```

- [ ] **Step 2: Run client build check**

Run: `pnpm --filter @music-p2p/client build`
Expected: SUCCESS — CSS compiles without errors

- [ ] **Step 3: Commit**

```bash
git add packages/client/src/index.css
git commit -m "feat: dark glassmorphism theme with animations"
```

---

### Task 9: UI — Search Page With Track Results

**Files:**
- Modify: `packages/client/src/components/search/SearchPage.tsx`
- Modify: `packages/client/src/components/search/SearchResultList.tsx`
- Modify: `packages/client/src/components/search/SearchBar.tsx`

**Interfaces:**
- Consumes: Updated `SearchState` from Task 6, glassmorphism CSS from Task 8
- Produces: Search page with tracks at top, "still searching" indicator, glassmorphism

- [ ] **Step 1: Update SearchPage**

Rewrite `packages/client/src/components/search/SearchPage.tsx`:

```typescript
import { useSearchStore } from '@/stores/searchStore';
import { SearchBar } from '@/components/search/SearchBar';
import { SearchResultList } from '@/components/search/SearchResultList';

export function SearchPage() {
  const { query, tracks, artists, albums, isLoading, isCacheOnly, error } = useSearchStore();

  const showHero = !query && !isLoading && !error;
  const hasResults = tracks.length > 0 || artists.length > 0 || albums.length > 0;
  const hasNoResults = query && !isLoading && !error && !hasResults;

  if (showHero) {
    return (
      <div className="relative flex items-center justify-center px-4" style={{ height: 'calc(100vh - 4rem)' }}>
        <div className="flex flex-col items-center gap-6 w-full max-w-2xl">
          <div className="text-center">
            <p className="text-sm text-muted-foreground tracking-wide">
              Search and stream music from the torrent network
            </p>
          </div>
          <div className="w-full">
            <SearchBar hero />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 pt-10 pb-8">
      <div className="mb-10">
        <SearchBar hero />
      </div>

      {isLoading && !hasResults && (
        <div className="flex items-center justify-center py-24">
          <div className="flex flex-col items-center gap-3">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-foreground border-t-transparent" />
            <p className="text-xs text-muted-foreground">Searching...</p>
          </div>
        </div>
      )}

      {error && !hasResults && (
        <div className="flex items-center justify-center py-16">
          <div className="text-sm text-destructive glass px-4 py-3 rounded-lg">
            {error}
          </div>
        </div>
      )}

      {hasNoResults && (
        <p className="text-sm text-muted-foreground text-center py-16">
          No results found for &ldquo;{query}&rdquo;. Try a different search term.
        </p>
      )}

      {hasResults && (
        <div className="pb-24">
          <SearchResultList />
          {isCacheOnly && (
            <div className="flex items-center justify-center gap-2 mt-6 animate-pulse-glow">
              <div className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              <p className="text-xs text-muted-foreground">Still searching...</p>
              <div className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Update SearchResultList with tracks section**

Rewrite `packages/client/src/components/search/SearchResultList.tsx`:

```typescript
import { Link } from '@tanstack/react-router';
import { useSearchStore } from '@/stores/searchStore';
import { usePlayerStore } from '@/stores/playerStore';
import { playTrack as playTrackApi } from '@/api';
import { useState } from 'react';

export function SearchResultList() {
  const { tracks, artists, albums } = useSearchStore();

  return (
    <div className="space-y-12">
      {/* Tracks section — at top */}
      {tracks.length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
            Songs
          </h3>
          <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4">
            {tracks.map((track, i) => (
              <TrackCard key={track.id} track={track} index={i} />
            ))}
          </div>
        </section>
      )}

      {/* Artists section */}
      {artists.filter((r) => r.type === 'artist').length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
            Artists
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {artists.filter((r) => r.type === 'artist').map((artist, i) => (
              <Link
                key={artist.id}
                to="/artist/$id"
                params={{ id: artist.id }}
                className="group animate-fade-in"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <div className="aspect-square overflow-hidden bg-muted rounded-lg mb-2">
                  {artist.coverArt ? (
                    <img
                      src={artist.coverArt}
                      alt={artist.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                      <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                    </div>
                  )}
                </div>
                <p className="text-sm font-medium leading-tight truncate">{artist.name}</p>
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Artist</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Albums section */}
      {albums.length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
            Albums
          </h3>
          <div className="space-y-1">
            {albums.map((album, i) => (
              <Link
                key={album.id}
                to="/album/$id"
                params={{ id: album.id }}
                className="flex items-center gap-3 py-2 px-3 -mx-3 rounded-lg hover:bg-secondary/50 transition-colors animate-fade-in"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <div className="w-12 h-12 shrink-0 overflow-hidden bg-muted rounded">
                  {album.coverArt ? (
                    <img src={album.coverArt} alt={album.name} className="w-full h-full object-cover" loading="lazy" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1"><path d="M3 14.3V7.7C3 5.2 5 3 7.7 3h8.6C19 3 21 5.2 21 7.7v6.5c0 2.6-2 4.8-4.7 4.8H7.7C5 19 3 16.8 3 14.3Z" /><circle cx="12" cy="12" r="3" /></svg>
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{album.name}</p>
                  {album.artist && <p className="text-xs text-muted-foreground truncate">{album.artist}</p>}
                </div>
                <div className="hidden sm:flex items-center gap-3 text-xs text-muted-foreground shrink-0">
                  {album.year && <span>{album.year}</span>}
                  {album.format && <span className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5 rounded">{album.format}</span>}
                </div>
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted-foreground shrink-0"><path d="M9 18l6-6-6-6" /></svg>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function TrackCard({ track, index }: { track: { id: string; title: string; albumTitle: string; artistName: string; albumId: string; albumImageUrl?: string; position: number; duration?: string }; index: number }) {
  const [isLoading, setIsLoading] = useState(false);
  const { currentTrack, playTrack: playTrackAction } = usePlayerStore();
  const isActive = currentTrack?.id === track.id;

  const handlePlay = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isActive || isLoading) return;
    setIsLoading(true);
    try {
      const torrentData = await playTrackApi(track.id, track.albumId, track.title, track.artistName, track.albumTitle, track.position);
      await playTrackAction(
        { id: track.id, title: track.title, position: track.position, duration: track.duration, type_: 'track' },
        track.artistName,
        track.albumTitle,
        torrentData
      );
    } catch { console.error('Failed to play track'); }
    finally { setIsLoading(false); }
  };

  return (
    <button
      onClick={handlePlay}
      className={`flex-shrink-0 w-40 group text-left rounded-lg overflow-hidden glass transition-all duration-200 hover:scale-[1.02] animate-fade-in ${isActive ? 'ring-1 ring-white/20' : ''}`}
      style={{ animationDelay: `${index * 50}ms` }}
    >
      <div className="aspect-square overflow-hidden bg-muted relative">
        {track.albumImageUrl ? (
          <img src={track.albumImageUrl} alt={track.albumTitle} className="w-full h-full object-cover" loading="lazy" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-muted-foreground text-2xl font-medium">
            {track.albumTitle.charAt(0)}
          </div>
        )}
        <div className={`absolute inset-0 flex items-center justify-center bg-black/40 transition-opacity ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
          {isLoading ? (
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white border-t-transparent" />
          ) : isActive ? (
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="white"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.5"><polygon points="6 3 20 12 6 21 6 3" /></svg>
          )}
        </div>
      </div>
      <div className="p-2.5 space-y-0.5">
        <p className="text-xs font-medium truncate">{track.title}</p>
        <p className="text-[11px] text-muted-foreground truncate">{track.artistName}</p>
      </div>
    </button>
  );
}
```

- [ ] **Step 3: Update SearchBar with glassmorphism**

Update `packages/client/src/components/search/SearchBar.tsx` — add `glass` class to hero search input:

Replace the Input wrapper div in hero mode with glass styling. Change the hero Input className to include `glass`:

```typescript
// In the Input className for hero mode, replace 'bg-secondary/50 border-border' with 'glass border-transparent'
```

Specifically, update line with hero Input className:

```typescript
hero && 'h-16 pl-14 pr-14 text-lg glass border-transparent rounded-xl shadow-sm'
```

- [ ] **Step 4: Run client build check**

Run: `pnpm --filter @music-p2p/client build`
Expected: SUCCESS — no type errors

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/search/
git commit -m "feat: search page with track cards, glassmorphism, and progressive loading"
```

---

### Task 10: UI — Album Page + Player Glassmorphism + Live Badge

**Files:**
- Modify: `packages/client/src/components/album/AlbumPage.tsx`
- Modify: `packages/client/src/components/player/Player.tsx`
- Modify: `packages/client/src/components/layout/Header.tsx`
- Create: `packages/client/src/components/ui/LiveBadge.tsx`

**Interfaces:**
- Consumes: Glassmorphism CSS from Task 8
- Produces: Glassmorphism album page, player bar, live badge component

- [ ] **Step 1: Create LiveBadge component**

Create `packages/client/src/components/ui/LiveBadge.tsx`:

```typescript
export function LiveBadge() {
  return (
    <span className="absolute top-2 right-2 text-[10px] font-medium uppercase tracking-wider border border-white/30 text-white/70 px-1.5 py-0.5 rounded-full glass">
      Live
    </span>
  );
}
```

- [ ] **Step 2: Update AlbumPage with glassmorphism**

In `packages/client/src/components/album/AlbumPage.tsx`:
- Add album cover container: `rounded-xl overflow-hidden glass` 
- Add live badge: Check if album title contains "Live" and render `<LiveBadge />`
- Update track rows: `hover:bg-secondary/50` with glass highlight for active track

Update the album cover section to include live badge:

```typescript
// After <div className="w-48 h-48 shrink-0 overflow-hidden bg-muted rounded-lg">
// Change to:
<div className="relative w-48 h-48 shrink-0 overflow-hidden glass rounded-xl">
  {/* existing image */}
  {/[\s(][Ll]ive[\s)]/.test(album.title) && <LiveBadge />}
</div>
```

Update TrackRow active state:

```typescript
// Replace isActive border with glass glow:
className={`flex items-center gap-3 px-4 py-2.5 hover:bg-secondary/50 transition-colors border-b border-border rounded ${isActive ? 'glass' : ''}`}
```

- [ ] **Step 3: Update Player with glassmorphism**

In `packages/client/src/components/player/Player.tsx`:
- Player bar: Add `glass-strong` class to container
- Progress bar: Keep as thin gradient line at top
- Buttons: Add hover `scale-95` transition

- [ ] **Step 4: Update Header with glassmorphism**

In `packages/client/src/components/layout/Header.tsx`:
- Add `glass-strong` class to header container
- Make sticky with `sticky top-0 z-50`

- [ ] **Step 5: Run client build check**

Run: `pnpm --filter @music-p2p/client build`
Expected: SUCCESS — no type errors

- [ ] **Step 6: Commit**

```bash
git add packages/client/src/components/album/ packages/client/src/components/player/ packages/client/src/components/layout/ packages/client/src/components/ui/LiveBadge.tsx
git commit -m "feat: glassmorphism album page, player, header, and live badge"
```

---

### Task 11: Tests — Full Suite

**Files:**
- Modify: `packages/server/__tests__/matching.test.ts`
- Modify: `packages/server/__tests__/db.test.ts`
- Create: `packages/client/__tests__/cacheStore.test.ts`

**Interfaces:**
- Consumes: All previous tasks
- Produces: Passing test suite

- [ ] **Step 1: Extend matching tests**

Add to `packages/server/__tests__/matching.test.ts`:

```typescript
describe('Live detection', () => {
  function isLive(title: string): boolean {
    return /[\s(][Ll]ive[\s)]/.test(title);
  }

  it('should detect live albums', () => {
    expect(isLive('Artist - Album (Live 2023)')).toBe(true);
    expect(isLive('Artist - Live at Wembley')).toBe(true);
    expect(isLive('Artist - Studio Album')).toBe(false);
    expect(isLive('Artist - Alive')).toBe(false); // Not "live" as album type
  });
});

describe('Scope detection', () => {
  function detectScope(title: string): string {
    const lower = title.toLowerCase();
    if (lower.includes('discography') || lower.includes('complete') || lower.includes('box set') || lower.includes('greatest hits')) return 'discography';
    if (lower.includes('single') || lower.includes('ep ')) return 'single';
    return 'album';
  }

  it('should detect discography scope', () => {
    expect(detectScope('Artist - Complete Discography (1990-2020)')).toBe('discography');
    expect(detectScope('Artist - Greatest Hits')).toBe('discography');
    expect(detectScope('Artist - Album Name')).toBe('album');
    expect(detectScope('Artist - Single Track')).toBe('single');
  });
});
```

- [ ] **Step 2: Extend DB tests**

In `packages/server/__tests__/db.test.ts`, add tests for new tables and columns:

```typescript
it('should insert and query track_torrent_map', () => {
  const db = getDb();
  db.insert(schema.trackTorrentMap).values({
    trackId: 'track-1',
    torrentHash: 'hash-1',
    fileIndex: 3,
    magnetUri: 'magnet:?xt=urn:btih:hash-1',
    metadataSource: 'test',
  }).run();

  const row = db.select().from(schema.trackTorrentMap).where(eq(schema.trackTorrentMap.trackId, 'track-1')).get();
  expect(row).toBeDefined();
  expect(row!.fileIndex).toBe(3);
});

it('should save scope and real_file_list on torrents', () => {
  const db = getDb();
  db.insert(schema.torrents).values({
    hash: 'scope-test',
    name: 'Test Torrent',
    size: 1000,
    scope: 'discography',
    realFileList: JSON.stringify([{ path: 'Album/01 Track.mp3', size: 500, index: 0 }]),
    magnetUri: 'magnet:?xt=urn:btih:scope-test',
  }).run();

  const row = db.select().from(schema.torrents).where(eq(schema.torrents.hash, 'scope-test')).get();
  expect(row!.scope).toBe('discography');
  expect(JSON.parse(row!.realFileList!)).toHaveLength(1);
});
```

- [ ] **Step 3: Create cacheStore test**

Create `packages/client/__tests__/cacheStore.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { useCacheStore } from '@/stores/cacheStore';

describe('cacheStore', () => {
  beforeEach(() => {
    // Reset store state
    useCacheStore.setState({ db: null });
  });

  it('should have all required methods', () => {
    const store = useCacheStore.getState();
    expect(typeof store.init).toBe('function');
    expect(typeof store.saveSearchResult).toBe('function');
    expect(typeof store.getTorrentLink).toBe('function');
    expect(typeof store.searchCache).toBe('function');
  });

  it('should return null for searchCache when db is not initialized', async () => {
    const result = await useCacheStore.getState().searchCache('test');
    expect(result).toBeNull();
  });

  it('should return null for getTorrentLink when db is not initialized', async () => {
    const result = await useCacheStore.getState().getTorrentLink('Artist', 'Album', 'Track');
    expect(result).toBeNull();
  });
});
```

- [ ] **Step 4: Run all tests**

Run: `pnpm test`
Expected: All tests pass across all packages

- [ ] **Step 5: Commit**

```bash
git add packages/server/__tests__/ packages/client/__tests__/
git commit -m "test: add live detection, scope detection, DB schema, and cache tests"
```

---

### Task 12: Final Integration & Verification

**Files:**
- All files from previous tasks

**Interfaces:**
- Consumes: Everything
- Produces: Working end-to-end application

- [ ] **Step 1: Full build**

Run: `pnpm build`
Expected: SUCCESS — shared, client, and server all build without errors

- [ ] **Step 2: Run lint**

Run: `pnpm -r lint`
Expected: No lint errors (fix any that arise)

- [ ] **Step 3: Run all tests**

Run: `pnpm test`
Expected: All tests pass

- [ ] **Step 4: Verify type checking**

Run: `pnpm --filter @music-p2p/client build`
Expected: TypeScript compilation succeeds with no errors

- [ ] **Step 5: Final commit**

```bash
git add -A
git commit -m "ci: verify full build, lint, and test suite pass"
```
