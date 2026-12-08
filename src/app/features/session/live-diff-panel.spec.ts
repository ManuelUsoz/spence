import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { StepId, TurnId, type Step } from '../../../shared/sessions/sessions.rpc';
import { LiveDiffPanel } from './live-diff-panel';
import type { TurnWork } from './thread';

const makeEditStep = (id: string, path: string, before: string, after: string): Step => ({
  _tag: 'Step',
  id: StepId.make(id),
  turnId: TurnId.make('turn-1'),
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
      [work]="work()"
      [running]="running()"
      [steeringSupported]="steeringSupported()"
      (closed)="closedCount = closedCount + 1"
      (steer)="steerCount = steerCount + 1"
    />
  `,
})
class Host {
  readonly work = signal<TurnWork>(
    makeWork([makeEditStep('s1', 'src/a.ts', 'const a = 1;\n', 'const a = 2;\n')]),
  );
  readonly running = signal(true);
  readonly steeringSupported = signal(true);
  closedCount = 0;
  steerCount = 0;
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
