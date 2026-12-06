# Pull Request Meta-review and Upgraded Changes View

Status: accepted on 2026-12-03 after design grilling. This document specifies planned behavior.

See [GLOSSARY.md](../../GLOSSARY.md) for canonical terms (**Pull request**, **Review**, **Review thread**, **Meta-review**, **Agent**, **Model**, **Effort**, **Settings**, **Project settings**, **Store**) and [ADR 0013](../adr/0013-local-pr-meta-review-and-diff-triage.md) for the architectural trade-offs.

## Problem & Goals

Agents generate large volumes of code across many files. Developers still need to audit that code for correctness, maintainability, and performance—especially in repositories without comprehensive e2e tests.

This feature upgrades the Pull request **Changes** view with two layered capabilities:

1. **Deterministic Diff Triage & Review UX (v1)**:
   - Dedicated **File triage sidebar** splitting files into **Needs review** vs. **Safe to skim** with progress tracking (`X of Y lines reviewed`).
   - Local per-file **Viewed** state that auto-resets when a file's diff changes on a new commit.
   - Collapsible PR list pane when entering the Changes view so the triage sidebar and diff have full horizontal width.
   - Keyboard navigation (`J`/`K`, `M`, `R`, `V`) registered through `Keymap`.
2. **AI Meta-review (v1)**:
   - Local, private, structured AI analysis (PR Summary + per-file brief + line-anchored Findings) run by a configured **Agent**, **Model**, and optional **Effort** (global in `Settings`, overridable in `Project settings`).
   - Incremental continuity across commits: re-running after `headSha` advances passes prior Meta-review findings, human **Review thread** activity, and the new commit delta so findings are tracked as `resolved`, `still-open`, or `new`.
   - Explicit one-click actions to turn any Finding into a draft inline PR comment or reference it in a **Session**.

Out of scope for v1 (deferred to Phase 2): full multi-language AST cross-file move/split maps, symbol rename folding, call-site popovers, GitHub `markFileAsViewed` sync, and local **Changes** integration (though domain types and UI components remain host-agnostic so local Changes can adopt them later).

## Configuration (`Settings` & `Project settings`)

- **Global (`PullRequestSettings` in `src/shared/settings/settings.rpc.ts`)**:
  - `metaReview`:
    - `enabled: boolean` (default `true`)
    - `autoRunOnOpen: boolean` (default `false`; on-demand by default)
    - `agentId: AgentId` (defaults to `draftingAgent` / `'claude'`)
    - `model: ModelDefault` (default `'lastUsed'`)
    - `effort?: EffortDefault`
    - `customInstructions?: string` (optional extra review focus)
- **Per-Project override (`ProjectSettings` in `src/shared/projects/projects.rpc.ts`)**:
  - Optional `prMetaReview` override object with the same fields; any omitted field inherits from global `Settings`.
- **Automatic repo rules**: When running a Meta-review, main automatically includes a bounded excerpt of `CODING_STANDARDS.md` and/or `AGENTS.md` from the Project root if present.

## Deterministic Triage Rules (`Safe to skim` vs. `Needs review`)

Before Meta-review runs—and when filtering noise out of the Meta-review prompt—files are classified deterministically:

- **`Safe to skim`**:
  - Lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `go.sum`, `poetry.lock`, `Gemfile.lock`, `composer.lock`) — badge: `lockfile`
  - Snapshots (`*.snap`, `*.snapshot.*`, `__snapshots__/*`) — badge: `snapshot`
  - Pure 0-change renames (`status === 'renamed' && additions === 0 && deletions === 0`) — badge: `rename only`
  - Generated / minified / binary files (`*.min.*`, `*.generated.*`, `dist/*`, or `noPreviewReason` present) — badge: `generated` / `binary`
- **`Needs review`**:
  - All other files, including **test files** (`*.spec.*`, `*.test.*`, `__tests__/*`), which stay in `Needs review` with a `test` badge by default (unless a Meta-review explicitly marks them `safe-to-skim`).

## Structured Meta-review Schema

Validated via Effect `Schema` in `src/shared/pull-requests/` (with graceful plain-text fallback if an Agent returns malformed JSON):

