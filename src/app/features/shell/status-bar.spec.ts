import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { DeviceId, DevicesRpcs } from '../../../shared/devices/devices.rpc';
import { IssueKey } from '../../../shared/issue-trackers/issue-key';
import { IssueTrackersRpcs } from '../../../shared/issue-trackers/issue-trackers.rpc';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import {
  PullRequestNumber,
  PullRequestsRpcs,
  type ProjectPullRequestsState,
} from '../../../shared/pull-requests/pull-requests.rpc';
import { SessionId } from '../../../shared/sessions/sessions.rpc';
import {
  SourceControlRpcs,
  type ChangesResult,
} from '../../../shared/source-control/source-control.rpc';
import { ChangesPaneState } from '../../core/changes-pane';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { IssuesState } from '../../core/issues-state';
import { PullRequestsState } from '../../core/pull-requests-state';
import { StatusBar } from './status-bar';

const p1 = ProjectId.make('p-1');
const s1 = SessionId.make('s-1');
const localDeviceId = DeviceId.make('dev-local');

const availableChanges = (branch: string): ChangesResult => ({
  _tag: 'Available',
  head: { _tag: 'Branch', branch },
  upstream: { name: `origin/${branch}`, ahead: 2, behind: 0 },
  integration: 'None',
  files: [
    {
      path: 'src/a.ts',
      status: 'Modified',
      staged: false,
      unstaged: true,
      kind: 'Regular',
      additions: 12,
      deletions: 4,
    },
  ],
  excludedCount: 0,
  remotes: ['origin'],
});

const prStateFor = (branch: string): ProjectPullRequestsState => ({
  _tag: 'Available',
  projectId: p1,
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
  lastSyncedAt: Timestamp.make(1),
  summaries: [
    {
      ref: {
        repo: { host: 'github', canonicalPath: 'acme/spence' },
        number: PullRequestNumber.make(231),
      },
      title: 'Status island',
      state: 'draft',
      author: { login: 'alice', displayName: 'Alice', avatarUrl: null },
      headRef: branch,
      headSha: 'abc1234',
      headRepo: null,
      baseRef: 'main',
      updatedAt: Timestamp.make(1),
      url: 'https://github.com/acme/spence/pull/231',
      checkRollup: 'passing',
      reviewDecision: 'none',
      commentCount: 0,
      unresolvedThreadCount: 0,
      viewerRoles: ['author'],
      isCrossRepo: false,
    },
  ],
  worktreeLinks: {},
});

describe('StatusBar', () => {
  it('renders device name, displays branch/diff, toggles Changes, and fetches issue & PR info', async () => {
    const branch = 'feat/99-status-island';
    const lookupKeys: Array<string> = [];

    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        DevicesRpcs.toLayerHandler('Devices.connections', () => Stream.empty),
        DevicesRpcs.toLayerHandler('Devices.local', () =>
          Effect.succeed({ id: localDeviceId, name: 'predator', hosting: false, port: null }),
        ),
        SourceControlRpcs.toLayerHandler('SourceControl.changes', () =>
          Effect.succeed(availableChanges(branch)),
        ),
        IssueTrackersRpcs.toLayerHandler('IssueTrackers.lookupByKey', ({ key }) => {
          lookupKeys.push(key);
          return Effect.succeed({
            key: IssueKey.make('99'),
            title: 'Worktree selector below the Composer',
            type: 'Issue',
            state: 'open',
            isClosed: false,
            assignedToMe: false,
            labels: [],
            assignees: [],
            author: 'alice',
            updatedAt: '2026-01-01T00:00:00Z',
            commentCount: 0,
            url: 'https://github.com/acme/spence/issues/99',
            body: '',
            comments: [],
            linked: [],
          });
        }),
        PullRequestsRpcs.toLayerHandler('PullRequests.changes', () =>
          Stream.make(prStateFor(branch)),
        ),
      ),
    );

    TestBed.configureTestingModule({
      imports: [StatusBar],
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    const fixture = TestBed.createComponent(StatusBar);
    fixture.componentRef.setInput('sessionId', s1);
    fixture.componentRef.setInput('projectId', p1);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('[data-testid="status-device"]')?.textContent).toContain(
        'predator',
      );
      expect(host.querySelector('[data-testid="status-branch"]')?.textContent).toContain(branch);
      expect(host.querySelector('[data-testid="status-ahead"]')?.textContent).toContain('↑2');
      expect(host.querySelector('[data-testid="status-diff"]')?.textContent).toContain('+12');
      expect(host.querySelector('[data-testid="status-issue"]')?.textContent).toContain('#99');
      expect(host.querySelector('[data-testid="status-issue"]')?.getAttribute('title')).toContain(
        'Worktree selector below the Composer',
      );
      expect(host.querySelector('[data-testid="status-pr"]')?.textContent).toContain('#231');
      expect(host.querySelector('[data-testid="status-pr"]')?.textContent).toContain('Draft');
    });

    expect(lookupKeys).toEqual(['99']);

    // Clicking the diff toggles the Changes pane.
    const diffBtn = host.querySelector<HTMLButtonElement>('[data-testid="status-diff"]');
    diffBtn?.click();
    expect(TestBed.inject(ChangesPaneState).isOpen(s1)).toBe(true);
    fixture.detectChanges();
    expect(diffBtn?.getAttribute('aria-pressed')).toBe('true');

    // Clicking Issue opens IssuesState.
    const issuesState = TestBed.inject(IssuesState);
    host.querySelector<HTMLButtonElement>('[data-testid="status-issue"]')?.click();
    expect(issuesState.open()).toBe(true);

    // Clicking PR opens PullRequestsState for #231.
    const prState = TestBed.inject(PullRequestsState);
    host.querySelector<HTMLButtonElement>('[data-testid="status-pr"]')?.click();
    expect(prState.prPageOpen()).toBe(true);
    expect(prState.selectedPrNumber()).toBe(PullRequestNumber.make(231));
  });
});
