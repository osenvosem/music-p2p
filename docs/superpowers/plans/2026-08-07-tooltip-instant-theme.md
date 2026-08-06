# Instant, Theme-Adapted Tooltip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the player's torrent-stats tooltip open with zero latency (`delayDuration={0}` on the app-root `TooltipProvider`) and restyle its content to the app's dark popover theme tokens.

**Architecture:** Two one-line changes: add `delayDuration={0}` to `<TooltipProvider>` in `App.tsx`, and swap the `TooltipContent` base classes from `bg-primary text-primary-foreground` to `border border-border bg-popover text-popover-foreground` in `tooltip.tsx`. No new files, no dependency changes.

**Tech Stack:** React 19, shadcn/ui (radix base), Tailwind 4, TypeScript.

## Global Constraints

- Follow existing code style: no added comments unless required.
- shadcn rules: semantic colors only; `cn()` for conditional classes.
- Theme token source of truth is `packages/client/src/index.css` `@theme`: `--color-popover: rgba(20,20,20,0.95)`, `--color-popover-foreground: #ededed`, `--color-border: rgba(255,255,255,0.08)`.
- Client typecheck via `pnpm --filter @music-p2p/client build`; full suite via `pnpm test`.
- No dependency additions; no new files.

---

### Task 1: Make the tooltip instant and theme-adapted

**Files:**
- Modify: `packages/client/src/App.tsx`
- Modify: `packages/client/src/components/ui/tooltip.tsx`

**Interfaces:**
- Consumes: the existing `TooltipProvider` (App.tsx) and `TooltipContent` (tooltip.tsx).
- Produces: tooltips open instantly and render with the app's popover theme tokens.

- [ ] **Step 1: Set zero tooltip delay in `App.tsx`**

In `packages/client/src/App.tsx`, change the provider:

```tsx
<TooltipProvider>
  <RouterProvider router={router} />
</TooltipProvider>
```

to:

```tsx
<TooltipProvider delayDuration={0}>
  <RouterProvider router={router} />
</TooltipProvider>
```

- [ ] **Step 2: Restyle `TooltipContent` to the theme**

In `packages/client/src/components/ui/tooltip.tsx`, change the `cn(...)` call inside `TooltipContent` (currently `'z-50 overflow-hidden rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground'`) to:

```ts
'z-50 overflow-hidden rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground',
```

The full `className={cn(...)}` becomes:

```ts
className={cn(
  'z-50 overflow-hidden rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground',
  className
)}
```

- [ ] **Step 3: Verify the changes**

Run: `git diff`
Expected: exactly two changes — the `delayDuration={0}` prop in `App.tsx` and the `className` line in `tooltip.tsx`. No other files modified.

- [ ] **Step 4: Typecheck and run tests**

Run: `pnpm --filter @music-p2p/client build && pnpm test`
Expected: compiles cleanly; all workspace tests pass (client 64, server 61, metadata-service 9 passed/1 skipped).

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/App.tsx packages/client/src/components/ui/tooltip.tsx
git commit -m "feat(client): make tooltip instant and match the app theme"
```

---

## Self-Review Notes

- Spec coverage: `delayDuration={0}` on `TooltipProvider` (Task 1 Step 1), popover-token restyle + border (Task 1 Step 2), files match spec §3. Out-of-scope items (other component styling, non-tooltip token uses) are not implemented.
- No placeholders: every step has concrete code or a concrete command.
- Type consistency: `delayDuration` is a valid `TooltipProvider` (Radix `Provider`) prop; `bg-popover`/`text-popover-foreground`/`border-border` match the theme tokens defined in `index.css`.
