# Playback Speed + Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut playback startup from 30–60s to a few seconds (keeping WebTorrent P2P as the primary path) and harden the server against SSRF/CORS abuse while cleaning up DB/selection logic.

**Architecture:** (1) Ship the server-cached `.torrent` file to the browser so the client WebTorrent gets metadata instantly (no ~11–20s wss handshake). (2) Stop blocking `/play` on server-side seeding when a real file list is cached; fire-and-forget seeding. (3) Replace the whole-file WebSocket fallback with an HTTP range-streaming endpoint so the fallback plays progressively. (4) Warm the client torrent on album-page mount. (5) Server cleanups (upserts, seeder refresh, filtered scoring) + security (SSRF guard, CORS allowlist).

**Tech Stack:** Express 5 + drizzle + better-sqlite3 (server), WebTorrent 3 + Zustand + React 19 (client), vitest. No new dependencies.

## Global Constraints

- Keep P2P (WebTorrent in the browser) as the primary playback path. The server stream is only a fallback.
- Do not change the Prowlarr filter semantics: MP3 320/V0/V2 only, min 1 seeder, category 3000–4000.
- `@music-p2p/shared` must build before client/server (`pnpm build`).
- Server tests must run with `fileParallelism: false` (shared SQLite file) — see `packages/server/vitest.config.*`; do not change it.
- After running the server test suite, touch `packages/server/src/app.ts` to force a tsx watch restart (stale DB handle).
- Preserve the exact normalization regexes (they encode hard-won matching fixes). Extending is fine, changing behavior is not.
- No new dependencies. No comments in code unless the surrounding block already documents intent.
- Commit per task with a focused message.

---

### Task 1: `PlayResponse.torrentFile` + consolidate matching into `services/matching.ts`

**Files:**
- Modify: `packages/shared/src/types.ts`
- Create: `packages/server/src/services/matching.ts`
- Modify: `packages/server/src/services/torrent.ts`
- Modify: `packages/server/src/routes/torrent.ts`
- Test: `packages/server/__tests__/matching-consolidation.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `matching.ts` exports `normalizeTrackTitle`, `calculateMatchScore`, `commonPrefixOf`, `stripLeadingTags`, `scoreTorrentForAlbum`, `findMatchingFileIndex`, `findFileIndex`, `TorrentStreamFileLike`. `torrent.ts` re-exports `normalizeTrackTitle`, `calculateMatchScore`, `commonPrefixOf`, `findMatchingFileIndex`, `scoreTorrentForAlbum` so existing imports (tests import `scoreTorrentForAlbum` from `../src/services/torrent.js`) keep working.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/matching-consolidation.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { normalizeTrackTitle } from '../src/services/matching.js';
import { scoreTorrentForAlbum, findMatchingFileIndex } from '../src/services/torrent.js';

describe('normalizeTrackTitle (consolidated)', () => {
  it('strips audio extensions', () => {
    expect(normalizeTrackTitle('01 - Hello World.mp3')).toBe('hello world');
    expect(normalizeTrackTitle('01 - Hello World.flac')).toBe('hello world');
  });

  it('does not chop mid-title dots', () => {
    expect(normalizeTrackTitle('The.Wall')).toBe('the.wall');
  });

  it('preserves existing quote/number handling', () => {
    expect(normalizeTrackTitle('01 - Song Title (Radio Edit)')).toBe('song title');
    expect(normalizeTrackTitle("Kill \u2019Em All")).toBe('kill em all');
  });
});

describe('scoreTorrentForAlbum still exported from torrent.js', () => {
  it('scores a matching self-titled album 100', () => {
    expect(scoreTorrentForAlbum('Metallica - Metallica (1991) [MP3 320]', 'Metallica', 'Metallica')).toBe(100);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test matching-consolidation`
Expected: FAIL — `matching.js` does not exist; extension-strip assertions fail.

- [ ] **Step 3: Create `services/matching.ts`**

Move the pure matching functions out of `torrent.ts` and the route's duplicate copies into one module. The canonical `normalizeTrackTitle` = the existing regex pipeline + a guarded audio-extension strip:

```ts
import type { TorrentFile } from '@music-p2p/shared';

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'with',
  'at', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'it', 'its', 'this', 'that', 'not', 'but',
]);

export type TorrentStreamFileLike = { path: string; size: number; index: number };

export function normalizeTrackTitle(title: string): string {
  return title
    .replace(/\.(mp3|flac|m4a|aac|ogg|wav|ape|opus)$/i, '')
    .toLowerCase()
    .replace(/'|"|[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2032\u2033\u00B4\u0060\u2035\u2036\u02B9\u02BA\u02BC\u02C8\u02DD]/g, '')
    .replace(/&(rsquo|lsquo|ldquo|rdquo|quot|apos|#39|#8217|#8216);/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b\d+\s*[\.\-]\s*/g, '')
    .replace(/[\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripLeadingTags(name: string): string {
  return name
    .replace(/^\s*\([^)]*\)\s*/, '')
    .replace(/^\s*\[[^\]]*\]\s*/, '');
}

export function calculateMatchScore(track: string, filename: string): number {
  const normalizedFilename = normalizeTrackTitle(filename);
  if (normalizedFilename.includes(track)) return 100;
  if (track.includes(normalizedFilename)) return 90;

  const trackWords = track.split(' ').filter((w) => !STOPWORDS.has(w));
  const fileWords = normalizedFilename.split(' ').filter((w) => !STOPWORDS.has(w));
  let matches = 0;

  for (const word of trackWords) {
    if (word.length > 2 && fileWords.some((fw) => fw.includes(word))) {
      matches++;
    }
  }

  return trackWords.length > 0 ? (matches / trackWords.length) * 80 : 0;
}

export function commonPrefixOf(strs: string[]): string {
  if (strs.length === 0) return '';
  let prefix = strs[0];
  for (const s of strs) {
    let i = 0;
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix;
}

export function scoreTorrentForAlbum(
  torrentName: string,
  artist: string,
  albumTitle: string
): number {
  const artistNorm = normalizeTrackTitle(artist);
  const albumNorm = normalizeTrackTitle(albumTitle);
  const stripped = stripLeadingTags(torrentName);
  const nameNorm = normalizeTrackTitle(stripped);

  const dashIdx = stripped.search(/[-–—]/);
  if (dashIdx > 0) {
    const declaredArtist = normalizeTrackTitle(
      stripped.slice(0, dashIdx).replace(/\[[^\]]*\]/g, ' ')
    );
    const sameArtist =
      declaredArtist.includes(artistNorm) || artistNorm.includes(declaredArtist);
    if (!sameArtist) return 0;
    const albumPart = normalizeTrackTitle(stripped.slice(dashIdx + 1));
    return calculateMatchScore(albumNorm, albumPart);
  }

  if (artistNorm && nameNorm.startsWith(artistNorm)) {
    const albumPart = nameNorm.slice(artistNorm.length).trim();
    return calculateMatchScore(albumNorm, albumPart);
  }

  return calculateMatchScore(albumNorm, nameNorm);
}

export function findMatchingFileIndex(
  files: TorrentStreamFileLike[],
  trackTitle: string
): number {
  const normalized = normalizeTrackTitle(trackTitle);

  const mp3Files = files.filter((f) => f.path.toLowerCase().endsWith('.mp3'));
  if (mp3Files.length === 0) return -1;
  const commonPrefix = commonPrefixOf(mp3Files.map((f) => f.path));
  const stripped = mp3Files.map((f) => ({
    file: f,
    name: normalizeTrackTitle(f.path.slice(commonPrefix.length)),
  }));

  let bestIndex = -1;
  let bestScore = 0;

  for (const s of stripped) {
    const score = calculateMatchScore(normalized, s.name);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = s.file.index;
    }
  }

  if (bestIndex === -1) {
    for (const file of files) {
      if (file.path.toLowerCase().endsWith('.mp3')) {
        return file.index;
      }
    }
  }

  return bestIndex;
}

// Track-number-first matcher used by /play and /preload. `trackPosition` is
// 1-indexed and matches the leading number on torrent files ("01 Song").
export function findFileIndex(
  realFiles: TorrentStreamFileLike[],
  trackTitle: string,
  trackPosition?: number
): number {
  const mp3Files = realFiles.filter((f) => f.path.toLowerCase().endsWith('.mp3'));
  if (mp3Files.length === 0) return 0;

  const commonPrefix = commonPrefixOf(mp3Files.map((f) => f.path));
  const stripped = mp3Files.map((f) => ({
    file: f,
    name: normalizeTrackTitle(f.path.slice(commonPrefix.length)),
  }));

  if (trackPosition && trackPosition > 0) {
    const wanted = String(trackPosition);
    const byNum = stripped.find((s) => s.name.startsWith(wanted + ' ') || s.name.startsWith(wanted + '.') || s.name.startsWith(wanted + '-') || s.name.startsWith(wanted + '_'));
    if (byNum) return byNum.file.index;
  }

  const normalized = normalizeTrackTitle(trackTitle);
  const byTitle = stripped.find((s) => s.name.includes(normalized) || normalized.includes(s.name));
  if (byTitle) return byTitle.file.index;

  if (trackPosition && trackPosition > 0) {
    const posIndex = Math.min(trackPosition - 1, mp3Files.length - 1);
    if (posIndex >= 0) return mp3Files[posIndex].index;
  }

  return mp3Files[0].index;
}
```

- [ ] **Step 4: Rewire `services/torrent.ts` to import from matching.ts and re-export**

