# Sectioned Band Discography Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Divide the artist-page discography into sections (Albums → EPs → Singles → Live albums → Compilations → Soundtracks → Demos → Remixes → DJ mixes → Mixtapes → Spoken word → Interviews → Audiobooks → Broadcasts → Other) by release-group type.

**Architecture:** `metadata-service` (the owner of all MusicBrainz-specific logic) computes a `type` slug per release-group discography entry via a new pure `categorizeReleaseGroup()` function; the shared `Album` type gains an optional `type` field; the client's `ArtistPage` groups by that field and renders fixed-order sections. Server (`packages/server`) is untouched — it proxies the payload through.

**Tech Stack:** Express/Postgres in metadata-service (pg pool, raw SQL), TypeScript, React 19 + Tailwind 4 client.

## Global Constraints

- Follow existing code style: no added comments unless required; existing pattern of `/* Approved fix #N */` comments retained for mapping quirks.
- Slug set is fixed: `album | ep | single | live | compilation | soundtrack | demo | remix | djmix | mixtape | spokenword | interview | audiobook | broadcast | other`. Unknown types → `other`.
- Secondary release-group type wins over primary (Live > Compilation > Remix > DJ-mix > Mixtape/Street > Demo > Spokenword > Interview > Audiobook > Audio drama > Field recording); Audio drama and Field recording map to `other`.
- Build order matters in this monorepo: `shared` → `client`/`server`/`metadata-service`. Run `pnpm --filter @music-p2p/shared build` before consuming the new field.
- All metadata-service tests run via `pnpm --filter @music-p2p/metadata-service test`; fake pools match queries by `sql.includes(pattern)`, so fixture rows drive mapping.
- No new files beyond those listed; no dependency additions.

---

### Task 1: Add optional `type` to shared `Album`

**Files:**
- Modify: `packages/shared/src/types.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `Album.type?: string` (slug per the Global Constraints set). Later tasks (metadata-service mapping, client grouping) consume this field.

- [ ] **Step 1: Add the field**

In `packages/shared/src/types.ts`, extend the `Album` interface (line ~61) so it reads:

```ts
export interface Album {
  id: string;
  title: string;
  source: string;
  artist: string;
  artistId: string;
  year?: string;
  format?: string;
  label?: string;
  tracklist: Track[];
  imageUrl?: string;
  barcode?: string;
  musicbrainzId?: string;
  discogsId?: string;
  type?: string;
}
```

- [ ] **Step 2: Build shared**

Run: `pnpm --filter @music-p2p/shared build`
Expected: compiles cleanly (CommonJS output).

- [ ] **Step 3: Commit**

```bash
git add packages/shared/src/types.ts
git commit -m "feat(shared): add optional type slug to Album"
```

---

### Task 2: `categorizeReleaseGroup` pure function in metadata-service

**Files:**
- Modify: `packages/metadata-service/src/artist.ts`
- Test: `packages/metadata-service/__tests__/artist.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `export function categorizeReleaseGroup(primaryType: string | null, secondaryTypes: string[]): string` — used by Task 3's `mapDiscographyRow`.

- [ ] **Step 1: Write the failing tests**

Add a new `describe('categorizeReleaseGroup')` block to `packages/metadata-service/__tests__/artist.test.ts` (place it above the existing `describe('mapDiscographyRow')`):

```ts
import { mapDiscographyRow, categorizeReleaseGroup, getArtist } from '../src/artist.js';
```

