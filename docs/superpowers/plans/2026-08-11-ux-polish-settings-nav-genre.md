# UX Polish (Settings select-all, Header history nav, Artist genre) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add "Select all"/"Deselect all" to Settings→Discography, browser-style back/forward arrows to the header, and replace the artist page's "Also known as" line with the band's top genres.

**Architecture:** Three independent client changes. The genre feature requires a new query in `metadata-service` (`getArtist`) against MusicBrainz `artist_tag`/`genre` tables plus a new optional `genres` field on the shared `Artist` type; the server proxy passes it through untouched. Settings and header changes are pure client work in the zustand settings store and TanStack Router history.

**Tech Stack:** TypeScript, pnpm monorepo (`@music-p2p/*`), Express (metadata-service), Drizzle/better-sqlite3 (server, untouched), React 19 + TanStack Router + Zustand + i18next (client), Vitest.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-11-ux-polish-settings-nav-genre-design.md`
- i18n parity test (`packages/client/__tests__/i18n.test.ts`) requires **every key in `en.json` to exist in all 20 locale files** with non-empty string values. Extra keys in a locale are allowed.
- `artist` (`album` slug) is never toggleable and always visible in discography.
- `genre.id` equals `tag.id` in the MusicBrainz schema (a genre is a promoted tag).
- No schema/Docker changes needed — `artist_tag` and `genre` tables are already loaded by the mirror.
- Run package tests with `pnpm --filter @music-p2p/<pkg> test`; typecheck client with `pnpm --filter @music-p2p/client exec tsc -b`. Shared types must be rebuilt (`pnpm --filter @music-p2p/shared build`) after `shared/src/types.ts` changes so `client`/`server` see them.
- Repo style: no code comments; follow existing formatting; use existing i18n keys via `t('...')`.

---

### Task 1: Artist genres in metadata-service + shared type

**Files:**
- Modify: `packages/shared/src/types.ts` (add `genres?: string[]` to `Artist`)
- Modify: `packages/metadata-service/src/artist.ts` (`getArtist`)
- Test: `packages/metadata-service/__tests__/artist.test.ts`

**Interfaces:**
- Produces: `Artist.genres?: string[]` (always set to an array by `getArtist`, empty when none). Later consumed by `ArtistPage.tsx` (Task 5) and flows through the server proxy unmodified.

- [ ] **Step 1: Write the failing tests**

In `packages/metadata-service/__tests__/artist.test.ts`:

1. Extend the first `getArtist` test (`returns artist with aliases and year-then-title sorted discography`) — add a genre pattern to its `fakePool` and an assertion:

```ts
const pool = fakePool({
  'FROM musicbrainz.artist ': [artistRow],
  'FROM musicbrainz.artist_alias': [{ name: 'The Pink Floyd' }, { name: 'PF' }],
  'FROM musicbrainz.artist_tag': [
    { name: 'Progressive rock' },
    { name: 'Psychedelic rock' },
    { name: 'Rock' },
  ],
  'FROM musicbrainz.release_group': [discRow1987, discRow1973],
});
```

Add after the existing `aliases` assertion:

```ts
expect(artist!.genres).toEqual(['Progressive rock', 'Psychedelic rock', 'Rock']);
```

2. Add a new test in the `getArtist (pool mocked)` describe block:

```ts
it('leaves genres empty when the artist has no genre tags', async () => {
  mockPool(
    fakePool({
      'FROM musicbrainz.artist ': [artistRow],
      'FROM musicbrainz.artist_alias': [],
      'FROM musicbrainz.artist_tag': [],
      'FROM musicbrainz.release_group': [discRow1973],
    })
  );
  const artist = await getArtist(ARTIST_GID);
  expect(artist!.genres).toEqual([]);
});
```

3. Extend the `routePool` function in the `artist + album routes` describe block to serve the new query:

```ts
if (sql.includes('FROM musicbrainz.artist_tag')) {
  return { rows: [{ name: 'Progressive rock' }] };
}
```

Add an assertion to the `GET /api/artists/:mbid returns the mapped artist` test (after the `aliases` assertion):

```ts
expect(body.genres).toEqual(['Progressive rock']);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @music-p2p/metadata-service test`

Expected: FAIL — `artist.genres` is `undefined` / missing on the returned object (the new query and field don't exist yet). Existing tests still pass.

- [ ] **Step 3: Add the shared type**

In `packages/shared/src/types.ts`, in the `Artist` interface (after `realName?: string;`):

```ts
  genres?: string[];
