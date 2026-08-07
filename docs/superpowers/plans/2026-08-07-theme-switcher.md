# Theme Switcher (System / Light / Dark) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a System / Light / Dark theme switcher to the settings page (default System, live OS tracking) by inverting the current dark palette into light tokens and flipping the app via a `.dark` class on `<html>`.

**Architecture:** The theme preference lives in the existing `settingsStore` (`settings:theme` localStorage key). A pure `lib/theme.ts` module resolves the preference against `prefers-color-scheme` and applies it by toggling `.dark` on `document.documentElement`. An `App.tsx` effect (via `useThemeEffect`) owns the session: it writes the resolved theme to the store and live-tracks OS changes in System mode. CSS uses Tailwind 4's `@custom-variant dark` with a light `@theme` base and a `.dark` override block, so existing token-based classes (`bg-background`, `text-muted-foreground`, …) flip automatically. A no-FOUC inline script in `index.html` sets the class before first paint.

**Tech Stack:** Tailwind 4 (`@custom-variant dark`), Zustand 5 (`settingsStore`), React 19, lucide-react icons, vitest + jsdom + @testing-library/react.

## Global Constraints

- Theme type is exactly `'system' | 'light' | 'dark'`; default preference is `'system'`.
- Storage key `settings:theme`, value is a plain string (no JSON).
- Light palette is the current dark palette inverted (exact hex/alpha values in Task 6).
- `@custom-variant dark (&:where(.dark, .dark *));` immediately after `@import "tailwindcss"`.
- `window.matchMedia` does NOT exist in jsdom — stub it in `vitest.setup.ts` (Task 1) before any store/hook test imports the theme code.
- Live OS tracking only in `'system'` mode; explicit `'light'`/`'dark'` never subscribe.
- No per-component `dark:` overrides beyond the token swaps listed in Task 7.
- Per-task verification: `pnpm --filter @music-p2p/client test`; final: `pnpm test` and `pnpm --filter @music-p2p/client build`.

---

### Task 1: matchMedia stub + theme module (`lib/theme.ts`)

**Files:**
- Modify: `packages/client/vitest.setup.ts`
- Create: `packages/client/src/lib/theme.ts`
- Create: `packages/client/__tests__/theme.test.ts`

**Interfaces:**
- Produces: `export type Theme = 'system' | 'light' | 'dark';`
- Produces: `resolveTheme(pref: Theme, prefersDark: boolean): 'light' | 'dark'`
- Produces: `applyTheme(resolved: 'light' | 'dark'): void`
- Produces: `subscribeToSystemChanges(pref: Theme, onChange: () => void): () => void`

- [ ] **Step 1: Add the `matchMedia` stub to the test setup**

Replace the contents of `packages/client/vitest.setup.ts`:

```ts
import '@testing-library/jest-dom';

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }),
});
```

- [ ] **Step 2: Write the failing tests**

Create `packages/client/__tests__/theme.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveTheme, applyTheme, subscribeToSystemChanges } from '../src/lib/theme';

describe('resolveTheme', () => {
  it('maps system to dark when prefersDark is true', () => {
    expect(resolveTheme('system', true)).toBe('dark');
  });

  it('maps system to light when prefersDark is false', () => {
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('passes explicit light through regardless of prefersDark', () => {
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('passes explicit dark through regardless of prefersDark', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('applyTheme', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = '';
  });

  it('adds the dark class and sets color-scheme dark', () => {
    applyTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('removes the dark class and sets color-scheme light', () => {
    applyTheme('dark');
    applyTheme('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });
});

describe('subscribeToSystemChanges', () => {
  const mql = { addEventListener: vi.fn(), removeEventListener: vi.fn() };

  beforeEach(() => {
    mql.addEventListener.mockClear();
    mql.removeEventListener.mockClear();
  });

  it('registers a change listener only for the system preference', () => {
    const spy = vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);
    const onChange = vi.fn();
    const unsubscribe = subscribeToSystemChanges('system', onChange);
    expect(mql.addEventListener).toHaveBeenCalledWith('change', onChange);
    unsubscribe();
    expect(mql.removeEventListener).toHaveBeenCalledWith('change', onChange);
    spy.mockRestore();
  });

  it('does not register a listener for explicit themes', () => {
    const spy = vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);
    const unsubscribe = subscribeToSystemChanges('dark', vi.fn());
    expect(mql.addEventListener).not.toHaveBeenCalled();
    unsubscribe();
    spy.mockRestore();
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/client test __tests__/theme.test.ts`
Expected: FAIL — module not found (`../src/lib/theme` does not exist).

