import { describe, expect, it } from 'vitest';
import { ProjectId } from '../../../shared/projects/projects.rpc';
import { SessionId } from '../../../shared/sessions/sessions.rpc';
import {
  addContextAttachment,
  contextAttachmentLabel,
  rankAndFilterAtItems,
  removeContextAttachment,
  type GitMentionCandidate,
  type SessionMentionCandidate,
  type TerminalMentionCandidate,
} from './composer-context-picker';

const sameProjectSession: SessionMentionCandidate = {
  sessionId: SessionId.make('s-same'),
  projectId: ProjectId.make('p-1'),
  projectName: 'frontend',
  title: 'Fix login form',
  status: 'idle',
  updatedAt: 100,
  crossProject: false,
};

const crossProjectSession: SessionMentionCandidate = {
  sessionId: SessionId.make('s-other'),
  projectId: ProjectId.make('p-2'),
  projectName: 'backend-api',
  title: 'Auth token refresh',
  status: 'working',
  updatedAt: 200,
  crossProject: true,
};

const gitCandidates: ReadonlyArray<GitMentionCandidate> = [
  {
    kind: 'commit',
    sha: 'abc1234567890',
    shortSha: 'abc1234',
    subject: 'Add rate limiter',
    authorName: 'Ada',
  },
  {
    kind: 'branchDiff',
    branch: 'feat/auth',
    baseRef: 'main',
  },
];

const terminalCandidates: ReadonlyArray<TerminalMentionCandidate> = [
  { terminalId: 't-exited', title: 'bash', cwd: '/repo', running: false },
  { terminalId: 't-running', title: 'vitest', cwd: '/repo', running: true },
];

describe('composer-context-picker', () => {
  it('ranks same-Project Sessions before cross-Project Sessions, branch diff before commits, and running terminals first', () => {
    const items = rankAndFilterAtItems({
      query: '',
      category: 'all',
      sessions: [crossProjectSession, sameProjectSession],
      pullRequests: [],
      linkedPrNumber: null,
      git: gitCandidates,
      terminals: terminalCandidates,
    });

    expect(items.map((item) => item.key)).toEqual([
      'session:p-1:s-same',
      'session:p-2:s-other',
      'gitBranchDiff:feat/auth:main',
      'gitCommit:abc1234567890',
      'terminal:t-running',
      'terminal:t-exited',
    ]);
  });

  it('supports inline category prefixes like s:, git:, and term:', () => {
    const sessionOnly = rankAndFilterAtItems({
      query: 's:backend',
      category: 'all',
      sessions: [crossProjectSession, sameProjectSession],
      pullRequests: [],
      linkedPrNumber: null,
      git: gitCandidates,
      terminals: terminalCandidates,
    });
    expect(sessionOnly).toHaveLength(1);
    expect(sessionOnly[0]?.kind).toBe('session');

    const termOnly = rankAndFilterAtItems({
      query: 'term:vitest',
      category: 'all',
      sessions: [crossProjectSession, sameProjectSession],
      pullRequests: [],
      linkedPrNumber: null,
      git: gitCandidates,
      terminals: terminalCandidates,
    });
    expect(termOnly).toHaveLength(1);
    expect(termOnly[0]?.kind).toBe('terminal');
  });

  it('dedupes and enforces the shared 5-reference cap', () => {
    const att = {
      _tag: 'session' as const,
      sessionId: SessionId.make('s-other'),
      projectId: ProjectId.make('p-2'),
      projectName: 'backend-api',
      title: 'Auth token refresh',
      crossProject: true,
    };
    const first = addContextAttachment([], att, 0);
    expect(first.added).toBe(true);
    expect(contextAttachmentLabel(att)).toBe('backend-api · Auth token refresh');

    const dup = addContextAttachment(first.list, att, 0);
    expect(dup.added).toBe(false);
    expect(dup.reason).toBe('duplicate');

    const capped = addContextAttachment(
      first.list,
      { _tag: 'terminal', terminalId: 't-1', title: 'pwsh' },
      4,
    );
    expect(capped.added).toBe(false);
    expect(capped.reason).toBe('limit');

    const removed = removeContextAttachment(first.list, 'session:p-2:s-other');
    expect(removed).toHaveLength(0);
  });
});
