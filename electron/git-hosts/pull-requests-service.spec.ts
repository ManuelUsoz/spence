import { it } from '@effect/vitest';
import { Duration, Effect, Layer, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect } from 'vitest';
import { ProjectId, type Project } from '../../src/shared/projects/projects.rpc';
import {
  CommentId,
  GitHostError,
  PullRequestNumber,
  ReviewId,
  ReviewThreadId,
  type HostAccount,
  type HostAccountsState,
  type PullRequestDetail,
  type PullRequestDiff,
  type PullRequestSummary,
  type RemoteRepoRef,
} from '../../src/shared/pull-requests/pull-requests.rpc';
import type { MetaReviewRecord } from '../../src/shared/pull-requests/meta-review';
import {
  DEFAULT_PULL_REQUEST_SETTINGS,
  type Settings as AppSettings,
} from '../../src/shared/settings/settings.rpc';
import { AcpClient } from '../acp/acpSessionManager';
import { Projects } from '../projects/projects';
import { Settings } from '../settings/settings';
import { layerWindowFocus, WindowFocus } from '../sessions/window-focus';
import { layerStore } from '../store/store';
import { layerGitHostRegistry, type GitHost } from './git-host';
import { GITHUB_CAPABILITIES } from './github-adapter';
import { HostAuth, type HostAuthShape } from './host-auth';
import { layerPrStore, PrStore, type StoredProjectSummaries } from './pr-store';
import {
  layerPullRequestsService,
  LocalBranchCoordinator,
  ProjectGitInspector,
  PullRequestsService,
  WorktreeSessionChecker,
  type InspectedWorktree,
  type LocalBranchCoordinatorShape,
  type WorktreeSessionCheckerShape,
} from './pull-requests-service';

const repo: RemoteRepoRef = { host: 'github', canonicalPath: 'org/repo' };
const projectId = ProjectId.make('proj-1');

const sampleProject: Project = {
  id: projectId,
  name: 'spence',
  path: '/tmp/spence',
  addedAt: 1_000,
  lastUsedAt: 1_000,
  settings: {},
  folderMissing: false,
};

const makeSummary = (num: number, overrides?: Partial<PullRequestSummary>): PullRequestSummary => ({
  ref: { repo, number: PullRequestNumber.make(num) },
  title: `PR #${num}`,
  state: 'open',
  author: { login: 'alice', displayName: 'Alice', avatarUrl: null },
  headRef: 'feat/x',
  headSha: `sha-${num}`,
  headRepo: repo,
  baseRef: 'main',
  updatedAt: 2_000 + num,
  url: `https://github.com/org/repo/pull/${num}`,
  checkRollup: 'passing',
  reviewDecision: 'none',
  commentCount: 0,
  unresolvedThreadCount: 0,
  viewerRoles: [],
  isCrossRepo: false,
  ...overrides,
});

const makeDetail = (num: number, overrides?: Partial<PullRequestDetail>): PullRequestDetail => ({
  ...makeSummary(num),
  body: 'body',
  mergeState: 'clean',
  autoMergeEnabled: false,
  labels: [],
  reviewers: [],
  assignees: [],
  milestone: null,
  repoLabels: [],
  repoMilestones: [],
  collaborators: [],
  checks: [],
  reviews: [],
  reviewThreads: [],
  comments: [],
  actions: {
    canUpdate: true,
    canMerge: true,
    canReview: true,
    canApproveOrRequestChanges: true,
    canResolveThreads: true,
    allowedMergeMethods: ['merge', 'squash'],
  },
  revision: { headSha: `sha-${num}`, updatedAt: 2_000 + num },
  ...overrides,
});

const connectedAccount: HostAccount = {
  host: 'github',
  handle: 'alice',
  displayName: 'Alice',
  avatarUrl: null,
  authMethod: 'pat',
  scopes: ['repo', 'read:org'],
  status: 'connected',
  statusDetail: null,
  persistMode: 'secure',
  updatedAt: 1_000,
};

