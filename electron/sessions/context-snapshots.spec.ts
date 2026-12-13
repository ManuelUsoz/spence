import { describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { ProjectId, Timestamp } from '../../src/shared/projects/projects.rpc';
import {
  MessageId,
  SessionId,
  StepId,
  TurnId,
  type TranscriptEvent,
} from '../../src/shared/sessions/sessions.rpc';
import { TerminalId, type TerminalInfo } from '../../src/shared/terminals/terminals.rpc';
import {
  buildSessionContextPart,
  buildTerminalContextPart,
  formatSessionContextSnapshot,
  isSafeGitRef,
  isValidCommitSha,
  resolveGitCommitContext,
  stripAnsi,
} from './context-snapshots';

const ts = Timestamp.make(1_700_000_000_000);

describe('context-snapshots', () => {
  it('validates commit SHAs and Git refs strictly', () => {
    expect(isValidCommitSha('abc1234')).toBe(true);
    expect(isValidCommitSha('0123456789abcdef0123456789abcdef01234567')).toBe(true);
    expect(isValidCommitSha('--exec=rm')).toBe(false);
    expect(isValidCommitSha('abc')).toBe(false);

    expect(isSafeGitRef('main')).toBe(true);
    expect(isSafeGitRef('origin/feat/foo-1')).toBe(true);
    expect(isSafeGitRef('-n')).toBe(false);
    expect(isSafeGitRef('main..HEAD')).toBe(false);
  });

  it('strips ANSI CSI and OSC escape codes', () => {
    const raw = '\u001B[31mError:\u001B[0m test failed\r\n\u001B]0;title\u0007ok';
    expect(stripAnsi(raw)).toBe('Error: test failed\nok');
  });

  it('builds a cross-project SessionContextPart with touched files and recent turns', () => {
    const events: TranscriptEvent[] = [
      {
        seq: 1,
        at: ts,
        item: {
          _tag: 'Message',
          id: MessageId.make('m-1'),
          turnId: TurnId.make('t-1'),
          role: 'user',
          parts: [{ _tag: 'text', text: 'Update the auth API contract' }],
        },
      },
      {
        seq: 2,
        at: ts,
        item: {
          _tag: 'Step',
          id: StepId.make('st-1'),
          turnId: TurnId.make('t-1'),
          kind: 'edit',
          title: 'Edit auth.ts',
          status: 'done',
          files: ['src/auth.ts'],
          output: '',
          diffs: [{ path: 'src/auth.ts', before: 'a', after: 'b' }],
        },
      },
      {
        seq: 3,
        at: ts,
        item: {
          _tag: 'Message',
          id: MessageId.make('m-2'),
          turnId: TurnId.make('t-1'),
          role: 'agent',
          parts: [{ _tag: 'text', text: 'Updated /api/auth to return refreshToken.' }],
        },
      },
    ];

    const part = buildSessionContextPart({
      sessionId: SessionId.make('s-backend'),
      projectId: ProjectId.make('p-backend'),
      projectName: 'backend-api',
      projectPath: '/repos/backend-api',
      title: 'Auth contract update',
      cwd: '/repos/backend-api',
      branch: 'feat/auth-v2',
      status: 'idle',
      crossProject: true,
      events,
    });

    expect(part._tag).toBe('sessionContext');
    expect(part.crossProject).toBe(true);
    expect(part.branch).toBe('feat/auth-v2');
    expect(part.snapshot).toContain('Session: Auth contract update');
    expect(part.snapshot).toContain('Project: backend-api (/repos/backend-api) [cross-project]');
    expect(part.snapshot).toContain('Branch: feat/auth-v2');
    expect(part.snapshot).toContain('- src/auth.ts');
    expect(part.snapshot).toContain('User: Update the auth API contract');
    expect(part.snapshot).toContain('Assistant: Updated /api/auth to return refreshToken.');
  });

  it('trims older messages when Session snapshot exceeds char budget', () => {
    const events: TranscriptEvent[] = Array.from({ length: 10 }, (_, idx) => ({
      seq: idx + 1,
      at: ts,
      item: {
        _tag: 'Message',
        id: MessageId.make(`m-${idx}`),
        turnId: TurnId.make(`t-${idx}`),
        role: idx % 2 === 0 ? 'user' : 'agent',
        parts: [{ _tag: 'text', text: `Message ${idx}: ${'x'.repeat(120)}` }],
      },
    }));

    const snapshot = formatSessionContextSnapshot(
      {
        sessionId: SessionId.make('s-1'),
        projectId: ProjectId.make('p-1'),
        projectName: 'web',
        projectPath: '/repos/web',
        title: 'Long thread',
        cwd: '/repos/web',
        status: 'idle',
        crossProject: false,
        events,
      },
      600,
    );

    expect(snapshot).toContain('earlier messages omitted');
    expect(snapshot).toContain('Message 9:');
  });

  it('builds a tail-bounded TerminalContextPart with ANSI stripped', () => {
    const info: TerminalInfo = {
      id: TerminalId.make('term-1'),
      projectId: ProjectId.make('p-1'),
      title: 'pwsh',
      cwd: '/repos/web',
      running: true,
      exitCode: null,
    };
    const scrollback = `${'old line\n'.repeat(50)}\u001B[31mFINAL_ERROR\u001B[0m`;
    const part = buildTerminalContextPart(info, scrollback, 300);

    expect(part._tag).toBe('terminalContext');
    expect(part.snapshot).toContain('Terminal: pwsh');
    expect(part.snapshot).toContain('[earlier output omitted]');
    expect(part.snapshot).toContain('FINAL_ERROR');
    expect(part.snapshot).not.toContain('\u001B[');
  });

  it('rejects invalid commit SHAs with ContextUnavailable', async () => {
    const exit = await Effect.runPromiseExit(
      resolveGitCommitContext(process.cwd(), '--bad-flag', '--bad', 'bad'),
    );
    expect(exit._tag).toBe('Failure');
  });
});
