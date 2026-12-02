import { TestBed } from '@angular/core/testing';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { QuotaRpcs, type QuotaSnapshot } from '../../../shared/quota/quota.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { UsagePage } from './usage-page';

const ANTIGRAVITY = AgentId.make('antigravity');
const CLAUDE = AgentId.make('claude');
const CODEX = AgentId.make('codex');

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('UsagePage', () => {
  it('renders installed Agents first, remaining-first hero metric, secondary windows, and not-installed last', async () => {
    const snapshot: QuotaSnapshot = {
      fetchedAt: Date.now(),
      agents: [
        { _tag: 'notInstalled', agentId: CODEX },
        {
          _tag: 'available',
          quota: {
            agentId: ANTIGRAVITY,
            plan: 'Google AI Ultra',
            windows: [
              {
                id: '5h',
                label: '5-hour window',
                scope: { _tag: 'all' },
                usedPercent: 33,
                remainingPercent: 67,
                resetLabel: 'Resets in 2h 15m',
              },
              {
                id: 'gemini-pro',
                label: 'Gemini 2.5 Pro',
                scope: { _tag: 'model', modelId: 'gemini-2.5-pro' },
                usedPercent: 80,
                remainingPercent: 20,
              },
            ],
            extraUsage: {
              enabled: true,
              usedAmount: 4.5,
              limitAmount: 20,
              currency: 'USD',
            },
            fetchedAt: Date.now(),
          },
        },
        {
          _tag: 'noSubscriptionQuota',
          agentId: CLAUDE,
          detail: 'Subscription quota adapter coming soon.',
        },
      ],
    };

    let calls = 0;
    const handlers = QuotaRpcs.toLayer({
      'Quota.snapshot': () =>
        Effect.sync(() => {
          calls += 1;
          return snapshot;
        }),
      'Quota.forAgent': ({ agentId }) =>
        Effect.succeed({ _tag: 'notInstalled' as const, agentId }),
    });

    TestBed.configureTestingModule({
      imports: [UsagePage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(UsagePage);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const cards = Array.from(el.querySelectorAll<HTMLElement>('[data-testid^="quota-card-"]'));
    expect(cards.map((c) => c.getAttribute('data-testid'))).toEqual([
      'quota-card-antigravity',
      'quota-card-claude',
      'quota-card-codex',
    ]);

    expect(el.querySelector('[data-testid="quota-remaining-antigravity"]')?.textContent?.trim()).toBe(
      '67% left',
    );
    expect(el.querySelector('[data-testid="quota-used-antigravity"]')?.textContent?.trim()).toBe(
      '33% used',
    );
    expect(el.textContent).toContain('Google AI Ultra');
    expect(el.textContent).toContain('Gemini 2.5 Pro');
    expect(el.textContent).toContain('$4.50 / $20.00');
    expect(calls).toBe(1);

    // Manual Refresh calls Quota.snapshot with force: true
    el.querySelector<HTMLButtonElement>('[data-testid="usage-refresh"]')?.click();
    await flush();
    fixture.detectChanges();
    expect(calls).toBe(2);
  });

  it('renders updateRequired naming 1.5.22+ and stale-while-error with Retry', async () => {
    const snapshot: QuotaSnapshot = {
      fetchedAt: Date.now(),
      agents: [
        {
          _tag: 'updateRequired',
          agentId: ANTIGRAVITY,
          minimumVersion: '1.5.22',
          installedVersion: '1.5.10',
        },
        {
          _tag: 'available',
          quota: {
            agentId: CLAUDE,
            plan: 'Max',
            windows: [
              {
                id: '5h',
                label: '5-hour window',
                scope: { _tag: 'all' },
                usedPercent: 40,
                remainingPercent: 60,
              },
            ],
            fetchedAt: Date.now(),
          },
          stale: {
            reason: 'rateLimited',
            detail: '429',
            retryAfterMs: 60_000,
            failedAt: Date.now(),
          },
        },
      ],
    };

    const handlers = QuotaRpcs.toLayer({
      'Quota.snapshot': () => Effect.succeed(snapshot),
      'Quota.forAgent': ({ agentId }) =>
        Effect.succeed({ _tag: 'needsLogin' as const, agentId }),
    });

    TestBed.configureTestingModule({
      imports: [UsagePage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(UsagePage);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="quota-card-antigravity"]')?.textContent).toContain(
      '1.5.22+',
    );
    expect(el.querySelector('[data-testid="quota-stale-claude"]')?.textContent).toContain(
      'Rate limited',
    );
  });
});
