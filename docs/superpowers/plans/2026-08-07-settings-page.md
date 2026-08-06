# Settings Page + Configurable Discography Categories Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `/settings` page reachable from a settings icon in the header's right side, whose Discography section lets users choose which release-type sections appear on artist pages. By default only studio albums (`album`) show; `album` is always visible, the other 14 types are toggleable via shadcn Checkboxes and persisted to localStorage.

**Architecture:** Extract the section list + grouping helpers from `ArtistPage.tsx` into a shared pure module (`src/lib/discography.ts`) so the artist page and settings page share one slug→label source of truth. Add a new zustand `settingsStore` persisting the visible non-album release types to `localStorage` (manual key pattern, like `playerStore`). Add a `/settings` route + `SettingsPage` (shadcn `Checkbox` per toggleable type) and a settings `Link` in `Header`. `ArtistPage` reads the store and passes it to `buildSections`, which gains a visibility filter.

**Tech Stack:** React 19, TanStack Router, Zustand, shadcn/ui (radix base), Tailwind 4, lucide-react, TypeScript, Vitest.

## Global Constraints

- Follow existing code style: no added comments unless required.
- shadcn rules: equal dimensions use `size-*`; use `gap-*` not `space-y-*`/`space-x-*`; use `truncate` shorthand; semantic colors only; icons in components get no sizing classes beyond component defaults.
- The `album` slug is always visible and never stored or toggleable.
- Persistence key: `settings:discographyTypes`, value `JSON.stringify(string[])` of release slugs. All localStorage reads/writes wrapped in try/catch (private-mode safe), mirroring `playerStore`.
- `SECTION_ORDER` (all 15 slug→label pairs) is unchanged in content/order; `TOGGLEABLE_SECTIONS` is `SECTION_ORDER` minus `album`.
- `AlbumPage.tsx` is out of scope. Metadata-service and server packages are untouched.
- Client typecheck via `pnpm --filter @music-p2p/client build`; full suite via `pnpm test`.
- No dependency additions beyond the shadcn `checkbox` component files.

---

### Task 1: Extract shared discography module

**Files:**
- Create: `packages/client/src/lib/discography.ts`
- Modify: `packages/client/src/components/artist/ArtistPage.tsx`
- Test: `packages/client/__tests__/discography.test.ts`

**Interfaces:**
- Consumes: `Album`, `ReleaseType` from `@music-p2p/shared`.
- Produces: `SECTION_ORDER: Array<{ slug: ReleaseType; label: string }>`, `TOGGLEABLE_SECTIONS: Array<{ slug: ReleaseType; label: string }>`, `groupByType(albums)`, `buildSections(albums, visibleReleaseTypes)` — consumed by Task 4 (SettingsPage) and Task 5 (ArtistPage wiring).

- [ ] **Step 1: Write the failing tests**

Create `packages/client/__tests__/discography.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildSections, TOGGLEABLE_SECTIONS } from '../src/lib/discography';
import type { Album, ReleaseType } from '@music-p2p/shared';

function makeAlbum(id: string, type: ReleaseType): Album {
  return {
    id,
    title: `Album ${id}`,
    source: 'musicbrainz',
    artist: 'Metallica',
    artistId: 'a1',
    tracklist: [],
    type,
  };
}

const albums: Album[] = [
  makeAlbum('1', 'album'),
  makeAlbum('2', 'ep'),
  makeAlbum('3', 'single'),
  makeAlbum('4', 'live'),
];

describe('TOGGLEABLE_SECTIONS', () => {
  it('excludes album and keeps the other 14 slugs', () => {
    const slugs = TOGGLEABLE_SECTIONS.map((s) => s.slug);
    expect(slugs).not.toContain('album');
    expect(slugs).toHaveLength(14);
    expect(slugs).toContain('ep');
    expect(slugs).toContain('single');
    expect(slugs).toContain('live');
  });
});

describe('buildSections', () => {
  it('shows only the album section when nothing is visible', () => {
    const sections = buildSections(albums, []);
    expect(sections.map((s) => s.slug)).toEqual(['album']);
    expect(sections[0].albums).toHaveLength(1);
  });

  it('shows a section when its type is in visibleReleaseTypes', () => {
    const sections = buildSections(albums, ['ep', 'live']);
    expect(sections.map((s) => s.slug)).toEqual(['album', 'ep', 'live']);
    expect(sections.find((s) => s.slug === 'ep')!.albums).toHaveLength(1);
  });

  it('keeps fixed order Albums → EPs → Singles → Live regardless of input order', () => {
    const sections = buildSections(albums, ['live', 'single', 'ep']);
    expect(sections.map((s) => s.slug)).toEqual(['album', 'ep', 'single', 'live']);
  });

  it('buckets unknown slugs into an other-labeled trailing section', () => {
    const withUnknown = [...albums, { ...makeAlbum('5', 'bogus' as ReleaseType) }];
    const sections = buildSections(withUnknown, []);
    const last = sections[sections.length - 1];
    expect(last.label).toBe('Other');
    expect(last.albums).toHaveLength(1);
  });

  it('returns an empty array when albums is undefined', () => {
    expect(buildSections(undefined, [])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/client test`