Replace the top of `torrent.ts` (stopwords + `findMatchingFileIndex`, `stripLeadingTags`, `scoreTorrentForAlbum`, `commonPrefixOf`, `normalizeTrackTitle`, `calculateMatchScore`) with imports and re-exports:

```ts
import { desc } from 'drizzle-orm';
import { getDb, getSqliteClient, schema } from '../db/index.js';
import { isLive, detectScope } from './prowlarr.js';
import { scoreTorrentForAlbum, normalizeTrackTitle, findMatchingFileIndex } from './matching.js';
import type { PlayRequest, PlayResponse, TorrentResult } from '@music-p2p/shared';

export { scoreTorrentForAlbum, normalizeTrackTitle, calculateMatchScore, commonPrefixOf, findMatchingFileIndex, stripLeadingTags } from './matching.js';
```

Delete the local copies of those functions from `torrent.ts`. Keep `prepareTorrent`, `checkDiscographyShortcut`, `findAlbumInFiles`, `findTrackInFiles`, `getBestCachedTorrent` unchanged for now (they use the imported helpers).

- [ ] **Step 5: Rewire `routes/torrent.ts`**

Delete the local `findFileIndex`, `commonPrefixOf`, `normalizeForMatch` definitions and import them:

```ts
import { findFileIndex, normalizeTrackTitle } from '../services/matching.js';
```

(`normalizeTrackTitle` import is unused for now — Task 7 uses it. Add only `findFileIndex` to avoid an unused-import lint error.)

- [ ] **Step 6: Add `torrentFile` to `PlayResponse`**

In `packages/shared/src/types.ts`, add to `PlayResponse`:

```ts
export interface PlayResponse {
  torrentHash: string;
  torrentName: string;
  files: TorrentStreamFile[];
  selectedFileIndex: number;
  magnetUri: string;
  torrentFile?: string | null;
  scope?: 'album' | 'discography' | 'single';
  isLive?: boolean;
}
```

- [ ] **Step 7: Run all server matching tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS (torrent-selection, matching, matching-consolidation).

- [ ] **Step 8: Commit**

```bash
git add packages/shared/src/types.ts packages/server/src/services/matching.ts packages/server/src/services/torrent.ts packages/server/src/routes/torrent.ts packages/server/__tests__/matching-consolidation.test.ts
git commit -m "refactor: consolidate torrent matching into services/matching.ts; add torrentFile to PlayResponse"
```

---

### Task 2: Extract `resolvePlayResponse` — unblock `/play` and deliver `.torrent` file

**Files:**
- Create: `packages/server/src/services/playback.ts`
- Modify: `packages/server/src/routes/torrent.ts`
- Test: `packages/server/__tests__/playback.test.ts`

**Interfaces:**
- Consumes: `findFileIndex` from matching.ts; `prepareTorrent` from torrent.ts; `searchTorrents`, `isLive` from prowlarr.ts; `saveTorrentLink`, `getTrackTorrentLink`, `getSavedTorrentLink` from metadata.ts; `addTorrent`, `isAvailable`, `getActiveTorrentFiles`, `setFilePriority` from webtorrent-server.ts; `addWebRTCTrackers` from trackers.ts.
- Produces: `resolvePlayResponse(playRequest: PlayRequest): Promise<PlayResponse | null>` in `services/playback.ts`. The `/play` route calls it and 404s on null. Response now includes `torrentFile` and returns without awaiting server seeding when a cached `real_file_list` or a known file index exists.

- [ ] **Step 1: Write the failing tests**

Create `packages/server/__tests__/playback.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { resolvePlayResponse } from '../src/services/playback.js';

const isAvailable = vi.fn();
const addTorrent = vi.fn();
const getActiveTorrentFiles = vi.fn();
const setFilePriority = vi.fn();
const searchTorrents = vi.fn();

vi.mock('../src/services/webtorrent-server.js', () => ({
  isAvailable: () => isAvailable(),
  addTorrent: (m: string) => addTorrent(m),
  getActiveTorrentFiles: (h: string) => getActiveTorrentFiles(h),
  setFilePriority: (h: string, i: number) => setFilePriority(h, i),
}));

vi.mock('../src/services/prowlarr.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/services/prowlarr.js')>();
  return {
    ...mod,
    searchTorrents: (q: string, o?: { limit?: number; minSeeders?: number }) => searchTorrents(q, o),
  };
});

function insertTorrent(hash: string, overrides: Record<string, unknown> = {}) {
  getDb().insert(schema.torrents).values({
    hash,
    name: 'Artist - Album (1991) [MP3 320]',
    size: 100000,
    seeders: 10,
    leechers: 0,
    filesList: JSON.stringify([{ path: 'track.mp3', size: 100000, index: 0 }]),
    magnetUri: `magnet:?xt=urn:btih:${hash}`,
    metadataSource: 'prowlarr',
    ...overrides,
  }).run();
}

const TORRENT_FILE_B64 = 'ZEluZm9EAAAAAAA=';

describe('resolvePlayResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeDb();
    dbPathReset();
    initDb();
    isAvailable.mockResolvedValue(true);
    addTorrent.mockReturnValue(new Promise(() => {})); // never resolves
    getActiveTorrentFiles.mockReturnValue(null);
    searchTorrents.mockResolvedValue([]);
  });

  afterEach(() => {
    closeDb();
  });

  it('returns the cached torrent file so the client gets instant metadata', async () => {
    const hash = 'a'.repeat(40);
    insertTorrent(hash, {
      realFileList: JSON.stringify([
        { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
        { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
      ]),
      torrentFile: TORRENT_FILE_B64,
      albumTitle: 'Album',
      artistName: 'Artist',
    });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache', trackFileIndex: 0,
    }).run();

    const res = await resolvePlayResponse({
      trackId: 't1', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
    });

    expect(res).not.toBeNull();
    expect(res!.torrentFile).toBe(TORRENT_FILE_B64);
    expect(res!.selectedFileIndex).toBe(0);
  });

  it('returns without awaiting server seeding when a real file list is cached', async () => {
    const hash = 'b'.repeat(40);
    insertTorrent(hash, {
      realFileList: JSON.stringify([
        { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
        { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
      ]),
      albumTitle: 'Album',
      artistName: 'Artist',
    });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track Two',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache', trackFileIndex: 1,
    }).run();

    const res = await resolvePlayResponse({
      trackId: 't2', albumId: 'a1', trackTitle: 'Track Two', artist: 'Artist', albumTitle: 'Album', trackPosition: 2,
    });

    expect(res).not.toBeNull();
    expect(res!.selectedFileIndex).toBe(1);
    expect(addTorrent).toHaveBeenCalled();      // fire-and-forget seeding still kicked off
  });

  it('awaits a bounded seed only when no file list is cached', async () => {
    const hash = 'c'.repeat(40);
    insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
    getDb().insert(schema.albumTorrentMap).values({
      albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
      torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache',
    }).run();

    getActiveTorrentFiles.mockReturnValue([
      { path: 'Artist - Album - 01 Track One.mp3', size: 100000, index: 0 },
      { path: 'Artist - Album - 02 Track Two.mp3', size: 100000, index: 1 },
    ]);
    addTorrent.mockImplementation(async () => {});

    const res = await resolvePlayResponse({
      trackId: 't3', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
    });

    expect(res).not.toBeNull();
    expect(res!.selectedFileIndex).toBe(0);
    expect(addTorrent).toHaveBeenCalled();
  });

  it('uses the known file index without awaiting seeding on the track_torrent_map path', async () => {
    const hash = 'd'.repeat(40);
    insertTorrent(hash, { albumTitle: 'Album', artistName: 'Artist' });
    getDb().insert(schema.trackTorrentMap).values({
      trackId: 't4', torrentHash: hash, fileIndex: 1, magnetUri: `magnet:?xt=urn:btih:${hash}`,
      metadataSource: 'cache',
    }).run();

    const res = await resolvePlayResponse({
      trackId: 't4', albumId: 'a1', trackTitle: 'Track Two', artist: 'Artist', albumTitle: 'Album', trackPosition: 2,
    });

    expect(res).not.toBeNull();
    expect(res!.selectedFileIndex).toBe(1);
  });

  it('returns null when no torrent can be resolved', async () => {
    searchTorrents.mockResolvedValue([]);
    const res = await resolvePlayResponse({
      trackId: '', albumId: '', trackTitle: 'Unknown', artist: 'Nobody', albumTitle: 'Nowhere',
    });
    expect(res).toBeNull();
  });
});
```

Note: `vitest` hoists `vi.mock` above imports; the `vi.fn()` declarations inside the test file must be referenced via the mock factory — use `vi.hoisted` if needed. If the above pattern trips hoisting, wrap all mocks in `const mocks = vi.hoisted(() => ({ ... }))` and reference `mocks.isAvailable` in the factory. Follow the pattern used in `packages/client/__tests__/playerStoreP2P.test.ts`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @music-p2p/server test playback`
Expected: FAIL — `services/playback.js` does not exist.

- [ ] **Step 3: Create `services/playback.ts`**

```ts
import { eq } from 'drizzle-orm';
import { prepareTorrent } from './torrent.js';
import { searchTorrents, isLive } from './prowlarr.js';
import { saveTorrentLink, getTrackTorrentLink, getSavedTorrentLink } from './metadata.js';
import { addTorrent, isAvailable, getActiveTorrentFiles, setFilePriority } from './webtorrent-server.js';
import { addWebRTCTrackers } from './trackers.js';
import { findFileIndex } from './matching.js';
import { getDb, schema } from '../db/index.js';
import type { PlayRequest, PlayResponse } from '@music-p2p/shared';
import { createChild } from '../logger.js';

