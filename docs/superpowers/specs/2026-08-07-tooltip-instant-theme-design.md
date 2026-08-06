# Instant, Theme-Adapted Tooltip

## Overview

The player's torrent-stats tooltip (added in the previous change) opens with Radix's
default 700ms delay and renders with `bg-primary` — a light pill that clashes with the
app's dark editorial palette. This change makes the tooltip open instantly
(`delayDuration={0}` on the app-root `TooltipProvider`) and restyles `TooltipContent` to
the theme's dedicated popover token pair (dark translucent panel, light text) with a
hairline border.

## Current behavior

- `packages/client/src/App.tsx` wraps `<RouterProvider>` in a bare `<TooltipProvider>`
  (no props), so Radix's default open delay of 700ms applies.
- `packages/client/src/components/ui/tooltip.tsx` `TooltipContent` uses
  `bg-primary px-3 py-1.5 text-xs text-primary-foreground` — a light `#ededed` pill with
  `#0a0a0a` text.
- Theme tokens (`packages/client/src/index.css` `@theme`): `--color-popover:
  rgba(20,20,20,0.95)`, `--color-popover-foreground: #ededed`, `--color-border:
  rgba(255,255,255,0.08)`.

## Changes

### 1. No latency (`packages/client/src/App.tsx`)

Set `delayDuration={0}` on the app-root provider so the tooltip appears the instant the
icon is hovered or focused:

```tsx
<TooltipProvider delayDuration={0}>
  <RouterProvider router={router} />
</TooltipProvider>
```

This applies to all current and future tooltips in the app.

### 2. Theme-adapted styling (`packages/client/src/components/ui/tooltip.tsx`)

Change the `TooltipContent` base classes from the light `bg-primary` pill to the theme's
popover tokens plus a hairline border:

```ts
className={cn(
  'z-50 overflow-hidden rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground',
  className
)}
```

Rendered look: a `rgba(20,20,20,0.95)` panel with `#ededed` text and an
`rgba(255,255,255,0.08)` border — the same overlay-surface treatment the app already uses.

### 3. Files

- Modify: `packages/client/src/App.tsx`
- Modify: `packages/client/src/components/ui/tooltip.tsx`

### 4. Testing

- `pnpm --filter @music-p2p/client build` (tsc + vite) and `pnpm test`.
- Manual hover: tooltip opens immediately and reads correctly against the dark player
  bar.

### 5. Out of scope

- Any other component styling or delay tuning.
- Non-tooltip uses of `bg-popover`/`border` tokens.
