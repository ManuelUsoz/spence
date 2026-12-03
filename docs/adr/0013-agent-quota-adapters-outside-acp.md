# 0013. Agent Quota adapters outside ACP

Status: accepted

ACP does not define an account-level **Quota** method, so Spence cannot read Subscription allowances through the ACP adapter layer (ADR 0002). Instead, `main` defines a single Quota port (`AgentQuota` / `QuotaWindow` in `src/shared/quota/`) backed by one adapter per vendor in `electron/quota/`:

- **Antigravity**: invokes `agy usage --json` via the resolved native binary (`agy >= 1.5.22`), with no credential access.
- **Claude**: reads the local OAuth token (`~/.claude/.credentials.json` on Windows/Linux, macOS Keychain `Claude Code-credentials`) in memory to query Anthropic's OAuth usage endpoint.
- **Codex**: reads `~/.codex/auth.json` in memory to query Codex's rate-limit endpoint (or local CLI if available).

Credentials stay strictly in `main` memory — never persisted by Spence and never sent to the renderer. `QuotaRpcs` is registered in `DeviceScopedRpcs` so Paired remote Devices serve their own Quota readings through the same port. When ACP adds standard quota reporting, individual vendor adapters can swap behind the port without touching `src/shared/` or the renderer.

## Considered Options

- **Wait for ACP quota support**: blocks Quota across all three Agents indefinitely while every vendor already exposes its own endpoint or CLI command.
- **Spence-managed vendor login**: duplicates authentication users already completed in each Agent and expands credential storage surface.