const log = createChild('playback');
const SEED_BOUND_MS = 30000;

interface TorrentRow {
  hash: string;
  name: string;
  scope: string | null;
  realFileList: string | null;
  filesList: string | null;
  magnetUri: string | null;
  torrentFile: string | null;
}

async function buildResponse(
  torrent: TorrentRow,
  trackTitle: string,
  trackPosition?: number,
  knownFileIndex?: number
): Promise<PlayResponse> {
  const magnetUri = torrent.magnetUri || `magnet:?xt=urn:btih:${torrent.hash}`;

  let files: PlayResponse['files'] = [];
  try {
    files = torrent.realFileList ? JSON.parse(torrent.realFileList) : (torrent.filesList ? JSON.parse(torrent.filesList) : []);
  } catch { /* ignore malformed JSON */ }

  let selectedFileIndex = knownFileIndex ?? 0;

  if (await isAvailable()) {
    const seedPromise = addTorrent(magnetUri).catch((e) => {
      log.warn({ hash: torrent.hash, err: (e as Error)?.message }, 'background addTorrent failed');
    });

    const live = getActiveTorrentFiles(torrent.hash);
    if (live && live.length > 0) {
      files = live;
      selectedFileIndex = findFileIndex(live, trackTitle, trackPosition);
      setFilePriority(torrent.hash, selectedFileIndex);
      if (!torrent.realFileList) {
        getDb().update(schema.torrents).set({ realFileList: JSON.stringify(live) })
          .where(eq(schema.torrents.hash, torrent.hash)).run();
      }
    } else if (torrent.realFileList) {
      const cachedFiles: PlayResponse['files'] = JSON.parse(torrent.realFileList);
      files = cachedFiles;
      if (knownFileIndex === undefined) {
        selectedFileIndex = findFileIndex(cachedFiles, trackTitle, trackPosition);
      }
    } else if (knownFileIndex === undefined) {
      // No cached file list and the torrent isn't active: bounded wait to learn
      // the real files so the client gets a correct track index.
      try {
        await Promise.race([
          seedPromise,
          new Promise((_, reject) => setTimeout(() => reject(new Error('seed timeout')), SEED_BOUND_MS)),
        ]);
        const learned = getActiveTorrentFiles(torrent.hash);
        if (learned && learned.length > 0) {
          files = learned;
          selectedFileIndex = findFileIndex(learned, trackTitle, trackPosition);
          setFilePriority(torrent.hash, selectedFileIndex);
          getDb().update(schema.torrents).set({ realFileList: JSON.stringify(learned) })
            .where(eq(schema.torrents.hash, torrent.hash)).run();
        }
      } catch { /* seeding continues in background via seedPromise */ }
    }
  }

  return {
    torrentHash: torrent.hash,
    torrentName: torrent.name,
    files,
    selectedFileIndex,
    magnetUri: addWebRTCTrackers(magnetUri),
    torrentFile: torrent.torrentFile ?? null,
    scope: (torrent.scope as PlayResponse['scope']) ?? 'album',
    isLive: isLive(torrent.name),
  };
}

export async function resolvePlayResponse(playRequest: PlayRequest): Promise<PlayResponse | null> {
  const db = getDb();

  const trackLink = playRequest.trackId ? getTrackTorrentLink(playRequest.trackId) : null;
  if (trackLink) {
    const torrent = db.select().from(schema.torrents).where(eq(schema.torrents.hash, trackLink.torrentHash)).get() as unknown as TorrentRow | undefined;
    if (torrent) {
      return buildResponse(torrent, playRequest.trackTitle, playRequest.trackPosition, trackLink.fileIndex);
    }
  }

  const cached = getSavedTorrentLink(playRequest.albumTitle, playRequest.artist, playRequest.trackTitle);
  let cachedRow = cached
    ? db.select().from(schema.torrents).where(eq(schema.torrents.hash, cached.torrentHash)).get() as unknown as TorrentRow | undefined
    : undefined;

  if (!cachedRow) {
    let result: PlayResponse | null = await prepareTorrent(playRequest);

    let searched = false;
    if (!result) {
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
        searched = true;
      }
    }

    if (!result) return null;

    await saveTorrentLink(
      playRequest.albumTitle,
      playRequest.artist,
      playRequest.trackTitle,
      result.torrentHash,
      result.magnetUri,
      searched ? 'combined' : 'cache',
      playRequest.albumId,
      playRequest.trackId,
      result.selectedFileIndex
    );

    cachedRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, result.torrentHash)).get() as unknown as TorrentRow | undefined;
    if (cachedRow) {
      db.update(schema.torrents).set({
        metadataSource: searched ? 'combined' : 'cache',
        albumTitle: playRequest.albumTitle,
        artistName: playRequest.artist,
      }).where(eq(schema.torrents.hash, result.torrentHash)).run();
    }
  }

  if (!cachedRow) return null;

  return buildResponse(cachedRow, playRequest.trackTitle, playRequest.trackPosition);
}
```

- [ ] **Step 4: Slim `routes/torrent.ts` `/play` to use the service**

Replace the body of `router.post('/play', ...)` (the whole route from line 83 to line 272) with:

```ts
router.post('/play', async (req: Request, res: Response) => {
  try {
    const playRequest: PlayRequest = req.body;

    if (!playRequest.trackTitle || !playRequest.artist) {
      return res.status(400).json({ error: 'trackTitle and artist are required' });
    }

    const result = await resolvePlayResponse(playRequest);
    if (!result) {
      return res.status(404).json({ error: 'No suitable torrent found' });
    }
    res.json(result);
  } catch (error) {
    log.error({ err: (error as Error).message }, '/play unhandled error');
    res.status(500).json({ error: 'Internal server error' });
  }
});
```

Add the import: `import { resolvePlayResponse } from '../services/playback.js';`

Slim the imports **only** to what `/play` no longer needs but `/preload` still does. `/preload` still uses: `prepareTorrent`, `searchTorrents`, `getSavedTorrentLink`, `addTorrent`, `isAvailable`, `getActiveTorrentFiles`, `getActiveHashes`, `setFilePriority`, `preloadFiles`, `findFileIndex`, `addWebRTCTrackers`, `getDb`, `schema`. So the ONLY imports to remove are: `saveTorrentLink`, `getTrackTorrentLink`, `setFilePriority`-if-only-in-play (it is in /preload too — keep it), `PlayResponse`. Concretely remove just: `saveTorrentLink`, `getTrackTorrentLink`, and `PlayResponse`. Do NOT remove `eq` yet — `/preload` does not currently use it, but Task 6's `preloadRow` will; leaving `eq` imported now avoids churn. Keep `Request`, `Response`, `PlayRequest`, `createChild`, `Router`, `isLive`, `getDb`, `schema`, `findFileIndex`.

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS (existing torrent-selection, matching, metadata tests + new playback tests).

- [ ] **Step 6: Touch app.ts and commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/services/playback.ts packages/server/src/routes/torrent.ts packages/server/__tests__/playback.test.ts
git commit -m "feat(server): deliver cached .torrent file to client; stop blocking /play on seeding"
```

---

### Task 3: HTTP range-streaming endpoint (progressive server fallback)

**Files:**
- Create: `packages/server/src/routes/stream.ts`
- Modify: `packages/server/src/app.ts`
- Test: `packages/server/__tests__/stream.test.ts`

**Interfaces:**
- Consumes: `getClient`, `addTorrent` from webtorrent-server.ts; `getDb`, `schema`.
- Produces: `GET /api/torrent/stream/:hash/:fileIndex` with `Accept-Ranges: bytes`, `206 Partial Content` + `Content-Range` for Range requests, 200 full-body otherwise, `404` unknown hash, `503` torrent unavailable, `416` unsatisfiable range. Mounted in `app.ts` before the signaling upgrade handler (express routes only handle non-upgrade requests, so no conflict with the WS upgrade path `/api/torrent/stream`).

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/stream.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'stream';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { streamRouter } from '../src/routes/stream.js';
import type { Express, Request, Response, NextFunction } from 'express';

const getClient = vi.fn();
const addTorrent = vi.fn();

vi.mock('../src/services/webtorrent-server.js', () => ({
  getClient: () => getClient(),
  addTorrent: (m: string) => addTorrent(m),
}));

function run(req: Partial<Request> & { headers: Record<string, string> }): Promise<{
  status: number; headers: Record<string, string>; body: string;
}> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const res = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) { this.headers[k] = v; },
      status(c: number) { this.statusCode = c; return this; },
      json(obj: unknown) { resolve({ status: this.statusCode, headers: this.headers, body: JSON.stringify(obj) }); },
      flushHeaders() {},
      end() { resolve({ status: this.statusCode, headers: this.headers, body: Buffer.concat(chunks).toString('utf8') }); },
      write(c: unknown) { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; },
    } as unknown as Response;
    streamRouter(req as Request, res as Response, (err) => err ? reject(err) : resolve({ status: 404, headers: res.headers, body: '' }) as never);
  });
}

const HASH = 'a'.repeat(40);

beforeEach(() => {
  vi.clearAllMocks();
  closeDb();
  dbPathReset();
  initDb();
  getDb().insert(schema.torrents).values({
    hash: HASH,
    name: 'Artist - Album [MP3 320]',
    size: 300,
    seeders: 1,
    leechers: 0,
    magnetUri: `magnet:?xt=urn:btih:${HASH}`,
    metadataSource: 'prowlarr',
  }).run();
});

