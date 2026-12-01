import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Effect, Stream } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import {
  GitHostError,
  PullRequestNumber,
  PullRequestsRpcs,
  type ProjectPullRequestsState,
  type PullRequestState,
  type PullRequestSummary,
} from '../../../shared/pull-requests/pull-requests.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { PullRequestsState } from '../../core/pull-requests-state';
import { PrLinkChip } from './pr-link-chip';

const PROJECT_ID = ProjectId.make('proj-1');

const makeSummary = (
  number: number,
  title: string,
  state: PullRequestState = 'open',
): PullRequestSummary => ({
  ref: {
    repo: { host: 'github', canonicalPath: 'acme/spence' },
    number: PullRequestNumber.make(number),
  },
  title,
  state,
  author: { login: 'octocat', displayName: 'Octocat', avatarUrl: null },
  headRef: 'feat/chips',
  headSha: 'abc1234',
  headRepo: { host: 'github', canonicalPath: 'acme/spence' },
  baseRef: 'main',
  updatedAt: Timestamp.make(1_700_000_000_000),
  url: `https://github.com/acme/spence/pull/${number}`,
  checkRollup: 'passing',
  reviewDecision: 'approved',
  commentCount: 0,
  unresolvedThreadCount: 0,
  viewerRoles: ['author'],
  isCrossRepo: false,
});

const availableState = (
  summaries: ReadonlyArray<PullRequestSummary>,
  accountStatus: 'connected' | 'disconnected' | 'needs-reconnect' = 'connected',
): ProjectPullRequestsState => ({
  _tag: 'Available',
  projectId: PROJECT_ID,
  repo: { host: 'github', canonicalPath: 'acme/spence' },
  targetRemoteName: 'origin',
  headRemoteName: 'origin',
  capabilities: {
    supportsDraft: true,
    supportsThreadResolution: true,
    supportsAutoMerge: true,
    supportsPendingReviews: true,
    supportsMilestones: true,
    supportedMergeMethods: ['merge', 'squash', 'rebase'],
  },
  accountStatus,
  syncStatus: { status: 'idle' },
  lastSyncedAt: Timestamp.make(1_700_000_000_000),
  summaries,
  worktreeLinks: {},
});

@Component({
  selector: 'app-pr-link-chip-host',
  imports: [PrLinkChip],
  template: `<app-pr-link-chip
    [url]="url()"
    [label]="label()"
    [projectId]="projectId()"
    [settled]="settled()"
    (openExternal)="externalOpened.push($event)"
  />`,
})
class Host {
  readonly url = signal('https://github.com/acme/spence/pull/42');
  readonly label = signal('');
  readonly projectId = signal<ProjectId | null>(PROJECT_ID);
  readonly settled = signal(true);
  readonly externalOpened: Array<string> = [];
}

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

const mount = (options: {
  readonly url?: string;
  readonly label?: string;
  readonly settled?: boolean;
  readonly prState?: ProjectPullRequestsState;
  readonly lookup?: (req: {
    readonly projectId: ProjectId;
    readonly number: PullRequestNumber;
    readonly pin?: boolean;
  }) => Effect.Effect<PullRequestSummary, GitHostError>;
}) => {
  const state = options.prState ?? availableState([makeSummary(42, 'Add PR chips', 'merged')]);
  const layer = makeDesktopTestLayer(
    PullRequestsRpcs.toLayer({
      'PullRequests.changes': () => Stream.succeed(state),
      'PullRequests.getProjectState': () => Effect.succeed(state),
      'PullRequests.setActiveView': () => Effect.void,
      ...(options.lookup !== undefined ? { 'PullRequests.lookupByNumber': options.lookup } : {}),
    } as never),
  );
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
  });
  const fixture: ComponentFixture<Host> = TestBed.createComponent(Host);
  const host = fixture.componentInstance;
  if (options.url !== undefined) host.url.set(options.url);
  if (options.label !== undefined) host.label.set(options.label);
  if (options.settled !== undefined) host.settled.set(options.settled);
  fixture.detectChanges();
  return {
    fixture,
    host,
    prState: TestBed.inject(PullRequestsState),
  };
};

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});