```ts
describe('categorizeReleaseGroup', () => {
  it('maps secondary type over primary (Live wins over Album)', () => {
    expect(categorizeReleaseGroup('Album', ['Live'])).toBe('live');
  });

  it('maps primary type when no secondary type exists', () => {
    expect(categorizeReleaseGroup('Album', [])).toBe('album');
    expect(categorizeReleaseGroup('EP', [])).toBe('ep');
    expect(categorizeReleaseGroup('Single', [])).toBe('single');
    expect(categorizeReleaseGroup('Soundtrack', [])).toBe('soundtrack');
    expect(categorizeReleaseGroup('Broadcast', [])).toBe('broadcast');
  });

  it('resolves multi-secondary priority (Live over Compilation)', () => {
    expect(categorizeReleaseGroup('Album', ['Compilation', 'Live'])).toBe('live');
  });

  it('maps remaining secondary types to their slugs', () => {
    expect(categorizeReleaseGroup('Album', ['Compilation'])).toBe('compilation');
    expect(categorizeReleaseGroup('Album', ['Remix'])).toBe('remix');
    expect(categorizeReleaseGroup('Album', ['DJ-mix'])).toBe('djmix');
    expect(categorizeReleaseGroup('Album', ['Mixtape/Street'])).toBe('mixtape');
    expect(categorizeReleaseGroup('Album', ['Demo'])).toBe('demo');
    expect(categorizeReleaseGroup('Album', ['Spokenword'])).toBe('spokenword');
    expect(categorizeReleaseGroup('Album', ['Interview'])).toBe('interview');
    expect(categorizeReleaseGroup('Album', ['Audiobook'])).toBe('audiobook');
  });

  it('maps Audio drama and Field recording secondary types to other', () => {
    expect(categorizeReleaseGroup('Album', ['Audio drama'])).toBe('other');
    expect(categorizeReleaseGroup('Album', ['Field recording'])).toBe('other');
  });

  it('maps untagged release groups to other', () => {
    expect(categorizeReleaseGroup(null, [])).toBe('other');
  });

  it('maps MB explicit Other type to other', () => {
    expect(categorizeReleaseGroup('Other', [])).toBe('other');
  });

  it('maps unknown primary types to other', () => {
    expect(categorizeReleaseGroup('Bogus', [])).toBe('other');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: FAIL — `categorizeReleaseGroup` is not exported.

- [ ] **Step 3: Write minimal implementation**

In `packages/metadata-service/src/artist.ts`, add above `mapDiscographyRow`:

```ts
const SECONDARY_PRIORITY: Array<[string, string]> = [
  ['Live', 'live'],
  ['Compilation', 'compilation'],
  ['Remix', 'remix'],
  ['DJ-mix', 'djmix'],
  ['Mixtape/Street', 'mixtape'],
  ['Demo', 'demo'],
  ['Spokenword', 'spokenword'],
  ['Interview', 'interview'],
  ['Audiobook', 'audiobook'],
  ['Audio drama', 'other'],
  ['Field recording', 'other'],
];

const PRIMARY_SLUGS: Record<string, string> = {
  Album: 'album',
  EP: 'ep',
  Single: 'single',
  Live: 'live',
  Compilation: 'compilation',
  Soundtrack: 'soundtrack',
  Demo: 'demo',
  Remix: 'remix',
  'DJ-mix': 'djmix',
  'Mixtape/Street': 'mixtape',
  Spokenword: 'spokenword',
  Interview: 'interview',
  Audiobook: 'audiobook',
  Broadcast: 'broadcast',
  Other: 'other',
};