- [ ] **Step 4: Write the minimal implementation**

Create `packages/client/src/lib/theme.ts`:

```ts
export type Theme = 'system' | 'light' | 'dark';

const SYSTEM_QUERY = '(prefers-color-scheme: dark)';

export function resolveTheme(pref: Theme, prefersDark: boolean): 'light' | 'dark' {
  if (pref === 'system') return prefersDark ? 'dark' : 'light';
  return pref;
}

export function applyTheme(resolved: 'light' | 'dark'): void {
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  document.documentElement.style.colorScheme = resolved;
}

export function subscribeToSystemChanges(pref: Theme, onChange: () => void): () => void {
  if (pref !== 'system') return () => {};
  const mql = window.matchMedia(SYSTEM_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test __tests__/theme.test.ts`
Expected: PASS (4 + 2 + 2 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/client/vitest.setup.ts packages/client/src/lib/theme.ts packages/client/__tests__/theme.test.ts
git commit -m "feat(client): add pure theme module with resolve/apply/system subscription"
```

---

### Task 2: Extend `settingsStore` with the theme preference

**Files:**
- Modify: `packages/client/src/stores/settingsStore.ts`
- Modify: `packages/client/__tests__/settingsStore.test.ts`

**Interfaces:**
- Consumes: `Theme`, `resolveTheme` from `@/lib/theme` (Task 1).
- Produces: `loadTheme(): Theme`, `setTheme(theme: Theme): void`, `setResolvedTheme(resolved: 'light' | 'dark'): void`.
- Produces: state fields `theme: Theme` and `resolvedTheme: 'light' | 'dark'`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/client/__tests__/settingsStore.test.ts`:

```ts
import { useSettingsStore, loadTheme } from '../src/stores/settingsStore';

const THEME_KEY = 'settings:theme';

describe('settingsStore theme', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ theme: 'system', resolvedTheme: 'light' });
  });

  it('defaults theme to system when storage is absent', () => {
    expect(useSettingsStore.getState().theme).toBe('system');
  });

  it('setTheme updates state and persists to localStorage', () => {
    useSettingsStore.getState().setTheme('dark');
    expect(useSettingsStore.getState().theme).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  it('setResolvedTheme updates the derived theme', () => {
    useSettingsStore.getState().setResolvedTheme('dark');
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
  });
});

describe('loadTheme', () => {
  it('returns system when storage is absent', () => {
    expect(loadTheme()).toBe('system');
  });

  it('returns the stored value when it is valid', () => {
    localStorage.setItem(THEME_KEY, 'light');
    expect(loadTheme()).toBe('light');
  });

  it('falls back to system for unknown values', () => {
    localStorage.setItem(THEME_KEY, 'neon');
    expect(loadTheme()).toBe('system');
  });

  it('falls back to system for invalid JSON-ish content', () => {
    localStorage.setItem(THEME_KEY, '{broken');
    expect(loadTheme()).toBe('system');
  });
});
```

Note: the existing `beforeEach` at the top of the file already runs `localStorage.clear()` and resets `visibleReleaseTypes`; the theme `beforeEach` above resets the theme state after it.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/client test __tests__/settingsStore.test.ts`
Expected: FAIL — `loadTheme` / `setTheme` / `setResolvedTheme` not defined.

- [ ] **Step 3: Write the minimal implementation**

Update `packages/client/src/stores/settingsStore.ts`. Add imports and the theme block, keeping the existing discography code intact:

```ts
import { create } from 'zustand';
import type { ReleaseType } from '@music-p2p/shared';
import { SECTION_ORDER } from '@/lib/discography';
import { resolveTheme, type Theme } from '@/lib/theme';

const STORAGE_KEY = 'settings:discographyTypes';
const THEME_KEY = 'settings:theme';

const SYSTEM_QUERY = '(prefers-color-scheme: dark)';

// ...existing loadVisibleTypes / saveVisibleTypes unchanged...

export function loadTheme(): Theme {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
    return 'system';
  } catch {
    return 'system';
  }
}

function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // storage unavailable (private mode) — preference not persisted
  }
}