describe('PrLinkChip', () => {
  it('renders cached title and state for active project PR and includes custom label in tooltip', async () => {
    const { fixture } = mount({
      url: 'https://github.com/acme/spence/pull/42',
      label: 'the auth refactor',
    });
    await flushMicrotasks();
    fixture.detectChanges();

    const chip = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>(
      '[data-testid="pr-link-chip"]',
    );
    expect(chip).not.toBeNull();
    expect(chip?.getAttribute('data-pr-state')).toBe('merged');
    expect(chip?.textContent).toContain('#42');
    expect(chip?.textContent).toContain('Add PR chips');
    expect(chip?.title).toContain('#42 · Add PR chips');
    expect(chip?.title).toContain('the auth refactor');
  });

  it('opens in-app PR module on normal click and external browser on Ctrl/Cmd+click or middle-click', async () => {
    const { fixture, host, prState } = mount({});
    await flushMicrotasks();
    fixture.detectChanges();

    const chip = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="pr-link-chip"]',
    ) as HTMLAnchorElement;

    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(prState.prPageOpen()).toBe(true);
    expect(prState.selectedPrNumber()).toBe(42);
    expect(host.externalOpened).toEqual([]);

    prState.closePrPage(PROJECT_ID);

    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    expect(prState.prPageOpen()).toBe(false);
    expect(host.externalOpened).toEqual(['https://github.com/acme/spence/pull/42']);

    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }));
    expect(host.externalOpened).toHaveLength(2);

    chip.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(host.externalOpened).toHaveLength(3);

    // Right-click should be ignored
    chip.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 }));
    expect(host.externalOpened).toHaveLength(3);
  });

  it('renders external repo PR as owner/repo #n without calling lookupByNumber and opens externally', async () => {
    const lookup = vi.fn(() => Effect.succeed(makeSummary(99, 'Unused')));
    const { fixture, host, prState } = mount({
      url: 'https://github.com/OtherOrg/OtherRepo/pull/99/files',
      lookup,
    });
    await flushMicrotasks();
    fixture.detectChanges();

    const chip = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="pr-link-chip"]',
    ) as HTMLAnchorElement;
    expect(chip.getAttribute('data-pr-external')).toBe('true');
    expect(chip.textContent).toContain('OtherOrg/OtherRepo #99');
    expect(chip.querySelector('[data-testid="pr-link-chip-external-icon"]')).not.toBeNull();
    expect(lookup).not.toHaveBeenCalled();

    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(prState.prPageOpen()).toBe(false);
    expect(host.externalOpened).toEqual(['https://github.com/OtherOrg/OtherRepo/pull/99/files']);
  });

  it('fetches uncached active-project PR with pin: false only once settled', async () => {
    const lookup = vi.fn(() => Effect.succeed(makeSummary(77, 'On-demand title', 'draft')));
    const { fixture, host } = mount({
      url: 'https://github.com/acme/spence/pull/77',
      settled: false,
      prState: availableState([]),
      lookup,
    });
    await flushMicrotasks();
    fixture.detectChanges();

    expect(lookup).not.toHaveBeenCalled();

    host.settled.set(true);
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(
      {
        projectId: PROJECT_ID,
        number: 77,
        pin: false,
      },
      expect.anything(),
    );
    const chip = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="pr-link-chip"]',
    ) as HTMLAnchorElement;
    expect(chip.getAttribute('data-pr-state')).toBe('draft');
    expect(chip.textContent).toContain('On-demand title');
  });

  it('falls back silently to #number when on-demand lookup fails', async () => {
    const lookup = vi.fn(() =>
      Effect.fail(new GitHostError({ reason: 'NotFound', detail: 'Not found' })),
    );
    const { fixture } = mount({
      url: 'https://github.com/acme/spence/pull/404',
      prState: availableState([]),
      lookup,
    });
    await flushMicrotasks();
    fixture.detectChanges();

    const chip = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="pr-link-chip"]',
    ) as HTMLAnchorElement;
    expect(chip.textContent).toContain('#404');
    expect(chip.querySelector('[data-testid="pr-link-chip-title"]')).toBeNull();
  });
});
