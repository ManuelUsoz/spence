import { TestBed } from '@angular/core/testing';
import { Effect, Stream } from 'effect';
import { describe, expect, it } from 'vitest';
import { ProjectId } from '../../shared/projects/projects.rpc';
import { SessionId } from '../../shared/sessions/sessions.rpc';
import { TerminalId, TerminalsRpcs } from '../../shared/terminals/terminals.rpc';
import { ContextMentionsCache } from './context-mentions-cache';
import { makeDesktopTestLayer } from './desktop-layers';
import { DESKTOP_LAYER } from './effect-runtime';

const p1 = ProjectId.make('p-1');
const sCurrent = SessionId.make('s-current');

describe('ContextMentionsCache', () => {
  it('synthesizes frame-0 branchDiff when cold, deduplicates in-flight fetches, and serves cached data synchronously', async () => {
    let terminalListCalls = 0;
    const layer = makeDesktopTestLayer(
      TerminalsRpcs.toLayer({
        'Terminals.list': () =>
          Effect.sync(() => {
            terminalListCalls += 1;
            return [
              {
                id: TerminalId.make('t-1'),
                projectId: p1,
                title: 'pwsh',
                cwd: '/repos/frontend',
                running: true,
                exitCode: null,
              },
            ];
          }),
        'Terminals.create': () => Effect.die('unused'),
        'Terminals.write': () => Effect.die('unused'),
        'Terminals.resize': () => Effect.die('unused'),
        'Terminals.kill': () => Effect.die('unused'),
        'Terminals.output': () => Stream.empty,
      }),
    );

    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });
    const cache = TestBed.inject(ContextMentionsCache);

    // Frame-0 synthesis when cold
    expect(cache.peekGit(sCurrent, 'feat/ctx')).toEqual([
      { kind: 'branchDiff', branch: 'feat/ctx' },
    ]);

    // Overlapping refreshes deduplicate in-flight requests
    const done1 = new Promise<void>((resolve) =>
      cache.refresh({
        projectId: p1,
        sessionId: sCurrent,
        onSessions: () => undefined,
        onGit: () => undefined,
        onTerminals: () => undefined,
        onAllDone: resolve,
      }),
    );
    const done2 = new Promise<void>((resolve) =>
      cache.refresh({
        projectId: p1,
        sessionId: sCurrent,
        onSessions: () => undefined,
        onGit: () => undefined,
        onTerminals: () => undefined,
        onAllDone: resolve,
      }),
    );
    await Promise.all([done1, done2]);

    expect(terminalListCalls).toBe(1);
    expect(cache.peekTerminals(p1)).toHaveLength(1);
    expect(cache.peekTerminals(p1)[0]?.title).toBe('pwsh');
  });
});
