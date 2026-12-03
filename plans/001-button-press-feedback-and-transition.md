# 001 — Replace `transition-all` and refine press feedback on `hlmBtn`

- **Status**: TODO
- **Commit**: 262b299
- **Severity**: HIGH
- **Category**: Performance / Physicality & origin
- **Estimated scope**: 1 file (`src/app/ui/button/src/lib/hlm-button.ts`) or CSS override in `src/styles.css`

## Problem

Every button using `hlmBtn` runs `transition-all` and `active:not-aria-[haspopup]:translate-y-px` without an explicit duration or `--ease-out` curve:

```ts
// src/app/ui/button/src/lib/hlm-button.ts:9 — current
export const buttonVariants = cva(
	"... active:not-aria-[haspopup]:translate-y-px ... inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all outline-none select-none ...",
```

`transition-all` animates unintended layout/paint properties off-GPU on every hover/focus/active state change across the entire app.

## Target

Scope transitions to `transform, color, background-color, border-color, box-shadow` at `150ms` with `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`), and use subtle `scale-[0.97]` press feedback:

```ts
// target
"transition-[transform,color,background-color,border-color,box-shadow] duration-150 ease-[var(--ease-out)] active:not-aria-[haspopup]:scale-[0.97]"
```

## Repo conventions to follow

- `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);` is defined in `src/styles.css:88`.
- `AGENTS.md` note: `src/app/ui/` contains generated Spartan helm files; avoid hand-editing helm beyond theming, or apply via `styles.css` `[data-slot='button']` theming if preferred.

## Steps

1. In `src/app/ui/button/src/lib/hlm-button.ts:9` (or as a `[data-slot='button']` theming rule in `src/styles.css`), replace `transition-all` with `transition-[transform,color,background-color,border-color,box-shadow] duration-150 ease-[var(--ease-out)]` and `active:not-aria-[haspopup]:translate-y-px` with `active:not-aria-[haspopup]:scale-[0.97]`.
2. Add `motion-reduce:active:scale-100` so reduced-motion users keep color feedback without scale movement.

## Boundaries

- Do NOT modify button layout, padding, or variant colors.
- Do NOT add new dependencies.

## Verification

- **Mechanical**: `npm run lint && npm run format:check` passes with 0 errors.
- **Feel check**:
  - Click primary, outline, and ghost buttons and confirm press feedback snaps within 150ms with no layout shift.
  - Enable `prefers-reduced-motion: reduce` and confirm color hover/active states remain while scale movement is dropped.
- **Done when**: No `transition-all` remains on `hlm-button.ts`.
