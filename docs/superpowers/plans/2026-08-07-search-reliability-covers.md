# Search Reliability, Band Covers & Search-Page UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix search ranking so exact/relevant matches surface (`battery metallica`, `pink floyd`, `sting`), cache `.torrent` files aggressively for fast reliable playback, give bands a real cover image, and render search-page albums as horizontal cards.

**Architecture:** (1) Add `pg_trgm word_similarity` relevance ordering to the metadata-service primary + fallback search SQL. (2) Persist Prowlarr `downloadUrl` and backfill `torrent_file` in the background from `/preload` and `/play`. (3) Pick the first *studio* album with cover art as the artist image. (4) Reuse the song-card horizontal-scroll markup for albums on the search page.

**Tech Stack:** PostgreSQL 16 (`pg_trgm` already installed with GIN trigram indexes) — metadata-service; Express 5 + drizzle + better-sqlite3 — server; React 19 + Tailwind 4 — client; vitest.

## Global Constraints

- No new dependencies.
- `@music-p2p/shared` must build before client/server (`pnpm build`).
- Server tests run with `fileParallelism: false` (shared temp SQLite). After running the server suite, touch `packages/server/src/app.ts` to force a tsx watch restart (stale DB handle).
- Metadata-service tests mock `getPool`; SQL is asserted as strings + params, never executed.
- Preserve the existing `nameAnchor`/`andTerm` fallback WHERE shapes (index-friendly BitmapOr + trigram) — only the ORDER BY and params change.
- `word_similarity(a, b)` is asymmetric: pass `(query, name)`.
- No code comments unless the surrounding block already documents intent.

---

### Task 1: Relevance-ordered search (metadata-service)

**Files:**
- Modify: `packages/metadata-service/src/search.ts`
- Test: `packages/metadata-service/__tests__/search.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: unchanged `searchMusic(query, options): Promise<SearchResult>` signature; only the emitted SQL changes.

- [ ] **Step 1: Write the failing tests**

Append to `packages/metadata-service/__tests__/search.test.ts` inside the `describe('searchMusic (pool mocked)')` block:

```ts
it('ranks exact matches before prefix and substring in the primary artist search', async () => {
  const sqls: string[] = [];
  const pool = {
    query: vi.fn(async (sql: string) => {
      sqls.push(String(sql));
      if (sql.includes('FROM musicbrainz.artist')) return { rows: [artistRow] };
      if (sql.includes('FROM musicbrainz.release_group')) return { rows: [albumRow] };
      if (sql.includes('FROM musicbrainz.recording')) return { rows: [trackRow] };
      return { rows: [] };
    }),
  };
  mockPool(pool);

  await searchMusic('pink floyd');

  const artistSql = sqls.find((s) => s.includes('FROM musicbrainz.artist'));
  expect(artistSql).toContain('(lower(name) = lower($2)) DESC');
  expect(artistSql).toContain("(lower(name) LIKE lower($2) || '%') DESC");
  expect(artistSql).toContain('word_similarity($2, name) DESC');
  // limit moved to $3, query bound as $2
  expect(pool.query).toHaveBeenCalledWith(
    expect.stringContaining('FROM musicbrainz.artist'),
    expect.arrayContaining(['%pink floyd%', 'pink floyd', 5])
  );
});