interface SettingsState {
  visibleReleaseTypes: ReleaseType[];
  toggleReleaseType: (type: ReleaseType) => void;
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
  setResolvedTheme: (resolved: 'light' | 'dark') => void;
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
  theme: loadTheme(),
  resolvedTheme: resolveTheme(loadTheme(), window.matchMedia(SYSTEM_QUERY).matches),
  setTheme: (theme) => {
    saveTheme(theme);
    set({ theme });
  },
  setResolvedTheme: (resolvedTheme) => set({ resolvedTheme }),
}));
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test __tests__/settingsStore.test.ts`
Expected: PASS (existing 9 + new 7 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/stores/settingsStore.ts packages/client/__tests__/settingsStore.test.ts
git commit -m "feat(client): persist theme preference in settings store"
```

---

### Task 3: `useThemeEffect` hook

**Files:**
- Create: `packages/client/src/lib/useTheme.ts`
- Create: `packages/client/__tests__/useTheme.test.ts`

**Interfaces:**
- Consumes: `Theme`, `resolveTheme`, `applyTheme`, `subscribeToSystemChanges` from `@/lib/theme` (Task 1); `useSettingsStore` from `@/stores/settingsStore` (Task 2).
- Produces: `useThemeEffect(): void` — React hook, no return.

- [ ] **Step 1: Write the failing tests**

Create `packages/client/__tests__/useTheme.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useThemeEffect } from '../src/lib/useTheme';
import { useSettingsStore } from '../src/stores/settingsStore';

function mockMatchMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  const mql = {
    matches,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_event: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_event: string, cb: () => void) => listeners.delete(cb),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  };
  const spy = vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);
  return { mql, listeners, spy };
}

describe('useThemeEffect', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ theme: 'system', resolvedTheme: 'light' });
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies the resolved theme on mount', () => {
    mockMatchMedia(true);
    renderHook(() => useThemeEffect());
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('recomputes when the preference changes', () => {
    mockMatchMedia(false);
    renderHook(() => useThemeEffect());
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    act(() => useSettingsStore.getState().setTheme('dark'));
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('reacts to OS changes while in system mode', () => {
    const { mql, listeners } = mockMatchMedia(false);
    renderHook(() => useThemeEffect());
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    mql.matches = true;
    act(() => listeners.forEach((cb) => cb()));
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('stops tracking OS changes when an explicit theme is chosen', () => {
    const { listeners } = mockMatchMedia(false);
    renderHook(() => useThemeEffect());

    act(() => useSettingsStore.getState().setTheme('light'));
    expect(listeners.size).toBe(0);

    act(() => listeners.forEach((cb) => cb()));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/client test __tests__/useTheme.test.ts`
Expected: FAIL — `../src/lib/useTheme` not found.

- [ ] **Step 3: Write the minimal implementation**

Create `packages/client/src/lib/useTheme.ts`:

```ts
import { useEffect } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { applyTheme, resolveTheme, subscribeToSystemChanges } from '@/lib/theme';

export function useThemeEffect(): void {
  const theme = useSettingsStore((s) => s.theme);
  const setResolvedTheme = useSettingsStore((s) => s.setResolvedTheme);

  useEffect(() => {
    const update = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const resolved = resolveTheme(theme, prefersDark);
      setResolvedTheme(resolved);
      applyTheme(resolved);
    };
    update();
    return subscribeToSystemChanges(theme, update);
  }, [theme, setResolvedTheme]);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test __tests__/useTheme.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/lib/useTheme.ts packages/client/__tests__/useTheme.test.ts
git commit -m "feat(client): add useThemeEffect hook applying and live-tracking the theme"
```

---

### Task 4: Wire `useThemeEffect` into the app

**Files:**
- Modify: `packages/client/src/App.tsx`

**Interfaces:**
- Consumes: `useThemeEffect` from `@/lib/useTheme` (Task 3).

- [ ] **Step 1: Add the hook call**

Update `packages/client/src/App.tsx`:

```tsx
import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';
import { useThemeEffect } from './lib/useTheme';
import { TooltipProvider } from '@/components/ui/tooltip';

function App() {
  const { destroy, initClient } = usePlayerStore();
  useThemeEffect();

  useEffect(() => {
    initClient();
    return () => {
      destroy();
    };
  }, [initClient, destroy]);

  return (
    <TooltipProvider delayDuration={0}>
      <RouterProvider router={router} />
    </TooltipProvider>
  );
}

export default App;
```

- [ ] **Step 2: Verify it type-checks and tests still pass**

Run: `pnpm --filter @music-p2p/client test` and `pnpm --filter @music-p2p/client build`
Expected: all client tests pass; `tsc -b && vite build` succeeds.

- [ ] **Step 3: Commit**

