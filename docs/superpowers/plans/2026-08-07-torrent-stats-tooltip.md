# Torrent Stats Tooltip in Player Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse the player's four visible torrent-stat icon+value pairs (seeders, peers, download, upload) into a single lucide `Network` icon whose hover tooltip (shadcn `Tooltip`) shows all four values as labeled rows.

**Architecture:** Add the shadcn `Tooltip` component to the client, wrap the app root in `TooltipProvider`, then replace the player's right-side stats block with a `Tooltip`/`TooltipTrigger asChild`/`TooltipContent` structure. The four existing icons (`Sprout`, `Users`, `ArrowDown`, `ArrowUp`) become tooltip row labels; `Network` becomes the visible trigger icon.

**Tech Stack:** React 19, shadcn/ui (radix base), lucide-react, Tailwind 4, TypeScript.

## Global Constraints

- Follow existing code style: no added comments unless required.
- shadcn rules: `cn()` for conditionals; semantic colors only; no `dark:` overrides; equal dimensions use `size-*`; use `gap-*` not `space-y-*`.
- The shadcn `Tooltip` requires `TooltipProvider` at the app root for tooltips to render.
- `torrentStats` state is unchanged; the dimmed (`text-muted-foreground/40`) style when `torrentStats === null` and the `'–'` placeholders inside the tooltip are preserved.
- Client typecheck via `pnpm --filter @music-p2p/client build`; full suite via `pnpm test`.
- No dependency additions beyond the shadcn `tooltip` component files.

---

### Task 1: Add the shadcn Tooltip component and app-root provider

**Files:**
- Create: `packages/client/src/components/ui/tooltip.tsx` (via shadcn CLI)
- Modify: `packages/client/src/App.tsx`

**Interfaces:**
- Consumes: nothing (standalone shadcn component).
- Produces: exports `Tooltip`, `TooltipTrigger`, `TooltipContent`, `TooltipProvider` from `@/components/ui/tooltip` — consumed by Task 2.

- [ ] **Step 1: Add the component**

Run: `pnpm dlx shadcn@latest add tooltip`
(workdir: `packages/client`)
Expected: creates `packages/client/src/components/ui/tooltip.tsx`; the `@radix-ui/react-tooltip` dependency is added to package.json (and the root `pnpm-lock.yaml` updated).

- [ ] **Step 2: Review and fix the generated component**

Read `packages/client/src/components/ui/tooltip.tsx`. The shadcn CLI may generate it with the unified `radix-ui` package, `data-slot` attributes, `dark:` overrides, or tailwind-4 idioms that the repo's existing components (e.g. `checkbox.tsx`, `button.tsx`) deliberately avoid. Normalize it to match the repo:
- import `* as CheckboxPrimitive`-style namespaces only if the installed `@radix-ui/react-tooltip` version requires them; the repo convention is individual `@radix-ui/react-*` packages (if the CLI added the unified `radix-ui` package instead, swap it for `@radix-ui/react-tooltip` like the checkbox task did);
- use single quotes and semicolons;
- no `dark:` overrides, no `data-slot` attributes unless the rest of the file set is already using them;
- use `cn(...)` for conditional classes;
- export `Tooltip`, `TooltipProvider`, `TooltipTrigger`, `TooltipContent`.

- [ ] **Step 3: Add `TooltipProvider` at the app root**

In `packages/client/src/App.tsx` (current content: `useEffect` initializing the player client, then `<RouterProvider router={router} />`), add the import and wrap the provider:

```tsx
import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';
import { TooltipProvider } from '@/components/ui/tooltip';

function App() {
  const { destroy, initClient } = usePlayerStore();

  useEffect(() => {
    initClient();
    return () => {
      destroy();
    };
  }, [initClient, destroy]);

  return (
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>
  );
}

export default App;
```

- [ ] **Step 4: Typecheck**

Run: `pnpm --filter @music-p2p/client build`
Expected: compiles cleanly.

- [ ] **Step 5: Commit**

Check what changed first: `git status --short`. Stage the tooltip component, `App.tsx`, `package.json`, and `pnpm-lock.yaml` (if changed), then:

```bash
git add packages/client/src/components/ui/tooltip.tsx packages/client/src/App.tsx packages/client/package.json pnpm-lock.yaml
git commit -m "feat(client): add shadcn tooltip component and app provider"
```

---

### Task 2: Replace the player stats block with a tooltip

**Files:**
- Modify: `packages/client/src/components/player/Player.tsx`