it('ranks multi-term fallback tracks by word similarity across title and artist', async () => {
  const sqls: string[] = [];
  const pool = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('ac.name ILIKE')) {
        sqls.push(String(sql));
        return { rows: [trackRow] };
      }
      if (sql.includes('FROM musicbrainz.artist')) return { rows: [] };
      if (sql.includes('FROM musicbrainz.release_group')) return { rows: [] };
      if (sql.includes('FROM musicbrainz.recording')) return { rows: [] };
      return { rows: [] };
    }),
  };
  mockPool(pool);

  const result = await searchMusic('battery metallica');
  expect(result.tracks).toHaveLength(1);

  const fallbackSql = sqls[0];
  expect(fallbackSql).toContain('word_similarity($3, rec.name)');
  expect(fallbackSql).toContain('word_similarity($3, ac.name)');
  expect(fallbackSql).toContain('word_similarity($4, rec.name)');
  expect(fallbackSql).toContain('(lower(rec.name) = lower($3))::int * 2');
  // patterns then raw terms then limit
  expect(pool.query).toHaveBeenCalledWith(
    expect.stringContaining('word_similarity'),
    expect.arrayContaining(['%battery%', '%metallica%', 'battery', 'metallica', 10])
  );
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @music-p2p/metadata-service test search`
Expected: FAIL — current SQL uses `ORDER BY name` and 2-param primary queries.

- [ ] **Step 3: Relevance-order the primary search**

In `searchMusic`, change the three primary queries to bind the raw `query` as `$2` and order by exact → prefix → word_similarity → name. `LIMIT` moves to `$3`.

```ts
const [artistRes, albumRes, trackRes] = await Promise.all([
  wantArtists
    ? pool.query(
        `SELECT ${ARTIST_SELECT} FROM musicbrainz.artist
          WHERE name ILIKE $1
          ORDER BY (lower(name) = lower($2)) DESC,
                   (lower(name) LIKE lower($2) || '%') DESC,
                   word_similarity($2, name) DESC,
                   name
          LIMIT $3`,
        [like, query, limitArtist]
      )
    : Promise.resolve(empty()),
  wantAlbums
    ? pool.query(
        `SELECT ${ALBUM_SELECT} ${albumFrom()}
          WHERE rg.name ILIKE $1
          ORDER BY (lower(rg.name) = lower($2)) DESC,
                   (lower(rg.name) LIKE lower($2) || '%') DESC,
                   word_similarity($2, rg.name) DESC,
                   rg.name
          LIMIT $3`,
        [like, query, limitAlbum]
      )
    : Promise.resolve(empty()),
  wantTracks
    ? pool.query(
        `SELECT ${TRACK_SELECT} ${trackFrom()}
          WHERE rec.name ILIKE $1
          ORDER BY (lower(rec.name) = lower($2)) DESC,
                   (lower(rec.name) LIKE lower($2) || '%') DESC,
                   word_similarity($2, rec.name) DESC,
                   rec.name
          LIMIT $3`,
        [like, query, limitTrack]
      )
    : Promise.resolve(empty()),
]);
```

- [ ] **Step 4: Relevance-order the multi-term fallback**

In the fallback block, replace the ORDER BY + params of the three queries. Keep `nameAnchor`/`andTerm` untouched. Add the score builders inside the `try` block after `const limitIdx`:

```ts
const n = terms.length;
const scoreExpr = (col: string) =>
  `(${terms.map((_, i) => `word_similarity($${n + i + 1}, ${col})`).join(' + ')}) + (lower(${col}) = lower($${n + 1}))::int * 2`;
const scoreExprWithArtist = (col: string) =>
  `(${terms.map((_, i) => `word_similarity($${n + i + 1}, ${col}) + word_similarity($${n + i + 1}, ac.name)`).join(' + ')}) + (lower(${col}) = lower($${n + 1}))::int * 2`;
```

Replace the artist query:

```ts
wantArtists
  ? pool.query(
      `SELECT ${ARTIST_SELECT} FROM musicbrainz.artist
        WHERE (${nameAnchor('name')})
          AND ${rest.map((_, i) => `(name ILIKE $${i + 2} OR sort_name ILIKE $${i + 2})`).join(' AND ')}
        ORDER BY ${scoreExpr('name')} DESC, name
        LIMIT $${2 * n + 1}`,
      [...patterns, ...terms, limitArtist]
    )
  : Promise.resolve(empty()),
```

Replace the album query:

```ts
wantAlbums
  ? pool.query(
      `SELECT ${ALBUM_SELECT} ${albumFrom()}
        WHERE (${nameAnchor('rg.name')})
          AND ${andTerm('rg.name')}
        ORDER BY ${scoreExprWithArtist('rg.name')} DESC, rg.name
        LIMIT $${2 * n + 1}`,
      [...patterns, ...terms, limitAlbum]
    )
  : Promise.resolve(empty()),
```

Replace the track query:

```ts
wantTracks
  ? pool.query(
      `SELECT ${TRACK_SELECT} ${trackFrom()}
        WHERE (${nameAnchor('rec.name')})
          AND ${andTerm('rec.name')}
        ORDER BY ${scoreExprWithArtist('rec.name')} DESC, rec.name
        LIMIT $${2 * n + 1}`,
      [...patterns, ...terms, limitTrack]
    )
  : Promise.resolve(empty()),
