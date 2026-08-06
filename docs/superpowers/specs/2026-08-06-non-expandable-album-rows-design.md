# Non-Expandable Discography Album Rows

## Overview

The artist page's discography sections currently render each album as a hand-rolled
expandable row: a `Link` to the album page, a chevron button that toggles an inline
tracklist, and an `expandedAlbum` state. Expand/collapse is redundant — the album page
already owns track rendering. This change makes each discography item a plain, clickable
`Link` row that navigates to the album page, removing the chevron, the expand state, and
the inline tracklist entirely.

## Current behavior

- `packages/client/src/components/artist/ArtistPage.tsx` holds:
  - `expandedAlbum` state + a chevron button with `preventDefault`/`stopPropagation`
    hacks to toggle without navigating (lines 55, 181-203).
  - `AlbumCard` (lines 143-220): a `Link` row plus `{isExpanded && <div>}` inline tracklist.
  - `TrackRow` (lines 222-320): the inline track-row renderer with player-store integration.
- The expanded `TrackRow` is the only use of `usePlayerStore`, `playTrack`, `PlayError`,
  and `showError` in this file.

## Changes

### 1. `packages/client/src/components/artist/ArtistPage.tsx`

- **Delete `TrackRow`** entirely (lines 222-320) — it only served the inline tracklist.
- **Replace `AlbumCard`** with a simple `Link` row:

```tsx
<Link
  to="/album/$id"
  params={{ id: album.id }}
  className="flex items-center gap-4 py-4 px-2 hover:bg-secondary transition-colors"
>
  <div className="size-12 shrink-0 overflow-hidden bg-muted rounded-sm">
    {album.imageUrl ? (
      <img src={album.imageUrl} alt={album.title} className="w-full h-full object-cover" />
    ) : (
      <div className="w-full h-full flex items-center justify-center text-muted-foreground text-sm">
        {album.title.charAt(0)}
      </div>
    )}
  </div>
  <div className="flex-1 min-w-0">
    <p className="text-sm font-medium truncate">{album.title}</p>
    <p className="text-xs text-muted-foreground">
      {album.year}
      {album.format && ` \u00B7 ${album.format}`}
    </p>
  </div>
</Link>
```

- **Remove** the `expandedAlbum` state and the chevron/toggle logic.
- **Drop stale imports**: `useState`, `Track`, `playTrack`, `PlayError`,
  `usePlayerStore`, `showError`. Keep `useEffect`, `Link`, `artistRoute`, `getArtist`,
  `useArtistStore`, and the `Album`/`ReleaseType` types.
- Update the section rendering to call the simplified row component (no
  `isExpanded`/`onToggle` props).

### 2. Styling

- `w-12 h-12` → `size-12`, `rounded` → `rounded-sm` (shadcn styling rules: equal
  dimensions use `size-*`; component shapes use semantic rounding).
- Keep the existing `hover:bg-secondary` affordance and `border-t border-border`
  section dividers.

### 3. shadcn component

No new shadcn component is added. A plain `Link` is the correct primitive for a
clickable navigation item; `Card` would be too heavy for a 500+ row section. The
installed `button`/`card` components are untouched.

### 4. Testing

- Client typecheck: `pnpm --filter @music-p2p/client build` (tsc + vite).
- Full suite: `pnpm test` — client suite has no ArtistPage tests; existing tests must
  stay green. Server/metadata-service suites are unaffected (no API change).

## Out of scope

- `AlbumPage.tsx` (owns tracklist + `LiveBadge` rendering).
- Metadata-service / server changes.
- Search results or any other consumer of `Album`/`Track`.
