import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import {
  StepId,
  TurnId,
  type ComposerDiffComment,
  type Step,
} from '../../../shared/sessions/sessions.rpc';
import { LiveDiffPanel, type DiffCommentAddedEvent } from './live-diff-panel';
import type { SessionDiffTurn, TurnWork } from './thread';

const makeEditStep = (
  id: string,
  path: string,
  before: string,
  after: string,
  turnId = TurnId.make('turn-1'),
): Step => ({
  _tag: 'Step',
  id: StepId.make(id),
  turnId,
  title: `Edit ${path}`,
  kind: 'edit',
  status: 'done',
  files: [path],
  diffs: [{ path, before, after }],
  output: '',
});

const makeWork = (steps: ReadonlyArray<Step>): TurnWork => ({
  startedAt: 1_000,
  endedAt: null,
  lastActivityAt: 2_000,
  steps,
  thought: '',
  thoughtMs: 0,
  thinkingSince: null,
  activity: 'step',
  plan: null,
});

@Component({
  imports: [LiveDiffPanel],
  template: `
    <app-live-diff-panel
      [turns]="turns()"
      [work]="work()"
      [running]="running()"
      [steeringSupported]="steeringSupported()"
      [comments]="comments()"
      [canSendComments]="canSendComments()"
      (closed)="closedCount = closedCount + 1"
      (steer)="steerCount = steerCount + 1"
      (addComment)="addedComments.push($event)"
      (sendComments)="sendCount = sendCount + 1"
    />
  `,
})
class Host {
  readonly turns = signal<ReadonlyArray<SessionDiffTurn>>([]);
  readonly work = signal<TurnWork | null>(
    makeWork([makeEditStep('s1', 'src/a.ts', 'const a = 1;\n', 'const a = 2;\n')]),
  );
  readonly running = signal(true);
  readonly steeringSupported = signal(true);
  readonly comments = signal<ReadonlyArray<ComposerDiffComment>>([]);
  readonly canSendComments = signal(true);
  readonly addedComments: Array<DiffCommentAddedEvent> = [];
  closedCount = 0;
  steerCount = 0;
  sendCount = 0;
}