```

Note: `limitIdx` becomes unused — remove its declaration (keep `const n = terms.length;` and `const [first, ...rest] = patterns;` — `first` stays unused as before; if the linter complains, use `const [, ...rest] = patterns;`).

- [ ] **Step 5: Run the metadata-service search tests**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS (new + existing search, mapping, artist tests). The existing "uses a tokenized AND fallback" test still passes because `ac.name ILIKE` remains in the WHERE.

- [ ] **Step 6: Commit**

```bash
git add packages/metadata-service/src/search.ts packages/metadata-service/__tests__/search.test.ts
git commit -m "feat(metadata): relevance-order search with word_similarity ranking"
```

---

### Task 2: Persist Prowlarr downloadUrl

**Files:**
- Modify: `packages/server/src/services/prowlarr.ts`
- Test: `packages/server/__tests__/prowlarr-refresh.test.ts`

**Interfaces:**
- Consumes: `schema.torrents.downloadUrl` (column already exists).
- Produces: torrent rows populated with `download_url` so Task 3 can backfill `.torrent` files without re-searching.

- [ ] **Step 1: Write the failing test**

Append to `packages/server/__tests__/prowlarr-refresh.test.ts`:

```ts
it('persists the release downloadUrl into the torrent row', async () => {
  const hash = 'b'.repeat(40);
  (axios.get as any).mockResolvedValue({ data: [
    { title: 'Artist - Album [MP3 320]', size: 20, seeders: 3, leechers: 2, infoHash: hash, magnetUrl: null, downloadUrl: 'http://prowlarr:9696/3/download?link=x', indexer: 'x', categories: [{ id: 3000, name: 'Audio' }], files: 1, guid: 'g1' },
  ] });

  const { searchTorrents } = await import('../src/services/prowlarr.js');
  await searchTorrents('Artist Album', { limit: 10, minSeeders: 1 });

  const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
  expect(row!.downloadUrl).toBe('http://prowlarr:9696/3/download?link=x');
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test prowlarr-refresh`
Expected: FAIL — `downloadUrl` is null.

- [ ] **Step 3: Persist downloadUrl in doSearch**

In `doSearch`, compute a non-magnet http(s) download URL once per release and write it on both insert and update paths:

```ts
const downloadUrl =
  release.downloadUrl && !release.downloadUrl.startsWith('magnet:')
    ? release.downloadUrl
    : null;
```

In the `!hash && downloadLink` branch's insert/update `values`/`set` add `downloadUrl`. In the main branch's insert `values` and update `set` add `downloadUrl` too. (There are two insert + two update sites total; `downloadLink` remains the redirect-capable URL used for the actual `.torrent` download.)

- [ ] **Step 4: Run the server prowlarr tests**

Run: `pnpm --filter @music-p2p/server test prowlarr`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/services/prowlarr.ts packages/server/__tests__/prowlarr-refresh.test.ts
git commit -m "feat(server): persist Prowlarr downloadUrl for torrent backfill"
```

---

### Task 3: Background `.torrent` file backfill

**Files:**
- Modify: `packages/server/src/services/prowlarr.ts`
- Modify: `packages/server/src/services/playback.ts`
- Modify: `packages/server/src/routes/torrent.ts`
- Test: `packages/server/__tests__/prowlarr-backfill.test.ts` (new)
- Test: `packages/server/__tests__/playback.test.ts`
- Test: `packages/server/__tests__/preload.test.ts`

**Interfaces:**
- Consumes: `downloadAndCacheTorrentFile(downloadUrl)` (exists in `prowlarr.ts`); `schema.torrents` columns `torrentFile`, `downloadUrl`.
- Produces: `cacheTorrentFileForHash(hash: string): Promise<void>` exported from `prowlarr.ts` — fire-and-forget-able (never throws).

- [ ] **Step 1: Write the failing unit test**

Create `packages/server/__tests__/prowlarr-backfill.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';

vi.mock('axios');

function torrentBuffer(): Buffer {
  const announce = 'udp://tracker.openbittorrent.com:80/announce';
  const pieces = '0'.repeat(40);
  return Buffer.from(
    `d8:announce${announce.length}:${announce}4:infod4:name5:hello12:piece lengthi16384e6:pieces40:${pieces}6:lengthi1234eee`,
    'latin1'
  );
}

describe('cacheTorrentFileForHash', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeDb();
    dbPathReset();
    initDb();
  });

  afterEach(() => { closeDb(); });

  it('downloads and caches a .torrent file when a downloadUrl exists', async () => {
    const hash = 'c'.repeat(40);
    getDb().insert(schema.torrents).values({
      hash, name: 'Artist - Album [MP3 320]', size: 10, seeders: 1, leechers: 0,
      magnetUri: `magnet:?xt=urn:btih:${hash}`,
      downloadUrl: 'http://prowlarr:9696/3/download?link=x',
      metadataSource: 'prowlarr',
    }).run();

    (axios.get as any).mockResolvedValue({ status: 200, headers: {}, data: torrentBuffer() });

    const { cacheTorrentFileForHash } = await import('../src/services/prowlarr.js');
    await cacheTorrentFileForHash(hash);

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.torrentFile).not.toBeNull();
  });

  it('does nothing when no downloadUrl is stored', async () => {
    const hash = 'd'.repeat(40);
    getDb().insert(schema.torrents).values({
      hash, name: 'Artist - Album [MP3 320]', size: 10, seeders: 1, leechers: 0,
      magnetUri: `magnet:?xt=urn:btih:${hash}`, metadataSource: 'prowlarr',
    }).run();

    const { cacheTorrentFileForHash } = await import('../src/services/prowlarr.js');
    await cacheTorrentFileForHash(hash);

    const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
    expect(row!.torrentFile).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/server test prowlarr-backfill`
Expected: FAIL — `cacheTorrentFileForHash` is not exported.

- [ ] **Step 3: Implement cacheTorrentFileForHash**

In `prowlarr.ts`, add (imports for `getDb`, `schema`, `eq`, `log` already exist):

```ts
export async function cacheTorrentFileForHash(hash: string): Promise<void> {
  const db = getDb();
  const row = db.select().from(schema.torrents).where(eq(schema.torrents.hash, hash.toLowerCase())).get();
  if (!row) return;
  if (row.torrentFile) return;
  if (!row.downloadUrl) return;
  const data = await downloadAndCacheTorrentFile(row.downloadUrl);
  if (data?.buffer) {
    db.update(schema.torrents).set({ torrentFile: data.buffer.toString('base64') })
      .where(eq(schema.torrents.hash, hash.toLowerCase())).run();
    log.info({ hash, bytes: data.buffer.length }, 'Backfilled cached .torrent file');
  }
}
```

- [ ] **Step 4: Run the new test**

Run: `pnpm --filter @music-p2p/server test prowlarr-backfill`
Expected: PASS.

- [ ] **Step 5: Wire the backfill into /play**

In `packages/server/src/services/playback.ts`, import `cacheTorrentFileForHash` (add to the existing `prowlarr.js` import). At the end of `buildResponse`, before `return`, kick off the backfill when no torrent file is cached:

```ts
if (!torrent.torrentFile) {
  cacheTorrentFileForHash(torrent.hash).catch(() => {});
}
```

- [ ] **Step 6: Wire the backfill into /preload**

In `packages/server/src/routes/torrent.ts`, add `cacheTorrentFileForHash` to the `prowlarr.js` import. Add the fire-and-forget in three places in the `/preload` handler:
1. after the `'cached'` status response's `preloadRow(cachedTorrent.torrentHash)` call — `cacheTorrentFileForHash(cachedTorrent.torrentHash).catch(() => {});`
2. after the `'preload-cached'` response's `preloadRow(hash)` call — `cacheTorrentFileForHash(hash).catch(() => {});`
3. after `const hash = result.torrentHash;` in the search path — `cacheTorrentFileForHash(hash).catch(() => {});`

- [ ] **Step 7: Update playback.test.ts**

In `packages/server/__tests__/playback.test.ts`, add `cacheTorrentFileForHash` to the `prowlarr.js` mock factory (spread `...mod`, then override `cacheTorrentFileForHash: (h: string) => cacheTorrentFileForHashMock(h)`), declare `const cacheTorrentFileForHashMock = vi.fn()` via `vi.hoisted` or module-level `vi.fn()` referenced inside the factory, and add:

```ts
it('kicks off a .torrent backfill when the cached torrent has a downloadUrl but no torrent file', async () => {
  const hash = 'e'.repeat(40);
  insertTorrent(hash, {
    albumTitle: 'Album',
    artistName: 'Artist',
    downloadUrl: 'http://prowlarr:9696/3/download?link=x',
  });
  getDb().insert(schema.albumTorrentMap).values({
    albumTitle: 'Album', artistName: 'Artist', trackTitle: 'Track One',
    torrentHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`,
    metadataSource: 'cache',
  }).run();

  const res = await resolvePlayResponse({
    trackId: 't5', albumId: 'a1', trackTitle: 'Track One', artist: 'Artist', albumTitle: 'Album', trackPosition: 1,
  });
  expect(res).not.toBeNull();
  expect(cacheTorrentFileForHashMock).toHaveBeenCalledWith(hash);
});
```

- [ ] **Step 8: Update preload.test.ts**

In `packages/server/__tests__/preload.test.ts`, add `cacheTorrentFileForHash` to the hoisted mocks and the `prowlarr.js` mock factory override, then add:

```ts
it('kicks off a .torrent backfill on the cache-first preload path', async () => {
  getDb().update(schema.torrents).set({ downloadUrl: 'http://prowlarr:9696/3/download?link=x' })
    .where(eq(schema.torrents.hash, HASH)).run();
  const r = await run({ artist: 'Artist', albumTitle: 'Album' });
  expect(r.body.status).toBe('preload-cached');
  expect(cacheTorrentFileForHash).toHaveBeenCalledWith(HASH);
});
```

(`eq` is already imported in preload.test.ts.)

- [ ] **Step 9: Run the server playback + preload + backfill tests**

Run: `pnpm --filter @music-p2p/server test playback preload prowlarr-backfill`
Expected: PASS.

- [ ] **Step 10: Commit**

```bash
git add packages/server/src/services/prowlarr.ts packages/server/src/services/playback.ts packages/server/src/routes/torrent.ts packages/server/__tests__/prowlarr-backfill.test.ts packages/server/__tests__/playback.test.ts packages/server/__tests__/preload.test.ts
git commit -m "feat(server): background .torrent file backfill on play and preload"
```

---

### Task 4: Band covers from the best studio album

**Files:**
- Modify: `packages/metadata-service/src/artist.ts`
- Test: `packages/metadata-service/__tests__/artist.test.ts`

**Interfaces:**
- Consumes: `Album` (has `type?: ReleaseType`, `imageUrl?: string`, `year?: string`).
- Produces: `getArtist` returns `imageUrl` from the first covered studio album (fallback: first covered album by year).

- [ ] **Step 1: Write the failing tests**

Update the `getArtist` tests in `packages/metadata-service/__tests__/artist.test.ts`:

Replace the two existing image assertions:

```ts
it('uses the first studio album cover as the artist image', async () => {
  const pool = fakePool({
    'FROM musicbrainz.artist ': [artistRow],
    'FROM musicbrainz.artist_alias': [],
    'FROM musicbrainz.release_group': [discRow1973], // has_cover: true, type album
  });
  mockPool(pool);

  const artist = await getArtist(ARTIST_GID);
  expect(artist!.imageUrl).toBe(`/cover-art/release-group/${DSOTM_GID}/250`);
});