```

- [ ] **Step 4: Add the genres query to `getArtist`**

In `packages/metadata-service/src/artist.ts`, after the `aliasRes` query (around line 97), add:

```ts
  const genreRes = await pool.query(
    `SELECT g.name
       FROM musicbrainz.artist_tag at
       JOIN musicbrainz.genre g ON g.id = at.tag
      WHERE at.artist = $1
      ORDER BY at.count DESC, g.name
      LIMIT 3`,
    [a.id]
  );
```

In the returned object (after `aliases:`), add:

```ts
    genres: genreRes.rows.map((r: any) => r.name),
```

- [ ] **Step 5: Rebuild shared so downstream typechecks see `genres`**

Run: `pnpm --filter @music-p2p/shared build`

Expected: builds cleanly, `dist/index.d.ts` now includes `genres?: string[]` on `Artist`.

- [ ] **Step 6: Run the metadata-service tests to verify they pass**

Run: `pnpm --filter @music-p2p/metadata-service test`

Expected: PASS — all `getArtist` and route tests green, including the two new genre tests.

- [ ] **Step 7: Commit**

```bash
git add packages/shared/src/types.ts packages/metadata-service/src/artist.ts packages/metadata-service/__tests__/artist.test.ts
git commit -m "feat: return artist genres from metadata-service"
```

---

### Task 2: i18n keys (all 20 locales)

**Files:**
- Modify: `packages/client/src/i18n/locales/*.json` (all 20 files)
- Test: `packages/client/__tests__/i18n.test.ts` (no change; runs as gate)

**Interfaces:**
- Produces: keys `nav.back`, `nav.forward`, `settings.selectAll`, `settings.deselectAll`, `artist.genres`; removes `artist.alsoKnownAs`. Consumed by Tasks 3, 4, 5 via `t(...)`.

- [ ] **Step 1: Edit `en.json` (source of truth)**

In `packages/client/src/i18n/locales/en.json`:

- `nav`: add `"back": "Back"` and `"forward": "Forward"`.
- `settings`: add `"selectAll": "Select all"` and `"deselectAll": "Deselect all"`.
- `artist`: **delete** `"alsoKnownAs": "Also known as: {{names}}"`, add `"genres": "Genre: {{genres}}"`.

- [ ] **Step 2: Mirror the changes in the other 19 locale files**

For each of `ar, bn, de, es, fr, hi, id, ja, ko, mr, pt, ru, sw, ta, te, tr, ur, vi, zh`:
- Delete the `alsoKnownAs` line (cleanup; parity only requires en keys present, so this is optional but keep the files tidy).
- Add the five new keys using this translation table (fall back to the English value from `en.json` if unsure):

| key | value |
|-----|-------|
| `nav.back` | ar `رجوع` · bn `পিছনে` · de `Zurück` · es `Atrás` · fr `Retour` · hi `पीछे` · id `Kembali` · ja `戻る` · ko `뒤로` · mr `मागे` · pt `Voltar` · ru `Назад` · sw `Rudi` · ta `பின்` · te `వెనుక` · tr `Geri` · ur `پیچھے` · vi `Quay lại` · zh `后退` |
| `nav.forward` | ar `تقدم` · bn `সামনে` · de `Vor` · es `Adelante` · fr `Avancer` · hi `आगे` · id `Maju` · ja `進む` · ko `앞으로` · mr `पुढे` · pt `Avançar` · ru `Вперёд` · sw `Mbele` · ta `முன்` · te `ముందుకు` · tr `İleri` · ur `آگے` · vi `Tiến lên` · zh `前进` |
| `settings.selectAll` | ar `تحديد الكل` · bn `সব নির্বাচন করুন` · de `Alle auswählen` · es `Seleccionar todo` · fr `Tout sélectionner` · hi `सभी चुनें` · id `Pilih semua` · ja `すべて選択` · ko `모두 선택` · mr `सर्व निवडा` · pt `Selecionar tudo` · ru `Выбрать все` · sw `Chagua zote` · ta `அனைத்தையும் தேர்ந்தெடு` · te `అన్నీ ఎంచుకోండి` · tr `Tümünü seç` · ur `سب منتخب کریں` · vi `Chọn tất cả` · zh `全选` |
| `settings.deselectAll` | ar `إلغاء تحديد الكل` · bn `নির্বাচন বাতিল করুন` · de `Auswahl aufheben` · es `Deseleccionar todo` · fr `Tout désélectionner` · hi `सभी अचयनित करें` · id `Batalkan semua pilihan` · ja `選択を解除` · ko `모두 선택 해제` · mr `निवड रद्द करा` · pt `Desmarcar tudo` · ru `Снять выделение` · sw `Ondoa uteuzi` · ta `தேர்வு நீக்கு` · te `ఎంపిక తీసివేయండి` · tr `Tümünü seçme` · ur `انتخاب ختم کریں` · vi `Bỏ chọn tất cả` · zh `取消全选` |
| `artist.genres` | ar `النوع: {{genres}}` · bn `ধারা: {{genres}}` · de `Genre: {{genres}}` · es `Género: {{genres}}` · fr `Genre : {{genres}}` · hi `शैली: {{genres}}` · id `Genre: {{genres}}` · ja `ジャンル: {{genres}}` · ko `장르: {{genres}}` · mr `शैली: {{genres}}` · pt `Gênero: {{genres}}` · ru `Жанр: {{genres}}` · sw `Aina: {{genres}}` · ta `வகை: {{genres}}` · te `శైలి: {{genres}}` · tr `Tür: {{genres}}` · ur `صنف: {{genres}}` · vi `Thể loại: {{genres}}` · zh `类型：{{genres}}` |

Match each file's existing key ordering (the new keys go in the same relative positions as in `en.json`).

- [ ] **Step 3: Run the i18n parity test**

Run: `pnpm --filter @music-p2p/client exec vitest run __tests__/i18n.test.ts`

Expected: PASS — every `en.json` key exists in all 20 locales with non-empty string values.

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/i18n/locales/
git commit -m "feat(i18n): add select-all, history nav, and genre keys to all locales"
```

---

### Task 3: Settings → Discography Select all / Deselect all

**Files:**
- Modify: `packages/client/src/stores/settingsStore.ts`
- Modify: `packages/client/src/components/settings/SettingsPage.tsx`
- Test: `packages/client/__tests__/settingsStore.test.ts`, `packages/client/__tests__/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: `TOGGLEABLE_SECTIONS` (`packages/client/src/lib/discography.ts`) — array of `{ slug, label }` for every slug except `album`; i18n keys `settings.selectAll` / `settings.deselectAll` (Task 2).
- Produces: `useSettingsStore.setVisibleTypes(types: ReleaseType[])` — replaces `visibleReleaseTypes`, filters out `album` and unknown slugs, persists to localStorage.

- [ ] **Step 1: Write the failing store tests**

Append to the `describe('settingsStore', ...)` block in `packages/client/__tests__/settingsStore.test.ts`:

```ts
it('setVisibleTypes replaces the selection and persists it', () => {
  useSettingsStore.getState().setVisibleTypes(['live', 'ep']);
  expect(useSettingsStore.getState().visibleReleaseTypes).toEqual(['live', 'ep']);
  expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')).toEqual(['live', 'ep']);
});

it('setVisibleTypes drops the album slug and unknown slugs', () => {
  useSettingsStore.getState().setVisibleTypes(['album', 'bogus', 'live'] as ReleaseType[]);
  expect(useSettingsStore.getState().visibleReleaseTypes).toEqual(['live']);
});
```

- [ ] **Step 2: Run the store tests to verify they fail**

Run: `pnpm --filter @music-p2p/client exec vitest run __tests__/settingsStore.test.ts`

Expected: FAIL — `setVisibleTypes is not a function`.

- [ ] **Step 3: Implement `setVisibleTypes` in the store**

In `packages/client/src/stores/settingsStore.ts`:

1. Add to the `SettingsState` interface (after `toggleReleaseType`):

```ts
  setVisibleTypes: (types: ReleaseType[]) => void;
```

2. Add to the store object (after the `toggleReleaseType` action):

```ts
  setVisibleTypes: (types) => {
    const knownSlugs = new Set(SECTION_ORDER.map((s) => s.slug));
    const next = types.filter((t) => t !== 'album' && knownSlugs.has(t));
    saveVisibleTypes(next);
    set({ visibleReleaseTypes: next });
  },
```

- [ ] **Step 4: Run the store tests to verify they pass**

Run: `pnpm --filter @music-p2p/client exec vitest run __tests__/settingsStore.test.ts`

Expected: PASS.

- [ ] **Step 5: Write the failing SettingsPage tests**

Update `packages/client/__tests__/SettingsPage.test.tsx`:

1. Add the mock action:

```ts
const mockSetVisibleTypes = vi.fn();
```

2. Add it to `mockSettingsState`:

```ts
const mockSettingsState = {
  visibleReleaseTypes: [] as string[],
  toggleReleaseType: mockToggle,
  setVisibleTypes: mockSetVisibleTypes,
  theme: 'system' as const,
  resolvedTheme: 'light' as const,
  setTheme: mockSetTheme,
};
```

3. Add a new describe block (the `TOGGLEABLE_SECTIONS` mock is `[{ slug: 'live', label: 'releaseType.live' }]`):

```ts
describe('SettingsPage discography select-all', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('selects all toggleable sections when Select all is clicked', () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByText('Select all'));
    expect(mockSetVisibleTypes).toHaveBeenCalledWith(['live']);
  });

  it('deselects all when Deselect all is clicked', () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByText('Deselect all'));
    expect(mockSetVisibleTypes).toHaveBeenCalledWith([]);
  });
});
```

- [ ] **Step 6: Run the SettingsPage tests to verify they fail**

Run: `pnpm --filter @music-p2p/client exec vitest run __tests__/SettingsPage.test.tsx`

Expected: FAIL — "Select all"/"Deselect all" buttons not found.

- [ ] **Step 7: Implement the buttons in SettingsPage**

In `packages/client/src/components/settings/SettingsPage.tsx`:

1. Pull the action from the store (after the `toggleReleaseType` line):

```ts
  const setVisibleTypes = useSettingsStore((s) => s.setVisibleTypes);
```

2. Insert between the Discography description `<p>` and the `<div className="flex flex-col gap-3">` checkbox list:

```tsx
        <div className="flex gap-2 mb-4">
          <button
            type="button"
            onClick={() => setVisibleTypes(TOGGLEABLE_SECTIONS.map((s) => s.slug))}
            className="text-sm px-3 py-1.5 rounded-md border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
          >
            {t('settings.selectAll')}
          </button>
          <button
            type="button"
            onClick={() => setVisibleTypes([])}
            className="text-sm px-3 py-1.5 rounded-md border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
          >
            {t('settings.deselectAll')}
          </button>
        </div>
```

- [ ] **Step 8: Run the SettingsPage + store tests to verify they pass**

Run: `pnpm --filter @music-p2p/client exec vitest run __tests__/SettingsPage.test.tsx __tests__/settingsStore.test.ts`

Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add packages/client/src/stores/settingsStore.ts packages/client/src/components/settings/SettingsPage.tsx packages/client/__tests__/settingsStore.test.ts packages/client/__tests__/SettingsPage.test.tsx
git commit -m "feat(settings): add Select all / Deselect all for discography sections"
```

---

### Task 4: Header back/forward history buttons

**Files:**
- Modify: `packages/client/src/components/layout/Header.tsx`
- Test: `packages/client/__tests__/App.test.tsx` (update the router mock so the existing suite stays green; no new component test is added)

**Interfaces:**
- Consumes: i18n keys `nav.back` / `nav.forward` (Task 2); `useRouter` from `@tanstack/react-router`.
- Produces: colocated `useHistoryNav()` hook returning `{ canBack: boolean, canForward: boolean, back: () => void, forward: () => void }`.

- [ ] **Step 1: Update the router mock in App.test.tsx**

`App.test.tsx` renders `Header` and mocks `@tanstack/react-router` with only `Link` and `useNavigate`. Add `useRouter` so `useHistoryNav` works:

```ts
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, onClick }) => (
    <a href={to} onClick={(e) => { e.preventDefault(); onClick?.(); }}>
      {children}
    </a>
  ),
  useNavigate: () => () => {},
  useRouter: () => ({
    history: {
      location: { state: { __TSR_index: 0 } },
      length: 1,
      subscribe: () => () => {},
      back: vi.fn(),
      forward: vi.fn(),
    },
  }),
}));
```

- [ ] **Step 2: Implement `useHistoryNav` and the buttons in Header.tsx**

In `packages/client/src/components/layout/Header.tsx`:

1. Extend imports:

```ts
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, History, Settings, LogOut } from 'lucide-react';
```

2. Add the hook above the `Header` component:

```ts
function useHistoryNav() {
  const router = useRouter();
  const history = router.history;

  const readNav = useCallback(() => {
    const index = history.location.state.__TSR_index ?? 0;
    return {
      canBack: index > 0,
      canForward: index < history.length - 1,
    };
  }, [history]);

  const [nav, setNav] = useState(readNav);

  useEffect(() => history.subscribe(() => setNav(readNav())), [history, readNav]);

  return {
    ...nav,
    back: () => history.back(),
    forward: () => history.forward(),
  };
}
```

3. In the `Header` component, after the `useNavigate()` call:

```ts
  const { canBack, canForward, back, forward } = useHistoryNav();
```

4. Insert the nav cluster between the logo `<Link>` and the `ms-auto` user-actions `<div>`:

```tsx
        <div className="ms-3 flex items-center gap-1">
          <button
            type="button"
            onClick={back}
            disabled={!canBack}
            aria-label={t('nav.back')}
            title={t('nav.back')}
            className="p-2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={forward}
            disabled={!canForward}
            aria-label={t('nav.forward')}
            title={t('nav.forward')}
            className="p-2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronRight className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>
```

- [ ] **Step 3: Typecheck the client**

Run: `pnpm --filter @music-p2p/client exec tsc -b`

Expected: no type errors.

- [ ] **Step 4: Run the client test suite**

Run: `pnpm --filter @music-p2p/client test`

Expected: PASS — including `App.test.tsx`, which renders `Header` against the updated router mock.

- [ ] **Step 5: Manual verification (temporary)**

Run `pnpm dev`, log in, click an artist → album. Verify the back arrow returns to the artist page, forward re-enters the album, and arrows are disabled at stack ends. Kill the dev processes afterward.

- [ ] **Step 6: Commit**

```bash
git add packages/client/src/components/layout/Header.tsx packages/client/__tests__/App.test.tsx
git commit -m "feat(header): add browser-style back/forward history buttons"
```

---

### Task 5: Artist page — replace "Also known as" with genre

**Files:**
- Modify: `packages/client/src/components/artist/ArtistPage.tsx`
- Test: none added (no ArtistPage component test exists; verify via typecheck + tests)

**Interfaces:**
- Consumes: `Artist.genres?: string[]` (Task 1, shared rebuilt); i18n key `artist.genres` (Task 2).
- Produces: artist header shows `Genre: <top genres>` when genres exist; aliases line removed.

- [ ] **Step 1: Edit `ArtistPage.tsx`**

In `packages/client/src/components/artist/ArtistPage.tsx`:

1. Delete the aliases block (currently lines 67–71):

```tsx
          {artist.aliases && artist.aliases.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('artist.alsoKnownAs', { names: artist.aliases.join(', ') })}
            </p>
          )}
```

2. Add the genre line in its place (same muted small-text style):

```tsx
          {artist.genres && artist.genres.length > 0 && (
            <p className="text-xs text-muted-foreground mb-1">
              {t('artist.genres', { genres: artist.genres.join(', ') })}
            </p>
          )}
```

- [ ] **Step 2: Typecheck the client**

Run: `pnpm --filter @music-p2p/client exec tsc -b`

Expected: no type errors (`artist.genres` resolves from rebuilt shared types).

- [ ] **Step 3: Run the client test suite**

Run: `pnpm --filter @music-p2p/client test`

Expected: PASS.

- [ ] **Step 4: Manual verification (temporary)**

Run `pnpm dev`, log in, open a well-known artist (e.g. Pink Floyd). Verify the header shows `Genre: Progressive rock, Psychedelic rock, ...` and no "Also known as" line. Kill the dev processes afterward.

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/artist/ArtistPage.tsx
git commit -m "feat(artist): show top genres instead of aliases in header"
```

---

### Task 6: Full verification

- [ ] **Step 1: Build all packages**

Run: `pnpm build`

Expected: shared → client + server all build cleanly (metadata-service has no top-level build in the root chain; it is compiled by its own Docker image, out of scope here).

- [ ] **Step 2: Run the full test suite**

Run: `pnpm test`

Expected: PASS across all packages, including the i18n parity test and the updated metadata-service artist tests.

- [ ] **Step 3: Update AGENTS.md**

The spec notes `aliases` stays in the API but is no longer rendered; add a line under the **Metadata** section noting `getArtist` now returns top-3 `genres` from `artist_tag`→`genre`. Commit:

```bash
git add AGENTS.md
git commit -m "docs: note artist genres in getArtist"
```
