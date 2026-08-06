# Sectioned Band Discography

## Overview

The artist page currently renders the full discography as a single flat, year-sorted list.
This change divides it into sections by release-group type, in a fixed order:
**Albums → EPs → Singles → Live albums → Compilations → Soundtracks → Demos → Remixes →
DJ mixes → Mixtapes → Spoken word → Interviews → Audiobooks → Broadcasts → Other**.

Categorization happens in `metadata-service` (the owner of all MusicBrainz-specific logic),
which exposes a `type` field on each discography `Album` entry. The client merely groups by
that field and renders sections in order.

## Current behavior

- `packages/metadata-service/src/artist.ts` queries MusicBrainz `release_group` rows for an
  artist and maps each to an `Album` via `mapDiscographyRow()`, sorted by year then title.
  The query selects no release-group type information.
- `packages/client/src/components/artist/ArtistPage.tsx` renders `artist.discography` as one
  flat `<div className="border-t border-border">` list of expandable `AlbumCard`s.
- The header shows `{artist.discography?.length ?? 0} albums`.

## Changes

### 1. Shared type (`packages/shared/src/types.ts`)

Add an optional `type` to `Album`:

```ts
type?: string; // 'album' | 'ep' | 'single' | 'live' | 'compilation' | 'soundtrack' |
               // 'demo' | 'remix' | 'djmix' | 'mixtape' | 'spokenword' | 'interview' |
               // 'audiobook' | 'broadcast' | 'other'
```

- Populated on discography entries by metadata-service.
- Left undefined for album lookups via `getAlbum` (out of scope for now).
- Name `type` is intentional: it is distinct from `Track.type_` and from
  `MusicResult.type` (which is 'artist' | 'album' | 'track' | 'release').

### 2. Categorization in metadata-service (`packages/metadata-service/src/artist.ts`)

Add a pure, unit-tested function:

```ts
function categorizeReleaseGroup(primaryType: string | null, secondaryTypes: string[]): string
```

Rules, in priority order:

1. **Secondary type wins over primary.** Pick the first secondary type found in this priority
   list: `Live > Compilation > Remix > DJ-mix > Mixtape/Street > Demo > Spokenword >
   Interview > Audiobook > Audio drama > Field recording`. Map to the slug
   (`'live'`, `'compilation'`, `'remix'`, `'djmix'`, `'mixtape'`, `'demo'`, `'spokenword'`,
   `'interview'`, `'audiobook'`, `'other'` for the last two).
2. **Primary type fallback.** No secondary types → map primary type name to slug
   (`'album'`, `'ep'`, `'single'`, `'live'`, `'compilation'`, `'soundtrack'`, `'demo'`,
   `'remix'`, `'djmix'`, `'mixtape'`, `'spokenword'`, `'interview'`, `'audiobook'`,
   `'broadcast'`, `'other'`).
3. **Untagged → `'other'`.** No primary type at all, or MB's explicit "Other" type → `'other'`.

SQL: extend the discography query in `getArtist()` with two joins:

- `LEFT JOIN musicbrainz.release_group_primary_type` on `rg.type` to get the primary type name.
- A `LEFT JOIN LATERAL` aggregating `release_group_secondary_type_join` →
  `release_group_secondary_type` names via `string_agg(name, ',' ORDER BY child_order)`.

`mapDiscographyRow()` gains the mapped `type` field on the returned `Album`.

### 3. Client (`packages/client/src/components/artist/ArtistPage.tsx`)

- Group `artist.discography` by `album.type`.
- Render a section header (h2, matching the existing `text-lg font-medium tracking-tight`)
  per group, only when non-empty, in the fixed order above.
- Each section renders the existing year-sorted `AlbumCard` list; the expanded-tracklist
  behavior is unchanged.
- Header count becomes "X releases" (was "X albums").
- Extract the section rendering into a small helper so the page stays readable.

Section order and labels (fixed):

| Slug | Label |
|------|-------|
| `album` | Albums |
| `ep` | EPs |
| `single` | Singles |
| `live` | Live albums |
| `compilation` | Compilations |
| `soundtrack` | Soundtracks |
| `demo` | Demos |
| `remix` | Remixes |
| `djmix` | DJ mixes |
| `mixtape` | Mixtapes |
| `spokenword` | Spoken word |
| `interview` | Interviews |
| `audiobook` | Audiobooks |
| `broadcast` | Broadcasts |
| `other` | Other |

Unknown slugs render in an `other`-like trailing position as a safety net (should not happen
given metadata-service guarantees a known set).

### 4. Testing

- metadata-service: new unit tests for `categorizeReleaseGroup` covering secondary-wins,
  primary fallback, untagged → 'other', and multi-secondary priority (e.g. Live over
  Compilation).
- metadata-service: update `mapDiscographyRow` and `getArtist` fake-pool tests to include
  the new type columns.
- Server: no changes (proxy passes the payload through unchanged).
- Client: no existing ArtistPage tests; none added.

## Out of scope

- Populating `type` on `getAlbum` album lookups.
- Using the type anywhere else (search results, album page badges).
- Filtering or hiding any category (all release groups remain visible, including "Other").