it('prefers a studio album over an earlier non-studio album with a cover', async () => {
  const pool = fakePool({
    'FROM musicbrainz.artist ': [artistRow],
    'FROM musicbrainz.artist_alias': [],
    'FROM musicbrainz.release_group': [
      { ...discRow1973, gid: MLOR_GID, name: 'A Momentary Lapse of Reason', first_release_date_year: 1987, primary_type: 'Live' }, // has_cover but not studio
      discRow1973, // studio, 1973
    ],
  });
  mockPool(pool);

  const artist = await getArtist(ARTIST_GID);
  expect(artist!.imageUrl).toBe(`/cover-art/release-group/${DSOTM_GID}/250`);
});

it('leaves imageUrl undefined when no discography album has a cover', async () => {
  mockPool(
    fakePool({
      'FROM musicbrainz.artist ': [artistRow],
      'FROM musicbrainz.artist_alias': [],
      'FROM musicbrainz.release_group': [{ ...discRow1973, has_cover: false }],
    })
  );
  const artist = await getArtist(ARTIST_GID);
  expect(artist!.imageUrl).toBeUndefined();
});
```

Also remove the `resolveReleaseGroupCover` mock import usage in the first `getArtist` test (the "returns artist with aliases..." test) — change its `imageUrl` expectation from `/cover-art/release/rel-1/250` to `/cover-art/release-group/${DSOTM_GID}/250` and drop the `vi.mocked(resolveReleaseGroupCover).mockResolvedValue(...)` setup in that test. Keep the `vi.mock('../src/coverArt.js')` line (harmless).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @music-p2p/metadata-service test artist`
Expected: FAIL — current code uses earliest album + `resolveReleaseGroupCover`, imageUrl uses `/cover-art/release/...`.