describe('LiveDiffPanel', () => {
  it('auto-follows the latest edited file and pauses auto-follow on manual selection', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();

    const tabs = (): ReadonlyArray<HTMLButtonElement> =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          '[data-testid="live-diff-file-tab"]',
        ),
      );

    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');

    // A second file edit lands mid-Turn; auto-follow switches to b.ts.
    fixture.componentInstance.work.set(
      makeWork([
        makeEditStep('s1', 'src/a.ts', 'const a = 1;\n', 'const a = 2;\n'),
        makeEditStep('s2', 'src/b.ts', 'const b = 1;\n', 'const b = 3;\n'),
      ]),
    );
    fixture.detectChanges();

    expect(tabs()).toHaveLength(2);
    expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true');

    // User clicks a.ts manually; auto-follow pauses.
    tabs()[0]?.click();
    fixture.detectChanges();
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');

    // A third edit lands on c.ts; selection stays on a.ts while paused.
    fixture.componentInstance.work.set(
      makeWork([
        makeEditStep('s1', 'src/a.ts', 'const a = 1;\n', 'const a = 2;\n'),
        makeEditStep('s2', 'src/b.ts', 'const b = 1;\n', 'const b = 3;\n'),
        makeEditStep('s3', 'src/c.ts', '', 'export const c = true;\n'),
      ]),
    );
    fixture.detectChanges();
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');

    // Clicking "Follow latest" jumps back to c.ts.
    const followBtn = fixture.nativeElement.querySelector(
      '[data-testid="live-diff-follow-toggle"]',
    ) as HTMLButtonElement;
    followBtn.click();
    fixture.detectChanges();
    expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
  });

  it('switches between per-Turn stepping and cumulative Session total diff', () => {
    const t1 = TurnId.make('t1');
    const t2 = TurnId.make('t2');
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.work.set(null);
    fixture.componentInstance.running.set(false);
    fixture.componentInstance.turns.set([
      {
        turnId: t1,
        turnNumber: 1,
        running: false,
        work: makeWork([makeEditStep('s1', 'src/a.ts', 'v1\n', 'v2\n', t1)]),
      },
      {
        turnId: t2,
        turnNumber: 2,
        running: false,
        work: makeWork([
          makeEditStep('s2', 'src/a.ts', 'v2\n', 'v3\n', t2),
          makeEditStep('s3', 'src/b.ts', '', 'new file\n', t2),
        ]),
      },
    ]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="live-diff-turn-stepper"]')?.textContent).toContain(
      'Turn 2',
    );
    expect(el.querySelectorAll('[data-testid="live-diff-file-tab"]')).toHaveLength(2);

    // Step back to Turn 1: only a.ts
    el.querySelector<HTMLButtonElement>('[data-testid="live-diff-prev-turn"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="live-diff-turn-stepper"]')?.textContent).toContain(
      'Turn 1',
    );
    expect(el.querySelectorAll('[data-testid="live-diff-file-tab"]')).toHaveLength(1);

    // Switch to Session total: both a.ts (v1 -> v3) and b.ts
    el.querySelector<HTMLButtonElement>('[data-testid="live-diff-scope-session"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="live-diff-turn-stepper"]')).toBeNull();
    expect(el.querySelectorAll('[data-testid="live-diff-file-tab"]')).toHaveLength(2);
  });

  it('anchors inline comments, shows file comment count badge, and emits sendComments', () => {
    const t1 = TurnId.make('t1');
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.work.set(null);
    fixture.componentInstance.turns.set([
      {
        turnId: t1,
        turnNumber: 1,
        running: false,
        work: makeWork([makeEditStep('s1', 'src/a.ts', 'const a = 1;\n', 'const a = 2;\n', t1)]),
      },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    // Trigger inline comment on added line
    const triggers = el.querySelectorAll<HTMLButtonElement>('[data-testid="diff-comment-trigger"]');
    triggers[1]?.click();
    fixture.detectChanges();

    const input = el.querySelector<HTMLTextAreaElement>('[data-testid="diff-comment-input"]');
    if (input !== null) {
      input.value = 'Use a named constant';
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-testid="diff-comment-submit"]')?.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.addedComments).toHaveLength(1);
    expect(fixture.componentInstance.addedComments[0]?.path).toBe('src/a.ts');
    expect(fixture.componentInstance.addedComments[0]?.turnId).toBe(t1);
    expect(fixture.componentInstance.addedComments[0]?.submit.body).toBe('Use a named constant');

    // Reflect saved comment back into inputs
    fixture.componentInstance.comments.set([
      {
        id: 'c-1',
        path: 'src/a.ts',
        side: 'new',
        startLine: 1,
        endLine: 1,
        snippet: 'const a = 2;',
        body: 'Use a named constant',
        turnId: t1,
      },
    ]);
    fixture.detectChanges();

    expect(
      el.querySelector('[data-testid="live-diff-file-comment-count"]')?.textContent?.trim(),
    ).toBe('1');
    const sendBtn = el.querySelector<HTMLButtonElement>('[data-testid="live-diff-send-comments"]');
    expect(sendBtn?.textContent).toContain('Send 1 comment');
    sendBtn?.click();
    expect(fixture.componentInstance.sendCount).toBe(1);
  });

  it('emits steer and closed events from header controls', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();

    const steerBtn = fixture.nativeElement.querySelector(
      '[data-testid="live-diff-steer"]',
    ) as HTMLButtonElement;
    const closeBtn = fixture.nativeElement.querySelector(
      '[data-testid="live-diff-close"]',
    ) as HTMLButtonElement;

    steerBtn.click();
    closeBtn.click();

    expect(fixture.componentInstance.steerCount).toBe(1);
    expect(fixture.componentInstance.closedCount).toBe(1);
  });
});