**Interfaces:**
- Consumes: `Tooltip`, `TooltipTrigger`, `TooltipContent` from `@/components/ui/tooltip` (Task 1); `torrentStats` and `formatSpeed` (already in Player.tsx).
- Produces: the player's right-side stats area becomes a single `Network` icon trigger with a four-row tooltip.

- [ ] **Step 1: Update the lucide import**

In `packages/client/src/components/player/Player.tsx`, line 1 currently imports `Shuffle, Repeat, Repeat1, RepeatOff, SkipBack, SkipForward, Play, Pause, Sprout, Users, ArrowDown, ArrowUp` from `lucide-react`. Add `Network`:

```ts
import { Shuffle, Repeat, Repeat1, RepeatOff, SkipBack, SkipForward, Play, Pause, Sprout, Users, ArrowDown, ArrowUp, Network } from 'lucide-react';
```

(`Sprout`, `Users`, `ArrowDown`, `ArrowUp` are kept — they now label the tooltip rows.)

- [ ] **Step 2: Add the tooltip import**

After the existing imports, add:

```ts
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
```

- [ ] **Step 3: Replace the stats block**

Replace the current block (lines ~105-126):

```tsx
          {/* Right: torrent swarm stats */}
          <div className="w-1/4 flex justify-end min-w-0">
            <div className={`flex items-center gap-3 text-xs tabular-nums ${torrentStats ? 'text-muted-foreground' : 'text-muted-foreground/40'}`}>
              <span className="flex items-center gap-1" title="Seeders">
                <Sprout size={14} className="shrink-0" />
                <span>{torrentStats?.numSeeders ?? '–'}</span>
              </span>
              <span className="flex items-center gap-1" title="Peers">
                <Users size={14} className="shrink-0" />
                <span>{torrentStats?.numPeers ?? '–'}</span>
              </span>
              <span className="hidden md:block w-px h-4 bg-white/10" />
              <span className="hidden md:flex items-center gap-1" title="Download speed">
                <ArrowDown size={14} className="shrink-0" />
                <span>{torrentStats ? formatSpeed(torrentStats.downloadSpeed) : '–'}</span>
              </span>
              <span className="hidden md:flex items-center gap-1" title="Upload speed">
                <ArrowUp size={14} className="shrink-0" />
                <span>{torrentStats ? formatSpeed(torrentStats.uploadSpeed) : '–'}</span>
              </span>
            </div>
          </div>
```

with:

```tsx
          {/* Right: torrent swarm stats */}
          <div className="w-1/4 flex justify-end min-w-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  className={`flex items-center gap-1 text-xs tabular-nums ${torrentStats ? 'text-muted-foreground hover:text-foreground' : 'text-muted-foreground/40'} transition-colors`}
                  aria-label="Torrent stats"
                >
                  <Network size={14} className="shrink-0" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" align="end" className="text-xs tabular-nums">
                <div className="flex flex-col gap-1">
                  <span className="flex items-center gap-1.5"><Sprout size={13} className="shrink-0" /> Seeders: {torrentStats?.numSeeders ?? '–'}</span>
                  <span className="flex items-center gap-1.5"><Users size={13} className="shrink-0" /> Peers: {torrentStats?.numPeers ?? '–'}</span>
                  <span className="flex items-center gap-1.5"><ArrowDown size={13} className="shrink-0" /> Download: {torrentStats ? formatSpeed(torrentStats.downloadSpeed) : '–'}</span>
                  <span className="flex items-center gap-1.5"><ArrowUp size={13} className="shrink-0" /> Upload: {torrentStats ? formatSpeed(torrentStats.uploadSpeed) : '–'}</span>
                </div>
              </TooltipContent>
            </Tooltip>
          </div>
```

- [ ] **Step 4: Typecheck and run tests**

Run: `pnpm --filter @music-p2p/client build && pnpm test`
Expected: compiles cleanly; all workspace tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/player/Player.tsx
git commit -m "feat(client): collapse torrent stats into a player tooltip"
```

---

## Self-Review Notes

- Spec coverage: tooltip component + `TooltipProvider` root wrapper (Task 1), stats block replacement with `Network` trigger and four-row content preserving dimmed/`'–'` states (Task 2). Out-of-scope items (other player layout, non-player stats usage) are not implemented.
- No placeholders: every step has concrete code or a concrete command.
- Type consistency: `Tooltip`/`TooltipTrigger`/`TooltipContent` imports and usage match between Tasks 1 and 2; `torrentStats?.numSeeders ?? '–'`, `torrentStats?.numPeers ?? '–'`, and the `formatSpeed(torrentStats.downloadSpeed/uploadSpeed)` ternaries are copied from the existing code unchanged.
