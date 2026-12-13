import type {
  PullRequestNumber,
  PullRequestSummary,
} from '../../../shared/pull-requests/pull-requests.rpc';
import {
  composerContextAttachmentKey,
  MAX_COMPOSER_PULL_REQUESTS,
  type ComposerContextAttachment,
  type GitContextPart,
  type SessionContextPart,
  type TerminalContextPart,
} from '../../../shared/sessions/sessions.rpc';
import type {
  GitMentionCandidate,
  SessionMentionCandidate,
  TerminalMentionCandidate,
} from '../../core/context-mentions-cache';
import { rankAndFilterPrs } from './composer-pr-picker';

export type { GitMentionCandidate, SessionMentionCandidate, TerminalMentionCandidate };

export type AtPickerCategory = 'all' | 'session' | 'pullRequest' | 'git' | 'terminal';

export type UnifiedAtItem =
  | { readonly kind: 'session'; readonly key: string; readonly session: SessionMentionCandidate }
  | { readonly kind: 'pullRequest'; readonly key: string; readonly pr: PullRequestSummary }
  | { readonly kind: 'git'; readonly key: string; readonly git: GitMentionCandidate }
  | {
      readonly kind: 'terminal';
      readonly key: string;
      readonly terminal: TerminalMentionCandidate;
    };

const parseCategoryPrefix = (
  rawQuery: string,
  activeCategory: AtPickerCategory,
): { readonly category: AtPickerCategory; readonly query: string } => {
  const trimmed = rawQuery.trim();
  const lower = trimmed.toLowerCase();
  const prefixes: ReadonlyArray<readonly [string, AtPickerCategory]> = [
    ['session:', 'session'],
    ['s:', 'session'],
    ['pr:', 'pullRequest'],
    ['git:', 'git'],
    ['commit:', 'git'],
    ['diff:', 'git'],
    ['term:', 'terminal'],
    ['terminal:', 'terminal'],
  ];
  for (const [prefix, cat] of prefixes) {
    if (lower.startsWith(prefix)) {
      return { category: cat, query: trimmed.slice(prefix.length).trim() };
    }
  }
  return { category: activeCategory, query: trimmed };
};

/**
 * Ranks and filters all unified `@` context mention items:
 * - Sessions: same-Project first, then cross-Project (each sorted by `updatedAt` desc)
 * - Pull requests: linked PR first, then open PRs
 * - Git: branch diff first, then recent commits
 * - Terminals: running first, then exited
 */
export const rankAndFilterAtItems = (input: {
  readonly query: string;
  readonly category: AtPickerCategory;
  readonly sessions: ReadonlyArray<SessionMentionCandidate>;
  readonly pullRequests: ReadonlyArray<PullRequestSummary>;
  readonly linkedPrNumber: PullRequestNumber | null;
  readonly git: ReadonlyArray<GitMentionCandidate>;
  readonly terminals: ReadonlyArray<TerminalMentionCandidate>;
}): ReadonlyArray<UnifiedAtItem> => {
  const { category, query } = parseCategoryPrefix(input.query, input.category);
  const q = query.toLowerCase();
  const perCategoryCap = category === 'all' && q.length === 0 ? 12 : 50;
  const items: UnifiedAtItem[] = [];

  if (category === 'all' || category === 'pullRequest') {
    const prs = rankAndFilterPrs({
      summaries: input.pullRequests,
      linkedPrNumber: input.linkedPrNumber,
      query,
    }).slice(0, perCategoryCap);
    for (const pr of prs) {
      items.push({
        kind: 'pullRequest',
        key: `pr:${pr.ref.repo.host}:${pr.ref.repo.canonicalPath}#${pr.ref.number}`,
        pr,
      });
    }
  }

  if (category === 'all' || category === 'session') {
    const matched = input.sessions.filter((s) => {
      if (q.length === 0) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.projectName.toLowerCase().includes(q) ||
        (s.crossProject && 'cross'.includes(q))
      );
    });
    const sorted = [...matched]
      .sort((a, b) => {
        const aCross = a.crossProject ? 1 : 0;
        const bCross = b.crossProject ? 1 : 0;
        if (aCross !== bCross) return aCross - bCross;
        return b.updatedAt - a.updatedAt;
      })
      .slice(0, perCategoryCap);
    for (const session of sorted) {
      items.push({
        kind: 'session',
        key: `session:${session.projectId}:${session.sessionId}`,
        session,
      });
    }
  }

  if (category === 'all' || category === 'git') {
    const matched = input.git.filter((g) => {
      if (q.length === 0) return true;
      if (g.kind === 'branchDiff') {
        return (
          'branch diff'.includes(q) ||
          g.branch.toLowerCase().includes(q) ||
          (g.baseRef?.toLowerCase().includes(q) ?? false)
        );
      }
      return (
        g.shortSha.toLowerCase().includes(q) ||
        g.subject.toLowerCase().includes(q) ||
        g.authorName.toLowerCase().includes(q) ||
        'commit'.includes(q)
      );
    });
    const sorted = [...matched]
      .sort((a, b) => {
        const aRank = a.kind === 'branchDiff' ? 0 : 1;
        const bRank = b.kind === 'branchDiff' ? 0 : 1;
        return aRank - bRank;
      })
      .slice(0, perCategoryCap);
    for (const git of sorted) {
      items.push({
        kind: 'git',
        key:
          git.kind === 'branchDiff'
            ? `gitBranchDiff:${git.branch}:${git.baseRef ?? ''}`
            : `gitCommit:${git.sha}`,
        git,
      });
    }
  }

  if (category === 'all' || category === 'terminal') {
    const matched = input.terminals.filter((t) => {
      if (q.length === 0) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.cwd.toLowerCase().includes(q) ||
        'terminal'.includes(q)
      );
    });
    const sorted = [...matched]
      .sort((a, b) => {
        const aRun = a.running ? 0 : 1;
        const bRun = b.running ? 0 : 1;
        return aRun - bRun;
      })
      .slice(0, perCategoryCap);
    for (const terminal of sorted) {
      items.push({
        kind: 'terminal',
        key: `terminal:${terminal.terminalId}`,
        terminal,
      });
    }
  }

  return items;
};