- [ ] **Step 3: Implement studio-album-first image selection**

In `packages/metadata-service/src/artist.ts`, replace the image block at the end of `getArtist`:

```ts
// Artist image: first studio album (by year) that has cover art; fall back to
// any covered album so the header never uses an artless demo/bootleg.
const studioCover = discography
  .filter((a) => a.type === 'album' && a.imageUrl)
  .sort(byYearThenTitle);
const fallbackCover = discography.filter((a) => a.imageUrl).sort(byYearThenTitle);
const imageUrl = (studioCover[0] ?? fallbackCover[0])?.imageUrl;
```

Remove the now-unused `resolveReleaseGroupCover` import from `artist.ts` if no other reference remains (grep first).

- [ ] **Step 4: Run the metadata-service artist tests**

Run: `pnpm --filter @music-p2p/metadata-service test artist`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/metadata-service/src/artist.ts packages/metadata-service/__tests__/artist.test.ts
git commit -m "feat(metadata): band cover from first covered studio album"
```

---

### Task 5: Search-page albums as horizontal cards

**Files:**
- Modify: `packages/client/src/components/search/SearchResultList.tsx`
- Test: `packages/client/__tests__/searchResultList.test.tsx` (new)

**Interfaces:**
- Consumes: `useSearchStore()` shape (`tracks`, `artists`, `albums`); `MusicResult` from `@music-p2p/shared`.
- Produces: same component API; albums render as a horizontal `flex gap-3 overflow-x-auto` row of square cards.

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/searchResultList.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SearchResultList } from '../src/components/search/SearchResultList';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ...rest }: any) => <a href={`${to}/${params?.id ?? ''}`} {...rest}>{children}</a>,
}));

const albums = [
  { type: 'album', id: 'a1', name: 'Master of Puppets', artist: 'Metallica', year: '1986', coverArt: '/cover-art/release-group/a1/250', source: 'musicbrainz' },
  { type: 'album', id: 'a2', name: 'Ride the Lightning', artist: 'Metallica', year: '1984', source: 'musicbrainz' },
];

vi.mock('../src/stores/searchStore', () => ({
  useSearchStore: () => ({ tracks: [], artists: [], albums }),
}));

vi.mock('../src/stores/playerStore', () => ({
  usePlayerStore: () => ({
    currentTrack: null, isPlaying: false, loading: false,
    playTrack: vi.fn(), togglePause: vi.fn(),
  }),
}));

vi.mock('../src/api', () => ({ playTrack: vi.fn(), PlayError: class PlayError extends Error {} }));

describe('SearchResultList albums', () => {
  it('renders albums as horizontal square cards linking to /album/$id', () => {
    const { container } = render(<SearchResultList />);
    expect(screen.getByRole('heading', { name: 'search.section.albums' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Master of Puppets/ });
    expect(link).toHaveAttribute('href', '/album/a1');
    expect(link.querySelector('img')).toHaveAttribute('src', '/cover-art/release-group/a1/250');
    const row = container.querySelector('.overflow-x-auto');
    expect(row).not.toBeNull();
  });

  it('shows the initial letter placeholder when an album has no cover', () => {
    render(<SearchResultList />);
    const link = screen.getByRole('link', { name: /Ride the Lightning/ });
    expect(link.textContent).toContain('R');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @music-p2p/client test searchResultList`
