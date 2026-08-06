# Theme Switcher (System / Light / Dark)

## Overview

Add a theme preference to the settings page with three options — **System**,
**Light**, **Dark** — defaulting to **System** (follows the OS scheme). The app is
currently dark-only; light mode is added by inverting the existing dark palette into
light tokens, keeping the same glassy aesthetic. In System mode the app live-tracks
`prefers-color-scheme` via `matchMedia` and flips immediately when the OS changes.

## Current behavior

- `packages/client/src/index.css` uses Tailwind 4 `@theme` with **dark-only** values
  (canvas `#0a0a0a`, ink `#ededed`, translucent-white surfaces). `body` reads
  `var(--color-background)` / `var(--color-foreground)`.
- `.glass` / `.glass-strong` utility classes hardcode dark `rgba(255,255,255,…)`
  backgrounds/borders.
- Hardcoded dark colors in components:
  - `Player.tsx`: `text-white`, `hover:text-white`, `bg-white/10|20|5`,
    `border-white/10`, `bg-surface/95` (the `surface` token does not exist in
    `@theme` — today this class emits nothing).
  - `SearchResultList.tsx`: `ring-white/20`, `ring-white/30`.
  - `sonner.tsx`: hardcoded `theme="dark"` plus dark inline toast styles.
  - `LiveBadge.tsx`: white border/text on album art (kept white in both themes).
  - `index.html` favicon: black on transparent (fine in both themes).
- Persistence pattern: stores read/write `localStorage` manually with try/catch
  guards and prefixed keys (e.g. `settings:discographyTypes` in `settingsStore.ts`).
- `settingsStore.ts` is a zustand store (`visibleReleaseTypes` + `toggleReleaseType`).
- `App.tsx` mounts `TooltipProvider` + `RouterProvider` in `main.tsx`.
- `SettingsPage.tsx` renders a single **Discography** section.
- Tailwind 4 dark mode is off by default; no `@custom-variant dark` yet.

## Changes

### 1. Theme preference (`packages/client/src/stores/settingsStore.ts`)

Extend the existing store with a theme preference:

- Type: `Theme = 'system' | 'light' | 'dark'`.
- Storage key: `settings:theme`, value: plain string (no JSON).
- State: `theme: Theme` (the preference) plus `resolvedTheme: 'light' | 'dark'`
  (derived, updated by the App integration so any consumer — e.g. the Toaster —
  reacts to live OS changes without its own `matchMedia` subscription), and action
  `setTheme(theme: Theme)`.
- `loadTheme()` reads the key; absent/corrupt/unknown → `'system'`. All reads/writes
  wrapped in try/catch (storage can throw in private mode).
- Initial `resolvedTheme`: `resolveTheme(loadTheme(), matchMedia('(prefers-color-scheme: dark)').matches)`.

```ts
interface SettingsState {
  visibleReleaseTypes: ReleaseType[];
  toggleReleaseType: (type: ReleaseType) => void;
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
}
```

### 2. Theme module (`packages/client/src/lib/theme.ts`)

Pure, testable theme logic — no React:

```ts
export type Theme = 'system' | 'light' | 'dark';
export function resolveTheme(pref: Theme, prefersDark: boolean): 'light' | 'dark';
export function applyTheme(resolved: 'light' | 'dark'): void; // toggles `.dark` + color-scheme
export function subscribeToSystemChanges(pref: Theme, onChange: () => void): () => void;
```

- `resolveTheme('system', prefersDark)` → `prefersDark ? 'dark' : 'light'`; `'light'` /
  `'dark'` pass through unchanged.
- `applyTheme(resolved)` toggles the `.dark` class on `document.documentElement` and
  sets `document.documentElement.style.colorScheme` to `resolved` (native scrollbars/
  inputs follow the theme). It takes the resolved scheme, not the preference, so the
  caller resolves once and shares the result with the store's `resolvedTheme`.
- `subscribeToSystemChanges` registers a `matchMedia('(prefers-color-scheme: dark)')`
  `change` listener when `pref === 'system'`; returns an unsubscribe function.

### 3. App integration (`packages/client/src/App.tsx`)

- Add a `useEffect` keyed on `theme` (from `settingsStore`) that, on every preference
  change and every OS scheme change (via `subscribeToSystemChanges` when in System
  mode), computes the resolved theme with `resolveTheme`, writes it to the store's
  `resolvedTheme`, and calls `applyTheme` to toggle the `.dark` class and
  `color-scheme`. Cleanup tears down the listener on unmount. Live OS tracking in
  System mode comes from here.

### 4. No-FOUC bootstrap (`packages/client/index.html`)

Inline script in `<head>` (before `#root` scripts) that runs pre-paint:

1. Read `settings:theme` from `localStorage` (try/catch).
2. Resolve effective scheme: explicit `light`/`dark`, else
   `matchMedia('(prefers-color-scheme: dark)').matches`.
3. If dark, add `class="dark"` to `document.documentElement`.