/** Returns live candidate counts per category for the `@` picker header badges. */
export const countAtItemsByCategory = (input: {
  readonly sessions: ReadonlyArray<SessionMentionCandidate>;
  readonly pullRequests: ReadonlyArray<PullRequestSummary>;
  readonly git: ReadonlyArray<GitMentionCandidate>;
  readonly terminals: ReadonlyArray<TerminalMentionCandidate>;
}): Readonly<Record<AtPickerCategory, number>> => {
  const session = input.sessions.length;
  const pullRequest = input.pullRequests.length;
  const git = input.git.length;
  const terminal = input.terminals.length;
  return {
    all: session + pullRequest + git + terminal,
    session,
    pullRequest,
    git,
    terminal,
  };
};

/** Appends a `ComposerContextAttachment` if not already present and within the shared reference cap. */
export const addContextAttachment = (
  list: ReadonlyArray<ComposerContextAttachment>,
  attachment: ComposerContextAttachment,
  otherReferenceCount: number,
): {
  readonly list: ReadonlyArray<ComposerContextAttachment>;
  readonly added: boolean;
  readonly reason?: 'duplicate' | 'limit';
} => {
  const key = composerContextAttachmentKey(attachment);
  if (list.some((item) => composerContextAttachmentKey(item) === key)) {
    return { list, added: false, reason: 'duplicate' };
  }
  if (list.length + otherReferenceCount >= MAX_COMPOSER_PULL_REQUESTS) {
    return { list, added: false, reason: 'limit' };
  }
  return { list: [...list, attachment], added: true };
};

export const removeContextAttachment = (
  list: ReadonlyArray<ComposerContextAttachment>,
  key: string,
): ReadonlyArray<ComposerContextAttachment> =>
  list.filter((item) => composerContextAttachmentKey(item) !== key);

export const contextAttachmentLabel = (att: ComposerContextAttachment): string => {
  switch (att._tag) {
    case 'session':
      return att.crossProject ? `${att.projectName} · ${att.title}` : att.title;
    case 'gitCommit':
      return `${att.shortSha} · ${att.subject}`;
    case 'gitBranchDiff':
      return att.baseRef !== undefined && att.baseRef !== ''
        ? `Diff · ${att.branch} vs ${att.baseRef}`
        : `Diff · ${att.branch}`;
    case 'terminal':
      return `Terminal · ${att.title}`;
  }
};

export const contextAttachmentTooltip = (att: ComposerContextAttachment): string => {
  switch (att._tag) {
    case 'session':
      return att.crossProject
        ? `Cross-project Session in ${att.projectName}: ${att.title}`
        : `Session: ${att.title}`;
    case 'gitCommit':
      return `Commit ${att.shortSha}: ${att.subject}`;
    case 'gitBranchDiff':
      return att.baseRef !== undefined && att.baseRef !== ''
        ? `Branch diff: ${att.branch} vs ${att.baseRef}`
        : `Branch diff: ${att.branch}`;
    case 'terminal':
      return `Terminal buffer: ${att.title}`;
  }
};

export const sessionContextPartLabel = (part: SessionContextPart): string =>
  part.crossProject ? `${part.projectName} · ${part.title}` : part.title;

export const sessionContextPartTooltip = (part: SessionContextPart): string => {
  const branch = part.branch !== undefined && part.branch !== '' ? ` · ${part.branch}` : '';
  return `${part.projectName}${branch} (${part.cwd})`;
};

export const gitContextPartLabel = (part: GitContextPart): string =>
  part.kind === 'commit' ? `${part.label} · ${part.summary}` : `Diff · ${part.label}`;

export const terminalContextPartLabel = (part: TerminalContextPart): string =>
  `Terminal · ${part.title}`;