Expected: FAIL — albums currently render as a vertical list (no `overflow-x-auto` row, no `/album/$id` link cards).

- [ ] **Step 3: Implement horizontal album cards**

In `packages/client/src/components/search/SearchResultList.tsx`, replace the Albums `<section>` body (the `<div className="space-y-1">...</div>`) with the horizontal row + a new `AlbumCard` component:

```tsx
{/* Albums section */}
{albums.length > 0 && (
  <section>
    <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
      {t('search.section.albums')}
    </h3>
    <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 relative z-0">
      {albums.map((album, i) => (
        <AlbumCard key={album.id} album={album} index={i} />
      ))}
    </div>
  </section>
)}
```

Add the `AlbumCard` component below `TrackCard`:

```tsx
function AlbumCard({ album, index }: { album: { id: string; name: string; artist?: string; coverArt?: string; year?: string; format?: string }; index: number }) {
  return (
    <Link
      to="/album/$id"
      params={{ id: album.id }}
      className="flex-shrink-0 w-40 group text-start rounded-lg overflow-hidden glass transition-all duration-200 hover:ring-1 hover:ring-foreground/20 animate-fade-in relative z-0 hover:z-10"
      style={{ animationDelay: `${index * 50}ms` }}
    >
      <div className="aspect-square overflow-hidden bg-muted relative">
        {album.coverArt ? (
          <img src={album.coverArt} alt={album.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-muted-foreground text-2xl font-medium">
            {album.name.charAt(0)}
          </div>
        )}
      </div>
      <div className="p-2.5 space-y-0.5">
        <p className="text-xs font-medium truncate">{album.name}</p>
        <p className="text-[11px] text-muted-foreground truncate">
          {album.artist}
          {album.year && <span> · {album.year}</span>}
        </p>
      </div>
    </Link>
  );
}
```

