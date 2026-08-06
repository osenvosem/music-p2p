# Non-Expandable Discography Album Rows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the hand-rolled expandable album rows on the artist page with plain clickable `Link` rows that navigate to the album page, removing the chevron, expand state, and inline tracklist.

**Architecture:** Single-file client change to `packages/client/src/components/artist/ArtistPage.tsx`. Delete the `TrackRow` component (its inline tracklist is redundant — `AlbumPage` owns track rendering), replace `AlbumCard`'s expandable structure with a simple `Link` row, remove the `expandedAlbum` state and chevron/toggle logic, and drop the now-unused player-store imports. No new shadcn component is added; a plain `Link` is the correct primitive for a clickable navigation item.

**Tech Stack:** React 19, TanStack Router (`Link`), Tailwind 4 (shadcn styling rules), TypeScript.

## Global Constraints

- Follow existing code style: no added comments unless required.
- shadcn styling rules in the modified markup: equal-width/height containers use `size-*` (not `w-* h-*`); no `space-y-*`/`space-x-*` (use `gap-*`); use `truncate` shorthand; semantic colors only.
- Section grouping (`buildSections`/`SECTION_ORDER`/`groupByType`), the `Album`/`ReleaseType` types, and the `border-t border-border` section dividers are unchanged.
- `AlbumPage.tsx` is out of scope. Metadata-service and server packages are untouched.
- Client typecheck via `pnpm --filter @music-p2p/client build`; full suite via `pnpm test`.
- No dependency additions, no new files.

---

### Task 1: Make discography album rows non-expandable links

**Files:**
- Modify: `packages/client/src/components/artist/ArtistPage.tsx`

**Interfaces:**
- Consumes: `Album` (with `imageUrl`, `title`, `year`, `format`) and `ReleaseType` from `@music-p2p/shared`; `artistRoute` from `@/router`; `getArtist` from `@/api`; `useArtistStore` from `@/stores/artistStore`; `Link` from `@tanstack/react-router`.
- Produces: `ArtistPage` renders discography as fixed-order sections of clickable album rows; `AlbumCard` still exists as a component but takes only `album` and renders a `Link` to `/album/$id`.

- [ ] **Step 1: Replace the import block**

Replace the current imports (lines 1-9) with:

```ts
import { useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { artistRoute } from '@/router';
import { getArtist } from '@/api';
import { useArtistStore } from '@/stores/artistStore';
import type { Album, ReleaseType } from '@music-p2p/shared';
```

This drops `useState`, `Track`, `playTrack`, `PlayError`, `usePlayerStore`, and `showError` — all only used by the removed inline tracklist.

- [ ] **Step 2: Remove the `expandedAlbum` state**

In `ArtistPage()`, change:

```ts
  const { artist, setArtist, setLoading, setError, isLoading } = useArtistStore();
  const [expandedAlbum, setExpandedAlbum] = useState<string | null>(null);
```

to:

```ts
  const { artist, setArtist, setLoading, setError, isLoading } = useArtistStore();
```

- [ ] **Step 3: Simplify the section rendering**

In `ArtistPage()`'s JSX, replace the album mapping block (currently passes `isExpanded`/`onToggle`/`artistName`):

```tsx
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
```

with:

```tsx
            <div className="border-t border-border">
              {section.albums.map((album) => (
                <AlbumCard key={album.id} album={album} />
              ))}
            </div>
```

- [ ] **Step 4: Replace the `AlbumCard` component**

Replace the entire `AlbumCard` function (currently lines ~143-220) with:

```tsx
function AlbumCard({ album }: { album: Album }) {
  return (
    <div className="border-b border-border">
      <Link
        to="/album/$id"
        params={{ id: album.id }}
        className="flex items-center gap-4 py-4 px-2 hover:bg-secondary transition-colors"
      >
        <div className="size-12 shrink-0 overflow-hidden bg-muted rounded-sm">
          {album.imageUrl ? (
            <img
              src={album.imageUrl}
              alt={album.title}
              className="w-full h-full object-cover"
            />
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
    </div>
  );
}
```

- [ ] **Step 5: Delete the `TrackRow` component**

Remove the entire `TrackRow` function (currently lines ~222-320) — from `function TrackRow({` through its closing `}` before the end of the file. It served only the removed inline tracklist.

- [ ] **Step 6: Verify the file has no leftover references**

Run: `rg -n "expandedAlbum|TrackRow|playTrack|usePlayerStore|showError|Track" packages/client/src/components/artist/ArtistPage.tsx`
Expected: no matches.

- [ ] **Step 7: Typecheck the client**

Run: `pnpm --filter @music-p2p/client build`
Expected: compiles cleanly (tsc + vite build).

- [ ] **Step 8: Run the full test suite**

Run: `pnpm test`
Expected: all workspace tests pass (metadata-service 56 passed/12 skipped, client 48 passed, server 61 passed). Note: server tests may dirty the tracked `packages/data/music-p2p.db` (known behavior per AGENTS.md) — leave that file uncommitted.

- [ ] **Step 9: Commit**

```bash
git add packages/client/src/components/artist/ArtistPage.tsx
git commit -m "feat(client): render discography albums as plain clickable links"
```

---

## Self-Review Notes

- Spec coverage: `TrackRow` deletion (Task 1 Step 5), `AlbumCard` → plain `Link` row with `size-12`/`rounded-sm` (Step 4), `expandedAlbum` state removed (Step 2), stale imports dropped (Step 1), section rendering updated (Step 3). Styling rules (`size-*`, `gap-*`, `truncate`, semantic colors) applied in Step 4. No new shadcn component, no new files, no deps. `AlbumPage` untouched.
- No placeholders: every step has concrete code or a concrete command.
- Type consistency: `AlbumCard` takes `{ album: Album }`; `buildSections` still returns `Array<{ slug: ReleaseType; label: string; albums: Album[] }>`; `Album`/`ReleaseType` imports retained; removed imports (`Track`, player store) have no remaining uses (verified in Step 6).