afterEach(() => { closeDb(); });

describe('GET /api/torrent/stream/:hash/:fileIndex', () => {
  it('404s for an unknown hash', async () => {
    getClient.mockResolvedValue({ torrents: [] });
    const r = await run({ method: 'GET', url: '/api/torrent/stream/zz/0', headers: {} });
    expect(r.status).toBe(404);
  });

  it('serves a byte range with 206 + Content-Range', async () => {
    const file = {
      name: '01 Song.mp3',
      length: 300,
      createReadStream(opts: { start: number; end: number } | undefined) {
        const start = opts?.start ?? 0;
        const end = opts?.end ?? 299;
        return Readable.from(Buffer.from('x'.repeat(end - start + 1)));
      },
    };
    getClient.mockResolvedValue({ torrents: [{ infoHash: HASH, files: [file] }] });

    const r = await run({ method: 'GET', url: `/api/torrent/stream/${HASH}/0`, headers: { range: 'bytes=0-99' } });
    expect(r.status).toBe(206);
    expect(r.headers['content-range']).toBe(`bytes 0-99/300`);
    expect(r.body.length).toBe(100);
  });

  it('serves the full file when no range is requested', async () => {
    const file = { name: '01 Song.mp3', length: 300, createReadStream: () => Readable.from(Buffer.from('y'.repeat(300))) };
    getClient.mockResolvedValue({ torrents: [{ infoHash: HASH, files: [file] }] });
    const r = await run({ method: 'GET', url: `/api/torrent/stream/${HASH}/0`, headers: {} });
    expect(r.status).toBe(200);
    expect(r.body.length).toBe(300);
  });

  it('returns 503 when the torrent cannot be seeded', async () => {
    getClient.mockResolvedValue({ torrents: [] });
    addTorrent.mockResolvedValue(undefined);
    const r = await run({ method: 'GET', url: `/api/torrent/stream/${HASH}/0`, headers: {} });
    expect(r.status).toBe(503);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test stream`
Expected: FAIL — `routes/stream.js` does not exist.

- [ ] **Step 3: Create `routes/stream.ts`**

```ts
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { getClient, addTorrent } from '../services/webtorrent-server.js';
import { getDb, schema } from '../db/index.js';
import { createChild } from '../logger.js';

const log = createChild('stream');

const router: Router = Router();

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wav': 'audio/wav',
};

const SEED_TIMEOUT_MS = 60000;
const METADATA_TIMEOUT_MS = 30000;

function contentType(name: string): string {
  const lower = name.toLowerCase();
  for (const [ext, mime] of Object.entries(MIME_BY_EXT)) {
    if (lower.endsWith(ext)) return mime;
  }
  return 'audio/mpeg';
}

function waitForMetadata(torrent: any): Promise<void> {
  if (torrent.files && torrent.files.length > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Metadata timeout')), METADATA_TIMEOUT_MS);
    torrent.on('metadata', () => {
      clearTimeout(timeout);
      resolve();
    });
    torrent.on('error', (err: Error) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

router.get('/:hash/:fileIndex', async (req, res) => {
  const { hash } = req.params;
  const fileIndex = parseInt(req.params.fileIndex, 10);
  const h = hash.toLowerCase();

  try {
    const db = getDb();
    const row = db.select().from(schema.torrents).where(eq(schema.torrents.hash, h)).get();
    if (!row) {
      return res.status(404).json({ error: 'Torrent not found' });
    }

    const client = await getClient();
    let torrent = client.torrents?.find((t: any) => t.infoHash?.toLowerCase() === h);
    if (!torrent) {
      try {
        await Promise.race([
          addTorrent(row.magnetUri),
          new Promise((_, reject) => setTimeout(() => reject(new Error('seed timeout')), SEED_TIMEOUT_MS)),
        ]);
      } catch { /* fall through */ }
      torrent = client.torrents?.find((t: any) => t.infoHash?.toLowerCase() === h);
    }

    if (!torrent) {
      return res.status(503).json({ error: 'Torrent not available' });
    }

    try {
      await waitForMetadata(torrent);
    } catch {
      return res.status(503).json({ error: 'Torrent metadata unavailable' });
    }

    const file = torrent.files?.[fileIndex];
    if (!file) {
      return res.status(404).json({ error: `File index ${fileIndex} not found` });
    }

    res.status(200);
    res.setHeader('Content-Type', contentType(file.name));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-cache');

    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m?.[1] ? parseInt(m[1], 10) : 0;
      let end = m?.[2] ? parseInt(m[2], 10) : file.length - 1;
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (!Number.isFinite(end) || end < 0 || end >= file.length) end = file.length - 1;
      if (start > end) {
        res.setHeader('Content-Range', `bytes */${file.length}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${file.length}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.flushHeaders();
      const stream = file.createReadStream({ start, end });
      stream.on('error', (err: Error) => {
        log.warn({ hash: h, err: err.message }, 'Stream error');
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(file.length));
    res.flushHeaders();
    const stream = file.createReadStream();
    stream.on('error', (err: Error) => {
      log.warn({ hash: h, err: err.message }, 'Stream error');
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
  } catch (e) {
    log.error({ hash: h, err: (e as Error).message }, 'Stream error');
    if (!res.headersSent) res.status(500).json({ error: 'Stream failed' });
  }
});

export { router as streamRouter };
```

Note: the code above is the complete `routes/stream.ts` — no other helpers. `getDb` is imported and used in the route handler.

- [ ] **Step 4: Mount in `app.ts`**

Add after the existing routers:

```ts
import { streamRouter } from './routes/stream.js';
...
app.use('/api/torrent/stream', streamRouter);
```

Place it after `app.use('/api/torrent', torrentRouter);` (express matches `/api/torrent/stream/:hash/:fileIndex` under either; mounting on `/api/torrent/stream` is explicit).

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/routes/stream.ts packages/server/src/app.ts packages/server/__tests__/stream.test.ts
git commit -m "feat(server): add HTTP range-streaming endpoint for progressive fallback"
```

---

### Task 4: Client instant P2P add via `.torrent` file + WebRTC trackers

**Files:**
- Modify: `packages/client/src/stores/playerStore.ts`
- Modify: `packages/client/__tests__/playerStoreP2P.test.ts`
- Test: `packages/client/__tests__/playerStoreTorrentFile.test.ts`

**Interfaces:**
- Consumes: `PlayTorrentData` gains `torrentFile?: string | null` (set from `PlayResponse.torrentFile`).
- Produces: `playTrack` calls `client.add(Buffer.from(torrentData.torrentFile, 'base64'), { strategy: 'sequential' }, cb)` when a torrent file is present (else magnet), and calls `torrent.addTracker('wss://tracker.openwebtorrent.com')` (+ btorrent.xyz, webtorrent.dev) after a buffer add.

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/playerStoreTorrentFile.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Track } from '@music-p2p/shared';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const { add, destroyClient } = vi.hoisted(() => {
  const add = vi.fn();
  const destroyClient = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
    static lastInstance: FakeWebTorrent | null = null;
    constructor() { FakeWebTorrent.lastInstance = this; }
    destroy() { this.destroyed = true; destroyClient(); }
    createServer() { return {}; }
    remove = vi.fn();
    add = add;
  }
  return { add, destroyClient, FakeWebTorrent };
});

vi.mock('webtorrent', () => ({ default: FakeWebTorrent }));

class FakeAudio {
  static lastInstance: FakeAudio | null = null;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  load = vi.fn();
  listeners = new Map<string, () => void>();
  addEventListener = vi.fn((event: string, cb: () => void) => this.listeners.set(event, cb));
  removeEventListener = vi.fn();
  currentTime = 0;
  duration = 0;
  volume = 1;
  src = '';
  buffered = { length: 0, end: () => 0 };
  constructor() { FakeAudio.lastInstance = this; }
  trigger(event: string) { this.listeners.get(event)?.(); }
}

Object.defineProperty(window, 'Audio', { value: FakeAudio, configurable: true });
(window as any).RTCPeerConnection = class RTCPeerConnection {};

import { usePlayerStore } from '../src/stores/playerStore';

const track: Track = { id: 't1', title: 'Song', albumId: 'a1', albumTitle: 'Album', artistName: 'Artist', position: 1, duration: '3:00' };

describe('playTrack with a cached .torrent file', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    usePlayerStore.getState().destroy();
    await usePlayerStore.getState().initClient();
  });

  afterEach(() => { usePlayerStore.getState().destroy(); });

  it('adds the torrent buffer for instant metadata instead of the magnet', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    const addTracker = vi.fn();
    const torrent = { infoHash: 'abc', files: [file], addTracker };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => { cb(torrent); return torrent; });

    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', {
      torrentHash: 'abc',
      files: [{ path: 'track.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0,
      magnetUri: 'magnet:?xt=urn:btih:abc',
      torrentFile: 'ZEluZm9EAAAAAAA=',
    }, [track]);

    expect(add).toHaveBeenCalledTimes(1);
    const source = add.mock.calls[0][0];
    expect(Buffer.isBuffer(source) || source instanceof Uint8Array).toBe(true);
    expect(Buffer.from(source as ArrayBuffer).length).toBeGreaterThan(0);
    expect(file.streamTo).toHaveBeenCalled();
    expect(addTracker).toHaveBeenCalledWith('wss://tracker.openwebtorrent.com');
    expect(addTracker).toHaveBeenCalledWith('wss://tracker.btorrent.xyz');
    expect(addTracker).toHaveBeenCalledWith('wss://tracker.webtorrent.dev');
  });

  it('falls back to the magnet when no torrent file is provided', async () => {
    const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
    add.mockImplementation((source: unknown, _opts: unknown, cb: (t: unknown) => void) => { cb({ infoHash: 'abc', files: [file] }); return {}; });

    await usePlayerStore.getState().playTrack(track, 'Artist', 'Album', {
      torrentHash: 'abc', files: [{ path: 'track.mp3', size: 1000, index: 0 }],
      selectedFileIndex: 0, magnetUri: 'magnet:?xt=urn:btih:abc',
    }, [track]);

    const source = String(add.mock.calls[0][0]);
    expect(source).toContain('urn:btih:abc');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/client test playerStoreTorrentFile`
Expected: FAIL — no torrentFile handling.

- [ ] **Step 3: Implement in `playerStore.ts`**

Add module constant and extend `PlayTorrentData`:

```ts
const WEBRTC_TRACKER_URLS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.btorrent.xyz',
  'wss://tracker.webtorrent.dev',
];
```

```ts
interface PlayTorrentData {
  torrentHash: string;
  files: { path: string; size: number; index: number }[];
  selectedFileIndex: number;
  magnetUri: string;
  torrentFile?: string | null;
}
```

Add a helper next to the other module functions:

```ts
function addWebRtcTrackers(torrent: any): void {
  if (!torrent || typeof torrent.addTracker !== 'function') return;
  for (const url of WEBRTC_TRACKER_URLS) {
    try { torrent.addTracker(url); } catch { /* ignore */ }
  }
}
```

In `playTrack`, replace the add block:

```ts
const torrent = existing ?? await new Promise<any>((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('P2P metadata timeout')), P2P_METADATA_TIMEOUT);
  try {
    const source = torrentData.torrentFile
      ? Buffer.from(torrentData.torrentFile, 'base64')
      : torrentData.magnetUri || `magnet:?xt=urn:btih:${torrentData.torrentHash}`;
    currentClient.add(source, { strategy: 'sequential' }, (t: any) => {
      clearTimeout(timeout);
      if (torrentData.torrentFile) addWebRtcTrackers(t);
      resolve(t);
    });
  } catch (err) {
    clearTimeout(timeout);
    reject(err);
  }
});
```

- [ ] **Step 4: Run client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS (new + existing playerStore tests; `PlayTorrentData` change is additive).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/stores/playerStore.ts packages/client/__tests__/playerStoreTorrentFile.test.ts
git commit -m "feat(client): instant P2P metadata via cached .torrent file + WebRTC trackers"
```

---

### Task 5: Client HTTP-range fallback (replaces whole-file WebSocket stream)

**Files:**
- Modify: `packages/client/src/stores/playerStore.ts`
- Modify: `packages/client/__tests__/playerStoreP2P.test.ts`

**Interfaces:**
- Consumes: `GET /api/torrent/stream/:hash/:fileIndex` from Task 3.
- Produces: `streamViaServer(torrentData)` becomes synchronous — sets `audioElement.src` to the HTTP stream URL and arms a `STREAM_BOOTSTRAP_TIMEOUT` safety timer. The module-level `currentBlobUrl` and the WebSocket code are removed. The `canplay` handler clears the timer.

- [ ] **Step 1: Update the failing tests**

Rewrite the WS-dependent tests in `packages/client/__tests__/playerStoreP2P.test.ts`:

1. Remove the `FakeWebSocket` class and `Object.defineProperty(globalThis, 'WebSocket', ...)`.
2. Replace `'falls back to the server stream when P2P metadata times out'`:

```ts
it('falls back to the HTTP stream when P2P metadata times out', async () => {
  add.mockImplementation(() => { /* never resolves metadata */ });
  const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);

  await vi.advanceTimersByTimeAsync(20000);
  expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
  FakeAudio.lastInstance?.trigger('canplay');
  await playPromise;
  expect(usePlayerStore.getState().loading).toBe(false);
});
```

3. Replace `'keeps the torrent alive and shows swarm stats when the server stream takes over after a metadata timeout'`:

```ts
it('keeps the torrent alive and shows swarm stats when the server stream takes over after a metadata timeout', async () => {
  const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
  const torrent = { infoHash: 'abc', ready: true, name: 'Album', files: [file], numPeers: 1, downloadSpeed: 1024, uploadSpeed: 0, pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [seederWire()] };
  add.mockImplementation(() => { FakeWebTorrent.lastInstance?.torrents.push(torrent); });

  const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
  await vi.advanceTimersByTimeAsync(20000);

  expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
  expect(FakeWebTorrent.lastInstance?.torrents).toContain(torrent);
  expect(usePlayerStore.getState().torrentStats).toEqual({ numPeers: 1, numSeeders: 1, downloadSpeed: 1024, uploadSpeed: 0 });

  FakeAudio.lastInstance?.trigger('canplay');
  await playPromise;
  expect(usePlayerStore.getState().loading).toBe(false);
  expect(usePlayerStore.getState().torrentStats).not.toBeNull();
});
```

4. Replace `'falls back to the server stream when the P2P audio element errors but keeps the torrent + swarm stats alive'`:

```ts
it('falls back to the HTTP stream when the P2P audio element errors but keeps the torrent + swarm stats alive', async () => {
  const file = { name: 'track.mp3', length: 1000, index: 0, select: vi.fn(), streamTo: vi.fn() };
  const torrent = { infoHash: 'abc', name: 'Album', files: [file], numPeers: 0, downloadSpeed: 0, uploadSpeed: 0, pieces: [{}, {}, {}, {}], bitfield: { buffer: { length: 1 } }, wires: [] };
  add.mockImplementation(() => { FakeWebTorrent.lastInstance?.torrents.push(torrent); cb(); return torrent; });
  const { toast } = await import('sonner');

  const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
  await vi.advanceTimersByTimeAsync(0);

  FakeAudio.lastInstance?.trigger('error');
  await vi.advanceTimersByTimeAsync(0);
  expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');

  FakeAudio.lastInstance?.trigger('canplay');
  await playPromise;
  expect(toast.error).not.toHaveBeenCalled();
  expect(usePlayerStore.getState().loading).toBe(false);
  expect(remove).not.toHaveBeenCalled();
});
```

5. Delete these three tests (WS watchdog semantics no longer exist client-side): `'keeps the server stream alive while data keeps arriving (no fixed 120s cap)'`, `'times out the server stream when it goes silent for the idle window'`, `'waits through the server metadata bootstrap instead of timing out early'`.

6. Add a bootstrap-safety test:

```ts
it('errors after the bootstrap window if the HTTP fallback delivers no data', async () => {
  add.mockImplementation(() => { /* metadata never resolves -> fallback */ });
  const { toast } = await import('sonner');
  const playPromise = usePlayerStore.getState().playTrack(track, 'Artist', 'Album', torrentData, [track]);
  await vi.advanceTimersByTimeAsync(20000);
  expect(FakeAudio.lastInstance?.src).toContain('/api/torrent/stream/abc/0');
  await vi.advanceTimersByTimeAsync(90000);
  expect(toast.error).toHaveBeenCalled();
  await playPromise;
  expect(usePlayerStore.getState().loading).toBe(false);
});
```

Note: in test 4 the `add` mock must invoke `cb` — give it `(_source: unknown, _opts: unknown, cb: (t: unknown) => void) => { FakeWebTorrent.lastInstance?.torrents.push(torrent); cb(torrent); return torrent; }`.

- [ ] **Step 2: Run to verify the new tests fail**

Run: `pnpm --filter @music-p2p/client test playerStoreP2P`
Expected: FAIL — playerStore still opens a WebSocket; `src` is not set.

- [ ] **Step 3: Implement in `playerStore.ts`**

Remove `currentBlobUrl` module variable. Remove the `streamViaServer` WebSocket implementation; replace with:

```ts
let streamTimeout: ReturnType<typeof setTimeout> | null = null;

const streamViaServer = (torrentData: PlayTorrentData) => {
  if (!audioElement) return;
  const url = `/api/torrent/stream/${torrentData.torrentHash}/${torrentData.selectedFileIndex}`;
  audioElement.src = url;
  if (streamTimeout) clearTimeout(streamTimeout);
  streamTimeout = setTimeout(() => {
    if (get().loading && !get().isPlaying) {
      showError('Playback failed. No peers available — try again later or check network.', { duration: 8000 });
      set({ loading: false });
    }
  }, STREAM_BOOTSTRAP_TIMEOUT);
};
```

Update `clearStatsCollection` and the `canplay` handler to clear `streamTimeout`:

```ts
const clearStatsCollection = () => {
  if (statsInterval) { clearInterval(statsInterval); statsInterval = null; }
  if (p2pFallbackTimer) { clearTimeout(p2pFallbackTimer); p2pFallbackTimer = null; }
  if (streamTimeout) { clearTimeout(streamTimeout); streamTimeout = null; }
};
```

In `setupAudioEvents` canplay handler add: `if (streamTimeout) { clearTimeout(streamTimeout); streamTimeout = null; }`.

Update call sites in `playTrack`:
- `if (!RTCPeerConnection...) { streamViaServer(torrentData); return; }` (drop the `await`).
- `startP2P(torrent, torrentData.selectedFileIndex, () => streamViaServer(torrentData));` (unchanged shape).
- catch path: `attachStatsWhenReady(...); streamViaServer(torrentData);` (drop the `await`).

Remove blob-URL handling in `playTrack`, `stop`, and `destroy` (the `currentBlobUrl` revoke blocks).

- [ ] **Step 4: Run all client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/stores/playerStore.ts packages/client/__tests__/playerStoreP2P.test.ts
git commit -m "feat(client): progressive HTTP-range fallback replaces whole-file WebSocket stream"
```

---

### Task 6: Warm the client torrent on album-page mount

**Files:**
- Modify: `packages/server/src/routes/torrent.ts` (`/preload`)
- Modify: `packages/client/src/api/index.ts`
- Modify: `packages/client/src/stores/playerStore.ts`
- Modify: `packages/client/src/components/album/AlbumPage.tsx`
- Test: `packages/client/__tests__/playerStoreWarmup.test.ts`

**Interfaces:**
- Consumes: `PlayResponse` (client plays it); `PreloadResult` shape below.
- Produces:
  - `/preload` response: `{ status: string; torrentHash: string; magnetUri: string | null; torrentFile: string | null }`.
  - `playerStore.warmupTorrent(data: { torrentHash: string; magnetUri?: string | null; torrentFile?: string | null }): void` — adds the torrent to the client (buffer or magnet), adds WebRTC trackers, deselects the whole torrent, and preloads the first 5% of each audio file so first-click playback is instant without downloading the album.

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/playerStoreWarmup.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { add } = vi.hoisted(() => {
  const add = vi.fn();
  class FakeWebTorrent {
    destroyed = false;
    torrents: any[] = [];
    static lastInstance: FakeWebTorrent | null = null;
    constructor() { FakeWebTorrent.lastInstance = this; }
    destroy() { this.destroyed = true; }
    createServer() { return {}; }
    remove = vi.fn();
    add = add;
  }
  return { add, FakeWebTorrent };
});

vi.mock('webtorrent', () => ({ default: FakeWebTorrent }));

import { usePlayerStore } from '../src/stores/playerStore';

describe('warmupTorrent', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    usePlayerStore.getState().destroy();
    await usePlayerStore.getState().initClient();
  });

  afterEach(() => { usePlayerStore.getState().destroy(); });

  it('adds the torrent and preloads the first 5% of each audio file', async () => {
    const select = vi.fn();
    const deselect = vi.fn();
    const addTracker = vi.fn();
    const files = [
      { name: '01 Song.mp3', length: 1000, offset: 0, index: 0, _startPiece: 0, _endPiece: 4 },
      { name: '02 Song.mp3', length: 1000, offset: 1000, index: 1, _startPiece: 1, _endPiece: 5 },
      { name: 'cover.jpg', length: 500, offset: 2000, index: 2, _startPiece: 2, _endPiece: 5 },
    ];
    const torrent = { infoHash: 'abc', pieceLength: 256, pieces: Array(6), files, select, deselect, addTracker };
    add.mockImplementation((_source: unknown, _opts: unknown, cb: (t: unknown) => void) => { cb(torrent); return torrent; });

    usePlayerStore.getState().warmupTorrent({
      torrentHash: 'abc',
      magnetUri: 'magnet:?xt=urn:btih:abc',
      torrentFile: null,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
    expect(deselect).toHaveBeenCalledWith(0, 5);
    expect(select).toHaveBeenCalledWith(0, 0, 1); // first 5% of file 0 -> piece 0
    expect(select).toHaveBeenCalledWith(1, 4, 1); // first 5% of file 1 -> pieces 1..4
  });

  it('does not add a torrent that is already in the client', async () => {
    usePlayerStore.getState().warmupTorrent({ torrentHash: 'abc', magnetUri: 'magnet:?xt=urn:btih:abc', torrentFile: null });
    usePlayerStore.getState().warmupTorrent({ torrentHash: 'abc', magnetUri: 'magnet:?xt=urn:btih:abc', torrentFile: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
  });
});
```

Note: the second test's `client.torrents` must contain the torrent after the first add — the FakeWebTorrent does not auto-register added torrents. Push it in the first test's `add` mock: `FakeWebTorrent.lastInstance?.torrents.push(torrent)` and reference `FakeWebTorrent` via the hoisted return.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/client test playerStoreWarmup`
Expected: FAIL — `warmupTorrent` does not exist on the store.

- [ ] **Step 3: Implement `warmupTorrent` in `playerStore.ts`**

Add to the store's returned actions:

```ts
warmupTorrent: (data: { torrentHash: string; magnetUri?: string | null; torrentFile?: string | null }) => {
  const client = get().client;
  if (!client) return;
  const hash = data.torrentHash.toLowerCase();
  if (client.torrents?.some((t: any) => t.infoHash?.toLowerCase() === hash)) return;
  const source = data.torrentFile
    ? base64ToBytes(data.torrentFile)
    : data.magnetUri || `magnet:?xt=urn:btih:${hash}`;
  try {
    client.add(source, { strategy: 'sequential' }, (t: any) => {
      if (data.torrentFile) addWebRtcTrackers(t);
      try {
        const pieceLength = t.pieceLength;
        if (pieceLength) {
          t.deselect(0, t.pieces.length - 1);
          for (const f of t.files) {
            if (/\.(mp3|flac)$/i.test(f.name || '')) {
              const endByte = f.offset + f.length * 0.05;
              const endPiece = Math.min(f._endPiece, Math.floor(endByte / pieceLength));
              t.select(f._startPiece, endPiece, 1);
            }
          }
        }
      } catch { /* ignore */ }
    });
  } catch { /* ignore */ }
},
```

Add `warmupTorrent` to the `PlayerState` interface:

```ts
warmupTorrent: (data: { torrentHash: string; magnetUri?: string | null; torrentFile?: string | null }) => void;
```

Note: the client has no `@types/node`, so decode the torrent file with the Task 4 util instead of `Buffer` — add `import { base64ToBytes } from '@/utils/base64';` at the top of `playerStore.ts` (it already exists from Task 4).

- [ ] **Step 4: Extend `/preload` to return the magnet + torrent file**

In `packages/server/src/routes/torrent.ts`, update the `/preload` responses to include `magnetUri` and `torrentFile`. Add a helper that reads the row (add `eq` and `getDb`/`schema` imports if not already present — after Task 2, `/preload` itself does not use them, so `preloadRow` introduces them):

```ts
function preloadRow(hash: string): { magnetUri: string | null; torrentFile: string | null } {
  const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
  return { magnetUri: row?.magnetUri ?? null, torrentFile: row?.torrentFile ?? null };
}
```

Update each `res.json` in `/preload`:
- `res.json({ status: 'cached', torrentHash: cachedTorrent.torrentHash, ...preloadRow(cachedTorrent.torrentHash) });`
- `res.json({ status: 'preload-started', torrentHash: hash, ...preloadRow(hash) });`
- `res.json({ status: 'preload-background', torrentHash: hash, ...preloadRow(hash) });`
- `res.json({ status: 'no-client', torrentHash: hash, ...preloadRow(hash) });`

Re-add imports that Task 2 removed: `saveTorrentLink`, `getTrackTorrentLink` are NOT needed by /preload — ignore. `preloadRow` needs `getDb`, `schema`, `eq`; add them if the file lacks them.

- [ ] **Step 5: Type the client API**

In `packages/client/src/api/index.ts`:

```ts
export interface PreloadResult {
  status: string;
  torrentHash: string;
  magnetUri?: string | null;
  torrentFile?: string | null;
}

export async function preloadAlbum(
  artist: string, albumTitle: string, trackTitle?: string, trackPosition?: number
): Promise<PreloadResult | null> {
  try {
    const response = await api.post('/torrent/preload', {
      artist, albumTitle, trackTitle, trackPosition,
    }, { timeout: 35000 });
    return response.data as PreloadResult;
  } catch {
    return null;
  }
}
```

- [ ] **Step 6: Warm up in `AlbumPage.tsx`**

Add `warmupTorrent` to the store destructure at the top of `AlbumPage`:

```ts
const warmupTorrent = usePlayerStore((s) => s.warmupTorrent);
```

In the mount effect, after `preloadAlbum(...)`:

```ts
preloadAlbum(data.artist, data.title)
  .then((pre) => { if (pre && pre.torrentHash && !controller.signal.aborted) warmupTorrent(pre); })
  .catch(() => {});
```

In `handlePlay`, warm the clicked track before/alongside the play lookup:

```ts
const pre = await preloadAlbum(artistName, album.title, track.title, track.position).catch(() => null);
if (pre && pre.torrentHash) warmupTorrent(pre);
```

- [ ] **Step 7: Run client + server tests**

Run: `pnpm --filter @music-p2p/client test` and `pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/routes/torrent.ts packages/client/src/api/index.ts packages/client/src/stores/playerStore.ts packages/client/src/components/album/AlbumPage.tsx packages/client/__tests__/playerStoreWarmup.test.ts
git commit -m "feat: warm client torrent on album page for instant click-to-play"
```

---

### Task 7: DB upserts + seeder refresh

**Files:**
- Modify: `packages/server/src/services/metadata.ts`
- Modify: `packages/server/src/services/prowlarr.ts`
- Modify: `packages/server/src/db/index.ts`
- Test: `packages/server/__tests__/upserts.test.ts`

**Interfaces:**
- Consumes: existing drizzle `schema`.
- Produces: unique indexes `uq_track_torrent_map_track_id` and `uq_album_torrent_map_lookup`; `saveTorrentLink` upserts instead of inserting duplicates; `doSearch` refreshes seeders/leechers on re-search.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/upserts.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { saveTorrentLink } from '../src/services/metadata.js';
import { eq } from 'drizzle-orm';

describe('saveTorrentLink upserts', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
    const db = getDb();
    db.insert(schema.torrents).values({
      hash: 'a'.repeat(40), name: 'X', size: 1, seeders: 1, leechers: 0,
      magnetUri: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), metadataSource: 'prowlarr',
    }).run();
  });

  afterEach(() => { closeDb(); });

  it('keeps a single row per track in track_torrent_map', async () => {
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'magnet:?xt=urn:btih:' + 'a'.repeat(40), 'cache', 'al1', 't1', 0);
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'magnet:?xt=urn:btih:' + 'a'.repeat(40), 'cache', 'al1', 't1', 2);
    const rows = getDb().select().from(schema.trackTorrentMap).all();
    expect(rows.length).toBe(1);
    expect(rows[0].fileIndex).toBe(2);
  });

  it('keeps a single row per album+artist+track in album_torrent_map', async () => {
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'm1', 'cache', 'al1', 't1', 1);
    await saveTorrentLink('Album', 'Artist', 'Song', 'a'.repeat(40), 'm2', 'cache', 'al1', 't1', 1);
    const rows = getDb().select().from(schema.albumTorrentMap).where(eq(schema.albumTorrentMap.albumTitle, 'Album')).all();
    expect(rows.length).toBe(1);
    expect(rows[0].magnetUri).toBe('m2');
  });
});
```

The prowlarr refresh is exercised in a separate file below. Add a focused unit test for `doSearch` via mocking `axios`:

Create `packages/server/__tests__/prowlarr-refresh.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';

const axios = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(() => ({ get: vi.fn(), defaults: {} })),
}));

vi.mock('axios', () => ({ default: axios }));

describe('prowlarr seeder refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeDb();
    dbPathReset();
    initDb();
  });

  afterEach(() => { closeDb(); });

  it('updates seeders/leechers for an existing hash', async () => {
    const hash = 'a'.repeat(40);
    getDb().insert(schema.torrents).values({
      hash, name: 'Old', size: 10, seeders: 500, leechers: 1,
      magnetUri: `magnet:?xt=urn:btih:${hash}`, metadataSource: 'prowlarr',
    }).run();

    (axios.get as any).mockResolvedValue({ data: [
      { title: 'Artist - Album [MP3 320]', size: 20, seeders: 3, leechers: 2, infoHash: hash, magnetUrl: null, downloadUrl: null, indexer: 'x', categories: [{ id: 3000, name: 'Audio' }], files: 1, guid: 'g1' },
    ] });

    const { searchTorrents } = await import('../src/services/prowlarr.js');
    await searchTorrents('Artist Album', { limit: 10, minSeeders: 1 });

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.seeders).toBe(3);
    expect(row!.leechers).toBe(2);
    expect(row!.name).toBe('Artist - Album [MP3 320]');
  });
});
```

Note: `prowlarr.ts` builds its own axios client at module load via `axios.create(...)`; the hoisted `create` must return an object with a working `get` for the module to function, and `searchTorrents` uses the module's `api` (from `axios.create`). Make the hoisted `create` return `{ get: axios.get, defaults: {} }` so `searchTorrents` calls the mocked `axios.get`. Import `eq` in the test file.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @music-p2p/server test upserts` and `pnpm --filter @music-p2p/server test prowlarr-refresh`
Expected: FAIL — duplicates are inserted (no upsert), seeders not refreshed.