- [ ] **Step 4: Run the client tests**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS (new + existing).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/search/SearchResultList.tsx packages/client/__tests__/searchResultList.test.tsx
git commit -m "feat(client): horizontal album cards on the search page"
```

---

### Task 6: Full build + test + docs

**Files:**
- Modify: `AGENTS.md`
- Docs: note the search-ranking, `.torrent` backfill, and band-cover behavior.

- [ ] **Step 1: Build all packages**

Run: `pnpm build`
Expected: shared → client + server all compile.

- [ ] **Step 2: Run the full test suite**

Run: `pnpm test`
Expected: PASS across shared/client/server/metadata-service.

- [ ] **Step 3: Touch app.ts and update AGENTS.md**

```bash
touch packages/server/src/app.ts
```

Update `AGENTS.md` with a short note: search uses `pg_trgm word_similarity` relevance ordering; server persists Prowlarr `download_url` and backfills `torrent_file` in the background from `/preload`/`/play`; artist image is the first covered studio album.

- [ ] **Step 4: Commit**

```bash
git add AGENTS.md
git commit -m "docs: note search ranking, .torrent backfill, band covers"
```

---

### Task 7: E2E verification (browser + live services)

**Files:** none.

- [ ] **Step 1: Restart metadata-service search to pick up the SQL change**

The metadata-service runs in Docker. Rebuild + restart:

```bash
pnpm build && docker compose up --build -d metadata
```

(Server + client are already running via `pnpm dev`; the server code changes need a tsx watch restart — touch `packages/server/src/app.ts`.)

- [ ] **Step 2: Verify search results in the browser**

In Chrome at `http://localhost:3000`, run these queries and confirm:
- `battery metallica` → "Battery" by Metallica near the top of Songs.
- `pink floyd` → the real "Pink Floyd" as the #1 Artist.
- `sting` → the real "Sting" artist in the top Artists.
- `master of puppets` → "Master of Puppets" by Metallica near the top of Tracks + Albums.

- [ ] **Step 3: Verify band cover + albums cards**

- Open `http://localhost:3000/artist/6b335658-22c8-485d-93de-0bc29a1d0349` (Judas Priest) → header image shows an actual album cover (not the "J" placeholder).
- Search a band, confirm the Albums section on the search page is a horizontal row of square cards.

- [ ] **Step 4: Verify .torrent backfill + playback**

- Open an album, click a track, then check the server DB:

```bash
sqlite3 "$HOME/Library/Application Support/music-p2p/music-p2p.db" \
  "SELECT hash, substr(download_url,1,60), CASE WHEN torrent_file IS NOT NULL THEN 'has-tf' ELSE 'no-tf' END FROM torrents WHERE download_url IS NOT NULL LIMIT 5;"
```

Expected: rows now have `download_url` populated; after a `/play` or `/preload`, at least one gains `has-tf`.

- [ ] **Step 5: Report results**

Summarize the e2e findings per band and note any remaining swarm-unreachable (network) cases that no code change can fix.
