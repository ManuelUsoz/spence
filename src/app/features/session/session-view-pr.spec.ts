import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Deferred, Effect, Layer, Stream } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IssueKey } from '../../../shared/issue-trackers/issue-key';
import {
  IssueTrackersRpcs,
  type IssueSummary,
  type ProjectIssuesState,
} from '../../../shared/issue-trackers/issue-trackers.rpc';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import {
  PullRequestNumber,
  PullRequestsRpcs,
  type ProjectPullRequestsState,
  type PullRequestSummary,
} from '../../../shared/pull-requests/pull-requests.rpc';
import {
  MessageId,
  SessionId,
  SessionsRpcs,
  TurnId,
  type ComposerDraft,
  type ComposerPullRequestAttachment,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { PullRequestsState } from '../../core/pull-requests-state';
import { SessionView } from './session-view';

const projectId = ProjectId.make('proj-pr-1');
const sessionId = SessionId.make('session-pr-1');
const turnId = TurnId.make('turn-pr-1');
const msgId = MessageId.make('msg-pr-1');
const now = Timestamp.make(1_700_000_000_000);

const makePr = (num: number, title: string): PullRequestSummary => ({
  ref: {
    repo: { host: 'github', canonicalPath: 'acme/spence' },
    number: PullRequestNumber.make(num),
  },
  title,
  state: 'open',
  author: { login: 'alice', displayName: 'Alice', avatarUrl: null },
  headRef: `feat/pr-${num}`,
  headSha: `sha${num}000000`,
  headRepo: { host: 'github', canonicalPath: 'acme/spence' },
  baseRef: 'main',
  updatedAt: now,
  url: `https://github.com/acme/spence/pull/${num}`,
  checkRollup: 'passing',
  reviewDecision: 'none',
  commentCount: 0,
  unresolvedThreadCount: 0,
  viewerRoles: ['author'],
  isCrossRepo: false,
});

const liveState = (): SessionStreamItem => ({
  _tag: 'Live',
  state: {
    agentStatus: 'ready',
    status: 'idle',
    title: { autoIsPlaceholder: false },
    options: { permissionMode: 'auto' },
    commands: [],
    commandsLoaded: true,
    queue: [],
    canAttachImages: true,
    imageLimits: { maxBase64Bytes: 1000, maxDimensionPx: 100, maxPerMessage: 2 },
    agentName: 'Claude',
  },
});

const prStateAvailable = (
  summaries: ReadonlyArray<PullRequestSummary>,
): ProjectPullRequestsState => ({
  _tag: 'Available',
  projectId,
  repo: { host: 'github', canonicalPath: 'acme/spence' },
  targetRemoteName: 'origin',
  headRemoteName: 'origin',
  capabilities: {
    supportsDraft: true,
    supportsThreadResolution: true,
    supportsAutoMerge: true,
    supportsPendingReviews: true,
    supportsMilestones: true,
    supportedMergeMethods: ['squash'],
  },
  accountStatus: 'connected',
  syncStatus: { status: 'idle' },
  lastSyncedAt: now,
  summaries,
  worktreeLinks: {},
});

describe('SessionView PR attachments & @ picker', () => {
  const fixtures: Array<ComponentFixture<SessionView>> = [];

  afterEach(() => {
    for (const f of fixtures.splice(0)) f.destroy();
  });

  const mount = (options: {
    readonly draft?: ComposerDraft;
    readonly getDraft?: () => ComposerDraft;
    readonly issueChanges?: Stream.Stream<ProjectIssuesState>;
    readonly issueSummaries?: ReadonlyArray<IssueSummary>;
    readonly issueStatus?: 'available' | 'unbound' | 'disconnected';
    readonly summaries?: ReadonlyArray<PullRequestSummary>;
    readonly lookupPr?: PullRequestSummary;
    readonly events?: ReadonlyArray<SessionStreamItem>;
    readonly onPrompt?: (pullRequests?: ReadonlyArray<ComposerPullRequestAttachment>) => void;
    readonly onSavedDraft?: (draft: ComposerDraft) => void;
    readonly onIssueLookup?: (key: string) => void;
  }) => {
    const summaries = options.summaries ?? [
      makePr(10, 'Initial setup'),
      makePr(42, 'Composer PR context'),
    ];
    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        SessionsRpcs.toLayer({
          'Session.events': () => Stream.fromIterable([liveState(), ...(options.events ?? [])]),
          'Session.getComposer': () =>
            Effect.succeed(options.getDraft?.() ?? options.draft ?? { text: '', images: [] }),
          'Session.setComposer': ({ draft }) => {
            options.onSavedDraft?.(draft);
            return Effect.void;
          },
          'Session.prompt': ({ pullRequests }) => {
            options.onPrompt?.(pullRequests);
            return Effect.succeed(turnId);
          },
          'Session.changes': () => Stream.empty,
          'Session.list': () => Effect.succeed([]),
          'Session.create': () => Effect.succeed(sessionId),
          'Session.setAgent': () => Effect.void,
          'Session.steer': () => Effect.void,
          'Session.enqueue': () => Effect.void,
          'Session.setQueue': () => Effect.void,
          'Session.clearQueue': () => Effect.void,
          'Session.cancel': () => Effect.void,
          'Session.stopAgent': () => Effect.succeed({ _tag: 'stopped' as const }),
          'Session.rename': () => Effect.void,
          'Session.retryAgent': () => Effect.void,
          'Session.loginAgent': () => Effect.void,
          'Session.openAgentLog': () => Effect.void,
          'Session.answerPermission': () => Effect.void,
          'Session.setOption': () => Effect.void,
          'Session.clearContext': () => Effect.void,
          'Session.compact': () => Effect.void,
          'Session.startEmptyContext': () => Effect.void,
          'Session.archive': () => Effect.void,
          'Session.unarchive': () => Effect.void,
          'Session.countWorkers': () => Effect.succeed(0),
          'Session.delete': () => Effect.void,
          'Session.prepareHandoff': () => Effect.die('unused'),
          'Session.revalidateHandoff': () => Effect.die('unused'),
          'Session.executeHandoff': () => Effect.die('unused'),
          'Session.listHandoffAttempts': () => Effect.succeed([]),
          'Session.setTabs': () => Effect.void,
          'Session.restoreTabs': () => Effect.succeed(null),
        }),
        IssueTrackersRpcs.toLayer({
          'IssueTrackers.changes': () =>
            options.issueChanges ??
            Stream.succeed({
              projectId,
              status: options.issueStatus ?? 'available',
              cachedAt: Date.now(),
            }),
          'IssueTrackers.listIssues': () =>
            Effect.succeed(
              options.issueSummaries ?? [
                {
                  key: IssueKey.make('42'),
                  title: 'Fix composer',
                  type: 'Issue',
                  state: 'Open',
                  isClosed: false,
                  assignedToMe: true,
                  labels: [],
                  assignees: [],
                  author: 'alice',
                  updatedAt: '2026-01-01',
                  commentCount: 0,
                  url: 'https://example.com/42',
                },
              ],
            ),
          'IssueTrackers.lookupByKey': ({ key }) => {
            options.onIssueLookup?.(key);
            return Effect.succeed({
              key,
              title: 'Found by key',
              type: 'Issue',
              state: 'Open',
              isClosed: false,
              assignedToMe: false,
              labels: [],
              assignees: [],
              author: 'alice',
              updatedAt: '2026-01-01',
              commentCount: 0,
              url: 'https://example.com/99',
              body: '',
              comments: [],
              linked: [],
            });
          },
          'IssueTrackers.getIssue': () => Effect.die('unused'),
          'IssueTrackers.getAccount': () => Effect.die('unused'),
          'IssueTrackers.connectAzure': () => Effect.die('unused'),
          'IssueTrackers.verifyAzure': () => Effect.die('unused'),
          'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
          'IssueTrackers.discoverScopes': () => Effect.die('unused'),
          'IssueTrackers.suggestBinding': () => Effect.die('unused'),
          'IssueTrackers.discoverProjects': () => Effect.die('unused'),
          'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
          'IssueTrackers.setBinding': () => Effect.die('unused'),
          'IssueTrackers.clearBinding': () => Effect.die('unused'),
        }),
        PullRequestsRpcs.toLayer({
          'HostAuth.getAccounts': () =>
            Effect.succeed({ accounts: [], secretStorageAvailable: true }),
          'HostAuth.startDeviceFlow': () => Effect.die('unused'),
          'HostAuth.pollDeviceFlow': () => Effect.die('unused'),
          'HostAuth.cancelDeviceFlow': () => Effect.void,
          'HostAuth.connectPat': () => Effect.die('unused'),
          'HostAuth.checkGhCli': () => Effect.die('unused'),
          'HostAuth.importGhCli': () => Effect.die('unused'),
          'HostAuth.verify': () => Effect.die('unused'),
          'HostAuth.disconnect': () => Effect.void,
          'PullRequests.changes': () => Stream.succeed(prStateAvailable(summaries)),
          'PullRequests.setActiveView': () => Effect.void,
          'PullRequests.getProjectState': () => Effect.succeed(prStateAvailable(summaries)),
          'PullRequests.refreshProject': () => Effect.succeed(prStateAvailable(summaries)),
          'PullRequests.lookupByNumber': ({ number }) =>
            options.lookupPr !== undefined && options.lookupPr.ref.number === number
              ? Effect.succeed(options.lookupPr)
              : Effect.die('not found'),
          'PullRequests.unpinNumber': () => Effect.void,
          'PullRequests.getDetail': () => Effect.die('unused'),
          'PullRequests.getDiff': () => Effect.die('unused'),
          'PullRequests.prepareCreate': () => Effect.die('unused'),
          'PullRequests.draftCreate': () => Effect.die('unused'),
          'PullRequests.create': () => Effect.die('unused'),
          'PullRequests.update': () => Effect.die('unused'),
          'PullRequests.addComment': () => Effect.die('unused'),
          'PullRequests.editComment': () => Effect.die('unused'),
          'PullRequests.deleteComment': () => Effect.die('unused'),
          'PullRequests.submitReview': () => Effect.die('unused'),
          'PullRequests.deletePendingReview': () => Effect.die('unused'),
          'PullRequests.resolveThread': () => Effect.die('unused'),
          'PullRequests.unresolveThread': () => Effect.die('unused'),
          'PullRequests.merge': () => Effect.die('unused'),
          'PullRequests.setAutoMerge': () => Effect.die('unused'),
          'PullRequests.updateLocalBaseBranch': () => Effect.die('unused'),
          'PullRequests.switchToBaseBranch': () => Effect.die('unused'),
          'PullRequests.getPostMergeStatus': () => Effect.die('unused'),
        }),
      ),
    );

    TestBed.configureTestingModule({
      imports: [SessionView],
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    const fixture = TestBed.createComponent(SessionView);
    fixtures.push(fixture);
    fixture.componentRef.setInput('sessionId', sessionId);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.componentRef.setInput('focused', true);
    fixture.detectChanges();
    return {
      fixture,
      prState: TestBed.inject(PullRequestsState),
    };
  };

  it('prioritizes assigned Issues on an empty query and filters by title', async () => {
    const issue = (
      key: string,
      title: string,
      assignedToMe: boolean,
      updatedAt: string,
    ): IssueSummary => ({
      key: IssueKey.make(key),
      title,
      type: 'Issue',
      state: 'Open',
      isClosed: false,
      assignedToMe,
      labels: [],
      assignees: [],
      author: 'alice',
      updatedAt,
      commentCount: 0,
      url: 'https://example.com/' + key,
    });
    const { fixture } = mount({
      issueSummaries: [
        issue('1', 'Other issue', false, '2026-02-01'),
        issue('2', 'Fix login', true, '2026-01-01'),
      ],
    });
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '!';
    textarea.setSelectionRange(1, 1);
    textarea.dispatchEvent(new Event('input'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll(
        '[data-testid="composer-issue-popover"] button',
      );
      expect(buttons[0]?.textContent).toContain('Fix login');
    });
    textarea.value = '!login';
    textarea.setSelectionRange(6, 6);
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-issue-popover"]')?.textContent,
    ).toContain('Fix login');
    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-issue-popover"]')?.textContent,
    ).not.toContain('Other issue');
  });

  it('shows cache-only wrong-kind hints in each picker', async () => {
    const lookedUp: string[] = [];
    const { fixture } = mount({ onIssueLookup: (key) => lookedUp.push(key) });
    await vi.waitFor(() => {
      fixture.detectChanges();
    });
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '@42';
    textarea.setSelectionRange(3, 3);
    textarea.dispatchEvent(new Event('input'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Issue 42 exists: use !');
    });
    textarea.value = '!42';
    textarea.setSelectionRange(3, 3);
    textarea.dispatchEvent(new Event('input'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('PR #42 exists: use @');
    });
    expect(lookedUp).toEqual([]);
  });

  it.each([
    ['unbound', 'Configure tracker'],
    ['disconnected', 'Open Settings'],
  ] as const)('offers setup guidance when the tracker is %s', async (issueStatus, label) => {
    const { fixture } = mount({ issueStatus });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '!';
    textarea.setSelectionRange(1, 1);
    textarea.dispatchEvent(new Event('input'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[data-testid="composer-issue-popover"]')?.textContent,
      ).toContain(label);
    });
  });

  it('looks up an uncached Issue number and displays the result', async () => {
    const lookedUp: string[] = [];
    const { fixture } = mount({ onIssueLookup: (key) => lookedUp.push(key) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '!99';
    textarea.setSelectionRange(3, 3);
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 30));
    fixture.detectChanges();
    expect(lookedUp).toEqual(['99']);
    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-issue-popover"]')?.textContent,
    ).toContain('Found by key');
  });

  it('refreshes the open Composer after its tracker binding is removed', async () => {
    const changed = Effect.runSync(Deferred.make<ProjectIssuesState>());
    let draft: ComposerDraft = {
      text: 'Keep text',
      images: [],
      issues: [{ projectId, key: IssueKey.make('42'), title: 'Fix composer' }],
    };
    const { fixture } = mount({
      getDraft: () => draft,
      issueChanges: Stream.concat(
        Stream.succeed({ projectId, status: 'available' as const }),
        Stream.fromEffect(Deferred.await(changed)),
      ),
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[data-testid="composer-issue-pill"]'),
      ).not.toBeNull();
    });
    draft = { text: 'Keep text', images: [] };
    Effect.runSync(Deferred.succeed(changed, { projectId, status: 'unbound' }));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[data-testid="composer-issue-pill"]')).toBeNull();
    });
    expect((fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'Keep text',
    );
  });

  it('restores attached Issues after the Composer reloads', async () => {
    const { fixture } = mount({
      draft: {
        text: 'Keep this',
        images: [],
        issues: [{ projectId, key: IssueKey.make('42'), title: 'Fix composer' }],
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-issue-pill"]')?.textContent,
    ).toContain('Fix composer');
    expect((fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'Keep this',
    );
  });

  it('attaches a cached Issue from the ! picker and saves it in the draft', async () => {
    const savedDrafts: ComposerDraft[] = [];
    const { fixture } = mount({ onSavedDraft: (draft) => savedDrafts.push(draft) });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'Fix !42';
    textarea.setSelectionRange(7, 7);
    textarea.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-issue-popover"]')?.textContent,
    ).toContain('Fix composer');
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await Promise.resolve();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-issue-pill"]')?.textContent,
    ).toContain('Fix composer');
    expect(savedDrafts.at(-1)?.issues?.[0]?.key).toBe('42');
  });

  it('opens @ popover, attaches PR pill on Enter stripping @query, persists draft, and sends pullRequests', async () => {
    let sentPullRequests: ReadonlyArray<ComposerPullRequestAttachment> | undefined;
    const savedDrafts: ComposerDraft[] = [];
    const { fixture } = mount({
      onPrompt: (prs) => {
        sentPullRequests = prs;
      },
      onSavedDraft: (draft) => {
        savedDrafts.push(draft);
      },
    });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'Check @42';
    textarea.setSelectionRange(9, 9);
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const popover = fixture.nativeElement.querySelector('[data-testid="composer-pr-popover"]');
    expect(popover).not.toBeNull();

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await Promise.resolve();
    fixture.detectChanges();

    expect(textarea.value).toBe('Check ');
    const pill = fixture.nativeElement.querySelector('[data-testid="composer-pr-pill"]');
    expect(pill?.textContent).toContain('PR #42 · Composer PR context');
    expect(savedDrafts.at(-1)?.pullRequests?.length).toBe(1);

    // Send the message
    textarea.value = 'Review this PR';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(sentPullRequests).toHaveLength(1);
    expect(sentPullRequests?.[0]?.ref.number).toBe(42);
    expect(fixture.nativeElement.querySelector('[data-testid="composer-pr-pill"]')).toBeNull();
  });

  it('renders clickable PR pills on user Transcript Messages that open the PR page', async () => {
    const { fixture, prState } = mount({
      events: [
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: now,
            item: {
              _tag: 'Message',
              id: msgId,
              turnId,
              role: 'user',
              parts: [
                { _tag: 'text', text: 'Please check' },
                {
                  _tag: 'pullRequest',
                  kind: 'pullRequest',
                  ref: {
                    repo: { host: 'github', canonicalPath: 'acme/spence' },
                    number: PullRequestNumber.make(42),
                  },
                  title: 'Composer PR context',
                  state: 'open',
                  headSha: 'sha42000000',
                  url: 'https://github.com/acme/spence/pull/42',
                  snapshot: 'PR #42',
                },
              ],
            },
          },
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const pill = fixture.nativeElement.querySelector(
      '[data-testid="message-pr-pill"]',
    ) as HTMLButtonElement | null;
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain('PR #42 · Composer PR context');
    expect(pill?.title).toBe('sha4200 · open');

    pill?.click();
    expect(prState.prPageOpen()).toBe(true);
    expect(prState.selectedPrNumber()).toBe(42);
  });
});