- [ ] **Step 3: Add unique indexes + dedupe migration in `db/index.ts`**

Append to `initDb()` after the existing index block:

```ts
// Dedupe historical rows, then enforce uniqueness so map tables don't grow
// unbounded on every play.
database.exec(`
  DELETE FROM track_torrent_map WHERE id NOT IN (
    SELECT MAX(id) FROM track_torrent_map GROUP BY track_id
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_track_torrent_map_track_id ON track_torrent_map(track_id);
`);
database.exec(`
  DELETE FROM album_torrent_map WHERE id NOT IN (
    SELECT MAX(id) FROM album_torrent_map
    GROUP BY album_title, artist_name, COALESCE(track_title, '')
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_album_torrent_map_lookup ON album_torrent_map(album_title, artist_name, track_title);
`);
```

Note: SQLite unique indexes treat NULLs as distinct, so NULL-`track_title` rows (discography shortcut) still allow duplicates — acceptable and preserves the preload album-only lookup.

- [ ] **Step 4: Upsert in `saveTorrentLink` (`metadata.ts`)**

Replace the two inserts:

```ts
if (trackId && fileIndex !== undefined) {
  try {
    db.insert(schema.trackTorrentMap).values({
      trackId, torrentHash, fileIndex, magnetUri, metadataSource: source,
    }).onConflictDoUpdate({
      target: schema.trackTorrentMap.trackId,
      set: { torrentHash, fileIndex, magnetUri, metadataSource: source },
    }).run();
  } catch (e) {
    log.warn({ err: (e as Error).message }, 'Failed to save track_torrent_map');
  }
}

try {
  db.insert(schema.albumTorrentMap).values({
    albumTitle, artistName, trackTitle, albumId: albumId || null, trackId: trackId || null,
    torrentHash, magnetUri, metadataSource: source, trackFileIndex: fileIndex || null,
  }).onConflictDoUpdate({
    target: [schema.albumTorrentMap.albumTitle, schema.albumTorrentMap.artistName, schema.albumTorrentMap.trackTitle],
    set: { torrentHash, magnetUri, metadataSource: source, trackFileIndex: fileIndex || null },
  }).run();
} catch (e) {
  log.warn({ err: (e as Error).message }, 'Failed to save album_torrent_map');
}
```

- [ ] **Step 5: Refresh seeders in `doSearch` (`prowlarr.ts`)**

Replace both `if (!existing) { db.insert(...) }` blocks in `doSearch` with upserts. For the standard block:

```ts
const existing = db.select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
if (existing) {
  db.update(schema.torrents).set({
    name: release.title,
    size: release.size,
    seeders: release.seeders ?? 0,
    leechers: release.leechers ?? 0,
  }).where(eq(schema.torrents.hash, hash)).run();
} else {
  db.insert(schema.torrents).values({
    hash, name: release.title, size: release.size,
    seeders: release.seeders ?? 0, leechers: release.leechers ?? 0,
    scope: detectScope(release.title),
    filesList: JSON.stringify(filesData),
    magnetUri,
    artistName: extractArtist(release.title) || null,
  }).run();
}
```

For the `idx === 0` no-infoHash block (after `downloadAndCacheTorrentFile`), keep the insert but also refresh if it exists (same pattern; it already checks `existing` and updates `torrentFile`). Extend that existing branch to also refresh seeders:

```ts
if (existing) {
  db.update(schema.torrents).set({
    seeders: release.seeders ?? 0,
    leechers: release.leechers ?? 0,
    torrentFile: torrentData.buffer ? torrentData.buffer.toString('base64') : existing.torrentFile,
  }).where(eq(schema.torrents.hash, hash)).run();
} else {
  ...existing insert...
}
```

- [ ] **Step 6: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/db/index.ts packages/server/src/services/metadata.ts packages/server/src/services/prowlarr.ts packages/server/__tests__/upserts.test.ts packages/server/__tests__/prowlarr-refresh.test.ts
git commit -m "fix(server): upsert torrent maps and refresh seeder counts"
```

---

### Task 8: Filter cached-torrent scoring

**Files:**
- Modify: `packages/server/src/services/torrent.ts`
- Test: `packages/server/__tests__/torrent-selection.test.ts`

**Interfaces:**
- Consumes: `getBestCachedTorrent` current signature.
- Produces: `getBestCachedTorrent(artist, albumTitle)` now narrows candidates with a SQL `WHERE` (artist name match, or album/artist substring in torrent name) before scoring, so it no longer scans the whole table and no longer misses the right album when unrelated torrents crowd the top-100-by-seeders window.

- [ ] **Step 1: Write the failing test**

Append to `packages/server/__tests__/torrent-selection.test.ts`:

```ts
it('finds the matching album even when 150 unrelated high-seeder torrents exist', async () => {
  const db = getDb();
  for (let i = 0; i < 150; i++) {
    db.insert(schema.torrents).values({
      hash: String(i).padStart(40, 'x'),
      name: `Unrelated Artist - Album ${i} [MP3 320]`,
      size: 1000, seeders: 500 - i, leechers: 0,
      filesList: JSON.stringify([{ path: `Album ${i}.mp3`, size: 1000, index: 0 }]),
      magnetUri: `magnet:?xt=urn:btih:${String(i).padStart(40, 'x')}`,
      metadataSource: 'prowlarr',
    }).run();
  }
  insertTorrent('b'.repeat(40), 'Metallica - Master of Puppets (1986) [MP3 320]', 17);

  const result = await prepareTorrent({
    trackId: 'track-1', albumId: 'album-1',
    trackTitle: 'Master of Puppets', artist: 'Metallica', albumTitle: 'Master of Puppets',
  });

  expect(result).not.toBeNull();
  expect(result!.torrentHash).toBe('b'.repeat(40));
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/server test torrent-selection`
Expected: FAIL — the matching torrent is outside the top-100-by-seeders window.

- [ ] **Step 3: Narrow candidates in `getBestCachedTorrent`**

```ts
import { desc, or, eq, sql } from 'drizzle-orm';

async function getBestCachedTorrent(
  artist: string,
  albumTitle: string
): Promise<TorrentResult | null> {
  const db = getDb();
  const torrents = db
    .select()
    .from(schema.torrents)
    .where(or(
      eq(schema.torrents.artistName, artist),
      sql`lower(${schema.torrents.name}) LIKE ${'%' + albumTitle.toLowerCase() + '%'}`,
      sql`lower(${schema.torrents.name}) LIKE ${'%' + artist.toLowerCase() + '%'}`,
    ))
    .orderBy(desc(schema.torrents.seeders))
    .limit(100)
    .all();
  // ...scoring loop unchanged...
}
```

- [ ] **Step 4: Run all server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS (existing self-titled/titled tests still pass — their names contain the album/artist substrings).

- [ ] **Step 5: Commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/services/torrent.ts packages/server/__tests__/torrent-selection.test.ts
git commit -m "perf(server): filter cached-torrent candidates by artist/album before scoring"
```

---

### Task 9: SSRF guard for Prowlarr download URLs

**Files:**
- Create: `packages/server/src/services/ssrf.ts`
- Modify: `packages/server/src/services/prowlarr.ts`
- Test: `packages/server/__tests__/ssrf.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `assertSafeHttpUrl(url: string): Promise<void>` — throws for non-http(s) schemes, localhost, and IPs/hostnames that resolve to private/loopback/link-local/reserved ranges. `downloadAndCacheTorrentFile` calls it at the top and after every redirect.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/ssrf.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import dns from 'dns/promises';

vi.mock('dns/promises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('dns/promises')>();
  return { ...mod, lookup: vi.fn() };
});

const { assertSafeHttpUrl } = await import('../src/services/ssrf.js');
const lookup = dns.lookup as unknown as ReturnType<typeof vi.fn>;

describe('assertSafeHttpUrl', () => {
  afterEach(() => { vi.clearAllMocks(); });

  it('rejects non-http schemes', async () => {
    await expect(assertSafeHttpUrl('ftp://example.com/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('file:///etc/passwd')).rejects.toThrow();
  });

  it('rejects localhost and loopback', async () => {
    await expect(assertSafeHttpUrl('http://localhost/foo')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://127.0.0.1/foo')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://::1/foo')).rejects.toThrow();
  });

  it('rejects private and link-local ranges', async () => {
    await expect(assertSafeHttpUrl('http://10.0.0.1/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://172.16.0.1/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://192.168.1.1/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://169.254.169.254/x')).rejects.toThrow();
  });

  it('rejects hostnames that resolve to a private address', async () => {
    lookup.mockResolvedValue([{ address: '10.1.2.3', family: 4 }]);
    await expect(assertSafeHttpUrl('http://evil.example.com/x')).rejects.toThrow();
  });

  it('allows public hosts', async () => {
    lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(assertSafeHttpUrl('http://public.example.com/x')).resolves.toBeUndefined();
    await expect(assertSafeHttpUrl('http://93.184.216.34/x')).resolves.toBeUndefined();
  });
});
```

Note: this test mocks `dns/promises` at module scope, which would also break other tests if imported in the same worker. Server vitest runs files serially in the same process? AGENTS.md says `fileParallelism: false` — files run in sequence, so a global mock is restored after each file (vitest isolates module mocks per file via its own module registry). To be safe, name the mock `vi.mock('dns/promises', ...)` — vitest resets module mocks between files.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/server test ssrf`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Create `services/ssrf.ts`**

```ts
import dns from 'dns/promises';
import net from 'net';

function isPrivateIp(ip: string): boolean {
  let a = ip;
  const v4mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4mapped) a = v4mapped[1];

  if (net.isIPv4(a)) {
    const p = a.split('.').map(Number);
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] >= 224) return true;
    return false;
  }

  const lower = a.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(lower)) return true;
  if (lower.startsWith('ff')) return true;
  return false;
}

