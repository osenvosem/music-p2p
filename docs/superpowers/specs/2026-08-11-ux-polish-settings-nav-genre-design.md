# UX polish: discography select-all, header history nav, artist genre

## Overview

Three small client-facing changes:

1. **Settings → Discography**: "Select all" / "Deselect all" buttons that bulk-toggle
   which release-type sections appear on artist pages.
2. **Header**: browser-style back/forward arrow buttons that walk the TanStack Router
   history stack.
3. **Artist page**: replace the "Also known as: <aliases>" line with the band's top
   genres (up to 3) from MusicBrainz.

## 1. Discography Select all / Deselect all

### Current behavior

`SettingsPage.tsx` renders one `Checkbox` per `TOGGLEABLE_SECTIONS` entry
(all `SECTION_ORDER` slugs except `album`). Each toggles a single slug in
`settingsStore.visibleReleaseTypes` via `toggleReleaseType`. Studio albums
(`album`) are never toggleable and always render.

### Changes

**`packages/client/src/stores/settingsStore.ts`**

Add one action:

```ts
setVisibleTypes: (types: ReleaseType[]) => void
```

- Clamps the input to known toggleable slugs (defensive; mirror the filter in
  `loadVisibleTypes`).
- Persists via the existing `saveVisibleTypes` and `set({ visibleReleaseTypes })`.

**`packages/client/src/components/settings/SettingsPage.tsx`**

A row of two small buttons below the Discography description, above the checkbox list:

- **Select all** → `setVisibleTypes(TOGGLEABLE_SECTIONS.map((s) => s.slug))`
- **Deselect all** → `setVisibleTypes([])`

Style matches the existing theme segmented control (`text-sm`, `rounded-md`,
`border`, muted foreground, hover).

### i18n

New keys in all 20 locale JSON files (`en` is the source of truth):

- `settings.selectAll`: "Select all"
- `settings.deselectAll`: "Deselect all"

The locale-parity test (`packages/client/__tests__/i18n.test.ts`) requires every
`en.json` key to exist in all locales, so all 20 files are touched.

## 2. Header back/forward arrows

### Current behavior

`Header.tsx` shows the logo on the left and user actions on the right. The app is an
SPA using TanStack Router; there are no history navigation controls.

### Changes

**`packages/client/src/components/layout/Header.tsx`**

Two icon buttons (`ChevronLeft`, `ChevronRight` from lucide-react) placed between the
logo and the user-actions cluster. Styling matches the existing icon links
(`p-2 text-muted-foreground hover:text-foreground transition-colors`), plus a
`disabled:opacity-40 disabled:pointer-events-none` state.

- Back calls `router.history.back()`, forward calls `router.history.forward()`.

**`useHistoryNav` hook, colocated in `Header.tsx`**

A small hook using `useRouter()` from `@tanstack/react-router`:

```ts
const router = useRouter();
```

- Computes `canBack` / `canForward` from the history cursor:
  `index = router.history.location.state.__TSR_index`, `canBack = index > 0`,
  `canForward = index < router.history.length - 1`.
- Subscribes to `router.history.subscribe(...)` (fires for router navigations AND
  native browser back/forward via popstate) to recompute on every navigation,
  cleaning up on unmount.
- Returns `{ canBack, canForward, back, forward }`.

### i18n

New keys in all 20 locales:

- `nav.back`: "Back" (aria-label / title)
- `nav.forward`: "Forward" (aria-label / title)

## 3. Artist page: "Also known as" → genre

### Current behavior

`ArtistPage.tsx:67-71` renders the aliases line:

```tsx
{artist.aliases && artist.aliases.length > 0 && (
  <p className="text-xs text-muted-foreground">
    {t('artist.alsoKnownAs', { names: artist.aliases.join(', ') })}
  </p>
)}
```

`metadata-service`'s `getArtist` returns `aliases` (from `artist_alias`) but no genre
data. The MusicBrainz mirror already loads the `artist_tag`, `tag`, and `genre`
tables, so no schema/Docker change is needed.

### Changes

**`packages/metadata-service/src/artist.ts` (`getArtist`)**

Add a third query after the alias query:

```sql
SELECT g.name
  FROM musicbrainz.artist_tag at
  JOIN musicbrainz.genre g ON g.id = at.tag
 WHERE at.artist = $1
 ORDER BY at.count DESC, g.name
 LIMIT 3
```

Return `genres: genreRes.rows.map((r: any) => r.name)` on the artist object.
`genre.id` equals `tag.id` in the MusicBrainz schema (a genre is a promoted tag).

**`packages/shared/src/types.ts`**

Add optional `genres?: string[]` to `Artist`. The server proxies the artist response
typed as `Artist`, so the field flows through with no server changes.

**`packages/client/src/components/artist/ArtistPage.tsx`**

- Remove the aliases block (the `alsoKnownAs` translation and `artist.aliases` usage).
- Render the genre line in the same muted small-text style when `artist.genres?.length`:

```tsx
{artist.genres && artist.genres.length > 0 && (
  <p className="text-xs text-muted-foreground mb-1">
    {t('artist.genres', { genres: artist.genres.join(', ') })}
  </p>
)}
```

`aliases` stays in the API payload (backwards compatible); it is just no longer
rendered.

### i18n

New key in all 20 locales:

- `artist.genres`: "Genre: {{genres}}"

The old `artist.alsoKnownAs` key is removed from `en.json` (and all locales).

## Testing

- **metadata-service** (`__tests__/artist.test.ts`): extend the `getArtist` fake-pool
  tests with a `FROM musicbrainz.artist_tag` pattern returning genre rows; assert
  `artist.genres` is populated and omitted when empty. Update the route test's
  `routePool` to serve the new query.
- **client i18n** parity test keeps all 20 locales in sync automatically; run the full
  client suite.
- **client** no component tests exist for SettingsPage/ArtistPage/Header; none added.
  Verify manually via `pnpm dev`.

## Out of scope

- Editing/curating genres.
- Showing genre on album or search pages.
- Removing `aliases` from the metadata-service / shared payloads (kept for
  compatibility).
- A "can go forward" API beyond the index/length heuristic (TanStack exposes
  `canGoBack()` only).
