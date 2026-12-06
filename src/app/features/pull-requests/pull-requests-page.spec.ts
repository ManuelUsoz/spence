import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import type {
  MetaReviewLookupResult,
  MetaReviewRecord,
} from '../../../shared/pull-requests/meta-review';
import {
  CheckRunId,
  CommentId,
  GitHostError,
  PullRequestNumber,
  PullRequestsRpcs,
  ReviewId,
  ReviewThreadId,
  type HostCapabilities,
  type LocalBaseUpdateResult,
  type MergeMethod,
  type MergePullRequestResult,
  type PostMergeActionsState,
  type ProjectPullRequestsState,
  type PullRequestDetail,
  type PullRequestDiff,
  type PullRequestSummary,
  type RemoteRepoRef,
  type SwitchToBaseResult,
} from '../../../shared/pull-requests/pull-requests.rpc';
import { LinksRpcs } from '../../../shared/links/links.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { Keymap } from '../../core/keymap';
import { PullRequestsState } from '../../core/pull-requests-state';
import { PullRequestsPage } from './pull-requests-page';

const repo: RemoteRepoRef = { host: 'github', canonicalPath: 'org/repo' };
const projectId = ProjectId.make('proj-1');
const capabilities: HostCapabilities = {
  supportsDraft: true,
  supportsThreadResolution: true,
  supportsAutoMerge: true,
  supportsPendingReviews: true,
  supportsMilestones: true,
  supportedMergeMethods: ['merge', 'squash'],
};

const makeSummary = (
  num: number,
  overrides: Partial<PullRequestSummary> = {},
): PullRequestSummary => ({
  ref: { repo, number: PullRequestNumber.make(num) },
  title: `PR #${num}`,
  state: 'open',
  author: { login: 'alice', displayName: 'Alice', avatarUrl: null },
  headRef: `feat/pr-${num}`,
  headSha: `abcdef1234567890-${num}`,
  headRepo: repo,
  baseRef: 'main',
  updatedAt: 1_000 + num,
  url: `https://github.com/org/repo/pull/${num}`,
  checkRollup: 'passing',
  reviewDecision: 'none',
  commentCount: 1,
  unresolvedThreadCount: 1,
  viewerRoles: [],
  isCrossRepo: false,
  ...overrides,
});

const makeDetail = (summary: PullRequestSummary): PullRequestDetail => ({
  ...summary,
  body: '## Overview\n\nImplements **feature**.',
  mergeState: 'clean',
  autoMergeEnabled: false,
  labels: [{ name: 'enhancement', color: 'a2eeef', description: null }],
  reviewers: [{ login: 'bob', displayName: 'Bob', avatarUrl: null }],
  assignees: [{ login: 'alice', displayName: 'Alice', avatarUrl: null }],
  milestone: { id: 'm1', title: 'v1.0', dueOn: null },
  repoLabels: [],
  repoMilestones: [],
  collaborators: [],
  checks: [
    {
      id: CheckRunId.make('chk-1'),
      name: 'CI / test',
      status: 'completed',
      conclusion: 'success',
      url: 'https://github.com/org/repo/runs/1',
      summary: 'All **12** tests passed.',
      isRequired: true,
    },
    {
      id: CheckRunId.make('chk-2'),
      name: 'Lint / optional',
      status: 'completed',
      conclusion: 'neutral',
      url: null,
      summary: null,
      isRequired: false,
    },
  ],
  reviews: [
    {
      id: ReviewId.make('rev-1'),
      author: { login: 'bob', displayName: 'Bob', avatarUrl: null },
      state: 'approved',
      body: 'Looks good!',
      submittedAt: 2_000,
    },
  ],
  reviewThreads: [
    {
      id: ReviewThreadId.make('thr-1'),
      path: 'src/app.ts',
      line: 2,
      startLine: null,
      side: 'RIGHT',
      isResolved: false,
      isOutdated: false,
      comments: [
        {
          id: CommentId.make('tc-1'),
          author: { login: 'bob', displayName: 'Bob', avatarUrl: null },
          body: 'Consider renaming `x`.',
          createdAt: 2_100,
          updatedAt: 2_100,
          url: 'https://github.com/org/repo/pull/1#discussion_r1',
        },
      ],
    },
  ],
  comments: [
    {
      id: CommentId.make('c-1'),
      author: { login: 'carol', displayName: 'Carol', avatarUrl: null },
      body: 'General comment here.',
      createdAt: 2_200,
      updatedAt: 2_200,
      url: 'https://github.com/org/repo/pull/1#issuecomment-1',
    },
  ],
  actions: {
    canUpdate: true,
    canMerge: true,
    canReview: true,
    canApproveOrRequestChanges: true,
    canResolveThreads: true,
    allowedMergeMethods: ['merge', 'squash'],
  },
  revision: {
    headSha: summary.headSha,
    updatedAt: summary.updatedAt,
  },
});

const makeDiff = (summary: PullRequestSummary): PullRequestDiff => ({
  ref: summary.ref,
  headSha: summary.headSha,
  baseSha: 'base000',
  files: [
    {
      path: 'src/app.ts',
      status: 'modified',
      additions: 1,
      deletions: 1,
      truncated: false,
      hunks: [
        {
          header: '@@ -1,2 +1,2 @@',
          oldStart: 1,
          oldLines: 2,
          newStart: 1,
          newLines: 2,
          lines: [
            { kind: 'removed', content: 'const x = 1;', oldLine: 1, newLine: null },
            { kind: 'added', content: 'const x = 2;', oldLine: null, newLine: 2 },
          ],
        },
      ],
    },
    {
      path: 'assets/logo.png',
      status: 'added',
      additions: 0,
      deletions: 0,
      truncated: false,
      noPreviewReason: 'Binary file not shown.',
      hunks: [],
    },
  ],
});

