# 003 — Deduplicate tooltip animation classes and set explicit duration

- **Status**: TODO
- **Commit**: 262b299
- **Severity**: MEDIUM
- **Category**: Easing & duration / Accessibility
- **Estimated scope**: 1 file (`src/app/ui/tooltip/src/lib/hlm-tooltip.ts`)

## Problem

`hlm-tooltip.ts:10` duplicates its entire `data-open:animate-in ...` / `data-closed:animate-out ...` class list twice, lacks an explicit `duration-150` (125–200ms budget), and lacks `motion-safe:` gating:

```ts
// src/app/ui/tooltip/src/lib/hlm-tooltip.ts:10 — current
'data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 ... data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 ... z-50 w-fit origin-(--radix-tooltip-content-transform-origin) text-balance'
```

## Target

Single clean animation class list with `duration-150 ease-[var(--ease-out)]`, `motion-safe:` gating for transform/slide classes, and opacity fade preserved for reduced motion.

## Repo conventions to follow

- `src/app/ui/dropdown-menu/src/lib/hlm-dropdown-menu.ts:33` uses `motion-safe:data-open:animate-in motion-safe:data-closed:animate-out`.

## Steps

1. In `src/app/ui/tooltip/src/lib/hlm-tooltip.ts:10`, remove the duplicated `data-open:animate-in ...` / `data-closed:animate-out ...` block.
2. Add `duration-150 ease-[var(--ease-out)]` and prefix `animate-in` / `animate-out` with `motion-safe:`.

## Boundaries

- Do NOT change tooltip positioning, delay, or colors.
- Do NOT add new dependencies.

## Verification

- **Mechanical**: `npm run lint && npm run format:check` passes with 0 errors.
- **Feel check**: Hover toolbar buttons and confirm tooltips enter crisply within 150ms from their trigger origin.
- **Done when**: Tooltip classes are deduplicated and respect `prefers-reduced-motion`.