```bash
git add packages/client/src/App.tsx
git commit -m "feat(client): apply theme on app mount via useThemeEffect"
```

---

### Task 5: No-FOUC bootstrap script in `index.html`

**Files:**
- Modify: `packages/client/index.html`

**Interfaces:**
- Consumes: the `settings:theme` localStorage key written by `settingsStore` (Task 2).

- [ ] **Step 1: Add the inline script**

Update `packages/client/index.html` so the `<head>` contains (placed after the favicon link, before the closing `</head>`):

```html
    <script>
      (function () {
        try {
          var t = localStorage.getItem('settings:theme');
          var dark =
            t === 'dark'
              ? true
              : t === 'light'
                ? false
                : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
          if (dark) document.documentElement.classList.add('dark');
        } catch (e) {
          /* storage unavailable — default to light, React corrects after mount */
        }
      })();
    </script>
```

- [ ] **Step 2: Verify the app still builds**

Run: `pnpm --filter @music-p2p/client build`
Expected: build succeeds; the inline script is preserved in `dist/index.html`.

- [ ] **Step 3: Commit**

```bash
git add packages/client/index.html
git commit -m "feat(client): pre-paint theme bootstrap to avoid flash of wrong theme"
```

---

### Task 6: Restructure CSS — light `@theme` base + `.dark` override

**Files:**
- Modify: `packages/client/src/index.css`

**Interfaces:**
- Consumes: nothing (values copied verbatim from the design spec).
- Produces: `.dark` class semantics used by Tasks 7–9's tokens; `--color-*` variables used by `sonner.tsx` (Task 8).

- [ ] **Step 1: Rewrite the theme-related CSS**

Replace the entire contents of `packages/client/src/index.css` with:

```css
@import "tailwindcss";

@custom-variant dark (&:where(.dark, .dark *));

@theme {
  --color-background: #fafafa;
  --color-foreground: #111111;
  --color-card: rgba(0, 0, 0, 0.04);
  --color-card-foreground: #111111;
  --color-popover: rgba(255, 255, 255, 0.95);
  --color-popover-foreground: #111111;
  --color-primary: #0a0a0a;
  --color-primary-foreground: #ededed;
  --color-secondary: rgba(0, 0, 0, 0.06);
  --color-secondary-foreground: #4b4b4b;
  --color-muted: rgba(0, 0, 0, 0.04);
  --color-muted-foreground: rgba(0, 0, 0, 0.5);
  --color-accent: rgba(0, 0, 0, 0.08);
  --color-accent-foreground: #111111;
  --color-destructive: #ef4444;
  --color-destructive-foreground: #ffffff;
  --color-border: rgba(0, 0, 0, 0.1);
  --color-input: rgba(0, 0, 0, 0.1);
  --color-ring: rgba(0, 0, 0, 0.2);
  --color-accent-green: #22c55e;
  --radius: 0.75rem;
}

:root {
  color-scheme: light;
}

.dark {
  color-scheme: dark;
  --color-background: #0a0a0a;
  --color-foreground: #ededed;
  --color-card: rgba(255, 255, 255, 0.04);
  --color-card-foreground: #ededed;
  --color-popover: rgba(20, 20, 20, 0.95);
  --color-popover-foreground: #ededed;
  --color-primary: #ededed;
  --color-primary-foreground: #0a0a0a;
  --color-secondary: rgba(255, 255, 255, 0.06);
  --color-secondary-foreground: #a1a1a1;
  --color-muted: rgba(255, 255, 255, 0.04);
  --color-muted-foreground: rgba(255, 255, 255, 0.5);
  --color-accent: rgba(255, 255, 255, 0.08);
  --color-accent-foreground: #ededed;
  --color-destructive: #ef4444;
  --color-destructive-foreground: #ffffff;
  --color-border: rgba(255, 255, 255, 0.08);
  --color-input: rgba(255, 255, 255, 0.08);
  --color-ring: rgba(255, 255, 255, 0.3);
  --color-accent-green: #22c55e;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes pulse-glow {
  0%, 100% { opacity: 0.4; }
  50% { opacity: 1; }
}

@keyframes slide-up {
  from { transform: translateY(100%); }
  to { transform: translateY(0); }
}

.animate-fade-in {
  animation: fadeIn 200ms ease-out both;
}

.animate-pulse-glow {
  animation: pulse-glow 2s ease-in-out infinite;
}

.animate-slide-up {
  animation: slide-up 300ms ease-out both;
}

.glass {
  background: var(--color-card);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid var(--color-border);
}

.glass-strong {
  background: var(--color-popover);
  backdrop-filter: blur(40px);
  -webkit-backdrop-filter: blur(40px);
  border-top: 1px solid var(--color-border);
}

body {
  background-color: var(--color-background);
  color: var(--color-foreground);
  font-family: "Inter", system-ui, -apple-system, sans-serif;
  margin: 0;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* Search input custom styles */
input[type="search"]::-webkit-search-decoration,
input[type="search"]::-webkit-search-cancel-button,
input[type="search"]::-webkit-search-results-button,
input[type="search"]::-webkit-search-results-decoration {
  -webkit-appearance: none;
}
```

