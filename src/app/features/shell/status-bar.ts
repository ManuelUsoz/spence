import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Exit } from 'effect';
import type { DeviceId } from '../../../shared/devices/devices.rpc';
import { IssueKey } from '../../../shared/issue-trackers/issue-key';
import type { IssueDetail } from '../../../shared/issue-trackers/issue-trackers.rpc';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { PullRequestSummary } from '../../../shared/pull-requests/pull-requests.rpc';
import type { SessionId } from '../../../shared/sessions/sessions.rpc';
import type { ChangesResult } from '../../../shared/source-control/source-control.rpc';
import { ChangesPaneState } from '../../core/changes-pane';
import { DesktopApi } from '../../core/desktop-api';
import { onDevice } from '../../core/device-scope';
import { EffectRuntime } from '../../core/effect-runtime';
import { IssuesState } from '../../core/issues-state';
import { PullRequestsState, checkRollupDotClass } from '../../core/pull-requests-state';
import { RemoteDevices } from '../../core/remote-devices';
import { Tabs } from '../../core/tabs';
import { extractIssueNumberFromBranch } from './branch-issue';

const DEFAULT_BRANCHES = new Set(['main', 'master']);

const prStatusLabel = (pr: PullRequestSummary): string => {
  switch (pr.state) {
    case 'draft':
      return $localize`Draft`;
    case 'merged':
      return $localize`Merged`;
    case 'closed':
      return $localize`Closed`;
    case 'open':
      switch (pr.reviewDecision) {
        case 'approved':
          return $localize`Approved`;
        case 'changesRequested':
          return $localize`Changes requested`;
        case 'reviewRequired':
        case 'none':
          return $localize`Open`;
      }
  }
};

/**
 * The window's bottom status bar, under the shell: on the left the Device, the active Session's branch
 * (ahead/behind) and its diff (toggles Changes) or Create PR; on the right the Issue named by the branch
 * and the branch's Pull request with its checks.
 */
@Component({
  selector: 'app-status-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0' },
  template: `
    <footer
      aria-label="Status bar"
      i18n-aria-label
      data-testid="status-bar"
      class="text-muted-foreground grid h-(--statusbar-height) grid-cols-[1fr_auto_1fr] items-center gap-2 pr-2.5 pb-0.5 pl-1.5 text-xs tabular-nums"
    >
      <div class="flex min-w-0 items-center gap-0.5">
        <span
          data-testid="status-device"
          class="flex h-[22px] shrink-0 items-center gap-1.5 rounded-md px-2 whitespace-nowrap"
          [title]="deviceTitle()"
          [attr.aria-label]="deviceTitle()"
        >
          <span
            aria-hidden="true"
            class="size-1.5 shrink-0 rounded-full"
            [class]="deviceOnline() ? 'bg-online' : 'bg-muted-foreground'"
          ></span>
          <span class="max-w-40 truncate">{{ deviceName() }}</span>
        </span>

        @if (branchLabel(); as branch) {
          <span
            data-testid="status-branch"
            class="flex h-[22px] min-w-0 items-center gap-1.5 rounded-md px-2 whitespace-nowrap"
            [title]="branch"
          >
            <svg
              class="size-3 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6 3v12" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="6" cy="18" r="3" />
              <path d="M18 9a9 9 0 0 1-9 9" />
            </svg>
            <span class="max-w-56 truncate">{{ branch }}</span>
            @if (ahead() > 0) {
              <span data-testid="status-ahead">↑{{ ahead() }}</span>
            }
            @if (behind() > 0) {
              <span data-testid="status-behind">↓{{ behind() }}</span>
            }
          </span>
        }

        @if (diffSummary(); as diff) {
          <button
            type="button"
            data-testid="status-diff"
            class="hover:bg-accent focus-visible:ring-ring flex h-[22px] shrink-0 items-center gap-1.5 rounded-md px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2"
            [class.bg-accent]="changesOpen()"
            [attr.aria-pressed]="changesOpen()"
            [attr.aria-label]="diffLabel(diff.additions, diff.deletions)"
            (click)="toggleChanges()"
          >
            <span class="text-diff-add">+{{ diff.additions }}</span>
            <span class="text-diff-del">−{{ diff.deletions }}</span>
          </button>
        }

        @if (pullRequest() === null && canCreatePr()) {
          <button
            type="button"
            data-testid="status-create-pr"
            class="text-foreground hover:bg-accent focus-visible:ring-ring flex h-[22px] shrink-0 items-center gap-1.5 rounded-md px-2 font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2"
            (click)="createPr()"
          >
            <svg
              class="size-3 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
              <path d="M12 5v14" />
            </svg>
            <ng-container i18n>Create PR</ng-container>
          </button>
        }
      </div>

      <div></div>

      <div class="flex min-w-0 items-center justify-end gap-0.5">
        @if (issue(); as iss) {
          <button
            type="button"
            data-testid="status-issue"
            class="hover:bg-accent hover:text-foreground focus-visible:ring-ring flex h-[22px] shrink-0 items-center gap-1.5 rounded-md px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2"
            [title]="'#' + iss.key + ' ' + iss.title"
            (click)="openIssue()"
          >
            <svg
              class="size-3 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <circle cx="12" cy="12" r="1" />
            </svg>
            #{{ iss.key }}
            @if (iss.isClosed) {
              <span i18n>Closed</span>
            }
          </button>
        }

        @if (pullRequest(); as pr) {
          <button
            type="button"
            data-testid="status-pr"
            class="hover:bg-accent hover:text-foreground focus-visible:ring-ring flex h-[22px] shrink-0 items-center gap-1.5 rounded-md px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2"
            [title]="'#' + pr.ref.number + ' ' + pr.title"
            (click)="openPr(pr)"
          >
            <svg
              class="size-3 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <circle cx="18" cy="18" r="3" />
              <circle cx="6" cy="6" r="3" />
              <path d="M13 6h3a2 2 0 0 1 2 2v7" />
              <path d="M6 9v12" />
            </svg>
            #{{ pr.ref.number }}
            <span class="text-foreground">{{ prLabel(pr) }}</span>
            <span
              aria-hidden="true"
              class="size-1.5 shrink-0 rounded-full"
              [class]="rollupDotClass(pr)"
            ></span>
          </button>
        }
      </div>
    </footer>
  `,
})
export class StatusBar {
  readonly sessionId = input<SessionId | null>(null);
  readonly projectId = input<ProjectId | null>(null);
  readonly device = input<DeviceId | undefined>(undefined);