export async function assertSafeHttpUrl(url: string): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Only http(s) URLs are allowed');
  }
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('Localhost is not allowed');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private/loopback addresses are not allowed');
    return;
  }
  const addresses = await dns.lookup(host, { all: true });
  for (const a of addresses) {
    if (isPrivateIp(a.address)) throw new Error('Host resolves to a private address');
  }
}
```

- [ ] **Step 4: Call it in `downloadAndCacheTorrentFile` (`prowlarr.ts`)**

At the top of the redirect loop:

```ts
let current = downloadUrl;
let seen = 0;
try {
  while (seen++ < 5) {
    try {
      await assertSafeHttpUrl(current);
    } catch (e) {
      log.warn({ url: current, err: (e as Error).message }, 'Blocked unsafe download URL');
      return null;
    }
    ...
  }
}
```

Add the import: `import { assertSafeHttpUrl } from './ssrf.js';`

- [ ] **Step 5: Run server tests**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS (prowlarr-download tests still pass — they use http(s) test hosts).

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/services/ssrf.ts packages/server/src/services/prowlarr.ts packages/server/__tests__/ssrf.test.ts
git commit -m "security(server): block SSRF via private-address checks on Prowlarr download URLs"
```

---

### Task 10: CORS allowlist

**Files:**
- Create: `packages/server/src/config.ts`
- Modify: `packages/server/src/app.ts`
- Test: `packages/server/__tests__/config.test.ts`