- [ ] **Step 2: Verify build**

Run: `pnpm --filter @music-p2p/client build`
Expected: build succeeds. (Visual check deferred — tokens are consumed in Tasks 7–9; the light/dark flip is exercised by Task 8's Toaster and the settings control.)

- [ ] **Step 3: Commit**

```bash
git add packages/client/src/index.css
git commit -m "feat(client): define light palette with .dark override and theme-aware glass"
```

---

### Task 7: Replace hardcoded dark colors in Player and SearchResultList

**Files:**
- Modify: `packages/client/src/components/player/Player.tsx`
- Modify: `packages/client/src/components/search/SearchResultList.tsx`

**Interfaces:**
- Consumes: the `--color-*` tokens from Task 6 (flip with `.dark`).

- [ ] **Step 1: Update `Player.tsx`**

Apply these exact replacements (the `--color-*` utilities resolve per-theme):

- Line ~45: `bg-white/10` → `bg-foreground/10`
- Line ~50: `bg-white/20` → `bg-foreground/20`
- Line ~58: `bg-white/5` → `bg-foreground/5`
- Line ~61: `bg-surface/95 backdrop-blur-lg border-t border-white/10` → `bg-popover/95 backdrop-blur-lg border-t border-border`
- Line ~81: `hover:text-white` → `hover:text-foreground`
- Line ~84: `hover:text-white` → `hover:text-foreground`
- Line ~87: `text-white hover:text-accent-green` → `text-foreground hover:text-accent-green`
- Line ~90: `hover:text-white` → `hover:text-foreground`
- Line ~93: `hover:text-white` → `hover:text-foreground`

- [ ] **Step 2: Update `SearchResultList.tsx`**

Apply these exact replacements:

- Line ~138: `hover:ring-white/20` → `hover:ring-foreground/20`
- Line ~138: `ring-white/30` → `ring-foreground/30`

- [ ] **Step 3: Verify build and tests**

Run: `pnpm --filter @music-p2p/client build` and `pnpm --filter @music-p2p/client test`
Expected: build succeeds; tests pass.

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/components/player/Player.tsx packages/client/src/components/search/SearchResultList.tsx
git commit -m "feat(client): replace hardcoded dark colors with theme tokens in player and results"
```

---

### Task 8: Theme-aware Sonner toaster

**Files:**
- Modify: `packages/client/src/components/ui/sonner.tsx`

**Interfaces:**
- Consumes: `useSettingsStore` from `@/stores/settingsStore` (Task 2), `--color-popover` / `--color-popover-foreground` / `--color-border` from Task 6.

- [ ] **Step 1: Update the Toaster**

Replace the contents of `packages/client/src/components/ui/sonner.tsx`:

```tsx
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { useSettingsStore } from '@/stores/settingsStore';

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useSettingsStore((s) => s.resolvedTheme);
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      position="bottom-right"
      toastOptions={{
        style: {
          background: 'var(--color-popover)',
          color: 'var(--color-popover-foreground)',
          border: '1px solid var(--color-border)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
```

- [ ] **Step 2: Verify build and tests**

Run: `pnpm --filter @music-p2p/client build` and `pnpm --filter @music-p2p/client test`
Expected: build succeeds; tests pass (toast.test.ts mocks `sonner`, unaffected).

- [ ] **Step 3: Commit**

```bash
git add packages/client/src/components/ui/sonner.tsx
git commit -m "feat(client): make sonner toaster follow the active theme"
```

---

### Task 9: Theme section in SettingsPage

**Files:**
- Modify: `packages/client/src/components/settings/SettingsPage.tsx`
- Create: `packages/client/__tests__/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: `useSettingsStore` (`theme`, `setTheme`) from Task 2; `Theme` type from `@/lib/theme` (Task 1).

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/SettingsPage.test.tsx`:

```tsx
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsPage } from '../src/components/settings/SettingsPage';
import { useSettingsStore } from '../src/stores/settingsStore';

describe('SettingsPage theme section', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ theme: 'system', resolvedTheme: 'light' });
  });

  it('renders the three theme options', () => {
    render(<SettingsPage />);
    expect(screen.getByText('System')).toBeTruthy();
    expect(screen.getByText('Light')).toBeTruthy();
    expect(screen.getByText('Dark')).toBeTruthy();
  });

  it('switches to dark when the Dark option is clicked', () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByText('Dark'));
    expect(useSettingsStore.getState().theme).toBe('dark');
  });
});
```

(`fireEvent` is exported by the already-installed `@testing-library/react` — no new dependency needed.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @music-p2p/client test __tests__/SettingsPage.test.tsx`
Expected: FAIL — no "System"/"Dark" text (theme section not yet rendered).

