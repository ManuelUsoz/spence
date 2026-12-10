# Can a read-only ACP Agent run an Idea's passes, and at what latency and cost?

Research for [#380](https://github.com/ManuelUsoz/spence/issues/380), map [#379](https://github.com/ManuelUsoz/spence/issues/379).
Recorded 2026-12-10 on Windows 11 x64 against the qualified adapters installed under
`%APPDATA%/spence/spence/agents/` (Claude ACP 0.106.0, Codex ACP 2.6.0). Antigravity (`agy`, native) was not probed.

## Answer in short

- **Claude: yes on all three counts.** Read-only is enforceable in the adapter (an explicit built-in tool list), the
  session stays alive across prompts, and structured output goes through an MCP tool Spence hosts, the same way
  Workers already use `delegate`.
- **Codex: yes, with one caveat.** Its `read-only` mode enforces no writes and no network in Codex's own sandbox, but
  Codex reads and searches by running shell commands (`rg`, `cat`) inside that sandbox. "No commands" therefore cannot
  hold literally for Codex: the reads are sandboxed read-only commands. A product decision is needed (see Blockers).
- **Antigravity: not today.** Its Catalog entry maps only an `auto` mode that Spence auto-allows, with no Ask/read-only
  mode and no known tool restriction. Spence cannot make it read-only from the client side, because it does not ask
  before edits in `auto`. Leave it out of Ideas until a read-only mode is found and qualified.
- **Latency, measured part:** spawning the adapter plus ACP `initialize` takes about **1.0 s** warm-disk for both
  Claude and Codex (first launch after a while: 3.0 to 6.4 s). Everything after that (session/new, model turn, tool
  round-trips) needs credentials and was **not measured**. The estimate: a warm pass that stays silent takes 2 to
  5 s, a warm pass that reads one to three files takes 5 to 15 s, and a cold pass adds about 2 to 5 s.
- **Cost, estimate only:** a pass costs mostly input tokens. With the trimmed tool set and system prompt it is about
  4k to 10k input tokens plus the Idea and the changed block, and under 500 output tokens. Warm passes reuse the
  provider prompt cache for the stable prefix. With the Agent's default tool preset the floor is several times higher.
  The one in-repo datapoint is a trivial coding task on Codex at 84,697 cumulative tokens and 31 s. That is an upper
  bound for an unrestricted session, not for a pass.

## 1. Read-only

### What ACP gives

- ACP does not define a standard read-only mode. Session modes are Agent-defined: "Modes often affect the system
  prompts used, the availability of tools, and whether they request permission before running". The dedicated mode
  methods are slated for removal in favour of Session Config Options
  ([session-modes](https://agentclientprotocol.com/protocol/session-modes)). Read-only is therefore per Agent.
- Client capabilities decide what the Agent may delegate to the client. Spence already has
  `TOOL_FREE_CLIENT_CAPABILITIES = {}`, with neither `fs` nor `terminal`
  (`electron/acp/acpSessionManager.ts:53`), used by isolated Summary and PR drafting
  (`electron/acp/tool-free-prompt.ts`, `electron/sessions/session-handoff.ts`,
  `electron/git-hosts/pull-requests-service.ts`). With it, `terminal/create` is never offered. ADR 0010 is the
  only reason normal Sessions offer terminals.
- Every tool call carries a `kind`: `read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch` or `other`.
  A Permission request is answered with `selected` + an option of kind `allow_once | allow_always | reject_once |
  reject_always`, or `cancelled` ([tool-calls](https://agentclientprotocol.com/protocol/tool-calls)). That is enough
  for a client-side backstop: reject any request, and watch `tool_call` kinds.

### Per Agent

| Agent | Mechanism | Enforced by | Prompts? |
| --- | --- | --- | --- |
| Claude ACP 0.106.0 | `session/new` `_meta.claudeCode.options.tools: ['Read', 'Grep', 'Glob']` (adapter passes `tools` straight through; default is the `claude_code` preset) plus `disallowedTools` as a second fence. Spence already sends `_meta.claudeCode.options.disallowedTools` for Workers (`electron/agents/claude/subagents.ts`). Source: adapter `dist/new-session-meta.d.ts` and `dist/v1/acp-agent.js` (session options assembly: `tools`, `disallowedTools` merged). | The adapter / Claude Agent SDK: edit, write and shell tools are absent, not merely denied. | None for Read/Grep/Glob in the `default` mode. Spence's own MCP tool needs `allowedTools: ['mcp__<server>__<tool>']` or it will ask. |
| Codex ACP 2.6.0 | Mode `read-only` (Spence's existing Ask mapping, `electron/agents/codex/codex.ts`): approval `on-request`, sandbox `{ type: 'readOnly', networkAccess: false }` (adapter `dist/index.js`, `AgentMode.ReadOnly`). `CODEX_CONFIG` can additionally set `approval_policy: "never"` so nothing ever asks (adapter README, runtime options). | Codex's OS sandbox. Reads happen through shell commands Codex runs itself, not ACP terminals. | Only for writes or network, which Spence answers `reject_once`. With `approval_policy: never`, no prompts at all. |
| Antigravity (`agy acp`) | Only `auto` with `autoAllow: true`; `askMode: false` (`electron/agents/antigravity/antigravity.ts`). No known tool-restriction `_meta`. | Nothing Spence controls. | It does not ask before edits in `auto`, so a client backstop cannot catch them. |

### Client-side backstop (all Agents)

`runToolFreePrompt` today cancels the whole turn on **any** `tool_call`. Passes need a sibling, call it a "read-only
prompt", that:

- opens with `TOOL_FREE_CLIENT_CAPABILITIES` (no `fs`, no `terminal`), so ADR 0010 terminals never exist in a pass;
- lets `tool_call` of kind `read`, `search` and `think`, and Spence's own MCP tool, run;
- answers every `session/request_permission` with `reject_once` (or `cancelled`), except Spence's own tool if the
  Agent asks for it. A pass must never show a permission prompt;
- cancels the pass and records it as a violation on any `edit`, `delete`, `move`, `execute` or `fetch` tool call.
  For Codex, `execute` is how it reads, so its rule must be "execute allowed only inside read-only mode"
  (see Blockers).

`fetch`/WebFetch stays out of the tool list unless the Idea's **Reads the web** switch is on. For Codex,
`networkAccess: false` is already the read-only default.

## 2. One session across many short passes

- ACP: after a turn completes, "the Client may send another `session/prompt` to continue the conversation, building on
  the context established in previous turns" ([prompt-turn](https://agentclientprotocol.com/protocol/prompt-turn)).
  One ACP session per Idea, prompted once per pass, is the protocol's normal shape.
- Both adapters advertise `sessionCapabilities.close`, `resume` and `loadSession: true` (measured `initialize` below).
  An Idea's session can therefore be closed when the Idea is left, and resumed later with `session/resume` instead of
  replaying. Spence already does this for Sessions (`electron/sessions/reopen.ts`).
- Spence's `connectIsolated` (`acpSessionManager.ts:540`) gives a pass its own Agent process with its own client
  capabilities, apart from the user's Sessions. Today the tool-free path opens and closes it per call
  (`runIsolatedToolFreePrompt`). For Ideas it must be kept alive for the Idea's lifetime in a scope owned by the Ideas
  service. This is an Effect scope change, not a protocol gap.
- Cost of staying alive: every pass appends to the session history, so input grows per pass. Mitigations, by source:
  Claude supports compaction (`supportsCompaction: true`); Codex does not in Spence's Catalog. Either way the simplest
  bound is to roll the session (close, open fresh) after N passes or a token threshold read from `usage_update`
  (`electron/acp/acpMappers.ts:662`, `toContextUsage`).
- Concurrency: one ACP session runs one turn at a time. A proactive pass that is still running when the user types an
  `@spence` ask must be cancelled (`session/cancel`) or queued. A second session per Idea for asks avoids that, at
  twice the process cost.

## 3. Structured output

- ACP lets the client hand the Agent MCP servers in `session/new`. stdio is mandatory, and HTTP is gated by
  `agentCapabilities.mcpCapabilities.http` ([session-setup](https://agentclientprotocol.com/protocol/session-setup)).
- Measured: Claude ACP 0.106.0 advertises `mcpCapabilities { http: true, sse: true }`; Codex ACP 2.6.0 advertises
  `{ http: true, sse: false }`. Spence's cross-device qualification records say Antigravity also "takes Spence's MCP
  tools over HTTP" (`docs/qualification/cross-device-antigravity.md`).
- Spence already hosts exactly this pattern: a localhost HTTP MCP server on `127.0.0.1:0` with a per-Session Bearer
  token, serving `tools/list` and `tools/call` (`electron/sessions/delegation-server.ts`, and `spence-browser` per
  ADR 0005). Owned-Worker qualification shows real Codex and Antigravity calling Spence's `delegate` tool
  (`docs/qualification/workers-owned-*.md`).
- So a pass returns structure by calling a Spence tool, for example `side_note({ anchor, kind, blocks, unsure })`, whose
  JSON input schema mirrors the built-in answer blocks (file list, flow, file reference, swatch/contrast). Spence
  validates the input with `Schema`. An invalid call returns a structured `toolError` the Agent can retry, as
  `delegation-server.ts` does. The noise gate falls out naturally: **no tool call = silence**, and the reply text is
  discarded. "At most one Side note per passage" and "unsure notes held back" are enforced by Spence on the tool
  input, not trusted to the model.
- Both adapters accept a system prompt addition (Claude: `sessionCapabilities.systemPrompt.mode.override` and
  `_meta.systemPrompt.append`, already used in `subagents.ts`; Codex: `sessionCapabilities.systemPrompt`). The pass
  instructions (stay silent unless it changes the build; answer only through the tool) belong there, not in every
  prompt. This also keeps the cached prefix stable.

## 4. Latency and cost

### Measured (no credentials, no prompt)

A probe spawned each qualified adapter with Node 24.22 and timed the response to ACP `initialize`
(`clientCapabilities: {}`):

| Adapter | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| Claude ACP 0.106.0 | 6,387 ms | 995 ms | 994 ms |
| Codex ACP 2.6.0 | 2,987 ms | 1,052 ms | 935 ms |

The first run of each is a cold disk/module cache. Spence launches through its managed Node runtime (ADR 0011), and
the number should be similar. Not measured: `session/new` (Claude starts the Claude Code CLI subprocess here; Codex
starts its app-server thread), model time-to-first-token, tool round-trips, and tokens. Those need the user's
credentials and spend quota, which this research was not allowed to do.

### Estimate for one proactive pass on a one-paragraph change

The basis is the structure above plus typical hosted-model behaviour. Treat it as a planning number to replace with a
live run.

| Phase | Cold | Warm |
| --- | --- | --- |
| Spawn + `initialize` | ~1 s (3–6 s first launch), measured | 0 |
| `session/new` + MCP connect + mode/options | ~1–3 s, not measured | 0 |
| Model turn, silent (no tool call) | 2–4 s | 2–4 s |
| Each file read/search round-trip | +2–5 s | +2–5 s |
| **Total, silent pass** | **~4–8 s** | **~2–4 s** |
| **Total, note after reading 1–3 files** | **~8–20 s** | **~5–15 s** |

Tokens per pass, also estimated:

- Fixed prefix: Agent system prompt plus tool definitions. With `tools: ['Read','Grep','Glob']` plus one Spence tool
  and a short appended instruction, a few thousand tokens. With the default `claude_code` preset or Codex's full tool
  set it is several times that. This is the main lever and the main reason not to reuse an ordinary Session.
- Variable: the Idea text (or the changed block plus a short Idea digest), any file contents read, and the growing
  history of earlier passes in the same session.
- Output: one tool call, typically a few hundred tokens. Reasoning effort should be set low for proactive passes
  (`setConfigOption` effort, as `runIsolatedToolFreePrompt` already does).
- Warm passes reuse the provider's prompt cache for the stable prefix and history, so the marginal cost of a warm
  silent pass is mostly the new block plus cached-read tokens. A cold pass pays a cache write.
- Spence reads real numbers per pass from `PromptResponse.usage` and `usage_update` (`toTurnUsage`,
  `toContextUsage` in `acpMappers.ts`). Cost in currency appears only when the Agent reports it; on subscription
  logins the cost is Quota (ADR 0013), not money.

The in-repo upper bound is `docs/qualification/workflow-comparison.md`: a trivial single-Session coding task on Codex
2.6.0 with default tools took 31.46 s and 84,697 cumulative tokens. A read-only pass with a trimmed tool set and no
build/test loop should land an order of magnitude below that in tokens.

## Blockers and open decisions

1. **Codex and "no commands".** Codex cannot read or search without running shell commands in its read-only sandbox.
   Either accept sandboxed read-only commands for Codex (hidden from the user, and not ACP terminals), or support
   Ideas on Claude only in v1.
2. **Antigravity has no read-only mode Spence can set.** Exclude it from Ideas until one is found and qualified.
3. **No live numbers.** One opt-in qualification run per Agent is needed with the user's login: cold and warm, silent
   and noting, on a fixed one-paragraph fixture. It should record wall time and `usage` like `workflow-comparison.md`.
   It should also confirm that Claude does not prompt for the allow-listed MCP tool, and that Codex in `read-only`
   with `approval_policy: never` neither prompts nor writes.
4. **Session per Idea vs. per pass.** A long-lived session per open Idea is cheaper per pass, but it holds an Agent
   process per open Idea. Spence must bound it (close on leaving the Idea, roll after N passes) and decide how a
   proactive pass and an `@spence` ask share it.