  private readonly runtime = inject(EffectRuntime);
  private readonly devices = inject(RemoteDevices);
  private readonly prState = inject(PullRequestsState);
  private readonly issuesState = inject(IssuesState);
  private readonly changesPane = inject(ChangesPaneState);
  private readonly tabs = inject(Tabs);
  private readonly destroyRef = inject(DestroyRef);

  private readonly changesResult = signal<ChangesResult | null>(null);
  private readonly fetchedIssue = signal<IssueDetail | null>(null);
  private readonly issueCache = new Map<string, IssueDetail | null>();

  private changesAbort: AbortController | null = null;
  private issueAbort: AbortController | null = null;

  protected readonly deviceName = computed((): string => {
    const dev = this.device();
    if (dev !== undefined) {
      return this.devices.nameOf(dev) ?? $localize`Remote`;
    }
    return this.devices.localName() ?? $localize`This device`;
  });

  protected readonly deviceOnline = computed((): boolean => {
    const dev = this.device();
    return dev === undefined || this.devices.isOnline(dev);
  });

  protected readonly deviceTitle = computed((): string =>
    this.deviceOnline()
      ? $localize`Connected to ${this.deviceName()}:device:`
      : $localize`${this.deviceName()}:device: is offline`,
  );

  protected readonly changesOpen = computed(() => this.changesPane.isOpen(this.sessionId()));

  private readonly availableChanges = computed(() => {
    const res = this.changesResult();
    return res?._tag === 'Available' ? res : null;
  });

  protected readonly branchName = computed((): string | null => {
    const avail = this.availableChanges();
    if (avail === null) return null;
    if (avail.head._tag === 'Branch' || avail.head._tag === 'Unborn') {
      return avail.head.branch;
    }
    return null;
  });

  protected readonly branchLabel = computed((): string | null => {
    const avail = this.availableChanges();
    if (avail === null) return null;
    if (avail.head._tag === 'Detached') {
      return avail.head.commit.slice(0, 7);
    }
    return avail.head.branch;
  });

  protected readonly ahead = computed(() => this.availableChanges()?.upstream?.ahead ?? 0);
  protected readonly behind = computed(() => this.availableChanges()?.upstream?.behind ?? 0);

  protected readonly diffSummary = computed(
    (): { readonly additions: number; readonly deletions: number } | null => {
      const avail = this.availableChanges();
      if (avail === null || avail.files.length === 0) return null;
      let additions = 0;
      let deletions = 0;
      for (const file of avail.files) {
        if (file.additions !== null) additions += file.additions;
        if (file.deletions !== null) deletions += file.deletions;
      }
      return { additions, deletions };
    },
  );