- [ ] **Step 3: Write the minimal implementation**

Update `packages/client/src/components/settings/SettingsPage.tsx`:

```tsx
import { Monitor, Sun, Moon } from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';
import { TOGGLEABLE_SECTIONS } from '@/lib/discography';
import { cn } from '@/lib/utils';
import type { Theme } from '@/lib/theme';
import { Checkbox } from '@/components/ui/checkbox';

const THEME_OPTIONS: Array<{ value: Theme; label: string; icon: typeof Monitor }> = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

export function SettingsPage() {
  const visibleReleaseTypes = useSettingsStore((s) => s.visibleReleaseTypes);
  const toggleReleaseType = useSettingsStore((s) => s.toggleReleaseType);
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <h1 className="text-2xl font-medium tracking-tight mb-8">Settings</h1>

      <section className="mb-10">
        <h2 className="text-lg font-medium tracking-tight mb-1">Theme</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Choose how the app looks. System follows your OS setting.
        </p>
        <div className="inline-flex rounded-lg border border-border p-1 gap-1">
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              onClick={() => setTheme(value)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors',
                theme === value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      </section>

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

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @music-p2p/client test __tests__/SettingsPage.test.tsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/settings/SettingsPage.tsx packages/client/__tests__/SettingsPage.test.tsx
git commit -m "feat(client): add system/light/dark theme switcher to settings page"
```

---

### Task 10: Full verification

**Files:**
- None (verification only).

- [ ] **Step 1: Run the full test suite**

Run: `pnpm test`
Expected: all packages' tests pass.

- [ ] **Step 2: Build the client**

Run: `pnpm --filter @music-p2p/client build`
Expected: `tsc -b && vite build` succeeds with no type errors.

- [ ] **Step 3: Manual sanity check (optional, requires dev servers)**

Run: `pnpm dev`, open `http://localhost:3000/settings`, and verify:
- Default state follows the OS scheme (System active).
- Clicking **Dark** / **Light** flips the UI immediately and persists across reload.
- Clicking **System** restores OS following; flipping the OS scheme (macOS System Settings → Appearance → Auto) flips the app live.
- Toasts render in the active theme.
- No flash of the wrong theme on hard reload.

Then stop the dev servers.

- [ ] **Step 4: Update AGENTS.md if behavior notes changed**

If the theme behavior warrants a repo-level note (e.g. the `settings:theme` key or the matchMedia stub), append a one-line note to `packages/client` quirks in `AGENTS.md`. Otherwise skip this step.

---

## Self-Review Notes

- **Spec coverage:** preference state (Task 2), theme module (Task 1), App integration (Tasks 3–4), no-FOUC (Task 5), CSS restructure + glass (Task 6), hardcoded-color swaps including the `bg-surface/95` fix and sonner (Tasks 7–8), settings UI (Task 9), testing (Tasks 1–3, 9, 10). All spec sections mapped.
- **Type consistency:** `Theme` defined once in `lib/theme.ts` and re-exported everywhere; `resolveTheme`/`applyTheme`/`subscribeToSystemChanges` signatures match between Task 1 (definition) and Tasks 2–3 (consumers); `resolvedTheme` field name consistent across store, hook, and sonner.
- **matchMedia:** stubbed in `vitest.setup.ts` (Task 1) before any consumer test runs; `useTheme.test.ts` overrides it per-test with a controllable fake.
- **Task 1 note:** the `subscribeToSystemChanges` tests declare `mql` once at describe scope, so a `beforeEach` `mockClear` is required — otherwise the second test's `not.toHaveBeenCalled()` fails on shared mock state (verified during execution).
