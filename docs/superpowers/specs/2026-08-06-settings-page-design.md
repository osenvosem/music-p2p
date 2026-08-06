# Settings Page with Configurable Discography Categories

## Overview

Add a settings page reachable from a settings icon in the top header (right side). The
page is divided by category section. The first (and, for now, only) section is
**Discography**: a set of checkboxes controlling which release-type sections appear on
artist pages. By default only studio albums (the `album` type) are shown; the `album`
section is always visible and has no checkbox. The other 14 release types are toggleable,
all off by default, persisted in `localStorage`.

## Current behavior

- `packages/client/src/router.tsx` has three code-based routes: `/`, `/artist/$id`,
  `/album/$id`.
- `packages/client/src/components/layout/Header.tsx` is a sticky top bar with a logo link
  on the left and no right-side content.
- `packages/client/src/components/artist/ArtistPage.tsx` owns `SECTION_ORDER` (all 15
  slug→label pairs), `groupByType`, and `buildSections`; `AlbumCard` renders each album
  as a plain `Link` row.
- Persistence pattern: `playerStore` reads/writes `localStorage` manually with try/catch
  guards and prefixed keys (e.g. `player:shuffle`).
- Installed shadcn components: `button`, `card`, `input`, `sonner` (+ `LiveBadge`). No
  `Checkbox` yet.

## Changes

### 1. Shared section list (`packages/client/src/lib/discography.ts`)

Move `SECTION_ORDER` (all 15 entries, unchanged) out of `ArtistPage.tsx`. Export:

```ts
export const SECTION_ORDER: Array<{ slug: ReleaseType; label: string }>;
export const TOGGLEABLE_SECTIONS = SECTION_ORDER.filter((s) => s.slug !== 'album');
export function groupByType(albums: Album[] | undefined): Record<ReleaseType, Album[]>;
export function buildSections(
  albums: Album[] | undefined,
  visibleReleaseTypes: ReleaseType[]
): Array<{ slug: ReleaseType; label: string; albums: Album[] }>;
```

`buildSections` filters sections: a section renders iff `slug === 'album'` **or**
`visibleReleaseTypes` includes the slug. Unknown slugs (safety net) group into an
`other`-labeled trailing section, unchanged from today.

### 2. Settings store (`packages/client/src/stores/settingsStore.ts`)

New zustand store following the `playerStore` manual-localStorage pattern:

- Storage key: `settings:discographyTypes`, value: `JSON.stringify(string[])` of release
  slugs. `album` is never stored.
- Initial state: parsed from localStorage; absent/invalid → `[]` (albums-only default).
- `toggleReleaseType(type: ReleaseType)`: adds or removes `type` from
  `visibleReleaseTypes`, persists, updates state. If `type === 'album'`, it is ignored
  (album is never toggleable).
- All reads/writes wrapped in try/catch like `playerStore` (storage can throw in private
  mode).

```ts
interface SettingsState {
  visibleReleaseTypes: ReleaseType[];
  toggleReleaseType: (type: ReleaseType) => void;
}
```

### 3. Route (`packages/client/src/router.tsx`)

Add `settingsRoute` (`path: 'settings'`, component `SettingsPage`), add it to the
`routeTree`, and export it (for the Header link). Update `ArtistPage`/others only as
needed for the extracted module.

### 4. Header (`packages/client/src/components/layout/Header.tsx`)

Add a right-aligned settings link (lucide `Settings` icon) using `ml-auto`:

```tsx
<div className="ml-auto flex items-center">
  <Link
    to="/settings"
    className="p-2 text-muted-foreground hover:text-foreground transition-colors"
    aria-label="Settings"
  >
    <Settings className="h-5 w-5" strokeWidth={1.5} />
  </Link>
</div>
```

### 5. Settings page (`packages/client/src/components/settings/SettingsPage.tsx`)

- Container/heading conventions matching other pages (`container mx-auto px-4 py-8`).
- Category sections, starting with one: **Discography**.
- Discography section:
  - Description: studio albums are always shown; choose which other release types
    appear on artist pages.
  - One shadcn `Checkbox` per `TOGGLEABLE_SECTIONS` entry (14), each with a `<label>`.
    Checked state bound to `useSettingsStore`; `onCheckedChange` calls
    `toggleReleaseType`.

### 6. ArtistPage consumption

`ArtistPage.tsx` reads `useSettingsStore((s) => s.visibleReleaseTypes)` and passes it to
the imported `buildSections`. Remove the local `SECTION_ORDER`/`groupByType`/`buildSections`
definitions. `AlbumCard` stays in `ArtistPage.tsx`.

### 7. shadcn Checkbox

Add via `pnpm dlx shadcn@latest add checkbox` in `packages/client`. After adding, review
the generated file for shadcn rule compliance (radix base, `cn()`, lucide icon).

### 8. Testing

- New `packages/client/__tests__/settingsStore.test.ts`:
  - default is `[]` when storage absent
  - toggle adds then removes a type
  - toggle persists to localStorage (roundtrip: create store, toggle, re-read key)
  - toggle of `'album'` is ignored
  - invalid stored JSON falls back to `[]`
- New tests for the extracted `buildSections` visibility filter:
  - albums-only default (`[]`) hides EPs/Singles/Live/etc. and shows Albums
  - enabling `ep` shows the EPs section
  - unknown slug still buckets into the `other` section
  - ordering preserved (Albums → … → Other)
- Client `tsc -b` via `pnpm --filter @music-p2p/client build`; full `pnpm test` stays green.

### 9. Out of scope

- Additional settings sections (playback, etc.) — layout is extensible, only Discography
  is built.
- Server/metadata-service changes.
- Active-state indicator on the settings icon.