Expected: FAIL — `cannot find module '../src/lib/discography'`.

- [ ] **Step 3: Create `packages/client/src/lib/discography.ts`**

```ts
import type { Album, ReleaseType } from '@music-p2p/shared';

export const SECTION_ORDER: Array<{ slug: ReleaseType; label: string }> = [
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

export const TOGGLEABLE_SECTIONS = SECTION_ORDER.filter((s) => s.slug !== 'album');

export function groupByType(albums: Album[] | undefined): Record<ReleaseType, Album[]> {
  const groups = {} as Record<ReleaseType, Album[]>;
  for (const album of albums ?? []) {
    const slug = album.type ?? 'other';
    (groups[slug] ??= []).push(album);
  }
  return groups;
}

export function buildSections(
  albums: Album[] | undefined,
  visibleReleaseTypes: ReleaseType[]
): Array<{ slug: ReleaseType; label: string; albums: Album[] }> {
  const groups = groupByType(albums);
  const known = new Set(SECTION_ORDER.map((s) => s.slug));
  const ordered = SECTION_ORDER.map(({ slug, label }) => ({
    slug,
    label,
    albums: groups[slug] ?? [],
  })).filter((s) => s.slug === 'album' || visibleReleaseTypes.includes(s.slug));
  const leftover = Object.entries(groups)
    .filter(([slug]) => !known.has(slug as ReleaseType))
    .map(([slug, items]) => ({ slug: slug as ReleaseType, label: 'Other', albums: items }));
  return [...ordered, ...leftover].filter((s) => s.albums.length > 0);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS.

- [ ] **Step 5: Update `ArtistPage.tsx` to consume the module**

In `packages/client/src/components/artist/ArtistPage.tsx`:
- Delete the local `SECTION_ORDER`, `groupByType`, and `buildSections` definitions (they're now in `@/lib/discography`).
- Add the import:

```ts
import { buildSections } from '@/lib/discography';
```

- Update the call site (currently `buildSections(artist.discography)`):

```tsx
{buildSections(artist.discography, []).map((section) => (
```

(Passing `[]` keeps the current albums-only behavior; Task 5 replaces it with the store value.)

- [ ] **Step 6: Typecheck and run tests**

Run: `pnpm --filter @music-p2p/client build && pnpm test`
Expected: compiles cleanly; all workspace tests pass.

- [ ] **Step 7: Commit**

```bash
git add packages/client/src/lib/discography.ts packages/client/src/components/artist/ArtistPage.tsx packages/client/__tests__/discography.test.ts
git commit -m "feat(client): extract shared discography sections module with visibility filter"
```

---

### Task 2: Settings store

**Files:**
- Create: `packages/client/src/stores/settingsStore.ts`
- Test: `packages/client/__tests__/settingsStore.test.ts`

**Interfaces:**
- Consumes: `ReleaseType` from `@music-p2p/shared`; `SECTION_ORDER` from `@/lib/discography` (Task 1).
- Produces: `useSettingsStore` with `{ visibleReleaseTypes: ReleaseType[]; toggleReleaseType(type: ReleaseType): void }` and exported `loadVisibleTypes(): ReleaseType[]` — consumed by Task 4 (SettingsPage) and Task 5 (ArtistPage).

- [ ] **Step 1: Write the failing tests**

Create `packages/client/__tests__/settingsStore.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { useSettingsStore, loadVisibleTypes } from '../src/stores/settingsStore';
import type { ReleaseType } from '@music-p2p/shared';

const KEY = 'settings:discographyTypes';

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.setState({ visibleReleaseTypes: [] });
});

describe('settingsStore', () => {
  it('defaults to no visible types when storage is absent', () => {
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual([]);
  });

  it('toggles a type on then off', () => {
    useSettingsStore.getState().toggleReleaseType('live');
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual(['live']);
    useSettingsStore.getState().toggleReleaseType('live');
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual([]);
  });

  it('persists the selection to localStorage', () => {
    useSettingsStore.getState().toggleReleaseType('live');
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')).toEqual(['live']);
  });

  it('loads an existing selection from localStorage', () => {
    localStorage.setItem(KEY, JSON.stringify(['single', 'ep']));
    expect(loadVisibleTypes()).toEqual(['single', 'ep']);
  });

  it('ignores toggling the album type', () => {
    useSettingsStore.getState().toggleReleaseType('album' as ReleaseType);
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual([]);
  });
});

describe('loadVisibleTypes', () => {
  it('returns an empty array when storage is absent', () => {
    expect(loadVisibleTypes()).toEqual([]);
  });

  it('returns an empty array when stored JSON is invalid', () => {
    localStorage.setItem(KEY, '{not json');
    expect(loadVisibleTypes()).toEqual([]);
  });

  it('drops non-array and unknown values, and the album slug', () => {
    localStorage.setItem(KEY, JSON.stringify(['album', 'bogus', 'live', 42]));
    expect(loadVisibleTypes()).toEqual(['live']);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/client test`
Expected: FAIL — `cannot find module '../src/stores/settingsStore'`.

- [ ] **Step 3: Create `packages/client/src/stores/settingsStore.ts`**

```ts
import { create } from 'zustand';
import type { ReleaseType } from '@music-p2p/shared';
import { SECTION_ORDER } from '@/lib/discography';

const STORAGE_KEY = 'settings:discographyTypes';

function loadVisibleTypes(): ReleaseType[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const knownSlugs = new Set<string>(SECTION_ORDER.map((s) => s.slug));
    return parsed.filter(
      (t): t is ReleaseType => typeof t === 'string' && t !== 'album' && knownSlugs.has(t)
    );
  } catch {
    return [];
  }
}
```

(make sure `loadVisibleTypes` is exported: `export function loadVisibleTypes(): ReleaseType[] {`)

function saveVisibleTypes(types: ReleaseType[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(types));
  } catch {
    // storage unavailable (private mode) — preference not persisted
  }
}

interface SettingsState {
  visibleReleaseTypes: ReleaseType[];
  toggleReleaseType: (type: ReleaseType) => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  visibleReleaseTypes: loadVisibleTypes(),
  toggleReleaseType: (type) => {
    if (type === 'album') return;
    set((state) => {
      const next = state.visibleReleaseTypes.includes(type)
        ? state.visibleReleaseTypes.filter((t) => t !== type)
        : [...state.visibleReleaseTypes, type];
      saveVisibleTypes(next);
      return { visibleReleaseTypes: next };
    });
  },
}));
```

The `loadVisibleTypes` filter validates each stored slug against the `SECTION_ORDER` slugs (excluding `album`), so garbage or unknown entries are dropped on load.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test`
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `pnpm --filter @music-p2p/client build`
Expected: compiles cleanly.

- [ ] **Step 6: Commit**

```bash
git add packages/client/src/stores/settingsStore.ts packages/client/__tests__/settingsStore.test.ts
git commit -m "feat(client): add persisted settings store for discography types"
```

---

### Task 3: Add shadcn Checkbox component

**Files:**
- Create: `packages/client/src/components/ui/checkbox.tsx` (via shadcn CLI)

**Interfaces:**
- Consumes: nothing (standalone shadcn component).
- Produces: `Checkbox` (radix-based, with `checked`/`onCheckedChange`/`id` props) — consumed by Task 4.

- [ ] **Step 1: Add the component**

Run: `pnpm dlx shadcn@latest add checkbox`
(workdir: `packages/client`)
Expected: creates `packages/client/src/components/ui/checkbox.tsx`; no other files change (the `@radix-ui/react-checkbox` dependency is added to package.json).

- [ ] **Step 2: Review the generated component**

Read `packages/client/src/components/ui/checkbox.tsx`. Verify it:
- imports `* as React`, `@radix-ui/react-checkbox`, `cn` from `@/lib/utils`, and a `Check` icon from `lucide-react`;
- exports `Checkbox` as a `React.forwardRef`;
- uses `cn(...)` for conditional classes;
- uses semantic tokens (`bg-primary`, `text-primary-foreground`, etc.) with no raw hex colors or `dark:` overrides.

Report any deviations in your report.

- [ ] **Step 3: Typecheck**

Run: `pnpm --filter @music-p2p/client build`
Expected: compiles cleanly.

- [ ] **Step 4: Commit**

Check which files changed first: `git status --short` in `packages/client`. The new `checkbox.tsx`, `package.json` (new `@radix-ui/react-checkbox` dep), and the root `pnpm-lock.yaml` (at repo root) should be staged; stage exactly what `git status` shows for this task:

```bash
git add packages/client/src/components/ui/checkbox.tsx packages/client/package.json pnpm-lock.yaml
git commit -m "feat(client): add shadcn checkbox component"
```

---

### Task 4: Settings page, route, and header link

**Files:**
- Create: `packages/client/src/components/settings/SettingsPage.tsx`
- Modify: `packages/client/src/router.tsx`
- Modify: `packages/client/src/components/layout/Header.tsx`

**Interfaces:**
- Consumes: `TOGGLEABLE_SECTIONS` from `@/lib/discography` (Task 1), `useSettingsStore` from `@/stores/settingsStore` (Task 2), `Checkbox` from `@/components/ui/checkbox` (Task 3).
- Produces: `settingsRoute` exported from `@/router` (consumed by Header in this task; no later task depends on it).

- [ ] **Step 1: Create `packages/client/src/components/settings/SettingsPage.tsx`**

```tsx
import { useSettingsStore } from '@/stores/settingsStore';
import { TOGGLEABLE_SECTIONS } from '@/lib/discography';
import { Checkbox } from '@/components/ui/checkbox';

export function SettingsPage() {
  const visibleReleaseTypes = useSettingsStore((s) => s.visibleReleaseTypes);
  const toggleReleaseType = useSettingsStore((s) => s.toggleReleaseType);

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <h1 className="text-2xl font-medium tracking-tight mb-8">Settings</h1>

      <section className="mb-10">
        <h2 className="text-lg font-medium tracking-tight mb-1">Discography</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Choose which release types appear on artist pages. Studio albums are always shown.
        </p>
        <div className="flex flex-col gap-3">
          {TOGGLEABLE_SECTIONS.map(({ slug, label }) => (
            <label key={slug} className="flex items-center gap-3 cursor-pointer">
              <Checkbox
                id={`discography-${slug}`}
                checked={visibleReleaseTypes.includes(slug)}
                onCheckedChange={() => toggleReleaseType(slug)}
              />
              <span className="text-sm">{label}</span>
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
```

- [ ] **Step 2: Register the route**

In `packages/client/src/router.tsx`, add the import, route, tree registration, and export:

```ts
import { SettingsPage } from './components/settings/SettingsPage';

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'settings',
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([indexRoute, artistRoute, albumRoute, settingsRoute]);

export { router, artistRoute, albumRoute, settingsRoute };
```

- [ ] **Step 3: Add the header settings link**

In `packages/client/src/components/layout/Header.tsx`, add the `Settings` icon import and the right-aligned link. The header's inner flex currently has only the logo; add `ml-auto`:

```tsx
import { Link } from '@tanstack/react-router';
import { useSearchStore } from '@/stores/searchStore';
import { Music, Settings } from 'lucide-react';

export function Header() {
  const { clearSearch } = useSearchStore();

  return (
    <header className="sticky top-0 z-50 w-full glass-strong">
      <div className="flex h-16 items-center px-6 lg:px-8">
        <Link
          to="/"
          onClick={clearSearch}
          className="flex items-center gap-2.5 text-foreground hover:opacity-80 transition-opacity"
        >
          <Music className="h-5 w-5" strokeWidth={1.5} />
          <span className="text-sm font-semibold tracking-tight">Music P2P</span>
        </Link>
        <div className="ml-auto flex items-center">
          <Link
            to="/settings"
            className="p-2 text-muted-foreground hover:text-foreground transition-colors"
            aria-label="Settings"
          >
            <Settings className="h-5 w-5" strokeWidth={1.5} />
          </Link>
        </div>
      </div>
    </header>
  );
}
```

- [ ] **Step 4: Typecheck and run tests**

Run: `pnpm --filter @music-p2p/client build && pnpm test`
Expected: compiles cleanly; all workspace tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/settings/SettingsPage.tsx packages/client/src/router.tsx packages/client/src/components/layout/Header.tsx
git commit -m "feat(client): add settings page and header link"
```

---

### Task 5: Wire the settings store into the artist page

**Files:**
- Modify: `packages/client/src/components/artist/ArtistPage.tsx`

**Interfaces:**
- Consumes: `useSettingsStore` from `@/stores/settingsStore` (Task 2), `buildSections` from `@/lib/discography` (Task 1).
- Produces: artist page whose sections are filtered by the user's discography preference.

- [ ] **Step 1: Read the store in `ArtistPage`**

In `packages/client/src/components/artist/ArtistPage.tsx`, add the import and read the store inside `ArtistPage()`:

```ts
import { useSettingsStore } from '@/stores/settingsStore';
```

```tsx
export function ArtistPage() {
  const { id } = artistRoute.useParams();
  const { artist, setArtist, setLoading, setError, isLoading } = useArtistStore();
  const visibleReleaseTypes = useSettingsStore((s) => s.visibleReleaseTypes);
  // ...
```

- [ ] **Step 2: Pass it to `buildSections`**

Update the call site from `buildSections(artist.discography, [])` to:

```tsx
{buildSections(artist.discography, visibleReleaseTypes).map((section) => (
```

- [ ] **Step 3: Typecheck and run tests**

Run: `pnpm --filter @music-p2p/client build && pnpm test`
Expected: compiles cleanly; all workspace tests pass.

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/components/artist/ArtistPage.tsx
git commit -m "feat(client): filter artist discography by settings preference"
```

---

## Self-Review Notes

- Spec coverage: shared module + visibility filter (Task 1), settings store + persistence (Task 2), shadcn Checkbox (Task 3), settings page/route/header (Task 4), ArtistPage wiring (Task 5). Out-of-scope items (extra sections, server changes, active-state indicator) are not implemented.
- No placeholders: every step has concrete code or a concrete command.
- Type consistency: `SECTION_ORDER`/`TOGGLEABLE_SECTIONS`/`groupByType`/`buildSections(albums, visibleReleaseTypes)` signatures are identical where produced (Task 1) and consumed (Tasks 4-5); `useSettingsStore`'s `visibleReleaseTypes: ReleaseType[]` + `toggleReleaseType(type)` matches between Tasks 2, 4, and 5; `settingsRoute` export consumed by Header in Task 4.
- The `buildSections` unknown-slug safety net and the album-always-visible rule are preserved from the previous feature.
