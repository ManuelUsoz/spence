# 002 — Use `--ease-drawer` on sheet and sidebar transitions

- **Status**: TODO
- **Commit**: 262b299
- **Severity**: MEDIUM
- **Category**: Easing & duration / Cohesion & tokens
- **Estimated scope**: 3 files (`src/styles.css`, `src/app/ui/sheet/src/lib/hlm-sheet-content.ts`, `src/app/ui/sidebar/src/lib/hlm-sidebar.ts`)

## Problem

Sheets and the collapsible sidebar use built-in `ease-in-out` and `ease-linear`, which feel mechanical compared to an iOS-style drawer curve:

```ts
// src/app/ui/sheet/src/lib/hlm-sheet-content.ts:45 — current
'bg-popover text-popover-foreground fixed flex flex-col bg-clip-padding text-xs/relaxed shadow-lg transition duration-200 ease-in-out ...'

// src/app/ui/sidebar/src/lib/hlm-sidebar.ts:76,88 — current
'transition-[width] duration-200 ease-linear relative w-(--sidebar-width) bg-transparent'
```

## Target

Define `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);` in `src/styles.css` and apply `ease-[var(--ease-drawer)]` with `duration-250` on sheets and `duration-200` on the sidebar, with `motion-reduce:transition-none`.

## Repo conventions to follow

- Motion tokens live in `:root` in `src/styles.css:88-89` (`--ease-out`, `--ease-in-out`).

## Steps

1. Add `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);` to `:root` in `src/styles.css` next to `--ease-out`.
2. In `src/app/ui/sheet/src/lib/hlm-sheet-content.ts:45`, replace `duration-200 ease-in-out` with `duration-250 ease-[var(--ease-drawer)] motion-reduce:transition-none`.
3. In `src/app/ui/sidebar/src/lib/hlm-sidebar.ts:76,88`, replace `ease-linear` with `ease-[var(--ease-drawer)] motion-reduce:transition-none`.

## Boundaries

- Do NOT change sheet/sidebar widths, z-index, or open/close state logic.
- Do NOT add new dependencies.

## Verification

- **Mechanical**: `npm run lint && npm run format:check` passes with 0 errors.
- **Feel check**:
  - Toggle the sidebar (`Ctrl+B` / trigger button) and open a sheet; confirm fast initial acceleration and smooth deceleration.
  - In DevTools Animations panel at 10% speed, confirm `cubic-bezier(0.32, 0.72, 0, 1)` is active.
- **Done when**: Sheets and sidebar use `--ease-drawer` with `prefers-reduced-motion` support.