This prevents a flash of the wrong theme before React mounts.

### 5. CSS restructure (`packages/client/src/index.css`)

- `@custom-variant dark (&:where(.dark, .dark *));` right after `@import "tailwindcss"`.
- Replace the current dark `@theme` block with the **light** palette (inverted):
  - `--color-background`: `#0a0a0a` → `#fafafa`
  - `--color-foreground`: `#ededed` → `#111111`
  - `--color-card`: `rgba(255,255,255,0.04)` → `rgba(0,0,0,0.04)`
  - `--color-card-foreground`: `#ededed` → `#111111`
  - `--color-popover`: `rgba(20,20,20,0.95)` → `rgba(255,255,255,0.95)`
  - `--color-popover-foreground`: `#ededed` → `#111111`
  - `--color-primary`: `#ededed` → `#0a0a0a`
  - `--color-primary-foreground`: `#0a0a0a` → `#ededed`
  - `--color-secondary`: `rgba(255,255,255,0.06)` → `rgba(0,0,0,0.06)`
  - `--color-secondary-foreground`: `#a1a1a1` → `#4b4b4b`
  - `--color-muted`: `rgba(255,255,255,0.04)` → `rgba(0,0,0,0.04)`
  - `--color-muted-foreground`: `rgba(255,255,255,0.5)` → `rgba(0,0,0,0.5)`
  - `--color-accent`: `rgba(255,255,255,0.08)` → `rgba(0,0,0,0.08)`
  - `--color-accent-foreground`: `#ededed` → `#111111`
  - `--color-destructive`: `#ef4444` (unchanged)
  - `--color-destructive-foreground`: `#ffffff` (unchanged)
  - `--color-border`: `rgba(255,255,255,0.08)` → `rgba(0,0,0,0.1)`
  - `--color-input`: `rgba(255,255,255,0.08)` → `rgba(0,0,0,0.1)`
  - `--color-ring`: `rgba(255,255,255,0.3)` → `rgba(0,0,0,0.2)`
  - `--color-accent-green`: `#22c55e` (unchanged)
- Add a `.dark { … }` block re-declaring those same CSS variables with **today's dark
  values**, plus `color-scheme: dark;`. On `:root` (light) set `color-scheme: light;`.
- Convert `.glass` / `.glass-strong` to theme variables:
  - `.glass` background → `var(--color-card)`, border → `var(--color-border)`
  - `.glass-strong` background → `var(--color-popover)`, border-top →
    `var(--color-border)`

### 6. Hardcoded dark colors → tokens

- `Player.tsx`:
  - `text-white` / `hover:text-white` → `text-foreground` / `hover:text-foreground`
  - `bg-white/10` → `bg-foreground/10`, `bg-white/20` → `bg-foreground/20`,
    `bg-white/5` → `bg-foreground/5`
  - `border-white/10` → `border-border`
  - `bg-surface/95` → `bg-popover/95` (fixes the nonexistent `surface` token)
- `SearchResultList.tsx`: `ring-white/20` → `ring-foreground/20`, `ring-white/30` →
  `ring-foreground/30`
- `sonner.tsx`: replace hardcoded `theme="dark"` with the store's `resolvedTheme`, and
  swap the inline dark styles for `var(--color-popover)` / `var(--color-popover-foreground)`
  / `var(--color-border)` so toasts match the active theme. The Sonner `theme` prop is
  driven by `resolvedTheme`.
- `LiveBadge.tsx`: unchanged (white-on-artwork works in both themes).

### 7. Settings UI (`packages/client/src/components/settings/SettingsPage.tsx`)

Add a **Theme** section above **Discography**: a 3-option segmented control (System /
Light / Dark) using lucide `Monitor` / `Sun` / `Moon` icons. Active option highlighted;
clicking calls `setTheme`. Follows existing page/section layout conventions.

### 8. Testing

- Extend `packages/client/__tests__/settingsStore.test.ts`:
  - default `theme` is `'system'` when storage absent
  - `setTheme('dark')` updates state and persists to `settings:theme`
  - `setTheme` roundtrip via localStorage
  - invalid/unknown stored value falls back to `'system'`
- New `packages/client/__tests__/theme.test.ts`:
  - `resolveTheme`: system+prefersDark → dark; system+light → light; explicit
    light/dark pass through
  - `applyTheme`: adds `.dark` for dark, removes for light; sets `color-scheme`
    (jsdom)
- Extend `settingsStore.test.ts` theme cases to cover initial `resolvedTheme` and
  `setTheme` recomputing it.
- Client `tsc -b` via `pnpm --filter @music-p2p/client build`; full `pnpm test` stays
  green.

### 9. Out of scope

- Persisting the resolved (non-system) theme separately — System is a mode, not a
  snapshot.
- Server/metadata-service changes.
- Per-component `dark:` overrides beyond the token swaps listed above.
- Changing `DESIGN.md` (design reference stays as-is; light tokens are the existing
  dark palette inverted).