const makeHarness = (options: {
  readonly storeRoot: string;
  readonly listForRepo: GitHost['listForRepo'];
  readonly getDetail?: GitHost['getDetail'];
  readonly getSummaryByNumber?: GitHost['getSummaryByNumber'];
  readonly merge?: GitHost['merge'];
  readonly setAutoMerge?: GitHost['setAutoMerge'];
  readonly worktrees?: ReadonlyArray<InspectedWorktree>;
  readonly localBranchCoordinator?: LocalBranchCoordinatorShape;
  readonly sessionChecker?: WorktreeSessionCheckerShape;
  readonly autoUpdateBaseBranchAfterMerge?: boolean;
  readonly update?: GitHost['update'];
  readonly addComment?: GitHost['addComment'];
  readonly editComment?: GitHost['editComment'];
  readonly deleteComment?: GitHost['deleteComment'];
  readonly submitReview?: GitHost['submitReview'];
  readonly deletePendingReview?: GitHost['deletePendingReview'];
  readonly resolveThread?: GitHost['resolveThread'];
  readonly unresolveThread?: GitHost['unresolveThread'];
  readonly getDiff?: GitHost['getDiff'];
}) => {
  let accountStatus: HostAccount['status'] = 'connected';
  const fakeAuth: HostAuthShape = {
    getAccounts: Effect.sync((): HostAccountsState => ({
      accounts: [{ ...connectedAccount, status: accountStatus }],
      secretStorageAvailable: true,
    })),
    startDeviceFlow: () => Effect.die('unused'),
    pollDeviceFlow: () => Effect.die('unused'),
    cancelDeviceFlow: () => Effect.void,
    connectPat: () => Effect.die('unused'),
    checkGhCli: () => Effect.die('unused'),
    importGhCli: () => Effect.die('unused'),
    verify: () => Effect.die('unused'),
    markNeedsReconnect: (_host, _detail) =>
      Effect.sync(() => {
        accountStatus = 'needs-reconnect';
      }),
    disconnect: () => Effect.void,
    withToken: (_host, use) => use('tok'),
  };

  const fakeHost: GitHost = {
    kind: 'github',
    capabilities: GITHUB_CAPABILITIES,
    parseRemoteUrl: () => repo,
    listForRepo: options.listForRepo,
    getSummaryByNumber:
      options.getSummaryByNumber ?? (({ number }) => Effect.succeed(makeSummary(Number(number)))),
    getDetail:
      options.getDetail ??
      (({ number }) => Effect.succeed({ notModified: false, detail: makeDetail(Number(number)) })),
    getDiff:
      options.getDiff ??
      (({ number, headSha, baseSha }) =>
        Effect.succeed({ ref: { repo, number }, headSha, baseSha, files: [] })),
    create: ({ title, head, base, draft }) =>
      Effect.succeed(
        makeSummary(101, {
          title,
          headRef: head,
          baseRef: base,
          state: draft ? 'draft' : 'open',
        }),
      ),
    merge:
      options.merge ??
      (({ number }) => Effect.succeed(makeDetail(Number(number), { state: 'merged' }))),
    setAutoMerge:
      options.setAutoMerge ??
      (({ number, enabled }) =>
        Effect.succeed(makeDetail(Number(number), { autoMergeEnabled: enabled }))),
    update:
      options.update ??
      (({ currentDetail, patch }) =>
        Effect.succeed({
          ...currentDetail,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.body !== undefined ? { body: patch.body } : {}),
        })),
    addComment: options.addComment ?? (() => Effect.die('unused')),
    editComment: options.editComment ?? (() => Effect.die('unused')),
    deleteComment: options.deleteComment ?? (() => Effect.die('unused')),
    submitReview: options.submitReview ?? (() => Effect.die('unused')),
    deletePendingReview: options.deletePendingReview ?? (() => Effect.die('unused')),
    resolveThread: options.resolveThread ?? (() => Effect.die('unused')),
    unresolveThread: options.unresolveThread ?? (() => Effect.die('unused')),
    clearEtags: () => Effect.void,
  };

  const fakeProjects = Layer.succeed(Projects, {
    list: Effect.succeed([sampleProject]),
    add: Effect.die('unused'),
    addFolder: () => Effect.die('unused'),
    rename: () => Effect.die('unused'),
    remove: () => Effect.void,
    locate: () => Effect.die('unused'),
    locateFolder: () => Effect.die('unused'),
    check: (id) =>
      id === projectId ? Effect.succeed(sampleProject) : Effect.die('unknown project'),
    worktreeAnchor: () => Effect.die('unused'),
    rememberWorktreeAnchor: () => Effect.die('unused'),
    createCustomGroup: () => Effect.die('unused'),
    renameCustomGroup: () => Effect.die('unused'),
    deleteCustomGroup: () => Effect.die('unused'),
    reorderCustomGroups: () => Effect.die('unused'),
    setSettings: () => Effect.die('unused'),
    touch: () => Effect.void,
  });

  const fakeInspector = Layer.succeed(ProjectGitInspector, {
    inspectProject: () =>
      Effect.succeed({
        _tag: 'Available' as const,
        remotesOutput: 'origin\thttps://github.com/org/repo.git (fetch)\n',
        worktrees: options.worktrees ?? [
          {
            key: '/tmp/spence',
            branch: 'feat/x',
            headSha: 'sha-1',
            isDetached: false,
          },
        ],
      }),
  });

  const fakeLocalCoordinator = Layer.succeed(
    LocalBranchCoordinator,
    options.localBranchCoordinator ?? {
      isWorktreeClean: () => Effect.succeed(true),
      pullFastForward: () => Effect.succeed({ _tag: 'Done', detail: 'Already up to date.' }),
      fetchBranchFastForward: () => Effect.succeed({ _tag: 'Done', detail: 'Fetched.' }),
      checkoutBranch: () => Effect.succeed({ _tag: 'Done', detail: 'Switched.' }),
    },
  );

  const fakeSessionChecker = Layer.succeed(
    WorktreeSessionChecker,
    options.sessionChecker ?? {
      hasRunningSession: () => Effect.succeed(false),
    },
  );

  const fakeSettings = Layer.succeed(Settings, {
    get: Effect.succeed({
      pullRequests: {
        ...DEFAULT_PULL_REQUEST_SETTINGS,
        autoUpdateBaseBranchAfterMerge: options.autoUpdateBaseBranchAfterMerge ?? true,
      },
    } as AppSettings),
    update: () => Effect.die('unused'),
    changes: undefined as never,
  });

  const base = Layer.mergeAll(
    layerStore(options.storeRoot),
    layerWindowFocus,
    Layer.succeed(HostAuth, fakeAuth),
    layerGitHostRegistry([fakeHost]),
    fakeProjects,
    fakeInspector,
    fakeLocalCoordinator,
    fakeSessionChecker,
    fakeSettings,
  );
  const summariesMap = new Map<ProjectId, StoredProjectSummaries>();
  const detailsMap = new Map<string, PullRequestDetail>();
  const diffsMap = new Map<string, PullRequestDiff>();
  const metaReviewsMap = new Map<string, MetaReviewRecord[]>();
  const viewedMap = new Map<
    string,
    Record<string, { readonly patchHash: string; readonly viewedAt: number }>
  >();
  const prStoreLayer = Layer.succeed(PrStore, {
    loadSummaries: (pid) => Effect.sync(() => summariesMap.get(pid) ?? null),
    saveSummaries: (pid, data) => Effect.sync(() => void summariesMap.set(pid, data)),
    getDetail: (pid, num) => Effect.sync(() => detailsMap.get(`${pid}:${num}`) ?? null),
    saveDetail: (pid, detail) =>
      Effect.sync(() => void detailsMap.set(`${pid}:${detail.ref.number}`, detail)),
    getDiff: (pid, num, sha) => Effect.sync(() => diffsMap.get(`${pid}:${num}:${sha}`) ?? null),
    putDiff: (pid, diff) =>
      Effect.sync(() => void diffsMap.set(`${pid}:${diff.ref.number}:${diff.headSha}`, diff)),
    getMetaReview: (pid, num, sha) =>
      Effect.sync(() => {
        const list = metaReviewsMap.get(`${pid}:${num}`) ?? [];
        const current = list.find((r) => r.headSha === sha) ?? null;
        const latest = list[list.length - 1] ?? null;
        return { current, latest };
      }),
    saveMetaReview: (pid, num, record) =>
      Effect.sync(() => {
        const key = `${pid}:${num}`;
        const prev = (metaReviewsMap.get(key) ?? []).filter((r) => r.headSha !== record.headSha);
        metaReviewsMap.set(key, [...prev, record].slice(-2));
      }),
    getViewedFiles: (pid, num) =>
      Effect.sync(() => ({ ...(viewedMap.get(`${pid}:${num}`) ?? {}) })),
    setFileViewed: (pid, num, filePath, entry) =>
      Effect.sync(() => {
        const key = `${pid}:${num}`;
        const next = { ...(viewedMap.get(key) ?? {}) };
        if (entry === null) {
          delete next[filePath];
        } else {
          next[filePath] = entry;
        }
        viewedMap.set(key, next);
      }),
    evictProject: (pid) =>
      Effect.sync(() => {
        summariesMap.delete(pid);
        for (const key of viewedMap.keys()) {
          if (key.startsWith(`${pid}:`)) viewedMap.delete(key);
        }
      }),
    evictAll: () =>
      Effect.sync(() => {
        summariesMap.clear();
        detailsMap.clear();
        diffsMap.clear();
        viewedMap.clear();
      }),
  });
  return layerPullRequestsService.pipe(Layer.provideMerge(Layer.mergeAll(base, prStoreLayer)));
};

