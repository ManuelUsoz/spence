import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Effect } from 'effect';
import type {
  GitContextPart,
  SessionContextPart,
  SessionId,
  SessionStatus,
  TerminalContextPart,
  TranscriptEvent,
} from '../../src/shared/sessions/sessions.rpc';
import { SessionError } from '../../src/shared/sessions/sessions.rpc';
import type { ProjectId } from '../../src/shared/projects/projects.rpc';
import type { TerminalInfo } from '../../src/shared/terminals/terminals.rpc';

const execFileAsync = promisify(execFile);

export const SESSION_SNAPSHOT_MAX_CHARS = 12_000;
export const GIT_SNAPSHOT_MAX_CHARS = 16_000;
export const TERMINAL_SNAPSHOT_MAX_CHARS = 12_000;
const MAX_FILES_LISTED = 30;
const GIT_TIMEOUT_MS = 5_000;

const COMMIT_SHA_RE = /^[0-9a-fA-F]{4,40}$/;
const SAFE_GIT_REF_RE = /^[A-Za-z0-9._/@{}\-~^]+$/;

// Matches ANSI CSI sequences (ESC [ ... final) and OSC sequences (ESC ] ... BEL/ST).
const ANSI_ESCAPE_RE = /\x1B\[[0-?]*[ -/]*[@-~]|\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g;

/** Strips ANSI CSI/OSC escape codes and normalizes CRLF to LF. */
export const stripAnsi = (raw: string): string =>
  raw.replace(ANSI_ESCAPE_RE, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

/** Validates a Git commit SHA to prevent flag injection. */
export const isValidCommitSha = (sha: string): boolean => COMMIT_SHA_RE.test(sha);

/** Validates a Git ref name (rejects leading `-` and unsafe characters). */
export const isSafeGitRef = (ref: string): boolean =>
  ref.length > 0 && !ref.startsWith('-') && SAFE_GIT_REF_RE.test(ref) && !ref.includes('..');

export interface SessionSnapshotInput {
  readonly sessionId: SessionId;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly projectPath: string;
  readonly title: string;
  readonly cwd: string;
  readonly branch?: string;
  readonly status: SessionStatus;
  readonly crossProject: boolean;
  readonly events: ReadonlyArray<TranscriptEvent>;
}

/** Extracts deduped file paths touched by `Step` items in a Session transcript. */
const extractTouchedFiles = (events: ReadonlyArray<TranscriptEvent>): ReadonlyArray<string> => {
  const paths = new Set<string>();
  for (const event of events) {
    if (event.item._tag !== 'Step') continue;
    const step = event.item;
    if (step.diffs !== undefined) {
      for (const diff of step.diffs) {
        if (diff.path.trim() !== '') paths.add(diff.path.trim());
      }
    }
    if (paths.size >= MAX_FILES_LISTED) break;
  }
  return [...paths].slice(0, MAX_FILES_LISTED);
};

/** Formats a deterministic, token-bounded snapshot of another Session (same or cross-Project). */
export const formatSessionContextSnapshot = (
  input: SessionSnapshotInput,
  maxChars: number = SESSION_SNAPSHOT_MAX_CHARS,
): string => {
  const headerLines: string[] = [
    `Session: ${input.title}`,
    `Project: ${input.projectName} (${input.projectPath})${input.crossProject ? ' [cross-project]' : ''}`,
    `Working directory: ${input.cwd}`,
  ];
  if (input.branch !== undefined && input.branch !== '') {
    headerLines.push(`Branch: ${input.branch}`);
  }
  headerLines.push(`Status: ${input.status}`);

  const files = extractTouchedFiles(input.events);
  if (files.length > 0) {
    headerLines.push('', 'Files touched:', ...files.map((file) => `- ${file}`));
  }

  // Extract plain text turns (newest kept within budget).
  const messages: Array<{ readonly role: string; readonly text: string }> = [];
  for (const event of input.events) {
    if (event.item._tag !== 'Message') continue;
    const text = event.item.parts
      .filter(
        (part): part is Extract<typeof part, { readonly _tag: 'text' }> => part._tag === 'text',
      )
      .map((part) => part.text.trim())
      .filter((chunk) => chunk.length > 0)
      .join('\n');
    if (text.length === 0) continue;
    messages.push({
      role: event.item.role === 'user' ? 'User' : 'Assistant',
      text,
    });
  }

  const header = headerLines.join('\n');
  if (messages.length === 0) {
    return header.slice(0, maxChars);
  }

  const bodyBudget = Math.max(200, maxChars - header.length - 80);
  const kept: string[] = [];
  let used = 0;
  let omitted = 0;

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const entry = messages[i];
    if (entry === undefined) continue;
    const formatted = `${entry.role}: ${entry.text}`;
    const needed = formatted.length + (kept.length > 0 ? 2 : 0);
    if (used + needed <= bodyBudget) {
      kept.push(formatted);
      used += needed;
    } else if (kept.length === 0) {
      // Always include at least the tail of the most recent message.
      kept.push(`${formatted.slice(0, Math.max(40, bodyBudget - 15))}... [truncated]`);
      omitted = i;
      break;
    } else {
      omitted = i + 1;
      break;
    }
  }

  kept.reverse();
  const bodyLines: string[] = ['', 'Recent conversation:'];
  if (omitted > 0) {
    bodyLines.push(`[${omitted} earlier ${omitted === 1 ? 'message' : 'messages'} omitted]`);
  }
  bodyLines.push(kept.join('\n\n'));

  return `${header}\n${bodyLines.join('\n')}`;
};

/** Builds a `SessionContextPart` from resolved Session metadata and transcript events. */
export const buildSessionContextPart = (input: SessionSnapshotInput): SessionContextPart => ({
  _tag: 'sessionContext',
  sessionId: input.sessionId,
  projectId: input.projectId,
  projectName: input.projectName,
  title: input.title,
  cwd: input.cwd,
  ...(input.branch === undefined || input.branch === '' ? {} : { branch: input.branch }),
  snapshot: formatSessionContextSnapshot(input),
  crossProject: input.crossProject,
});

/** Formats a deterministic, tail-bounded snapshot of a Terminal's scrollback buffer. */
export const buildTerminalContextPart = (
  info: TerminalInfo,
  scrollback: string,
  maxChars: number = TERMINAL_SNAPSHOT_MAX_CHARS,
): TerminalContextPart => {
  const statusLine = info.running
    ? 'Status: running'
    : `Status: exited (${info.exitCode ?? 'unknown'})`;
  const header = `Terminal: ${info.title}\nWorking directory: ${info.cwd}\n${statusLine}`;
  const clean = stripAnsi(scrollback).trim();
  const bodyBudget = Math.max(200, maxChars - header.length - 40);
  const truncated = clean.length > bodyBudget;
  const tail = truncated ? `[earlier output omitted]\n${clean.slice(-bodyBudget)}` : clean;
  const snapshot = tail.length > 0 ? `${header}\n\n${tail}` : `${header}\n\n(no output)`;
  return {
    _tag: 'terminalContext',
    terminalId: info.id,
    title: info.title,
    cwd: info.cwd,
    running: info.running,
    snapshot,
  };
};

const runGit = (cwd: string, args: ReadonlyArray<string>): Promise<string> =>
  execFileAsync('git', [...args], {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
  }).then((res) => res.stdout);

const truncateGitOutput = (text: string, maxChars: number = GIT_SNAPSHOT_MAX_CHARS): string => {
  const trimmed = text.trimEnd();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars)}\n[diff truncated]`;
};

/** Resolves a Git commit SHA into a deterministic `GitContextPart`. */
export const resolveGitCommitContext = Effect.fnUntraced(function* (
  cwd: string,
  sha: string,
  shortSha: string,
  subject: string,
): Effect.fn.Return<GitContextPart, SessionError> {
  if (!isValidCommitSha(sha)) {
    return yield* new SessionError({
      reason: 'ContextUnavailable',
      detail: `Invalid Git commit SHA: ${sha}`,
    });
  }
  const output = yield* Effect.tryPromise({
    try: () => runGit(cwd, ['show', '--stat', '--patch', '--no-color', sha]),
    catch: (error) =>
      new SessionError({
        reason: 'ContextUnavailable',
        detail: `Could not read Git commit ${shortSha}: ${error instanceof Error ? error.message : String(error)}`,
      }),
  });
  return {
    _tag: 'gitContext',
    kind: 'commit',
    label: shortSha,
    ref: sha,
    summary: subject,
    snapshot: truncateGitOutput(output),
  };
});

const detectBaseRef = async (cwd: string, explicitBase?: string): Promise<string | null> => {
  if (explicitBase !== undefined && explicitBase !== '') {
    if (!isSafeGitRef(explicitBase)) return null;
    try {
      await runGit(cwd, ['rev-parse', '--verify', explicitBase]);
      return explicitBase;
    } catch {
      return null;
    }
  }
  const candidates = ['@{upstream}', 'origin/main', 'origin/master', 'main', 'master'];
  for (const candidate of candidates) {
    try {
      const resolved = (await runGit(cwd, ['rev-parse', '--abbrev-ref', candidate])).trim();
      if (resolved !== '' && resolved !== 'HEAD') return resolved;
    } catch {
      // Try next candidate.
    }
  }
  return null;
};

/** Resolves the current branch diff (against base ref, or working tree diff fallback) into a `GitContextPart`. */
export const resolveGitBranchDiffContext = Effect.fnUntraced(function* (
  cwd: string,
  branch: string,
  baseRef?: string,
): Effect.fn.Return<GitContextPart, SessionError> {
  if (baseRef !== undefined && baseRef !== '' && !isSafeGitRef(baseRef)) {
    return yield* new SessionError({
      reason: 'ContextUnavailable',
      detail: `Invalid Git base ref: ${baseRef}`,
    });
  }
  const result = yield* Effect.tryPromise({
    try: async () => {
      const base = await detectBaseRef(cwd, baseRef);
      const statusShort = (await runGit(cwd, ['status', '--short']).catch(() => '')).trim();
      let diffText = '';
      let label = branch;
      let ref = 'HEAD';
      let summary = `Working tree diff on ${branch}`;

      if (base !== null && base !== branch) {
        const range = `${base}...HEAD`;
        const stat = (await runGit(cwd, ['diff', '--stat', '--no-color', range])).trimEnd();
        const patch = (await runGit(cwd, ['diff', '--no-color', range])).trimEnd();
        label = `${branch} vs ${base}`;
        ref = base;
        summary = `Branch diff (${branch} vs ${base})`;
        diffText = [stat, patch].filter((part) => part.length > 0).join('\n\n');
      } else {
        const stat = (await runGit(cwd, ['diff', '--stat', '--no-color', 'HEAD'])).trimEnd();
        const patch = (await runGit(cwd, ['diff', '--no-color', 'HEAD'])).trimEnd();
        diffText = [stat, patch].filter((part) => part.length > 0).join('\n\n');
      }

      const sections: string[] = [`Branch: ${label}`];
      if (statusShort.length > 0) {
        sections.push(`Working tree status:\n${statusShort}`);
      }
      if (diffText.length > 0) {
        sections.push(diffText);
      } else {
        sections.push('(no diff)');
      }

      return {
        label,
        ref,
        summary,
        snapshot: truncateGitOutput(sections.join('\n\n')),
      };
    },
    catch: (error) =>
      new SessionError({
        reason: 'ContextUnavailable',
        detail: `Could not read Git branch diff: ${error instanceof Error ? error.message : String(error)}`,
      }),
  });

  return {
    _tag: 'gitContext',
    kind: 'branchDiff',
    label: result.label,
    ref: result.ref,
    summary: result.summary,
    snapshot: result.snapshot,
  };
});

/** Reads the current Git branch name for a working directory (returns `undefined` on non-git / detached). */
export const readGitBranch = (cwd: string): Promise<string | undefined> =>
  runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
    .then((out) => {
      const name = out.trim();
      return name === '' || name === 'HEAD' ? undefined : name;
    })
    .catch(() => undefined);