- **Meta-review record** (stored per `(prRef, headSha)`):
  - `headSha`, `previousHeadSha?: string`, `generatedAt: Timestamp`, `agentId`, `model`, `effort?`
  - `summary`:
    - `overview: string` (executive summary of what the PR actually does)
    - `riskLevel: 'low' | 'medium' | 'high'`
    - `verificationChecklist: string[]` (top 3–5 things to verify manually)
    - `sinceLastReview?: string` (present on incremental re-reviews: what was fixed, what regressed, what is new)
  - `files`: per changed file
    - `path: string`
    - `priority: 'needs-review' | 'safe-to-skim'`
    - `brief: string` (1–2 sentences on why this file matters)
    - `skippedReason?: 'too-large'` (enables one-click per-file Meta-review)
    - `findings: MetaReviewFinding[]`
  - **`MetaReviewFinding`**:
    - `id: string`
    - `severity: 'critical' | 'warning' | 'suggestion' | 'note'`
    - `category: 'correctness' | 'performance' | 'security' | 'maintainability' | 'testing'`
    - `status: 'new' | 'still-open' | 'resolved'` (defaults to `'new'` on first run)
    - `title: string`
    - `explanation: string` (what could go wrong / why it matters)
    - `suggestedAction?: string` (what helps / how to fix)
    - `anchor?: { side: 'LEFT' | 'RIGHT'; startLine: number; endLine: number }` (optional hunk/line anchor; omitted for file-level findings)

## Execution, Token Budget & Incremental Continuity

1. **Tool-free ACP run**: Reuses `runToolFreePrompt` in `electron/acp/` inside an `Effect.scoped` call (cancelling the RPC interrupts the fiber and closes the ACP session).
2. **Smart single-pass + per-file overflow**:
   - Strip `Safe to skim` file patches from the prompt payload (keep the full file manifest and `+a −d` stats).
   - Include `Needs review` diffs up to a generous byte cap (~100 KB).
   - Mark any overflow files as `skippedReason: 'too-large'` and offer a one-click **Review this file** action that runs a focused single-file Meta-review and merges its brief/findings into the cached record.
3. **Incremental Re-review (`headSha` changed)**:
   - When a PR's `headSha` advances, the cached Meta-review stays visible with a quiet stale banner and a **Re-review** action.
   - Clicking **Re-review** passes:
     1. The previous Meta-review's summary and prior findings,
     2. Human **Review thread** and comment activity (new, replied, and resolved since `generatedAt`), and
     3. The new commit delta (`prevHeadSha..newHeadSha` when available, else the updated PR diff).
   - The Agent classifies prior findings as `resolved` / `still-open` / `new` and populates `summary.sinceLastReview`.
4. **Escalation to repo-aware Session**: The PR Summary card includes an explicit **Deep review in Session** action that opens a Session with the PR and Meta-review context attached for full codebase inspection.

## Persistence & Eviction (`Store`)

Under `<userData>/spence/pull-requests/projects/<projectId>/` (purged automatically on `Projects.remove` and `HostAuth.disconnect`):

- `meta-reviews-lru.json` (`VersionedFile`, `version: 1`): bounded LRU of Meta-review records keyed by `(prRef, headSha)` (retaining the latest + immediate previous record per PR for incremental continuity).
- `viewed-files.json` (`VersionedFile`, `version: 1`): map of `(prRef, filePath) -> { patchHash: string, viewedAt: Timestamp }`. When a file's `patchHash` changes on a new commit, it automatically renders as unviewed.

## UI Layout, Placement & Keyboard Navigation

- **Full-width Changes layout**: Switching to a PR's **Changes** tab automatically collapses the `340px` PR list pane (showing a `< Pull requests` toggle in the top-left) so the `[File triage sidebar (~240px)] + [Diff & Meta-review pane]` get full width while preserving the `50px` icon rail and `256px` Sessions sidebar.
- **Three-tier Meta-review placement**:
  1. **PR Summary card**: Collapsible card at the top of the diff scroll area showing overview, risk badge, "Since last review" callout, verification checklist, **Run / Re-review** button, active Agent/Model badge, and **Deep review in Session**.
  2. **Per-file brief**: 1–2 line summary directly under each file's header.
  3. **Inline anchored Findings**: Rendered right above their target hunk/line in the diff, with one-click **`Draft PR comment`** (pre-fills the inline PR comment composer at that line) and **`Reference in Session`** buttons.
- **Header mode toggle**: **`Guided` | `Raw`** — `Raw` hides Meta-review callouts and file briefs for an uncluttered pure diff.
- **Keyboard shortcuts** (registered via `Keymap`, suspended inside inputs/textareas and modals, shown in a quiet bottom hint strip):
  - `J` / `K`: next / previous file (or finding)
  - `M`: jump to next Meta-review finding
  - `R`: toggle `Guided` / `Raw`
  - `V`: toggle `Viewed` on active file