describe('PullRequestsService polling & lifecycle', () => {
  it.effect(
    'polls at 60s on PR page, 3m in Session view, and 20s for pending-check details, pausing on blur with 30s focus cooldown',
    () =>
      Effect.gen(function* () {
        const storeRoot = yield* Effect.promise(() =>
          mkdtemp(path.join(tmpdir(), 'spence-pr-svc-')),
        );
        let listCalls = 0;
        let detailCalls = 0;

        const layer = makeHarness({
          storeRoot,
          listForRepo: () =>
            Effect.sync(() => {
              listCalls += 1;
              return {
                notModified: false,
                summaries: [makeSummary(1, { checkRollup: 'pending' })],
              };
            }),
          getDetail: () =>
            Effect.sync(() => {
              detailCalls += 1;
              return {
                notModified: false,
                detail: makeDetail(1, { checkRollup: 'pending' }),
              };
            }),
        });

        yield* Effect.gen(function* () {
          const focus = yield* WindowFocus;
          const svc = yield* PullRequestsService;

          // Focus window & open PR page
          yield* focus.setFocused(true);
          yield* svc.setActiveView({
            projectId,
            prPageOpen: true,
            activePrNumber: PullRequestNumber.make(1),
          });
          yield* svc.getDetail(projectId, PullRequestNumber.make(1), true);
          detailCalls = 0;
          yield* TestClock.adjust(Duration.millis(10));
          const initialList = listCalls;
          expect(initialList).toBeGreaterThanOrEqual(1);

          // 20s ticks: pending-check detail poll fires
          yield* TestClock.adjust(Duration.seconds(20));
          expect(detailCalls).toBeGreaterThanOrEqual(1);

          // 60s total: summary poll fires on PR page
          yield* TestClock.adjust(Duration.seconds(40));
          expect(listCalls).toBeGreaterThan(initialList);
          const listAfter60s = listCalls;
          const detailAfter60s = detailCalls;

          // Blur window: no polls fire even after 5 minutes
          yield* focus.setFocused(false);
          yield* TestClock.adjust(Duration.minutes(5));
          expect(listCalls).toBe(listAfter60s);
          expect(detailCalls).toBe(detailAfter60s);

          // Re-focus after 5m (> 30s cooldown): immediate refresh fires
          yield* focus.setFocused(true);
          yield* TestClock.adjust(Duration.millis(10));
          expect(listCalls).toBe(listAfter60s + 1);
          const listAfterRefocus = listCalls;

          // Blur & re-focus within 10s (< 30s cooldown): does NOT refresh
          yield* focus.setFocused(false);
          yield* TestClock.adjust(Duration.seconds(10));
          yield* focus.setFocused(true);
          yield* TestClock.adjust(Duration.millis(10));
          expect(listCalls).toBe(listAfterRefocus);

          // Switch to Session view (prPageOpen: false): cadence becomes 3m (no poll at 60s, poll at 3m)
          yield* svc.setActiveView({
            projectId,
            prPageOpen: false,
            activePrNumber: null,
          });
          yield* TestClock.adjust(Duration.millis(1));
          yield* TestClock.adjust(Duration.seconds(60));
          expect(listCalls).toBe(listAfterRefocus);
          yield* TestClock.adjust(Duration.minutes(2));
          yield* TestClock.adjust(Duration.millis(10));
          expect(listCalls).toBe(listAfterRefocus + 1);
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
        );
      }),
  );

  it.effect('suspends polling on RateLimited until resetAt and supports lookupByNumber pins', () =>
    Effect.gen(function* () {
      const storeRoot = yield* Effect.promise(() =>
        mkdtemp(path.join(tmpdir(), 'spence-pr-rate-')),
      );
      let listCalls = 0;
      let shouldRateLimit = true;

      const layer = makeHarness({
        storeRoot,
        listForRepo: () =>
          Effect.gen(function* () {
            listCalls += 1;
            if (shouldRateLimit) {
              return yield* new GitHostError({
                reason: 'RateLimited',
                detail: 'API rate limit exceeded',
                resetAt: 120_000,
              });
            }
            return { notModified: false, summaries: [makeSummary(1)] };
          }),
      });

      yield* Effect.gen(function* () {
        const focus = yield* WindowFocus;
        const svc = yield* PullRequestsService;
        yield* focus.setFocused(true);
        yield* svc.setActiveView({ projectId, prPageOpen: true, activePrNumber: null });
        yield* TestClock.adjust(Duration.millis(10));

        const state1 = yield* svc.getProjectState(projectId);
        expect(state1._tag).toBe('Available');
        if (state1._tag === 'Available') {
          expect(state1.syncStatus.status).toBe('rate-limited');
          expect(state1.syncStatus.resetAt).toBe(120_000);
        }

        const callsAtRateLimit = listCalls;
        // At 60s, still before resetAt (120s), polling is suspended
        yield* TestClock.adjust(Duration.seconds(60));
        expect(listCalls).toBe(callsAtRateLimit);

        // Non-pinning lookup returns summary without pinning into project summaries
        const unpinned = yield* svc.lookupByNumber(projectId, PullRequestNumber.make(77), {
          pin: false,
        });
        expect(unpinned.ref.number).toBe(77);
        expect(unpinned.isPinned).not.toBe(true);
        const stateAfterUnpinned = yield* svc.getProjectState(projectId);
        if (stateAfterUnpinned._tag === 'Available') {
          expect(stateAfterUnpinned.summaries.some((s) => s.ref.number === 77)).toBe(false);
        }

        // Pin #99 on demand
        const pinned = yield* svc.lookupByNumber(projectId, PullRequestNumber.make(99));
        expect(pinned.isPinned).toBe(true);
        const stateAfterPin = yield* svc.getProjectState(projectId);
        if (stateAfterPin._tag === 'Available') {
          expect(stateAfterPin.summaries.some((s) => s.ref.number === 99)).toBe(true);
        }

        // Unpin #99
        yield* svc.unpinNumber(projectId, PullRequestNumber.make(99));
        const stateAfterUnpin = yield* svc.getProjectState(projectId);
        if (stateAfterUnpin._tag === 'Available') {
          expect(stateAfterUnpin.summaries.some((s) => s.ref.number === 99)).toBe(false);
        }

        // Past resetAt (120s): polling resumes
        shouldRateLimit = false;
        yield* TestClock.adjust(Duration.seconds(65));
        expect(listCalls).toBeGreaterThan(callsAtRateLimit);
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
      );
    }),
  );

  it.effect('prepareCreate detects blockers and create pushes once then skips push on retry', () =>
    Effect.gen(function* () {
      const execFileAsync = promisify(execFile);
      const runGitCmd = (cwd: string, ...args: string[]) =>
        execFileAsync('git', args, { cwd, windowsHide: true }).then((r) => r.stdout.trimEnd());

      const root = yield* Effect.promise(() =>
        mkdtemp(path.join(tmpdir(), 'spence-pr-svc-create-')),
      );
      const storeRoot = path.join(root, 'store');
      const bare = path.join(root, 'origin.git');
      const work = path.join(root, 'work');
      yield* Effect.promise(async () => {
        await runGitCmd(root, 'init', '--bare', bare);
        await runGitCmd(root, 'clone', bare, work);
        await runGitCmd(work, 'config', 'user.email', 'test@spence.local');
        await runGitCmd(work, 'config', 'user.name', 'Spence Test');
        await runGitCmd(work, 'checkout', '-b', 'main');
        await writeFile(path.join(work, 'README.md'), 'init\n');
        await runGitCmd(work, 'add', 'README.md');
        await runGitCmd(work, 'commit', '-m', 'init');
        await runGitCmd(work, 'push', '-u', 'origin', 'main');
        await runGitCmd(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
        await runGitCmd(work, 'remote', 'set-head', 'origin', 'main');
      });

      let createAttempts = 0;
      const fakeHost: GitHost = {
        kind: 'github',
        capabilities: GITHUB_CAPABILITIES,
        parseRemoteUrl: () => repo,
        listForRepo: () => Effect.succeed({ notModified: false, summaries: [] }),
        getSummaryByNumber: ({ number }) => Effect.succeed(makeSummary(Number(number))),
        getDetail: ({ number }) =>
          Effect.succeed({ notModified: false, detail: makeDetail(Number(number)) }),
        getDiff: ({ number, headSha, baseSha }) =>
          Effect.succeed({ ref: { repo, number }, headSha, baseSha, files: [] }),
        create: ({ title, head, base, draft }) =>
          Effect.suspend(() => {
            createAttempts += 1;
            if (createAttempts === 1) {
              return Effect.fail(
                new GitHostError({ reason: 'HostError', detail: 'Transient API failure' }),
              );
            }
            return Effect.succeed(
              makeSummary(202, {
                title,
                headRef: head,
                baseRef: base,
                state: draft ? 'draft' : 'open',
              }),
            );
          }),
        merge: () => Effect.die('unused'),
        setAutoMerge: () => Effect.die('unused'),
        clearEtags: () => Effect.void,
        update: () => Effect.die('unused'),
        addComment: () => Effect.die('unused'),
        editComment: () => Effect.die('unused'),
        deleteComment: () => Effect.die('unused'),
        submitReview: () => Effect.die('unused'),
        deletePendingReview: () => Effect.die('unused'),
        resolveThread: () => Effect.die('unused'),
        unresolveThread: () => Effect.die('unused'),
      };

      const repoProject: Project = { ...sampleProject, path: work };
      const layer = layerPullRequestsService.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(Projects, {
              list: Effect.succeed([repoProject]),
              check: () => Effect.succeed(repoProject),
              add: Effect.die('unused'),
              addFolder: () => Effect.die('unused'),
              rename: () => Effect.die('unused'),
              remove: () => Effect.void,
              locate: () => Effect.die('unused'),
              locateFolder: () => Effect.die('unused'),
              worktreeAnchor: () => Effect.die('unused'),
              rememberWorktreeAnchor: () => Effect.die('unused'),
              createCustomGroup: () => Effect.die('unused'),
              renameCustomGroup: () => Effect.die('unused'),
              deleteCustomGroup: () => Effect.die('unused'),
              reorderCustomGroups: () => Effect.die('unused'),
              setSettings: () => Effect.die('unused'),
              touch: () => Effect.void,
            }),
            Layer.succeed(ProjectGitInspector, {
              inspectProject: () =>
                Effect.succeed({
                  _tag: 'Available',
                  remotesOutput: 'origin\thttps://github.com/org/repo.git (fetch)\n',
                  worktrees: [{ key: work, branch: 'feat/p1', headSha: 'abc', isDetached: false }],
                }),
            }),
            layerGitHostRegistry([fakeHost]),
            Layer.succeed(HostAuth, {
              getAccounts: Effect.succeed({
                accounts: [connectedAccount],
                secretStorageAvailable: true,
              }),
              startDeviceFlow: () => Effect.die('unused'),
              pollDeviceFlow: () => Effect.die('unused'),
              cancelDeviceFlow: () => Effect.void,
              connectPat: () => Effect.die('unused'),
              checkGhCli: () => Effect.die('unused'),
              importGhCli: () => Effect.die('unused'),
              verify: () => Effect.die('unused'),
              disconnect: () => Effect.void,
              markNeedsReconnect: () => Effect.void,
              withToken: (_host, fn) => fn('tok'),
            }),
            layerPrStore.pipe(Layer.provide(layerStore(storeRoot))),
            layerWindowFocus,
          ),
        ),
      );

      return yield* Effect.gen(function* () {
        const svc = yield* PullRequestsService;

        // Zero commits ahead on main -> blocker
        const prepZero = yield* svc.prepareCreate({ projectId });
        expect(prepZero.blockers.some((b) => b.reason === 'ZeroCommitsAhead')).toBe(true);

        // Create feature branch with 1 unpushed commit
        yield* Effect.promise(async () => {
          await runGitCmd(work, 'checkout', '-b', 'feat/p1');
          await writeFile(path.join(work, 'f.ts'), 'export const x = 1;\n');
          await runGitCmd(work, 'add', 'f.ts');
          await runGitCmd(work, 'commit', '-m', 'feat: p1');
        });

        const prepReady = yield* svc.prepareCreate({ projectId });
        expect(prepReady.blockers).toEqual([]);
        expect(prepReady.needsPush).toBe(true);
        expect(prepReady.headRef).toBe('feat/p1');

        // First create attempt: pushes to origin, then GitHost.create fails
        const firstExit = yield* Effect.exit(
          svc.create({
            projectId,
            title: 'Feat P1',
            body: 'Body',
            baseRef: 'main',
            headRef: 'feat/p1',
            draft: false,
            pushFirst: true,
          }),
        );
        expect(firstExit._tag).toBe('Failure');

        // Verify push actually landed in bare origin
        const remoteRef = yield* Effect.promise(() =>
          runGitCmd(bare, 'rev-parse', '--verify', 'refs/heads/feat/p1'),
        );
        expect(remoteRef.length).toBeGreaterThan(10);

        // Delete remote branch in bare repo to prove retry skips git push for same headSha
        yield* Effect.promise(() => runGitCmd(bare, 'branch', '-D', 'feat/p1'));

        const created = yield* svc.create({
          projectId,
          title: 'Feat P1',
          body: 'Body',
          baseRef: 'main',
          headRef: 'feat/p1',
          draft: false,
          pushFirst: true,
        });
        expect(created.ref.number).toBe(202);
        // Bare branch should still be absent because push was skipped on retry
        const stillMissing = yield* Effect.promise(() =>
          runGitCmd(bare, 'rev-parse', '--verify', 'refs/heads/feat/p1').catch(() => 'missing'),
        );
        expect(stillMissing).toBe('missing');
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(Effect.promise(() => rm(root, { recursive: true, force: true }))),
      );
    }),
  );

  it.effect(
    'merges PR, auto-updates clean idle base worktree via pull, ref-only via fetch, and refuses dirty/busy',
    () =>
      Effect.gen(function* () {
        const storeRoot = yield* Effect.promise(() =>
          mkdtemp(path.join(tmpdir(), 'spence-pr-merge-svc-')),
        );
        const pullCalls: string[] = [];
        const fetchCalls: Array<{ folder: string; remote: string; branch: string }> = [];
        const checkoutCalls: Array<{ folder: string; branch: string }> = [];
        const cleanMap: Record<string, boolean> = {
          '/tmp/spence-main': true,
          '/tmp/spence-feat': true,
        };
        const busyMap: Record<string, boolean> = {
          '/tmp/spence-main': false,
          '/tmp/spence-feat': false,
        };
        const worktrees: InspectedWorktree[] = [
          { key: '/tmp/spence-main', branch: 'main', headSha: 'sha-main', isDetached: false },
          { key: '/tmp/spence-feat', branch: 'feat/x', headSha: 'sha-1', isDetached: false },
        ];

        const layer = makeHarness({
          storeRoot,
          listForRepo: () => Effect.succeed({ notModified: false, summaries: [makeSummary(1)] }),
          worktrees,
          localBranchCoordinator: {
            isWorktreeClean: (folder) => Effect.succeed(cleanMap[folder] ?? true),
            pullFastForward: (folder) =>
              Effect.sync(() => {
                pullCalls.push(folder);
                return { _tag: 'Done' as const, detail: 'Fast-forwarded' };
              }),
            fetchBranchFastForward: (folder, remote, branch) =>
              Effect.sync(() => {
                fetchCalls.push({ folder, remote, branch });
                return { _tag: 'Done' as const, detail: 'Fetched ref' };
              }),
            checkoutBranch: (folder, branch) =>
              Effect.sync(() => {
                checkoutCalls.push({ folder, branch });
                return { _tag: 'Done' as const, detail: 'Switched' };
              }),
          },
          sessionChecker: {
            hasRunningSession: (_pid, wt) => Effect.succeed(busyMap[wt] ?? false),
          },
        });

        yield* Effect.gen(function* () {
          const svc = yield* PullRequestsService;
          yield* svc.refreshProject(projectId);

          // 1. Merge with base branch checked out in clean, idle worktree -> pull --ff-only
          const res1 = yield* svc.merge({
            projectId,
            number: PullRequestNumber.make(1),
            expectedHeadSha: 'sha-1',
            method: 'squash',
          });
          expect(res1.detail.state).toBe('merged');
          expect(res1.baseUpdate).toMatchObject({
            _tag: 'Updated',
            strategy: 'pull',
            baseRef: 'main',
            worktreePath: '/tmp/spence-main',
          });
          expect(pullCalls).toEqual(['/tmp/spence-main']);

          // 2. Dirty base worktree -> Skipped(Dirty)
          cleanMap['/tmp/spence-main'] = false;
          const dirtyUpdate = yield* svc.updateLocalBaseBranch(projectId, 'main');
          expect(dirtyUpdate).toMatchObject({ _tag: 'Skipped', reason: 'Dirty' });
          expect(pullCalls).toHaveLength(1);

          // 3. Busy base worktree -> Skipped(Busy)
          cleanMap['/tmp/spence-main'] = true;
          busyMap['/tmp/spence-main'] = true;
          const busyUpdate = yield* svc.updateLocalBaseBranch(projectId, 'main');
          expect(busyUpdate).toMatchObject({ _tag: 'Skipped', reason: 'Busy' });
          expect(pullCalls).toHaveLength(1);

          // 4. Switch to base branch refused when checked out elsewhere
          const switchBlocked = yield* svc.switchToBaseBranch(
            projectId,
            '/tmp/spence-feat',
            'main',
          );
          expect(switchBlocked).toMatchObject({
            _tag: 'Rejected',
            reason: 'CheckedOutElsewhere',
          });

          // 5. When base branch is not checked out in any worktree -> fetch <remote> <base>:<base>
          worktrees.splice(0, 1); // remove /tmp/spence-main
          const fetchUpdate = yield* svc.updateLocalBaseBranch(projectId, 'main');
          expect(fetchUpdate).toMatchObject({
            _tag: 'Updated',
            strategy: 'fetch',
            baseRef: 'main',
            worktreePath: null,
          });
          expect(fetchCalls).toEqual([{ folder: '/tmp/spence', remote: 'origin', branch: 'main' }]);

          // 6. Switch to base branch succeeds on clean, idle merged worktree
          const switched = yield* svc.switchToBaseBranch(projectId, '/tmp/spence-feat', 'main');
          expect(switched).toMatchObject({
            _tag: 'Switched',
            baseRef: 'main',
            worktreePath: '/tmp/spence-feat',
          });
          expect(checkoutCalls).toEqual([{ folder: '/tmp/spence-feat', branch: 'main' }]);
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
        );
      }),
  );

  it.effect(
    'detects field-level conflicts on update when edited field changed remotely, but allows edits when only unrelated fields changed',
    () =>
      Effect.gen(function* () {
        const storeRoot = yield* Effect.promise(() =>
          mkdtemp(path.join(tmpdir(), 'spence-pr-update-')),
        );
        const num = PullRequestNumber.make(10);
        const initial = makeDetail(10, {
          title: 'Original title',
          body: 'Original body',
          updatedAt: 1_000,
          revision: { headSha: 'sha-10', updatedAt: 1_000 },
        });
        let remote = initial;
        let updateCalls = 0;

        const layer = makeHarness({
          storeRoot,
          listForRepo: () => Effect.succeed({ notModified: false, summaries: [makeSummary(10)] }),
          getDetail: () => Effect.succeed({ notModified: false, detail: remote }),
          update: ({ currentDetail, patch }) => {
            updateCalls += 1;
            const next: PullRequestDetail = {
              ...currentDetail,
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.body !== undefined ? { body: patch.body } : {}),
              updatedAt: currentDetail.updatedAt + 100,
              revision: {
                headSha: currentDetail.headSha,
                updatedAt: currentDetail.updatedAt + 100,
              },
            };
            remote = next;
            return Effect.succeed(next);
          },
        });

        yield* Effect.gen(function* () {
          const svc = yield* PullRequestsService;
          const loaded = yield* svc.getDetail(projectId, num);
          expect(loaded.title).toBe('Original title');

          // Remote changes ONLY body (unrelated to user's title edit)
          remote = {
            ...initial,
            body: 'Remote edited body',
            updatedAt: 2_000,
            revision: { headSha: 'sha-10', updatedAt: 2_000 },
          };

          const updated = yield* svc.update({
            projectId,
            number: num,
            revision: loaded.revision,
            patch: { title: 'My new title' },
          });
          expect(updated.title).toBe('My new title');
          expect(updated.body).toBe('Remote edited body');
          expect(updateCalls).toBe(1);

          // Now remote changes title as well; user tries to edit title using stale revision
          const staleRevision = updated.revision;
          remote = {
            ...updated,
            title: 'Someone else title',
            updatedAt: 3_000,
            revision: { headSha: 'sha-10', updatedAt: 3_000 },
          };

          const err = yield* svc
            .update({
              projectId,
              number: num,
              revision: staleRevision,
              patch: { title: 'My conflicting title' },
            })
            .pipe(Effect.flip);

          expect(err).toBeInstanceOf(GitHostError);
          expect(err.reason).toBe('Conflict');
          expect(err.conflictingFields).toEqual(['title']);
          expect(err.latestDetail?.title).toBe('Someone else title');
          expect(updateCalls).toBe(1);
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
        );
      }),
  );

  it.effect(
    'delegates comment, review, and thread-resolution mutations and updates cached detail + summary counts',
    () =>
      Effect.gen(function* () {
        const storeRoot = yield* Effect.promise(() =>
          mkdtemp(path.join(tmpdir(), 'spence-pr-mut-')),
        );
        const num = PullRequestNumber.make(11);
        const base = makeDetail(11, { commentCount: 0, unresolvedThreadCount: 1 });
        const afterResolve = makeDetail(11, { commentCount: 1, unresolvedThreadCount: 0 });

        const layer = makeHarness({
          storeRoot,
          listForRepo: () => Effect.succeed({ notModified: false, summaries: [makeSummary(11)] }),
          getDetail: () => Effect.succeed({ notModified: false, detail: base }),
          addComment: () => Effect.succeed(makeDetail(11, { commentCount: 1 })),
          editComment: () => Effect.succeed(makeDetail(11, { commentCount: 1 })),
          deleteComment: () => Effect.succeed(makeDetail(11, { commentCount: 0 })),
          submitReview: () => Effect.succeed(makeDetail(11, { reviewDecision: 'approved' })),
          deletePendingReview: () => Effect.succeed(base),
          resolveThread: () => Effect.succeed(afterResolve),
          unresolveThread: () => Effect.succeed(base),
        });

        yield* Effect.gen(function* () {
          const svc = yield* PullRequestsService;
          yield* svc.getProjectState(projectId);

          const c1 = yield* svc.addComment({
            projectId,
            number: num,
            body: 'hi',
            target: { _tag: 'General' },
          });
          expect(c1.commentCount).toBe(1);

          const c2 = yield* svc.editComment({
            projectId,
            number: num,
            commentId: CommentId.make('c1'),
            kind: 'issue',
            body: 'edited',
          });
          expect(c2.commentCount).toBe(1);

          const c3 = yield* svc.deleteComment({
            projectId,
            number: num,
            commentId: CommentId.make('c1'),
            kind: 'issue',
          });
          expect(c3.commentCount).toBe(0);

          const r1 = yield* svc.submitReview({
            projectId,
            number: num,
            event: 'approve',
            body: 'lgtm',
          });
          expect(r1.reviewDecision).toBe('approved');

          const r2 = yield* svc.deletePendingReview({
            projectId,
            number: num,
            reviewId: ReviewId.make('rev-1'),
          });
          expect(r2.reviews.length).toBe(0);

          const t1 = yield* svc.resolveThread({
            projectId,
            number: num,
            threadId: ReviewThreadId.make('thr-1'),
          });
          expect(t1.unresolvedThreadCount).toBe(0);

          const stateAfter = yield* svc.getProjectState(projectId);
          if (stateAfter._tag === 'Available') {
            expect(stateAfter.summaries[0]?.unresolvedThreadCount).toBe(0);
          }

          const t2 = yield* svc.unresolveThread({
            projectId,
            number: num,
            threadId: ReviewThreadId.make('thr-1'),
          });
          expect(t2.unresolvedThreadCount).toBe(1);
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
        );
      }),
  );

  it.effect('runs local Meta-review via AcpClient, caches result, and clears on evictProject', () =>
    Effect.gen(function* () {
      const storeRoot = yield* Effect.promise(() =>
        mkdtemp(path.join(tmpdir(), 'spence-pr-meta-svc-')),
      );
      const num = PullRequestNumber.make(42);
      const replyJson = JSON.stringify({
        summary: {
          overview: 'Adds Meta-review support.',
          riskLevel: 'low',
          verificationChecklist: ['Check Guided/Raw toggle'],
        },
        files: [
          {
            path: 'src/app.ts',
            priority: 'needs-review',
            brief: 'Wires Meta-review.',
            findings: [
              {
                id: 'f-1',
                severity: 'suggestion',
                category: 'maintainability',
                status: 'new',
                title: 'Extract helper',
                explanation: 'Simplifies the handler.',
                anchor: { side: 'RIGHT', startLine: 10, endLine: 12 },
              },
            ],
          },
        ],
      });

      const fakeAcp = {
        connect: () =>
          Effect.succeed({
            newSession: () =>
              Effect.succeed({
                sessionId: 'sess-1',
                configOptions: [],
                modes: [],
                commands: [],
                events: Stream.fromIterable([
                  {
                    _tag: 'Update' as const,
                    update: {
                      sessionUpdate: 'agent_message_chunk' as const,
                      content: { type: 'text' as const, text: replyJson },
                    },
                  },
                  { _tag: 'PromptEnded' as const },
                ]),
                prompt: () => Effect.succeed({ stopReason: 'end_turn' as const }),
                cancel: Effect.void,
                close: Effect.void,
                setConfigOption: () => Effect.succeed([]),
                setMode: () => Effect.void,
              }),
            loadSession: () => Effect.die('unused'),
            close: Effect.void,
          }),
      };

      const baseLayer = makeHarness({
        storeRoot,
        listForRepo: () => Effect.succeed({ notModified: false, summaries: [makeSummary(42)] }),
        getDiff: ({ number, headSha, baseSha }) =>
          Effect.succeed({
            ref: { repo, number },
            headSha,
            baseSha,
            files: [
              {
                path: 'src/app.ts',
                status: 'modified',
                additions: 1,
                deletions: 0,
                truncated: false,
                hunks: [
                  {
                    header: '@@ -1,1 +1,2 @@',
                    oldStart: 1,
                    oldLines: 1,
                    newStart: 1,
                    newLines: 2,
                    lines: [
                      { kind: 'context', content: 'export const a = 1;', oldLine: 1, newLine: 1 },
                      { kind: 'added', content: 'export const b = 2;', oldLine: null, newLine: 2 },
                    ],
                  },
                ],
              },
            ],
          }),
      });
      const layer = baseLayer.pipe(
        Layer.provideMerge(
          Layer.succeed(AcpClient, fakeAcp as unknown as typeof AcpClient.Service),
        ),
      );

      yield* Effect.gen(function* () {
        const svc = yield* PullRequestsService;
        const before = yield* svc.getMetaReview({
          projectId,
          number: num,
          headSha: 'sha-42',
        });
        expect(before.current).toBeNull();

        const record = yield* svc.runMetaReview({
          projectId,
          number: num,
          headSha: 'sha-42',
        });
        expect(record.summary.overview).toBe('Adds Meta-review support.');
        expect(record.summary.riskLevel).toBe('low');
        expect(record.files[0]?.findings[0]?.title).toBe('Extract helper');

        const after = yield* svc.getMetaReview({
          projectId,
          number: num,
          headSha: 'sha-42',
        });
        expect(after.current?.summary.overview).toBe('Adds Meta-review support.');

        const updated = yield* svc.reviewFile({
          projectId,
          number: num,
          headSha: 'sha-42',
          path: 'src/app.ts',
        });
        const reviewedFile = updated.files.find((f) => f.path === 'src/app.ts');
        expect(reviewedFile).toBeDefined();
        expect(reviewedFile?.skippedReason).toBeUndefined();

        const persisted = yield* svc.getMetaReview({
          projectId,
          number: num,
          headSha: 'sha-42',
        });
        expect(
          persisted.current?.files.find((f) => f.path === 'src/app.ts')?.skippedReason,
        ).toBeUndefined();
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
      );
    }),
  );

  it.effect(
    'detects stale Meta-review when headSha advances and passes prior findings on incremental re-review',
    () =>
      Effect.gen(function* () {
        const storeRoot = yield* Effect.promise(() =>
          mkdtemp(path.join(tmpdir(), 'spence-pr-meta-inc-')),
        );
        const num = PullRequestNumber.make(42);
        const capturedPrompts: string[] = [];

        const replies = [
          JSON.stringify({
            summary: {
              overview: 'Initial review found a helper to extract.',
              riskLevel: 'medium',
              verificationChecklist: ['Check helper extraction'],
            },
            files: [
              {
                path: 'src/a.ts',
                priority: 'needs-review',
                brief: 'Core file.',
                findings: [
                  {
                    id: 'f1',
                    severity: 'suggestion',
                    category: 'maintainability',
                    status: 'new',
                    title: 'Extract helper',
                    explanation: 'Split large block.',
                  },
                ],
              },
            ],
          }),
          JSON.stringify({
            summary: {
              overview: 'Helper extracted; looks clean.',
              riskLevel: 'low',
              verificationChecklist: ['Run tests'],
              sinceLastReview: 'Resolved Extract helper finding from sha-42.',
            },
            files: [
              {
                path: 'src/a.ts',
                priority: 'needs-review',
                brief: 'Core file cleaned up.',
                findings: [
                  {
                    id: 'f1',
                    severity: 'suggestion',
                    category: 'maintainability',
                    status: 'resolved',
                    title: 'Extract helper',
                    explanation: 'Helper was extracted.',
                  },
                ],
              },
            ],
          }),
        ];
        let callIndex = 0;

        const fakeAcp = {
          connect: () =>
            Effect.succeed({
              newSession: () => {
                const reply = replies[callIndex] ?? replies[replies.length - 1] ?? '{}';
                callIndex += 1;
                return Effect.succeed({
                  sessionId: `sess-inc-${callIndex}`,
                  configOptions: [],
                  modes: [],
                  commands: [],
                  events: Stream.fromIterable([
                    {
                      _tag: 'Update' as const,
                      update: {
                        sessionUpdate: 'agent_message_chunk' as const,
                        content: { type: 'text' as const, text: reply },
                      },
                    },
                    { _tag: 'PromptEnded' as const },
                  ]),
                  prompt: (
                    parts: ReadonlyArray<{ readonly _tag: string; readonly text?: string }>,
                  ) => {
                    capturedPrompts.push(parts.map((p) => p.text ?? '').join('\n'));
                    return Effect.succeed({ stopReason: 'end_turn' as const });
                  },
                  cancel: Effect.void,
                  close: Effect.void,
                  setConfigOption: () => Effect.succeed([]),
                  setMode: () => Effect.void,
                });
              },
              loadSession: () => Effect.die('unused'),
              close: Effect.void,
            }),
        };

        const baseLayer = makeHarness({
          storeRoot,
          listForRepo: () => Effect.succeed({ notModified: false, summaries: [makeSummary(42)] }),
        });
        const layer = baseLayer.pipe(
          Layer.provideMerge(
            Layer.succeed(AcpClient, fakeAcp as unknown as typeof AcpClient.Service),
          ),
        );

        yield* Effect.gen(function* () {
          const svc = yield* PullRequestsService;
          const first = yield* svc.runMetaReview({
            projectId,
            number: num,
            headSha: 'sha-42',
            mode: 'initial',
          });
          expect(first.headSha).toBe('sha-42');
          expect(first.previousHeadSha).toBeUndefined();

          const staleLookup = yield* svc.getMetaReview({
            projectId,
            number: num,
            headSha: 'sha-43',
          });
          expect(staleLookup.current).toBeNull();
          expect(staleLookup.latest?.headSha).toBe('sha-42');

          const second = yield* svc.runMetaReview({
            projectId,
            number: num,
            headSha: 'sha-43',
            mode: 're-review',
          });
          expect(second.headSha).toBe('sha-43');
          expect(second.previousHeadSha).toBe('sha-42');
          expect(second.summary.sinceLastReview).toBe(
            'Resolved Extract helper finding from sha-42.',
          );
          expect(second.files[0]?.findings[0]?.status).toBe('resolved');

          expect(capturedPrompts).toHaveLength(2);
          expect(capturedPrompts[1]).toContain('Previous Head SHA: sha-42');
          expect(capturedPrompts[1]).toContain('[f1]');
          expect(capturedPrompts[1]).toContain('Extract helper');
          expect(capturedPrompts[1]).toContain('sinceLastReview');

          const persisted = yield* svc.getMetaReview({
            projectId,
            number: num,
            headSha: 'sha-43',
          });
          expect(persisted.current?.previousHeadSha).toBe('sha-42');
          expect(persisted.current?.summary.sinceLastReview).toBe(
            'Resolved Extract helper finding from sha-42.',
          );
        }).pipe(
          Effect.provide(layer),
          Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
        );
      }),
  );

  it.effect('tracks local viewed files per PR and purges them on evictProject / evictAll', () =>
    Effect.gen(function* () {
      const storeRoot = yield* Effect.promise(() =>
        mkdtemp(path.join(tmpdir(), 'spence-pr-viewed-')),
      );
      const projectId = ProjectId.make('proj-viewed');
      const num = PullRequestNumber.make(42);
      const layer = makeHarness({
        storeRoot,
        listForRepo: () => Effect.succeed({ notModified: false, summaries: [] }),
      });

      yield* Effect.gen(function* () {
        const svc = yield* PullRequestsService;
        expect(yield* svc.listViewedFiles(projectId, num)).toEqual({});

        yield* svc.setFileViewed({
          projectId,
          number: num,
          path: 'src/app.ts',
          patchHash: 'deadbeef00000001',
          viewed: true,
        });
        const listed = yield* svc.listViewedFiles(projectId, num);
        expect(listed['src/app.ts']?.patchHash).toBe('deadbeef00000001');
        expect(typeof listed['src/app.ts']?.viewedAt).toBe('number');

        yield* svc.setFileViewed({
          projectId,
          number: num,
          path: 'src/app.ts',
          patchHash: 'deadbeef00000001',
          viewed: false,
        });
        expect(yield* svc.listViewedFiles(projectId, num)).toEqual({});

        yield* svc.setFileViewed({
          projectId,
          number: num,
          path: 'src/app.ts',
          patchHash: 'deadbeef00000002',
          viewed: true,
        });
        yield* svc.evictProject(projectId);
        expect(yield* svc.listViewedFiles(projectId, num)).toEqual({});

        yield* svc.setFileViewed({
          projectId,
          number: num,
          path: 'src/app.ts',
          patchHash: 'deadbeef00000003',
          viewed: true,
        });
        yield* svc.evictAll();
        expect(yield* svc.listViewedFiles(projectId, num)).toEqual({});
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(Effect.promise(() => rm(storeRoot, { recursive: true, force: true }))),
      );
    }),
  );
});
