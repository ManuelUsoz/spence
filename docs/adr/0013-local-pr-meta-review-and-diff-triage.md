# 0013. Local PR Meta-review and Diff Triage

Status: accepted

Agent-authored **Pull requests** frequently span dozens of files and thousands of lines, making raw unified diffs hard to audit for correctness, quality, and performance—especially without e2e tests.

We add a local, private **Meta-review** layer and deterministic file triage to the Pull request changes view:

1. **Tool-free ACP execution with deterministic pre-filtering**: Meta-review runs through the existing **Agent** + **Model** (+ optional **Effort**) configured globally in **Settings → Pull requests** and overridable in **Project settings**, using `runToolFreePrompt` in `electron/acp/`. Before prompting, deterministic rules strip `Safe to skim` noise (lockfiles, snapshots, pure 0-change renames, generated/binary files) so token budget focuses on `Needs review` code, enriched with bounded Project rules (`CODING_STANDARDS.md` / `AGENTS.md`) and optional custom instructions. Oversized overflow files support on-demand per-file Meta-review; deeper codebase inspection escalates explicitly into a repo-aware **Session**.
2. **Incremental continuity across commits**: Meta-reviews are on-demand by default (with an opt-in auto-run Setting) and persisted locally in `Store` keyed by `(prRef, headSha)`. When `headSha` advances and the user clicks **Re-review**, the prompt includes the prior Meta-review's findings, human **Review thread** activity since the last run, and the new commit delta so findings are tracked as `resolved`, `still-open`, or `new`.
3. **Local `Viewed` state**: Per-file `Viewed` state is persisted locally in `Store` keyed by `(prRef, path, patchHash)` so it works offline, stays **Git host**-agnostic, and automatically resets only for files whose diff actually changed on a new commit.

## Considered Options

- **Direct HTTP LLM provider / API-key abstraction**: Duplicates credential management and breaks Spence's ACP-only Agent model (ADR 0002).
- **Repo-aware Agent Session by default**: Slower, requires a local checkout at `headSha`, and fails for un-fetched or cross-repo PRs; kept as an explicit escalation instead.
- **Multi-pass map-reduce across all files**: Higher latency, token cost, and partial-failure surface than deterministic pre-filtering + per-file on-demand overflow review.
- **Syncing `Viewed` state via GitHub GraphQL (`markFileAsViewed`)**: Couples v1 to GitHub-specific mutations and breaks offline responsiveness.
- **Full cross-file AST move/split maps and call-site popovers in v1**: Requires a multi-language static analysis engine; deferred to Phase 2 so v1 ships triage, `Viewed` tracking, and Meta-review first.