**Interfaces:**
- Consumes: `process.env.CORS_ORIGINS`.
- Produces: `getCorsOrigins(env?: NodeJS.ProcessEnv): string[]`; `app.ts` uses `cors({ origin: getCorsOrigins() })`.

- [ ] **Step 1: Write the failing test**

Create `packages/server/__tests__/config.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { getCorsOrigins } from '../src/config.js';

describe('getCorsOrigins', () => {
  it('defaults to localhost:3000', () => {
    expect(getCorsOrigins({} as NodeJS.ProcessEnv)).toEqual(['http://localhost:3000']);
  });

  it('parses a comma-separated allowlist', () => {
    expect(getCorsOrigins({ CORS_ORIGINS: 'http://localhost:3000, https://music.example.com' } as NodeJS.ProcessEnv))
      .toEqual(['http://localhost:3000', 'https://music.example.com']);
  });

  it('drops empty entries', () => {
    expect(getCorsOrigins({ CORS_ORIGINS: 'http://localhost:3000,,' } as NodeJS.ProcessEnv))
      .toEqual(['http://localhost:3000']);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @music-p2p/server test config`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Create `config.ts`**

```ts
export function getCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
```

- [ ] **Step 4: Apply in `app.ts`**

```ts
import cors from 'cors';
import { getCorsOrigins } from './config.js';
...
app.use(cors({ origin: getCorsOrigins() }));
```