const setupPage = (
  state: ProjectPullRequestsState | null,
  overrides: {
    readonly getDetail?: (num: PullRequestNumber) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly getDiff?: (num: PullRequestNumber) => Effect.Effect<PullRequestDiff, GitHostError>;
    readonly getMetaReview?: (input: {
      readonly number: PullRequestNumber;
      readonly headSha: string;
    }) => Effect.Effect<MetaReviewLookupResult, GitHostError>;
    readonly runMetaReview?: (input: {
      readonly number: PullRequestNumber;
      readonly headSha: string;
      readonly mode?: 'initial' | 're-review';
    }) => Effect.Effect<MetaReviewRecord, GitHostError>;
    readonly reviewFile?: (input: {
      readonly number: PullRequestNumber;
      readonly headSha: string;
      readonly path: string;
    }) => Effect.Effect<MetaReviewRecord, GitHostError>;
    readonly listViewedFiles?: (
      num: PullRequestNumber,
    ) => Effect.Effect<Record<string, { readonly patchHash: string; readonly viewedAt: number }>>;
    readonly setFileViewed?: (input: {
      readonly path: string;
      readonly patchHash: string;
      readonly viewed: boolean;
    }) => void;
    readonly lookupByNumber?: (
      num: PullRequestNumber,
    ) => Effect.Effect<PullRequestSummary, GitHostError>;
    readonly unpinNumber?: (num: PullRequestNumber) => void;
    readonly setActiveView?: (view: {
      readonly projectId: ProjectId | null;
      readonly prPageOpen: boolean;
      readonly activePrNumber: PullRequestNumber | null;
    }) => void;
    readonly openExternal?: (url: string) => void;
    readonly merge?: (input: {
      readonly number: PullRequestNumber;
      readonly expectedHeadSha: string;
      readonly method: MergeMethod;
    }) => Effect.Effect<MergePullRequestResult, GitHostError>;
    readonly setAutoMerge?: (input: {
      readonly number: PullRequestNumber;
      readonly enabled: boolean;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly updateLocalBaseBranch?: (
      baseRef: string,
    ) => Effect.Effect<LocalBaseUpdateResult, GitHostError>;
    readonly switchToBaseBranch?: (
      worktreePath: string,
      baseRef: string,
    ) => Effect.Effect<SwitchToBaseResult, GitHostError>;
    readonly getPostMergeStatus?: () => Effect.Effect<PostMergeActionsState, GitHostError>;
    readonly update?: (input: {
      readonly number: PullRequestNumber;
      readonly revision: { readonly headSha: string; readonly updatedAt: number };
      readonly patch: Record<string, unknown>;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly addComment?: (input: {
      readonly body: string;
      readonly target: unknown;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly editComment?: (input: {
      readonly commentId: CommentId;
      readonly body: string;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly deleteComment?: (input: {
      readonly commentId: CommentId;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly submitReview?: (input: {
      readonly reviewId?: ReviewId;
      readonly event: 'comment' | 'approve' | 'requestChanges';
      readonly body: string;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly deletePendingReview?: (input: {
      readonly reviewId: ReviewId;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly resolveThread?: (input: {
      readonly threadId: ReviewThreadId;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
    readonly unresolveThread?: (input: {
      readonly threadId: ReviewThreadId;
    }) => Effect.Effect<PullRequestDetail, GitHostError>;
  } = {},
) => {
  const layer = makeDesktopTestLayer(
    Layer.mergeAll(
      PullRequestsRpcs.toLayer({
        'HostAuth.getAccounts': () => Effect.die('unused'),
        'HostAuth.startDeviceFlow': () => Effect.die('unused'),
        'HostAuth.pollDeviceFlow': () => Effect.die('unused'),
        'HostAuth.cancelDeviceFlow': () => Effect.void,
        'HostAuth.connectPat': () => Effect.die('unused'),
        'HostAuth.checkGhCli': () => Effect.die('unused'),
        'HostAuth.importGhCli': () => Effect.die('unused'),
        'HostAuth.verify': () => Effect.die('unused'),
        'HostAuth.disconnect': () => Effect.die('unused'),
        'PullRequests.changes': () => Stream.empty,
        'PullRequests.getProjectState': () =>
          state !== null ? Effect.succeed(state) : Effect.die('no state'),
        'PullRequests.refreshProject': () =>
          state !== null ? Effect.succeed(state) : Effect.die('no state'),
        'PullRequests.setActiveView': (view) =>
          Effect.sync(() => {
            overrides.setActiveView?.(view);
          }),
        'PullRequests.lookupByNumber': ({ number }) =>
          overrides.lookupByNumber
            ? overrides.lookupByNumber(number)
            : Effect.fail(new GitHostError({ reason: 'NotFound', detail: 'Not found' })),
        'PullRequests.unpinNumber': ({ number }) =>
          Effect.sync(() => {
            overrides.unpinNumber?.(number);
          }),
        'PullRequests.getDetail': ({ number }) =>
          overrides.getDetail
            ? overrides.getDetail(number)
            : Effect.fail(new GitHostError({ reason: 'NotFound', detail: 'Not found' })),
        'PullRequests.getDiff': ({ number }) =>
          overrides.getDiff
            ? overrides.getDiff(number)
            : Effect.fail(new GitHostError({ reason: 'NotFound', detail: 'Not found' })),
        'PullRequests.getMetaReview': ({ number, headSha }) =>
          overrides.getMetaReview
            ? overrides.getMetaReview({ number, headSha })
            : Effect.succeed({ current: null, latest: null }),
        'PullRequests.runMetaReview': ({ number, headSha, mode }) =>
          overrides.runMetaReview
            ? overrides.runMetaReview({ number, headSha, ...(mode !== undefined ? { mode } : {}) })
            : Effect.fail(new GitHostError({ reason: 'HostError', detail: 'Not mocked' })),
        'PullRequests.reviewFile': ({ number, headSha, path }) =>
          overrides.reviewFile
            ? overrides.reviewFile({ number, headSha, path })
            : Effect.fail(new GitHostError({ reason: 'HostError', detail: 'Not mocked' })),
        'PullRequests.listViewedFiles': ({ number }) =>
          overrides.listViewedFiles ? overrides.listViewedFiles(number) : Effect.succeed({}),
        'PullRequests.setFileViewed': ({ path, patchHash, viewed }) =>
          Effect.sync(() => {
            overrides.setFileViewed?.({ path, patchHash, viewed });
          }),
        'PullRequests.prepareCreate': () => Effect.die('unused'),
        'PullRequests.draftCreate': () => Effect.die('unused'),
        'PullRequests.create': () => Effect.die('unused'),
        'PullRequests.merge': ({ number, expectedHeadSha, method }) =>
          overrides.merge
            ? overrides.merge({ number, expectedHeadSha, method })
            : Effect.succeed({
                detail: { ...makeDetail(makeSummary(Number(number))), state: 'merged' },
                baseUpdate: null,
              }),
        'PullRequests.setAutoMerge': ({ number, enabled }) =>
          overrides.setAutoMerge
            ? overrides.setAutoMerge({ number, enabled })
            : Effect.succeed({
                ...makeDetail(makeSummary(Number(number))),
                autoMergeEnabled: enabled,
              }),
        'PullRequests.updateLocalBaseBranch': ({ baseRef }) =>
          overrides.updateLocalBaseBranch
            ? overrides.updateLocalBaseBranch(baseRef)
            : Effect.succeed({
                _tag: 'Updated',
                strategy: 'fetch',
                baseRef,
                worktreePath: null,
                detail: 'Fetched.',
              }),
        'PullRequests.switchToBaseBranch': ({ worktreePath, baseRef }) =>
          overrides.switchToBaseBranch
            ? overrides.switchToBaseBranch(worktreePath, baseRef)
            : Effect.succeed({ _tag: 'Switched', baseRef, worktreePath }),
        'PullRequests.getPostMergeStatus': () =>
          overrides.getPostMergeStatus
            ? overrides.getPostMergeStatus()
            : Effect.succeed({
                updateBase: { status: 'ready' },
                switchToBase: { visible: false, enabled: false, worktreePath: null },
              }),
        'PullRequests.update': (input) =>
          overrides.update ? overrides.update(input) : Effect.die('PullRequests.update unused'),
        'PullRequests.addComment': (input) =>
          overrides.addComment
            ? overrides.addComment(input)
            : Effect.die('PullRequests.addComment unused'),
        'PullRequests.editComment': (input) =>
          overrides.editComment
            ? overrides.editComment(input)
            : Effect.die('PullRequests.editComment unused'),
        'PullRequests.deleteComment': (input) =>
          overrides.deleteComment
            ? overrides.deleteComment(input)
            : Effect.die('PullRequests.deleteComment unused'),
        'PullRequests.submitReview': (input) =>
          overrides.submitReview
            ? overrides.submitReview(input)
            : Effect.die('PullRequests.submitReview unused'),
        'PullRequests.deletePendingReview': (input) =>
          overrides.deletePendingReview
            ? overrides.deletePendingReview(input)
            : Effect.die('PullRequests.deletePendingReview unused'),
        'PullRequests.resolveThread': (input) =>
          overrides.resolveThread
            ? overrides.resolveThread(input)
            : Effect.die('PullRequests.resolveThread unused'),
        'PullRequests.unresolveThread': (input) =>
          overrides.unresolveThread
            ? overrides.unresolveThread(input)
            : Effect.die('PullRequests.unresolveThread unused'),
      }),
      LinksRpcs.toLayer({
        'Links.openExternal': ({ url }) =>
          Effect.sync(() => {
            overrides.openExternal?.(url);
          }),
      }),
    ),
  );

  TestBed.configureTestingModule({
    imports: [PullRequestsPage],
    providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
  });

  const fixture = TestBed.createComponent(PullRequestsPage);
  if (state !== null) {
    fixture.componentRef.setInput('projectId', projectId);
    fixture.componentRef.setInput('projectName', 'Spence');
    TestBed.inject(PullRequestsState).loadProject(projectId);
  }
  fixture.detectChanges();
  return fixture;
};

const flush = async (fixture: {
  whenStable: () => Promise<unknown>;
  detectChanges: () => void;
}) => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await fixture.whenStable();
  fixture.detectChanges();
};

if (typeof Element.prototype.scrollIntoView !== 'function')
  Element.prototype.scrollIntoView = () => {};
if (typeof ResizeObserver === 'undefined')
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );

describe('PullRequestsPage', () => {
  it('renders quiet font-display empty states for disconnected and empty repositories', async () => {
    const disconnected: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'disconnected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: null,
      summaries: [],
      worktreeLinks: {},
    };
    const fixture = setupPage(disconnected);
    await flush(fixture);
    fixture.detectChanges();

    const empty = fixture.nativeElement.querySelector('[data-testid="pr-empty-disconnected"]');
    expect(empty?.textContent).toContain('Connect GitHub to view Pull requests.');
    expect(empty?.closest('h1')?.className).toContain('font-display');
  });

  it('filters PRs by All, Mine, Review requested, and search text', async () => {
    const s1 = makeSummary(10, { title: 'Fix auth', viewerRoles: ['author'] });
    const s2 = makeSummary(20, { title: 'Add worker', viewerRoles: ['reviewer'] });
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1, s2],
      worktreeLinks: {},
    };

    const fixture = setupPage(available);
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('[data-testid^="pr-list-item-"]')).toHaveLength(2);

    el.querySelector<HTMLButtonElement>('[data-testid="pr-filter-trigger"]')?.click();
    fixture.detectChanges();
    await flush(fixture);

    for (const [label, expected] of [
      ['Mine', '10'],
      ['Review requested', '20'],
      ['All', null],
    ] as const) {
      const select = document.querySelector<HTMLButtonElement>('#pr-list-filter');
      expect(select).not.toBeNull();
      select?.click();
      await vi.waitFor(() => {
        fixture.detectChanges();
        const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
          (item) => item.textContent?.trim() === label,
        );
        expect(option).toBeDefined();
        option?.click();
      });
      fixture.detectChanges();
      expect(el.querySelectorAll('[data-testid^="pr-list-item-"]')).toHaveLength(
        expected === null ? 2 : 1,
      );
      if (expected !== null)
        expect(el.querySelector('[data-testid="pr-list-item-' + expected + '"]')).not.toBeNull();
    }
    const search = document.querySelector<HTMLInputElement>('[data-testid="pr-search-input"]')!;
    search.value = 'auth';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-testid^="pr-list-item-"]')).toHaveLength(1);
  });

  it('pins a PR by #number via lookupByNumber and unpins via unpinNumber', async () => {
    const pinnedSummary = makeSummary(99, { title: 'Pinned PR', isPinned: true });
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [pinnedSummary],
      worktreeLinks: {},
    };

    const unpinned: Array<number> = [];
    const lookupSpy = vi.fn(() => Effect.succeed(pinnedSummary));
    const fixture = setupPage(available, {
      lookupByNumber: lookupSpy,
      unpinNumber: (num) => unpinned.push(num),
      getDetail: () => Effect.succeed(makeDetail(pinnedSummary)),
      getDiff: () => Effect.succeed(makeDiff(pinnedSummary)),
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-lookup-trigger"]')?.click();
    fixture.detectChanges();
    await flush(fixture);

    const input = document.querySelector<HTMLInputElement>('[data-testid="pr-lookup-input"]')!;
    input.value = '#99';
    input.dispatchEvent(new Event('input'));
    document.querySelector<HTMLButtonElement>('[data-testid="pr-lookup-submit"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(lookupSpy).toHaveBeenCalledWith(PullRequestNumber.make(99));

    el.querySelector<HTMLButtonElement>('[data-testid="pr-unpin-99"]')?.click();
    await flush(fixture);
    expect(unpinned).toEqual([99]);
  });

  it('loads three-tier PR detail, checks, conversation, diff hunks, inline threads, and opens external link', async () => {
    const s1 = makeSummary(42, { title: 'Worker rendering', checkRollup: 'pending' });
    const detail = makeDetail(s1);
    const diff = makeDiff(s1);
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    const activeViews: Array<number | null> = [];
    const openedUrls: Array<string> = [];
    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(diff),
      setActiveView: (v) => activeViews.push(v.activePrNumber),
      openExternal: (url) => openedUrls.push(url),
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-42"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(activeViews).toContain(42);
    expect(el.querySelector('[data-testid="pr-detail-title"]')?.textContent).toContain(
      'Worker rendering',
    );
    expect(el.querySelector('[data-testid="pr-detail-branches"]')?.textContent).toContain(
      'feat/pr-42',
    );
    expect(el.querySelector('[data-testid="pr-detail-milestone"]')?.textContent).toContain('v1.0');
    expect(el.querySelector('[data-testid="pr-review-rev-1"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-comment-c-1"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-breadcrumb-pr"]')?.textContent?.trim()).toBe('#42');
    expect(el.querySelector('[data-testid="pr-breadcrumb-file"]')).toBeNull();

    // Expand check runs and verify neutral non-blocking check
    el.querySelector<HTMLButtonElement>('[data-testid="pr-checks-toggle"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-check-chk-2"]')?.textContent).toContain(
      'Non-blocking',
    );

    // Switch to Files tab and verify diff hunks, inline threads, and file breadcrumb
    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="pr-diff-inline-thread-thr-1"]')).not.toBeNull();
    });
    expect(el.querySelector('[data-testid="pr-diff-no-preview"]')?.textContent).toContain(
      'Binary file not shown.',
    );
    expect(el.querySelector('[data-testid="pr-breadcrumb-file"]')?.textContent?.trim()).toBe(
      'src/app.ts',
    );

    // Clicking the PR breadcrumb returns to Overview and clears the file crumb
    el.querySelector<HTMLButtonElement>('[data-testid="pr-breadcrumb-pr"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-tabpanel-overview"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-breadcrumb-file"]')).toBeNull();

    // Open external link
    el.querySelector<HTMLButtonElement>('[data-testid="pr-more-actions"]')?.click();
    await flush(fixture);
    const externalAction = document.querySelector<HTMLButtonElement>(
      '[data-testid="pr-open-external"]',
    );
    expect(externalAction?.querySelector('[data-testid="pr-open-external-icon"]')).toBeTruthy();
    externalAction?.click();
    await flush(fixture);
    expect(openedUrls).toEqual(['https://github.com/org/repo/pull/42']);

    // Clicking the Pull requests root breadcrumb clears PR selection
    el.querySelector<HTMLButtonElement>('[data-testid="pr-breadcrumb-root"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-detail-pane"]')).toBeNull();
  });

  it('shows degraded status strip for offline/rate-limited/needs-reconnect while keeping cached PRs readable', async () => {
    const s1 = makeSummary(7, { title: 'Cached PR' });
    const offlineState: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'needs-reconnect',
      syncStatus: { status: 'needs-reconnect', detail: 'Token expired' },
      lastSyncedAt: Date.now() - 120_000,
      summaries: [s1],
      worktreeLinks: {},
    };

    const fixture = setupPage(offlineState);
    let reconnectEmitted = false;
    fixture.componentInstance.openSettings.subscribe(() => {
      reconnectEmitted = true;
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const strip = el.querySelector('[data-testid="pr-degraded-strip"]');
    expect(strip?.textContent).toContain('Reconnect GitHub in Settings · cached');
    expect(el.querySelector('[data-testid="pr-list-item-7"]')).not.toBeNull();

    el.querySelector<HTMLButtonElement>('[data-testid="pr-degraded-reconnect"]')?.click();
    expect(reconnectEmitted).toBe(true);
  });

  it('gates Merge by mergeState, confirms in alert-dialog with method/base/headSha, toggles auto-merge, and shows merged actions', async () => {
    const mergeCalls: Array<{ number: number; expectedHeadSha: string; method: string }> = [];
    const autoMergeCalls: Array<{ number: number; enabled: boolean }> = [];
    const s1 = makeSummary(1);
    const baseDetail = makeDetail(s1);
    let currentDetail: PullRequestDetail = {
      ...baseDetail,
      mergeState: 'unstable',
      mergeStateReason: 'Status checks are failing or unstable.',
      checkRollup: 'pending',
      checks: baseDetail.checks.map((check, index) =>
        index === 0 ? { ...check, status: 'inProgress', conclusion: null } : check,
      ),
      actions: { ...baseDetail.actions, canMerge: true },
    };
    const state: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: 1_000,
      summaries: [s1],
      worktreeLinks: {},
    };

    const fixture = setupPage(state, {
      getDetail: () => Effect.succeed(currentDetail),
      getDiff: () => Effect.succeed(makeDiff(s1)),
      merge: ({ number, expectedHeadSha, method }) =>
        Effect.sync(() => {
          mergeCalls.push({ number: Number(number), expectedHeadSha, method });
          currentDetail = { ...currentDetail, state: 'merged' };
          return {
            detail: currentDetail,
            baseUpdate: {
              _tag: 'Updated',
              strategy: 'pull',
              baseRef: 'main',
              worktreePath: '/tmp/spence',
              detail: 'Fast-forwarded',
            },
          };
        }),
      setAutoMerge: ({ number, enabled }) =>
        Effect.sync(() => {
          autoMergeCalls.push({ number: Number(number), enabled });
          currentDetail = { ...currentDetail, autoMergeEnabled: enabled };
          return currentDetail;
        }),
      getPostMergeStatus: () =>
        Effect.succeed({
          updateBase: { status: 'disabled', reason: 'Worktree has uncommitted changes.' },
          switchToBase: {
            visible: true,
            enabled: true,
            worktreePath: '/tmp/spence-feat',
          },
        }),
    });

    await flush(fixture);
    fixture.detectChanges();

    const row1 = fixture.nativeElement.querySelector(
      '[data-testid="pr-list-item-1"]',
    ) as HTMLElement;
    row1.click();
    await flush(fixture);
    fixture.detectChanges();

    const mergeBar = fixture.nativeElement.querySelector(
      '[data-testid="pr-merge-bar"]',
    ) as HTMLElement;
    expect(mergeBar.textContent).toContain('Checks in progress');
    expect(mergeBar.textContent).not.toContain('failing');
    expect(
      fixture.nativeElement.querySelector('[data-testid="pr-checks-section"]').textContent,
    ).toContain('1 of 2 complete');
    const mergeBtn = fixture.nativeElement.querySelector(
      '[data-testid="pr-merge-btn"]',
    ) as HTMLButtonElement | null;
    expect(mergeBtn).toBeNull();

    const autoMergeBtn = fixture.nativeElement.querySelector(
      '[data-testid="pr-auto-merge-btn"]',
    ) as HTMLButtonElement | null;
    expect(autoMergeBtn).not.toBeNull();
    autoMergeBtn?.click();
    await flush(fixture);
    fixture.detectChanges();
    expect(autoMergeCalls).toEqual([{ number: 1, enabled: true }]);

    expect(mergeBar.textContent).toContain('Auto-merge enabled');
    const cancelAutoMergeBtn = mergeBar.querySelector<HTMLButtonElement>(
      '[data-testid="pr-cancel-auto-merge-btn"]',
    );
    expect(cancelAutoMergeBtn).not.toBeNull();
    cancelAutoMergeBtn?.click();
    await flush(fixture);
    fixture.detectChanges();
    expect(autoMergeCalls).toEqual([
      { number: 1, enabled: true },
      { number: 1, enabled: false },
    ]);

    // Now make PR clean and reload
    currentDetail = {
      ...currentDetail,
      mergeState: 'clean',
      mergeStateReason: undefined,
      checkRollup: 'passing',
      checks: baseDetail.checks,
    };
    const refreshBtn = fixture.nativeElement.querySelector(
      '[data-testid="pull-requests-refresh"]',
    ) as HTMLButtonElement | null;
    expect(refreshBtn).not.toBeNull();
    refreshBtn?.click();
    await flush(fixture);
    fixture.detectChanges();

    const enabledMergeBtn = fixture.nativeElement.querySelector(
      '[data-testid="pr-merge-btn"]',
    ) as HTMLButtonElement | null;
    expect(enabledMergeBtn?.disabled).toBe(false);
    enabledMergeBtn?.click();
    fixture.detectChanges();

    // Confirmation alert-dialog opens with baseRef and short headSha
    const dialog = document.querySelector('[data-testid="pr-merge-confirm-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('main');
    expect(dialog?.textContent).toContain('abcdef1');

    const confirmBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="pr-merge-confirm"]',
    );
    confirmBtn?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(mergeCalls).toEqual([
      { number: 1, expectedHeadSha: 'abcdef1234567890-1', method: 'squash' },
    ]);

    // Merged strip shows Switch to main
    const switchBtn = fixture.nativeElement.querySelector(
      '[data-testid="pr-switch-base-btn"]',
    ) as HTMLButtonElement | null;
    expect(switchBtn).not.toBeNull();
    expect(switchBtn?.disabled).toBe(false);
  });

  it('edits PR metadata and resolves field-level conflicts with Keep mine / Use theirs', async () => {
    const s1 = makeSummary(42, { title: 'Initial title' });
    const initialDetail: PullRequestDetail = {
      ...makeDetail(s1),
      viewerLogin: 'alice',
      actions: {
        canUpdate: true,
        canMerge: true,
        canReview: true,
        canApproveOrRequestChanges: false,
        canResolveThreads: true,
        allowedMergeMethods: ['merge', 'squash'],
      },
    };
    const remoteDetail: PullRequestDetail = {
      ...initialDetail,
      title: 'Remote title',
      updatedAt: 9_999,
      revision: { headSha: initialDetail.headSha, updatedAt: 9_999 },
    };
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    let attempt = 0;
    const savedPatches: Array<Record<string, unknown>> = [];

    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(initialDetail),
      getDiff: () => Effect.succeed(makeDiff(s1)),
      update: ({ patch }) => {
        attempt += 1;
        if (attempt === 1) {
          return Effect.fail(
            new GitHostError({
              reason: 'Conflict',
              detail: 'Remote changed title',
              conflictingFields: ['title'],
              latestDetail: remoteDetail,
            }),
          );
        }
        savedPatches.push(patch);
        return Effect.succeed({
          ...remoteDetail,
          title: String(patch['title'] ?? remoteDetail.title),
        });
      },
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-42"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    // Open edit form
    el.querySelector<HTMLButtonElement>('[data-testid="pr-more-actions"]')?.click();
    await flush(fixture);
    document.querySelector<HTMLButtonElement>('[data-testid="pr-edit-button"]')?.click();
    fixture.detectChanges();

    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="pr-edit-title"]');
    expect(titleInput).not.toBeNull();
    if (titleInput) {
      titleInput.value = 'My draft title';
      titleInput.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();

    // Save -> triggers Conflict on title
    el.querySelector<HTMLButtonElement>('[data-testid="pr-edit-save"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    const conflictBanner = el.querySelector('[data-testid="pr-conflict-banner-title"]');
    expect(conflictBanner?.textContent).toContain('Changed on GitHub');
    expect(conflictBanner?.textContent).toContain('Remote title');

    // Keep mine, then save again
    el.querySelector<HTMLButtonElement>('[data-testid="pr-conflict-keep-title"]')?.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="pr-edit-save"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(savedPatches.length).toBe(1);
    expect(savedPatches[0]?.['title']).toBe('My draft title');
    expect(el.querySelector('[data-testid="pr-detail-title"]')?.textContent).toContain(
      'My draft title',
    );
  });

  it('supports general/inline comments, pending review submission with own-PR guards, and thread resolution', async () => {
    const s1 = makeSummary(42, { title: 'Review PR' });
    const ownDetail: PullRequestDetail = {
      ...makeDetail(s1),
      viewerLogin: 'alice',
      reviews: [
        {
          id: ReviewId.make('rev-pending'),
          author: { login: 'alice', displayName: 'Alice', avatarUrl: null },
          state: 'pending',
          body: '',
          submittedAt: null,
        },
      ],
      actions: {
        canUpdate: true,
        canMerge: true,
        canReview: true,
        canApproveOrRequestChanges: false,
        canResolveThreads: true,
        allowedMergeMethods: ['merge'],
      },
    };
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    const actionsCalled: string[] = [];
    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(ownDetail),
      getDiff: () => Effect.succeed(makeDiff(s1)),
      addComment: ({ body }) => {
        actionsCalled.push(`add:${body}`);
        return Effect.succeed({
          ...ownDetail,
          comments: [
            ...ownDetail.comments,
            {
              id: CommentId.make('c-new'),
              author: { login: 'alice', displayName: 'Alice', avatarUrl: null },
              body,
              createdAt: 5_000,
              updatedAt: 5_000,
              url: 'https://github.com/org/repo/pull/42#c-new',
            },
          ],
        });
      },
      resolveThread: ({ threadId }) => {
        actionsCalled.push(`resolve:${threadId}`);
        return Effect.succeed({
          ...ownDetail,
          reviewThreads: ownDetail.reviewThreads.map((t) =>
            t.id === threadId ? { ...t, isResolved: true } : t,
          ),
        });
      },
      submitReview: ({ event, body }) => {
        actionsCalled.push(`review:${event}:${body}`);
        return Effect.succeed({
          ...ownDetail,
          reviews: [],
        });
      },
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-42"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    // The conversation composer is available without opening another panel.
    expect(el.querySelector('[data-testid="pr-general-comment-input"]')).not.toBeNull();
    el.querySelector<HTMLButtonElement>('[data-testid="pr-finish-review"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    // Own-PR guard: Approve & Request changes disabled
    const approveBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="pr-review-submit-approve"]',
    );
    const reqChangesBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="pr-review-submit-request-changes"]',
    );
    expect(approveBtn?.disabled).toBe(true);
    expect(reqChangesBtn?.disabled).toBe(true);

    // Close the review dialog and post a general comment.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(fixture);
    fixture.detectChanges();
    const commentInput = el.querySelector<HTMLTextAreaElement>(
      '[data-testid="pr-general-comment-input"]',
    );
    expect(commentInput).not.toBeNull();
    if (commentInput) {
      commentInput.value = 'Nice work!';
      commentInput.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="pr-general-comment-submit"]')?.click();
    await flush(fixture);
    fixture.detectChanges();
    expect(actionsCalled).toContain('add:Nice work!');

    // One-click resolve thread
    el.querySelector<HTMLButtonElement>('[data-testid="pr-thread-resolve-toggle-thr-1"]')?.click();
    await flush(fixture);
    fixture.detectChanges();
    expect(actionsCalled).toContain('resolve:thr-1');

    // Finish review as Comment
    el.querySelector<HTMLButtonElement>('[data-testid="pr-finish-review"]')?.click();
    await flush(fixture);
    fixture.detectChanges();
    const reviewInput = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="pr-review-summary-input"]',
    );
    if (reviewInput) {
      reviewInput.value = 'Summary note';
      reviewInput.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    document.querySelector<HTMLButtonElement>('[data-testid="pr-review-submit-comment"]')?.click();
    await flush(fixture);
    fixture.detectChanges();
    expect(actionsCalled).toContain('review:comment:Summary note');
  });

  it('shows approvers with avatars in the top bar and omits bodyless approvals from conversation', async () => {
    const s1 = makeSummary(55, { title: 'Approval bar test' });
    const baseDetail = makeDetail(s1);
    const detail: PullRequestDetail = {
      ...baseDetail,
      reviews: [
        {
          id: ReviewId.make('rev-with-body'),
          author: {
            login: 'bob',
            displayName: 'Bob',
            avatarUrl: 'data:image/png;base64,iVBORw0KGgo=',
          },
          state: 'approved',
          body: 'Looks good!',
          submittedAt: 2_000,
        },
        {
          id: ReviewId.make('rev-empty-approval'),
          author: { login: 'carol', displayName: 'Carol', avatarUrl: null },
          state: 'approved',
          body: '   ',
          submittedAt: 2_100,
        },
      ],
    };
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(makeDiff(s1)),
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-55"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    const bar = el.querySelector('[data-testid="pr-approvals-bar"]');
    expect(bar).not.toBeNull();
    const bobChip = bar?.querySelector('[data-testid="pr-approver-bob"]');
    expect(bobChip?.querySelector('img')?.getAttribute('src')).toBe(
      'data:image/png;base64,iVBORw0KGgo=',
    );
    const carolChip = bar?.querySelector('[data-testid="pr-approver-carol"]');
    expect(carolChip?.querySelector('img')).toBeNull();
    expect(carolChip?.textContent).toContain('Carol');

    // Review with body remains in Conversation; bodyless approval is omitted
    expect(el.querySelector('[data-testid="pr-review-rev-with-body"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-review-rev-empty-approval"]')).toBeNull();
  });

  it('collapses the PR list in the Files tab, toggles it on demand, and renders the triage sidebar with file navigation', async () => {
    const s1 = makeSummary(77, { title: 'Changes workspace PR' });
    const detail = makeDetail(s1);
    const diff: PullRequestDiff = {
      ...makeDiff(s1),
      files: [
        {
          path: 'src/service.ts',
          status: 'modified',
          additions: 12,
          deletions: 3,
          hunks: [
            {
              header: '@@ -1,2 +1,3 @@',
              oldStart: 1,
              oldLines: 2,
              newStart: 1,
              newLines: 3,
              lines: [
                { kind: 'context', content: 'export const x = 1;', oldLine: 1, newLine: 1 },
                { kind: 'added', content: 'export const y = 2;', oldLine: null, newLine: 2 },
              ],
            },
          ],
          truncated: false,
        },
        {
          path: 'src/service.spec.ts',
          status: 'modified',
          additions: 5,
          deletions: 0,
          hunks: [],
          truncated: false,
        },
        {
          path: 'package-lock.json',
          status: 'modified',
          additions: 120,
          deletions: 40,
          hunks: [],
          truncated: false,
        },
        {
          path: 'src/extra-collapsed.ts',
          status: 'added',
          additions: 8,
          deletions: 0,
          hunks: [
            {
              header: '@@ -0,0 +1,1 @@',
              oldStart: 0,
              oldLines: 0,
              newStart: 1,
              newLines: 1,
              lines: [{ kind: 'added', content: 'export const z = 3;', oldLine: null, newLine: 1 }],
            },
          ],
          truncated: false,
        },
      ],
    };
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(diff),
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="pr-list-pane"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-list-toggle"]')).toBeNull();

    // Select PR (Overview tab keeps PR list visible)
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-77"]')?.click();
    await flush(fixture);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-list-pane"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-list-toggle"]')).toBeNull();

    // Switch to Files tab -> collapses PR list and shows toggle + triage sidebar
    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-list-pane"]')).toBeNull();
    const listToggle = el.querySelector<HTMLButtonElement>('[data-testid="pr-list-toggle"]');
    expect(listToggle).not.toBeNull();
    expect(listToggle?.getAttribute('aria-expanded')).toBe('false');

    // Toggle PR list open and closed on demand
    listToggle?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-list-pane"]')).not.toBeNull();
    expect(listToggle?.getAttribute('aria-expanded')).toBe('true');

    listToggle?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-list-pane"]')).toBeNull();

    // Triage sidebar groups & badges
    const sidebar = el.querySelector('[data-testid="pr-triage-sidebar"]');
    expect(sidebar).not.toBeNull();
    expect(
      sidebar?.querySelector('[data-testid="pr-triage-section-needs-review"]')?.textContent,
    ).toContain('service.ts');
    expect(
      sidebar?.querySelector('[data-testid="pr-triage-section-needs-review"]')?.textContent,
    ).toContain('service.spec.ts');
    expect(sidebar?.querySelector('[data-testid="pr-triage-badge-test"]')).not.toBeNull();
    expect(
      sidebar?.querySelector('[data-testid="pr-triage-section-safe-to-skim"]')?.textContent,
    ).toContain('package-lock.json');
    expect(sidebar?.querySelector('[data-testid="pr-triage-badge-lockfile"]')).not.toBeNull();

    // 4th file starts collapsed in PrDiffView; clicking it in the triage sidebar expands and highlights it
    const fourthDiffToggle = el.querySelector<HTMLButtonElement>(
      '[data-testid="pr-diff-file-toggle-src/extra-collapsed.ts"]',
    );
    expect(fourthDiffToggle?.getAttribute('aria-expanded')).toBe('false');

    const fourthSidebarBtn = sidebar?.querySelector<HTMLButtonElement>(
      '[data-testid="pr-triage-file-src/extra-collapsed.ts"]',
    );
    fourthSidebarBtn?.click();
    fixture.detectChanges();

    expect(fourthDiffToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(fourthSidebarBtn?.getAttribute('aria-current')).toBe('true');

    // Filter files in sidebar
    const filterInput = sidebar?.querySelector<HTMLInputElement>(
      '[data-testid="pr-triage-filter"]',
    );
    expect(filterInput).not.toBeNull();
    if (filterInput) {
      filterInput.value = 'lock';
      filterInput.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    expect(
      sidebar?.querySelector('[data-testid="pr-triage-file-count"]')?.textContent?.trim(),
    ).toBe('1 / 4');
    expect(sidebar?.querySelector('[data-testid="pr-triage-section-needs-review"]')).toBeNull();
    expect(
      sidebar?.querySelector('[data-testid="pr-triage-file-package-lock.json"]'),
    ).not.toBeNull();

    // Returning to Overview restores PR list
    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-overview"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pr-list-pane"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-list-toggle"]')).toBeNull();
  });

  it('tracks local Viewed state with live line progress counter, dims/collapses viewed files, and auto-resets when patch changes', async () => {
    const s1 = makeSummary(50, { title: 'Viewed tracking PR' });
    const detail = makeDetail(s1);
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    const diff: PullRequestDiff = {
      ref: s1.ref,
      headSha: 'abc1234',
      baseSha: 'def5678',
      files: [
        {
          path: 'src/a.ts',
          status: 'modified',
          additions: 6,
          deletions: 4,
          truncated: false,
          hunks: [
            {
              header: '@@ -1,1 +1,1 @@',
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 1,
              lines: [{ kind: 'added', content: 'export const a = 1;', oldLine: null, newLine: 1 }],
            },
          ],
        },
        {
          path: 'src/b.ts',
          status: 'modified',
          additions: 15,
          deletions: 5,
          truncated: false,
          hunks: [
            {
              header: '@@ -1,1 +1,1 @@',
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 1,
              lines: [{ kind: 'added', content: 'export const b = 2;', oldLine: null, newLine: 1 }],
            },
          ],
        },
      ],
    };

    const savedCalls: Array<{ path: string; patchHash: string; viewed: boolean }> = [];
    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(diff),
      // Seed src/b.ts with a stale patchHash to verify auto-reset on diff change
      listViewedFiles: () =>
        Effect.succeed({
          'src/b.ts': { patchHash: 'stale-hash-from-old-commit', viewedAt: 1_000 },
        }),
      setFileViewed: (input) => {
        savedCalls.push({ path: input.path, patchHash: input.patchHash, viewed: input.viewed });
      },
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-50"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    const progressLabel = el.querySelector('[data-testid="pr-triage-progress-label"]');
    // src/b.ts had a stale patchHash so it auto-resets to unviewed: 0 of 30 lines reviewed
    expect(progressLabel?.textContent?.trim()).toBe('0 of 30 lines reviewed');

    const fileASection = el.querySelector<HTMLElement>('[data-testid="pr-diff-file-src/a.ts"]');
    const fileAToggle = el.querySelector<HTMLButtonElement>(
      '[data-testid="pr-diff-file-toggle-src/a.ts"]',
    );
    const fileAViewedBtn = fileASection?.querySelector<HTMLButtonElement>(
      '[data-testid="pr-file-viewed-toggle"]',
    );
    expect(fileAToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(fileASection?.getAttribute('data-viewed')).toBeNull();

    // Mark src/a.ts (10 lines) as viewed -> collapses, dims, persists, and updates progress
    fileAViewedBtn?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(fileASection?.getAttribute('data-viewed')).toBe('true');
    expect(fileAToggle?.getAttribute('aria-expanded')).toBe('false');
    expect(progressLabel?.textContent?.trim()).toBe('10 of 30 lines reviewed');
    expect(savedCalls.length).toBe(1);
    expect(savedCalls[0]?.path).toBe('src/a.ts');
    expect(savedCalls[0]?.viewed).toBe(true);
    expect(savedCalls[0]?.patchHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('runs on-demand Meta-review, renders summary/briefs/findings, and toggles Guided | Raw', async () => {
    const s1 = makeSummary(88, { title: 'Meta-review tracer bullet' });
    const detail = makeDetail(s1);
    const diff = makeDiff(s1);
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    const metaRecord: MetaReviewRecord = {
      headSha: s1.headSha,
      generatedAt: Timestamp.make(1_700_000_000_000),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4',
      summary: {
        overview: 'Updates app.ts with a new constant value.',
        riskLevel: 'low',
        verificationChecklist: ['Confirm constant value is expected'],
      },
      files: [
        {
          path: 'src/app.ts',
          priority: 'needs-review',
          brief: 'Bumps x from 1 to 2.',
          findings: [
            {
              id: 'f-1',
              severity: 'warning',
              category: 'correctness',
              status: 'new',
              title: 'Check magic number',
              explanation: 'Changing x to 2 may affect callers.',
              suggestedAction: 'Document why 2 is used.',
              anchor: { side: 'RIGHT', startLine: 2, endLine: 2 },
            },
          ],
        },
        {
          path: 'assets/logo.png',
          priority: 'safe-to-skim',
          brief: 'Skipped due to size.',
          skippedReason: 'too-large',
          findings: [],
        },
      ],
    };

    let runCalls = 0;
    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(diff),
      getMetaReview: () => Effect.succeed({ current: null, latest: null }),
      runMetaReview: () => {
        runCalls += 1;
        return Effect.succeed(metaRecord);
      },
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-88"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="pr-diff-mode-toggle"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).not.toBeNull();
    expect(runCalls).toBe(0);

    // Click Run Meta-review
    el.querySelector<HTMLButtonElement>('[data-testid="pr-meta-review-run"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(runCalls).toBe(1);
    expect(el.querySelector('[data-testid="pr-meta-review-overview"]')?.textContent).toContain(
      'Updates app.ts with a new constant value.',
    );
    expect(el.querySelector('[data-testid="pr-meta-review-checklist"]')?.textContent).toContain(
      'Confirm constant value is expected',
    );
    expect(el.querySelector('[data-testid="pr-diff-file-brief"]')?.textContent).toContain(
      'Bumps x from 1 to 2.',
    );
    expect(el.querySelector('[data-testid="pr-finding-title"]')?.textContent).toContain(
      'Check magic number',
    );
    expect(el.querySelector('[data-testid="pr-diff-file-too-large"]')).not.toBeNull();

    // Switch to Raw -> hides summary card, file briefs, and inline findings
    el.querySelector<HTMLButtonElement>('[data-testid="pr-diff-mode-raw"]')?.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).toBeNull();
    expect(el.querySelector('[data-testid="pr-diff-file-brief"]')).toBeNull();
    expect(el.querySelector('[data-testid="pr-finding-card"]')).toBeNull();

    // Switch back to Guided -> restores them
    el.querySelector<HTMLButtonElement>('[data-testid="pr-diff-mode-guided"]')?.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-diff-file-brief"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pr-finding-card"]')).not.toBeNull();
  });

  it('shows stale banner with Re-review button when headSha advances, then renders Since last review and finding status badges', async () => {
    const s1 = makeSummary(89, { title: 'Incremental Meta-review PR' });
    const detail: PullRequestDetail = { ...makeDetail(s1), headSha: 'newsha999' };
    const diff: PullRequestDiff = {
      ...makeDiff(s1),
      headSha: 'newsha999',
      files: [
        {
          path: 'src/app.ts',
          status: 'modified',
          additions: 3,
          deletions: 1,
          hunks: [
            {
              header: '@@ -1,1 +1,3 @@',
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 3,
              lines: [
                { kind: 'context', content: 'export const x = 1;', oldLine: 1, newLine: 1 },
                { kind: 'added', content: 'export const y = 2;', oldLine: null, newLine: 2 },
                { kind: 'added', content: 'export const z = 3;', oldLine: null, newLine: 3 },
              ],
            },
          ],
          truncated: false,
        },
      ],
    };
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Date.now(),
      summaries: [s1],
      worktreeLinks: {},
    };

    const staleRecord: MetaReviewRecord = {
      headSha: 'oldsha111',
      generatedAt: Timestamp.make(1_700_000_000_000),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4',
      summary: {
        overview: 'Prior review on oldsha111.',
        riskLevel: 'medium',
        verificationChecklist: ['Check y'],
      },
      files: [
        {
          path: 'src/app.ts',
          priority: 'needs-review',
          brief: 'Old brief.',
          findings: [],
        },
      ],
    };

    const updatedRecord: MetaReviewRecord = {
      headSha: 'newsha999',
      previousHeadSha: 'oldsha111',
      generatedAt: Timestamp.make(1_700_000_050_000),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4',
      summary: {
        overview: 'Updated review on newsha999.',
        riskLevel: 'low',
        verificationChecklist: ['Verify z'],
        sinceLastReview: 'Resolved null guard; one helper still open; added new test note.',
      },
      files: [
        {
          path: 'src/app.ts',
          priority: 'needs-review',
          brief: 'Updated brief.',
          findings: [
            {
              id: 'f-resolved',
              severity: 'warning',
              category: 'correctness',
              status: 'resolved',
              title: 'Null guard fixed',
              explanation: 'Fixed in latest commit.',
              anchor: { side: 'RIGHT', startLine: 1, endLine: 1 },
            },
            {
              id: 'f-open',
              severity: 'suggestion',
              category: 'maintainability',
              status: 'still-open',
              title: 'Extract helper',
              explanation: 'Still duplicated.',
              anchor: { side: 'RIGHT', startLine: 2, endLine: 2 },
            },
            {
              id: 'f-new',
              severity: 'note',
              category: 'testing',
              status: 'new',
              title: 'Add z test',
              explanation: 'New constant lacks coverage.',
              anchor: { side: 'RIGHT', startLine: 3, endLine: 3 },
            },
          ],
        },
      ],
    };

    const capturedModes: Array<string | undefined> = [];
    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(diff),
      getMetaReview: () => Effect.succeed({ current: null, latest: staleRecord }),
      runMetaReview: (p) => {
        capturedModes.push(p.mode);
        return Effect.succeed(updatedRecord);
      },
    });
    await flush(fixture);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-89"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    // Stale latest record stays visible with quiet stale banner and Re-review button
    expect(el.querySelector('[data-testid="pr-meta-review-overview"]')?.textContent).toContain(
      'Prior review on oldsha111.',
    );
    const staleBanner = el.querySelector('[data-testid="pr-meta-review-stale-banner"]');
    expect(staleBanner).not.toBeNull();
    expect(staleBanner?.textContent).toContain('New commits since this review');
    const rerunBtn = el.querySelector<HTMLButtonElement>('[data-testid="pr-meta-review-rerun"]');
    expect(rerunBtn).not.toBeNull();

    // Click Re-review
    rerunBtn?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(capturedModes).toEqual(['re-review']);
    expect(el.querySelector('[data-testid="pr-meta-review-stale-banner"]')).toBeNull();
    const sinceLast = el.querySelector('[data-testid="pr-meta-review-since-last"]');
    expect(sinceLast).not.toBeNull();
    expect(sinceLast?.textContent).toContain('Since last review');
    expect(sinceLast?.textContent).toContain(
      'Resolved null guard; one helper still open; added new test note.',
    );

    const statusBadges = Array.from(el.querySelectorAll('[data-testid="pr-finding-status"]')).map(
      (n) => n.textContent?.trim(),
    );
    expect(statusBadges).toEqual(['Resolved', 'Still open', 'New']);
  });

  it('supports Finding Draft PR comment, Reference in Session, Deep review in Session, and per-file Review this file', async () => {
    const s1 = makeSummary(90, {
      title: 'Actionable meta-review PR',
      headSha: 'sha-90',
    });
    const detail = makeDetail(s1);
    const diff: PullRequestDiff = {
      ref: s1.ref,
      headSha: s1.headSha,
      baseSha: 'base-90',
      files: [
        {
          path: 'src/app.ts',
          status: 'modified',
          additions: 2,
          deletions: 1,
          truncated: false,
          hunks: [
            {
              header: '@@ -1,2 +1,3 @@',
              oldStart: 1,
              oldLines: 2,
              newStart: 1,
              newLines: 3,
              lines: [
                { kind: 'context', content: 'const a = 1;', oldLine: 1, newLine: 1 },
                { kind: 'removed', content: 'const x = 1;', oldLine: 2, newLine: null },
                { kind: 'added', content: 'const x = 2;', oldLine: null, newLine: 2 },
                { kind: 'added', content: 'export { a, x };', oldLine: null, newLine: 3 },
              ],
            },
          ],
        },
        {
          path: 'src/huge.ts',
          status: 'modified',
          additions: 500,
          deletions: 10,
          truncated: false,
          hunks: [
            {
              header: '@@ -1,1 +1,2 @@',
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 2,
              lines: [
                { kind: 'context', content: 'export const big = 1;', oldLine: 1, newLine: 1 },
                { kind: 'added', content: 'export const big2 = 2;', oldLine: null, newLine: 2 },
              ],
            },
          ],
        },
      ],
    };

    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId: ProjectId.make('proj-1'),
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Timestamp.make(1_700_000_000_000),
      summaries: [s1],
      worktreeLinks: {},
    };

    const initialMeta: MetaReviewRecord = {
      headSha: s1.headSha,
      generatedAt: Timestamp.make(1_700_000_000_000),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4',
      summary: {
        overview: 'Changes app.ts and huge.ts.',
        riskLevel: 'medium',
        verificationChecklist: ['Check x value'],
      },
      files: [
        {
          path: 'src/app.ts',
          priority: 'needs-review',
          brief: 'Updates x.',
          findings: [
            {
              id: 'f-1',
              severity: 'warning',
              category: 'correctness',
              status: 'new',
              title: 'Check magic number',
              explanation: 'Changing x to 2 may affect callers.',
              suggestedAction: 'Document why 2 is used.',
              anchor: { side: 'RIGHT', startLine: 2, endLine: 2 },
            },
          ],
        },
        {
          path: 'src/huge.ts',
          priority: 'needs-review',
          brief: 'Skipped from initial pass due to diff size.',
          skippedReason: 'too-large',
          findings: [],
        },
      ],
    };

    const updatedMeta: MetaReviewRecord = {
      ...initialMeta,
      files: [
        ...initialMeta.files.filter((f) => f.path !== 'src/huge.ts'),
        {
          path: 'src/huge.ts',
          priority: 'needs-review',
          brief: 'Reviewed huge.ts thoroughly.',
          findings: [],
        },
      ],
    };

    const reviewFileCalls: string[] = [];
    let addCommentCalls = 0;
    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(diff),
      getMetaReview: () => Effect.succeed({ current: initialMeta, latest: initialMeta }),
      reviewFile: ({ path }) => {
        reviewFileCalls.push(path);
        return Effect.succeed(updatedMeta);
      },
      addComment: () => {
        addCommentCalls += 1;
        return Effect.succeed(detail);
      },
    });
    await flush(fixture);
    fixture.detectChanges();

    const prState = TestBed.inject(PullRequestsState);
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-90"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    await flush(fixture);
    fixture.detectChanges();
    await flush(fixture);
    fixture.detectChanges();

    // 1. Draft PR comment opens inline composer pre-filled without auto-submitting
    el.querySelector<HTMLButtonElement>('[data-testid="pr-finding-draft-comment"]')?.click();
    fixture.detectChanges();

    const inlineComposer = el.querySelector('[data-testid="pr-diff-inline-composer"]');
    expect(inlineComposer).not.toBeNull();
    const inlineInput = el.querySelector<HTMLTextAreaElement>(
      '[data-testid="pr-diff-inline-input"]',
    );
    expect(inlineInput?.value).toContain('Check magic number');
    expect(inlineInput?.value).toContain('Changing x to 2 may affect callers.');
    expect(inlineInput?.value).toContain('Document why 2 is used.');
    expect(addCommentCalls).toBe(0);

    // 2. Review this file on overflow file clears Too large badge
    expect(el.querySelector('[data-testid="pr-diff-file-too-large"]')).not.toBeNull();
    const hugeSection = el.querySelector<HTMLElement>('[data-testid="pr-diff-file-src/huge.ts"]');
    hugeSection?.querySelector<HTMLButtonElement>('[data-testid="pr-diff-review-file"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    expect(reviewFileCalls).toEqual(['src/huge.ts']);
    expect(el.querySelector('[data-testid="pr-diff-file-too-large"]')).toBeNull();
    expect(hugeSection?.textContent).toContain('Reviewed huge.ts thoroughly.');

    // 3. Reference in Session on a Finding
    el.querySelector<HTMLButtonElement>('[data-testid="pr-finding-reference-session"]')?.click();
    fixture.detectChanges();

    const findingAction = prState.consumeSessionAction();
    expect(findingAction?._tag).toBe('referenceInSession');
    if (findingAction?._tag === 'referenceInSession') {
      expect(findingAction.attachment.path).toBe('src/app.ts');
      expect(findingAction.attachment.line).toBe(2);
      expect(findingAction.attachment.title).toContain('Check magic number');
    }

    // 4. Deep review in Session on PR Summary (re-open PR page after Reference in Session closed it)
    prState.openPrPage(projectId, detail.ref.number);
    await flush(fixture);
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    await flush(fixture);
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="pr-meta-review-deep-session"]')?.click();
    fixture.detectChanges();

    const deepAction = prState.consumeSessionAction();
    expect(deepAction?._tag).toBe('referenceInSession');
    if (deepAction?._tag === 'referenceInSession') {
      expect(deepAction.attachment.title).toContain('Meta-review');
    }
  });

  it('supports J/K, M, R, V keyboard shortcuts in Changes view and suppresses them in inputs and modals', async () => {
    const summary = makeSummary(91);
    const detail = makeDetail(summary);
    const diff = makeDiff(summary);
    const available: ProjectPullRequestsState = {
      _tag: 'Available',
      projectId,
      repo,
      targetRemoteName: 'origin',
      headRemoteName: 'origin',
      capabilities,
      accountStatus: 'connected',
      syncStatus: { status: 'idle' },
      lastSyncedAt: Timestamp.make(5_000),
      summaries: [summary],
      worktreeLinks: {},
    };
    const metaRecord: MetaReviewRecord = {
      headSha: summary.headSha,
      generatedAt: Timestamp.make(5_500),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4-5',
      summary: {
        overview: 'Keyboard nav test review.',
        riskLevel: 'low',
        verificationChecklist: ['Check shortcuts'],
      },
      files: [
        {
          path: 'src/app.ts',
          priority: 'needs-review',
          brief: 'Updates x.',
          findings: [
            {
              id: 'f-key-1',
              severity: 'warning',
              category: 'correctness',
              status: 'new',
              title: 'Verify constant value',
              explanation: 'Ensure x=2 is intended.',
              anchor: { side: 'RIGHT', startLine: 2, endLine: 2 },
            },
          ],
        },
      ],
    };

    const viewedCalls: Array<{ path: string; viewed: boolean }> = [];
    const fixture = setupPage(available, {
      getDetail: () => Effect.succeed(detail),
      getDiff: () => Effect.succeed(diff),
      getMetaReview: () => Effect.succeed({ current: metaRecord, latest: metaRecord }),
      setFileViewed: ({ path, viewed }) => {
        viewedCalls.push({ path, viewed });
      },
    });
    await flush(fixture);
    fixture.detectChanges();

    const keymap = TestBed.inject(Keymap);
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-testid="pr-list-item-91"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-testid="pr-tab-files"]')?.click();
    await flush(fixture);
    fixture.detectChanges();

    // Bottom shortcut strip is rendered
    const strip = el.querySelector('[data-testid="pr-changes-shortcut-strip"]');
    expect(strip).not.toBeNull();
    expect(strip?.textContent).toContain('Files');
    expect(strip?.textContent).toContain('Next finding');
    expect(strip?.textContent).toContain('Guided/Raw');
    expect(strip?.textContent).toContain('Viewed');

    const dispatchKey = (key: string, target: EventTarget = document.body) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      fixture.detectChanges();
    };

    // J advances active file to assets/logo.png; K steps back to src/app.ts
    dispatchKey('j');
    expect(
      el
        .querySelector('[data-testid="pr-triage-file-assets/logo.png"]')
        ?.getAttribute('data-active'),
    ).toBe('true');

    dispatchKey('k');
    expect(
      el.querySelector('[data-testid="pr-triage-file-src/app.ts"]')?.getAttribute('data-active'),
    ).toBe('true');

    // R toggles Guided -> Raw -> Guided
    expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).not.toBeNull();
    dispatchKey('r');
    expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).toBeNull();
    dispatchKey('r');
    expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).not.toBeNull();

    // M jumps to the finding in src/app.ts (even after navigating to assets/logo.png)
    dispatchKey('j');
    expect(
      el
        .querySelector('[data-testid="pr-triage-file-assets/logo.png"]')
        ?.getAttribute('data-active'),
    ).toBe('true');
    dispatchKey('m');
    expect(
      el.querySelector('[data-testid="pr-triage-file-src/app.ts"]')?.getAttribute('data-active'),
    ).toBe('true');

    // V toggles Viewed on the active file
    dispatchKey('v');
    await flush(fixture);
    expect(viewedCalls).toEqual([{ path: 'src/app.ts', viewed: true }]);

    // Suppressed when target is an input/textarea
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    try {
      dispatchKey('r', textarea);
      expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).not.toBeNull();
      dispatchKey('v', textarea);
      expect(viewedCalls.length).toBe(1);
    } finally {
      textarea.remove();
    }

    // Suppressed when a modal is open via Keymap.pushModal
    const releaseModal = keymap.pushModal();
    try {
      dispatchKey('r');
      expect(el.querySelector('[data-testid="pr-meta-review-summary"]')).not.toBeNull();
      dispatchKey('v');
      expect(viewedCalls.length).toBe(1);
    } finally {
      releaseModal();
    }
  });
});
