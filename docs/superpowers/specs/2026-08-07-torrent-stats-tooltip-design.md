# Torrent Stats Tooltip in Player

## Overview

The player's torrent swarm stats are currently four visible icon+value pairs
(seeders, peers, download speed, upload speed) in the right-hand stats area, each with a
native `title` attribute. This change collapses all four behind a single lucide `Network`
icon; hovering it opens a shadcn `Tooltip` showing all four values as labeled rows.

## Current behavior

`packages/client/src/components/player/Player.tsx` lines 105-126 render, when a track is
loaded:

- `Sprout` icon + `torrentStats.numSeeders`
- `Users` icon + `torrentStats.numPeers`
- a divider, then `ArrowDown` + `formatSpeed(downloadSpeed)` and `ArrowUp` +
  `formatSpeed(uploadSpeed)` (hidden on mobile via `hidden md:flex`)
- each span carries a `title` attribute ("Seeders", "Peers", "Download speed", "Upload
  speed")

`torrentStats` is `null` until the torrent connects; the whole block is dimmed
(`text-muted-foreground/40`) in that state, else `text-muted-foreground`.

## Changes

### 1. Add the shadcn Tooltip component

Run `pnpm dlx shadcn@latest add tooltip` in `packages/client`. Review the generated
`packages/client/src/components/ui/tooltip.tsx` for the repo's conventions (radix base,
`cn()` from `@/lib/utils`, no `dark:` overrides, single quotes/semicolons), fixing any
deviations, matching the approach used for the checkbox component.

Add `TooltipProvider` at the app root. In `packages/client/src/App.tsx`, wrap the
`<RouterProvider>`:

```tsx
<TooltipProvider>
  <RouterProvider router={router} />
</TooltipProvider>
```

### 2. Replace the stats block in `Player.tsx`

Replace the current `{/* Right: torrent swarm stats */}` block (lines 105-126) with a
single `Tooltip` wrapping a trigger button (the `Network` icon) and content listing all
four values:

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

Notes:
- `Network` is added to the existing lucide import; `Sprout`, `Users`, `ArrowDown`,
  `ArrowUp` stay imported (now used as tooltip row labels).
- The native `title` attributes, the divider, and the `hidden md:flex` wrappers are
  removed.
- The trigger is a `<button>` (via `TooltipTrigger asChild`) so the icon is focusable /
  keyboard-accessible; Radix tooltips open on focus as well as hover.
- Empty/connecting state (`torrentStats === null`) keeps the dimmed style and shows
  `'–'` placeholders inside the tooltip, preserving the current "not connected yet"
  presentation.

### 3. Testing

- Client typecheck: `pnpm --filter @music-p2p/client build` (tsc + vite).
- Full suite: `pnpm test`. There are no Player render tests; existing tests must stay
  green.

### 4. Out of scope

- Any other player layout or behavior (progress bar, transport controls, time display).
- Non-player usages of `torrentStats` (the player store and stats util are unchanged).