- [ ] **Step 5: Run server tests + verify dev proxy still works**

Run: `pnpm --filter @music-p2p/server test`
Expected: PASS. Manual check (optional): `pnpm dev` and confirm the client (served on `localhost:3000`) still plays — same-origin requests are not subject to CORS, so this only tightens cross-origin access.

- [ ] **Step 6: Commit**

```bash
touch packages/server/src/app.ts
git add packages/server/src/config.ts packages/server/src/app.ts packages/server/__tests__/config.test.ts
git commit -m "security(server): restrict CORS to an allowlist from CORS_ORIGINS"
```

---

### Task 11: Full build + test + docs

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Run the full build**

Run: `pnpm build`
Expected: shared → client + server all compile.

- [ ] **Step 2: Run the full test suite**

Run: `pnpm test`
Expected: all PASS across client, server, metadata-service.

- [ ] **Step 3: Update `AGENTS.md`**

Add/modify the relevant bullets:

- Client quirks: note that playback now uses a cached `.torrent` file (base64) from `PlayResponse.torrentFile` for instant P2P metadata, adding wss trackers via `torrent.addTracker`; the server-stream fallback is an HTTP range endpoint (`/api/torrent/stream/:hash/:fileIndex`), not a WebSocket whole-file stream; the player warms the client torrent on album-page mount (`warmupTorrent`).
- Server quirks: `/play` resolution lives in `services/playback.ts` (`resolvePlayResponse`) and returns without awaiting server seeding when a `real_file_list` is cached; `torrent_file` base64 is returned to the client; Prowlarr download URLs are SSRF-guarded (`services/ssrf.ts`); CORS allowlist from `CORS_ORIGINS`; `track_torrent_map` and `album_torrent_map` are upserted (unique indexes) and seeder counts refresh on re-search.

- [ ] **Step 4: Commit**

```bash
git add AGENTS.md
git commit -m "docs: note playback speed and hardening changes in AGENTS.md"
```

---

## Self-Review

**Spec coverage:** All six requested areas map to tasks — A (Task 4), C (Tasks 3+5), B (Task 2), E/warm-up (Task 6), server cleanups (Tasks 7+8), security (Tasks 9+10). Docs (Task 11).

**Placeholder scan:** Every code step carries concrete code. The one soft spot is Task 7's Test 1 stub (`prowlarr-refresh.test.ts` fully replaces it) and Task 2's note about `vi.hoisted` fallback — both are explicit.

**Type consistency:** `torrentFile` is `string | null | undefined` on `PlayResponse` / `PlayTorrentData` / `PreloadResult` throughout. `streamViaServer(torrentData)` is `void` in Tasks 4–6 (the `await` call sites were dropped in Task 5, which precedes warm-up usage in Task 6). `warmupTorrent` signature matches between Task 6's interface, implementation, and AlbumPage usage. `resolvePlayResponse` returns `PlayResponse | null` and the route 404s on null in Task 2.
