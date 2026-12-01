# 0012. Integrated Terminals

Status: accepted

Users need a shell inside Spence. A **Terminal** is a user pty per **Project**, started in the Project folder.

We add a rail page (app level, since Spence has no sidebars) listing only the active Project's Terminals. A new `electron/terminals/` service in main uses `node-pty`, with its own ring buffer and process-tree kill. It is separate from the ACP terminal registry (ADR 0010), which serves Agents, not users. Ptys live for the app lifetime: leaving the page or switching Project keeps them running, the scrollback is replayed on return, and they are killed with their tree when the app quits. Terminal output reaches a new Session as a text quote (a `ComposerQuote` without `messageId` in a draft Tab, like `IssuesState.pendingDraft`).

## Considered Options

- **Sidebar of the Sessions page**: Spence uses no sidebars.
- **Reuse the ACP terminal registry**: different lifecycle and ownership; mixing them risks Agents touching user shells.