  protected readonly issue = this.fetchedIssue.asReadonly();

  protected readonly pullRequest = computed((): PullRequestSummary | null => {
    const branch = this.branchName();
    const projectId = this.projectId();
    if (branch === null || projectId === null) return null;
    const state = this.prState.stateForProject(projectId);
    if (state?._tag === 'Available') {
      const matching = state.summaries.filter((s) => s.headRef === branch);
      const openOrDraft = matching.find((s) => s.state === 'open' || s.state === 'draft');
      if (openOrDraft !== undefined) return openOrDraft;
      if (matching[0] !== undefined) return matching[0];
    }
    return this.prState.linkForBranch(branch, projectId)?.primary ?? null;
  });

  protected readonly canCreatePr = computed((): boolean => {
    const projectId = this.projectId();
    if (this.device() !== undefined || projectId === null) return false;
    const branch = this.branchName();
    if (branch === null || DEFAULT_BRANCHES.has(branch)) return false;
    const state = this.prState.stateForProject(projectId);
    return state?._tag === 'Available' && state.accountStatus === 'connected' && this.ahead() > 0;
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.changesAbort?.abort();
      this.issueAbort?.abort();
    });

    // Load git branch & diff status when the Session changes or a Turn finishes.
    effect(() => {
      const sid = this.sessionId();
      const dev = this.device();
      const running = sid !== null && this.tabs.liveState(sid)?.runningTurn !== undefined;
      untracked(() => {
        if (sid === null) {
          this.changesAbort?.abort();
          this.changesResult.set(null);
          return;
        }
        if (running) return;
        this.loadChanges(sid, dev);
      });
    });

    // Fetch the Issue when the branch name carries an issue number (Local Projects only).
    effect(() => {
      const branch = this.branchName();
      const projectId = this.projectId();
      const dev = this.device();
      untracked(() => {
        this.issueAbort?.abort();
        if (dev !== undefined || branch === null || projectId === null) {
          this.fetchedIssue.set(null);
          return;
        }
        const key = extractIssueNumberFromBranch(branch);
        if (key === null) {
          this.fetchedIssue.set(null);
          return;
        }
        const cacheKey = `${projectId}:${key}`;
        if (this.issueCache.has(cacheKey)) {
          this.fetchedIssue.set(this.issueCache.get(cacheKey) ?? null);
          return;
        }
        const controller = new AbortController();
        this.issueAbort = controller;
        void this.runtime
          .run(
            DesktopApi.use((api) =>
              api['IssueTrackers.lookupByKey']({ projectId, key: IssueKey.make(key) }),
            ),
            { signal: controller.signal },
          )
          .then((exit) => {
            if (controller.signal.aborted) return;
            const detail = Exit.isSuccess(exit) ? exit.value : null;
            this.issueCache.set(cacheKey, detail);
            this.fetchedIssue.set(detail);
          });
      });
    });
  }

  protected diffLabel(additions: number, deletions: number): string {
    return $localize`Changes: ${additions}:added: added, ${deletions}:removed: removed`;
  }

  protected prLabel(pr: PullRequestSummary): string {
    return prStatusLabel(pr);
  }

  protected rollupDotClass(pr: PullRequestSummary): string {
    return checkRollupDotClass(pr.checkRollup);
  }

  protected toggleChanges(): void {
    const sid = this.sessionId();
    if (sid !== null) this.changesPane.toggle(sid);
  }

  protected openIssue(): void {
    this.issuesState.open.set(true);
  }

  protected openPr(pr: PullRequestSummary): void {
    const projectId = this.projectId();
    if (projectId !== null) this.prState.openPrPage(projectId, pr.ref.number);
  }

  protected createPr(): void {
    const projectId = this.projectId();
    if (projectId !== null) this.prState.openCreatePr(projectId);
  }

  private loadChanges(sessionId: SessionId, device: DeviceId | undefined): void {
    this.changesAbort?.abort();
    const controller = new AbortController();
    this.changesAbort = controller;
    void this.runtime
      .run(
        DesktopApi.use((api) => api['SourceControl.changes']({ sessionId })).pipe(onDevice(device)),
        { signal: controller.signal },
      )
      .then((exit) => {
        if (controller.signal.aborted) return;
        this.changesResult.set(Exit.isSuccess(exit) ? exit.value : null);
      });
  }
}