export function categorizeReleaseGroup(
  primaryType: string | null,
  secondaryTypes: string[]
): string {
  for (const [name, slug] of SECONDARY_PRIORITY) {
    if (secondaryTypes.includes(name)) return slug;
  }
  if (primaryType) {
    const slug = PRIMARY_SLUGS[primaryType];
    if (slug) return slug;
  }
  return 'other';
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/metadata-service/src/artist.ts packages/metadata-service/__tests__/artist.test.ts
git commit -m "feat(metadata-service): categorize release groups by primary/secondary type"
```

---

### Task 3: Surface `type` in the discography query and `mapDiscographyRow`

**Files:**
- Modify: `packages/metadata-service/src/artist.ts` (discography SQL + `mapDiscographyRow`)
- Test: `packages/metadata-service/__tests__/artist.test.ts`

**Interfaces:**
- Consumes: `categorizeReleaseGroup` from Task 2; `Album.type` from Task 1.
- Produces: every discography entry returned by `getArtist()` now carries `type: string`.

- [ ] **Step 1: Update the failing test fixtures and expectations**

In `packages/metadata-service/__tests__/artist.test.ts`:

1. Add `primary_type` and `secondary_types` to the shared fixtures:

```ts
const discRow1973 = {
  id: 1,
  gid: DSOTM_GID,
  name: 'The Dark Side of the Moon',
  artist_name: 'Pink Floyd',
  artist_id: ARTIST_GID,
  first_release_date_year: 1973,
  first_release_date_month: 3,
  first_release_date_day: 1,
  has_cover: true,
  primary_type: 'Album',
  secondary_types: null,
};

const discRow1987 = {
  id: 2,
  gid: MLOR_GID,
  name: 'A Momentary Lapse of Reason',
  artist_name: 'Pink Floyd',
  artist_id: ARTIST_GID,
  first_release_date_year: 1987,
  first_release_date_month: 9,
  first_release_date_day: 7,
  has_cover: true,
  primary_type: 'Album',
  secondary_types: null,
};
```

2. Extend the existing `mapDiscographyRow` test (first test in the `mapDiscographyRow` describe block) with:

```ts
expect(a.type).toBe('album');
```

3. Add a new `mapDiscographyRow` test:

```ts
it('maps a live secondary type into the live slug', () => {
  const a = mapDiscographyRow({
    ...discRow1973,
    secondary_types: 'Live',
  });
  expect(a.type).toBe('live');
});
```

4. Add a new `mapDiscographyRow` test for multi-secondary comma-joined input:

```ts
it('maps multi-secondary input via priority order', () => {
  const a = mapDiscographyRow({
    ...discRow1973,
    secondary_types: 'Compilation,Live',
  });
  expect(a.type).toBe('live');
});
```

5. Extend the `getArtist` route test (`GET /api/artists/:mbid returns the mapped artist`) with:

```ts
expect(body.discography[0].type).toBe('album');
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: FAIL — `a.type` is `undefined`.

- [ ] **Step 3: Extend the SQL query in `getArtist()`**

In `packages/metadata-service/src/artist.ts`, the discography query (currently selecting `rg.id, rg.gid, rg.name, frd.*, ac.name AS artist_name, ar.gid AS artist_id, EXISTS(...) AS has_cover`). Replace the FROM/JOIN portion and add columns so the query becomes:

```sql
SELECT rg.id, rg.gid, rg.name,
        frd.year AS first_release_date_year,
        frd.month AS first_release_date_month,
        frd.day AS first_release_date_day,
        ac.name AS artist_name,
        ar.gid AS artist_id,
        rgpt.name AS primary_type,
        sec.secondary_types,
        EXISTS (
          SELECT 1
            FROM musicbrainz.release rel
            JOIN cover_art_archive.cover_art ca ON ca.release = rel.id
            JOIN cover_art_archive.cover_art_type cat ON cat.id = ca.id
           WHERE rel.release_group = rg.id
             AND cat.type_id = 1
             AND ca.mime_type != 'application/pdf'
        ) AS has_cover
   FROM musicbrainz.release_group rg
   JOIN musicbrainz.artist_credit ac ON rg.artist_credit = ac.id
   JOIN musicbrainz.artist_credit_name acn ON acn.artist_credit = ac.id AND acn.position = 0
   JOIN musicbrainz.artist ar ON ar.id = acn.artist
   LEFT JOIN musicbrainz.release_group_primary_type rgpt ON rg.type = rgpt.id
   LEFT JOIN LATERAL (
     SELECT string_agg(rgst.name, ',' ORDER BY rgst.child_order) AS secondary_types
       FROM musicbrainz.release_group_secondary_type_join rgsj
       JOIN musicbrainz.release_group_secondary_type rgst ON rgsj.secondary_type = rgst.id
      WHERE rgsj.release_group = rg.id
   ) sec ON true
   LEFT JOIN LATERAL (
     SELECT rfrd.year, rfrd.month, rfrd.day
       FROM musicbrainz.release rel
       JOIN musicbrainz.release_first_release_date rfrd ON rfrd.release = rel.id
      WHERE rel.release_group = rg.id
      ORDER BY rfrd.year NULLS LAST, rfrd.month NULLS LAST, rfrd.day NULLS LAST
      LIMIT 1
   ) frd ON true
  WHERE acn.artist = $1
  ORDER BY frd.year NULLS LAST, rg.name
```

- [ ] **Step 4: Update `mapDiscographyRow`**

Replace the current `mapDiscographyRow` body's returned object so it includes the type. The function must split the comma-joined `secondary_types` column (null-safe) and call `categorizeReleaseGroup`:

```ts
export function mapDiscographyRow(row: any): Album {
  const year =
    row.first_release_date_year != null ? String(row.first_release_date_year) : undefined;
  const imageUrl = row.has_cover
    ? `/cover-art/release-group/${row.gid}/250`
    : undefined;
  const secondaryTypes = row.secondary_types
    ? String(row.secondary_types).split(',').map((s: string) => s.trim())
    : [];
  return {
    id: row.gid,
    title: displayName(row.name, row.artist_name),
    source: 'musicbrainz',
    artist: row.artist_name,
    artistId: row.artist_id,
    year,
    tracklist: [],
    imageUrl,
    musicbrainzId: row.gid,
    type: categorizeReleaseGroup(row.primary_type ?? null, secondaryTypes),
  };
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/metadata-service test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/metadata-service/src/artist.ts packages/metadata-service/__tests__/artist.test.ts
git commit -m "feat(metadata-service): expose release-group type on discography entries"
```

---

### Task 4: Render sectioned discography in the client

**Files:**
- Modify: `packages/client/src/components/artist/ArtistPage.tsx`

**Interfaces:**
- Consumes: `Album.type` (Task 1) on `artist.discography` entries.
- Produces: artist page with fixed-order non-empty sections; header count "X releases".

- [ ] **Step 1: Add section order and grouping helpers**

In `packages/client/src/components/artist/ArtistPage.tsx`, after the imports, add:

```ts
const SECTION_ORDER: Array<{ slug: string; label: string }> = [
  { slug: 'album', label: 'Albums' },
  { slug: 'ep', label: 'EPs' },
  { slug: 'single', label: 'Singles' },
  { slug: 'live', label: 'Live albums' },
  { slug: 'compilation', label: 'Compilations' },
  { slug: 'soundtrack', label: 'Soundtracks' },
  { slug: 'demo', label: 'Demos' },
  { slug: 'remix', label: 'Remixes' },
  { slug: 'djmix', label: 'DJ mixes' },
  { slug: 'mixtape', label: 'Mixtapes' },
  { slug: 'spokenword', label: 'Spoken word' },
  { slug: 'interview', label: 'Interviews' },
  { slug: 'audiobook', label: 'Audiobooks' },
  { slug: 'broadcast', label: 'Broadcasts' },
  { slug: 'other', label: 'Other' },
];

function groupByType(albums: Album[] | undefined): Record<string, Album[]> {
  const groups: Record<string, Album[]> = {};
  for (const album of albums ?? []) {
    const slug = album.type ?? 'other';
    (groups[slug] ??= []).push(album);
  }
  return groups;
}

function buildSections(albums: Album[] | undefined): Array<{ slug: string; label: string; albums: Album[] }> {
  const groups = groupByType(albums);
  const known = new Set(SECTION_ORDER.map((s) => s.slug));
  const ordered = SECTION_ORDER.map(({ slug, label }) => ({
    slug,
    label,
    albums: groups[slug] ?? [],
  }));
  const leftover = Object.entries(groups)
    .filter(([slug]) => !known.has(slug))
    .map(([slug, items]) => ({ slug, label: 'Other', albums: items }));
  return [...ordered, ...leftover].filter((s) => s.albums.length > 0);
}
```

- [ ] **Step 2: Update the header count**

In the same file, change the count line (currently `{artist.discography?.length ?? 0} albums`) to:

```tsx
{artist.discography?.length ?? 0} releases
```

- [ ] **Step 3: Replace the flat discography list with sections**

In the same file, replace the current block:

```tsx
<h2 className="text-lg font-medium tracking-tight mb-4">Discography</h2>
<div className="border-t border-border">
  {artist.discography?.map((album) => (
    <AlbumCard
      key={album.id}
      album={album}
      artistName={artist.name}
      isExpanded={expandedAlbum === album.id}
      onToggle={() =>
        setExpandedAlbum(expandedAlbum === album.id ? null : album.id)
      }
    />
  ))}
</div>
```

with:

```tsx
<h2 className="text-lg font-medium tracking-tight mb-4">Discography</h2>
<div className="space-y-8">
  {buildSections(artist.discography).map((section) => (
    <div key={section.slug}>
      <h3 className="text-base font-medium tracking-tight mb-3">{section.label}</h3>
      <div className="border-t border-border">
        {section.albums.map((album) => (
          <AlbumCard
            key={album.id}
            album={album}
            artistName={artist.name}
            isExpanded={expandedAlbum === album.id}
            onToggle={() =>
              setExpandedAlbum(expandedAlbum === album.id ? null : album.id)
            }
          />
        ))}
      </div>
    </div>
  ))}
</div>
```

`AlbumCard` and `TrackRow` are unchanged.

- [ ] **Step 4: Typecheck the client**

Run: `pnpm --filter @music-p2p/client build`
Expected: compiles cleanly (tsc + vite build).

- [ ] **Step 5: Run the full test suite**

Run: `pnpm test`
Expected: all workspace tests pass.

- [ ] **Step 6: Commit**

```bash
git add packages/client/src/components/artist/ArtistPage.tsx
git commit -m "feat(client): render discography in type-based sections"
```

---

### Task 5: Update AGENTS.md quirk notes

**Files:**
- Modify: `AGENTS.md`

**Interfaces:**
- Consumes: the feature as implemented.
- Produces: documentation of the new discography-sectioning behavior and the `Album.type` contract.

- [ ] **Step 1: Add a metadata-service quirk note**

In `AGENTS.md`, under the "Server quirks" or "Metadata" section, add a bullet:

```
- Artist discography is categorized by release-group type in `packages/metadata-service/src/artist.ts` (`categorizeReleaseGroup`): secondary type wins over primary (Live > Compilation > Remix > DJ-mix > Mixtape/Street > Demo > Spokenword > Interview > Audiobook > Audio drama > Field recording); untagged/unknown → `other`. Each `Album` in a discography carries a `type` slug (`album|ep|single|live|compilation|soundtrack|demo|remix|djmix|mixtape|spokenword|interview|audiobook|broadcast|other`); `ArtistPage.tsx` groups by it into fixed-order sections (Albums → EPs → Singles → Live albums → … → Other).
```

- [ ] **Step 2: Commit**

```bash
git add AGENTS.md
git commit -m "docs: note discography type sections in AGENTS.md"
```

---

## Self-Review Notes

- Spec coverage: shared type (Task 1), categorization rules + tests (Task 2), query/mapping (Task 3), client sections + count + helper extraction (Task 4), docs (Task 5). Out-of-scope items (`getAlbum` type, search/badges, hiding categories) are not implemented.
- No placeholders: every step has concrete code or a concrete run command.
- Type consistency: `Album.type?: string`, slug set matches between `PRIMARY_SLUGS`/`SECONDARY_PRIORITY` in Task 2, `mapDiscographyRow` in Task 3, and `SECTION_ORDER` in Task 4. `categorizeReleaseGroup(primaryType, secondaryTypes)` signature is identical where produced and consumed.
