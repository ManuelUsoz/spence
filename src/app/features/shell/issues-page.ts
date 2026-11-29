import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Effect, Stream } from 'effect';
import { MarkdownView } from '@ui/markdown';
import type {
  IssueDetail,
  IssueSummary,
  ProjectIssuesState,
} from '../../../shared/issue-trackers/issue-trackers.rpc';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import { IssuesState } from '../../core/issues-state';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { SettingsState } from './settings-state';

@Component({
  selector: 'app-issues-page',
  imports: [MarkdownView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full min-h-0 flex-col">
      <header class="border-border/60 flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <span i18n>Issues</span
        ><button
          type="button"
          class="text-muted-foreground ms-auto text-sm"
          (click)="refresh()"
          [disabled]="status()?.status !== 'available'"
          i18n
        >
          Refresh
        </button>
      </header>
      @if (degraded()) {
        <div
          class="text-muted-foreground border-border/60 border-b px-4 py-2 text-sm"
          role="status"
        >
          <span i18n>{{ degradedMessage() }} · cached{{ cacheAge() }}</span>
          <button type="button" class="underline" (click)="retry()" i18n>Retry</button>
        </div>
      }
      @if (status(); as current) {
        @if (
          current.status !== 'available' &&
          current.status !== 'needs-reconnect' &&
          current.status !== 'offline' &&
          current.status !== 'rate-limited' &&
          current.status !== 'scope-missing'
        ) {
          <div class="p-6 text-sm" data-testid="issues-guidance">
            @switch (current.status) {
              @case ('unbound') {
                <p i18n>Configure an issue tracker for this Project.</p>
              }
              @case ('disconnected') {
                <p i18n>The issue tracker account is disconnected.</p>
              }
              @case ('tracker-unavailable') {
                @if (current.detail) {
                  <p>{{ current.detail }}</p>
                } @else {
                  <p i18n>The issue tracker is unavailable.</p>
                }
              }
            }
            @if (current.status === 'unbound') {
              <button type="button" class="underline" (click)="configure()" i18n>
                Configure tracker
              </button>
            }
            @if (current.status === 'disconnected') {
              <button type="button" class="underline" (click)="settings.show()" i18n>
                Open Settings
              </button>
            }
          </div>
        } @else {
          @if (current.status === 'scope-missing') {
            <div class="border-border/60 border-b px-4 py-2 text-sm" role="status">
              <span i18n>The selected tracker scope is no longer available.</span>
              <button type="button" class="underline" (click)="configure()" i18n>
                Choose scope
              </button>
            </div>
          }
          @if (current.status === 'needs-reconnect') {
            <div
              class="text-muted-foreground border-border/60 border-b px-4 py-2 text-sm"
              role="status"
            >
              <span i18n>Reconnect the issue tracker · cached{{ cacheAge() }}</span>
              <button type="button" class="underline" (click)="retry()" i18n>Retry</button>
              <button type="button" class="underline" (click)="settings.show()" i18n>
                Open Settings
              </button>
            </div>
          }
          <div class="flex min-h-0 flex-1 overflow-hidden">
            <section
              class="border-border/60 flex min-h-0 w-full flex-col border-r md:w-96"
              [class.hidden]="selected() !== null"
              [class.md:flex]="selected() !== null"
            >
              <div class="flex flex-wrap gap-2 border-b p-3">
                <input
                  data-testid="issue-search"
                  class="border-input min-w-0 flex-1 rounded border px-2 py-1 text-sm"
                  i18n-placeholder
                  placeholder="Search Issues"
                  [value]="query()"
                  (input)="setQuery($any($event.target).value)"
                />
                <select
                  i18n-aria-label
                  aria-label="Issue state"
                  class="bg-background text-sm"
                  [value]="stateFilter()"
                  (change)="setStateFilter($any($event.target).value)"
                >
                  <option value="Open" i18n>Open</option>
                  <option value="Closed" i18n>Closed</option>
                  <option value="All" i18n>All</option>
                </select>
                <select
                  i18n-aria-label
                  aria-label="Assignee"
                  class="bg-background text-sm"
                  [value]="assignedOnly() ? 'me' : 'all'"
                  (change)="setAssignedOnly($any($event.target).value === 'me')"
                >
                  <option value="all" i18n>All</option>
                  <option value="me" i18n>Assigned to me</option>
                </select>
              </div>
              @if (error(); as message) {
                <p class="text-destructive p-3 text-sm">
                  {{ message }}
                  <button type="button" class="underline" (click)="refresh()" i18n>Retry</button>
                </p>
              }
              <div class="min-h-0 overflow-y-auto">
                @if (listLoading() && issues().length === 0) {
                  <p class="text-muted-foreground p-4 text-sm" i18n>Loading Issues…</p>
                } @else if ((!error() && !degraded()) || issues().length > 0) {
                  @for (issue of filtered(); track issue.key) {
                    <button
                      type="button"
                      class="hover:bg-accent flex w-full flex-col gap-1 border-b p-3 text-left"
                      (click)="open(issue)"
                    >
                      <span class="text-sm">{{ issue.title }}</span
                      ><span class="text-muted-foreground text-xs"
                        ><span class="font-mono">#{{ issue.key }}</span> · {{ issue.type }} ·
                        {{ issue.state }} · {{ issue.author }} ·
                        <span class="tabular-nums">{{ issue.commentCount }}</span>
                        <span i18n>comments</span></span
                      ><span class="text-muted-foreground text-xs"
                        >{{ issue.labels.join(', ') }} {{ issue.assignees.join(', ') }}
                        {{ issue.updatedAt }}</span
                      >
                    </button>
                  } @empty {
                    <p class="text-muted-foreground p-4 text-sm" i18n>No Issues found.</p>
                  }
                }
                @if (hasMore()) {
                  <button
                    type="button"
                    class="text-muted-foreground p-3 text-sm"
                    [disabled]="
                      !!degraded() ||
                      status()?.status === 'needs-reconnect' ||
                      status()?.status === 'scope-missing'
                    "
                    (click)="loadMore()"
                    i18n
                  >
                    Load more
                  </button>
                }
              </div>
            </section>
            <section
              class="min-w-0 flex-1 overflow-y-auto p-5"
              [class.hidden]="selected() === null"
              [class.md:block]="selected() === null"
            >
              @if (selected(); as issue) {
                <button
                  type="button"
                  class="text-muted-foreground mb-3 text-sm md:hidden"
                  (click)="selected.set(null)"
                  i18n
                >
                  Back to Issues
                </button>
                <p class="text-muted-foreground font-mono text-xs">#{{ issue.key }}</p>
                <h2 class="text-lg">{{ issue.title }}</h2>
                <button
                  type="button"
                  class="underline text-sm"
                  data-testid="reference-issue"
                  (click)="referenceIssue(issue)"
                  i18n
                >
                  Reference in Session
                </button>
                <p class="text-muted-foreground text-sm">{{ issue.type }} · {{ issue.state }}</p>
                @if (detail(); as full) {
                  <app-markdown-view class="mt-5 text-sm" [text]="full.body" />
                  @for (comment of full.comments; track $index) {
                    <article class="border-border mt-4 border-t pt-3 text-sm">
                      <p class="text-muted-foreground">
                        {{ comment.author }} · {{ comment.createdAt }}
                      </p>
                      <app-markdown-view [text]="comment.body" />
                    </article>
                  }
                } @else if (detailLoading()) {
                  <p class="text-muted-foreground mt-4 text-sm" i18n>Loading Issue…</p>
                } @else if (detailError(); as message) {
                  <p class="text-destructive mt-4 text-sm">
                    {{ message }}
                    <button type="button" class="underline" (click)="open(issue)" i18n>
                      Retry
                    </button>
                  </p>
                }
              } @else {
                <p class="text-muted-foreground text-sm" i18n>
                  Select an Issue to see its details.
                </p>
              }
            </section>
          </div>
        }
      } @else if (statusError()) {
        <p class="text-destructive p-6 text-sm">
          Could not load tracker status.
          <button
            type="button"
            data-testid="retry-issue-status"
            class="underline"
            (click)="retry()"
            i18n
          >
            Retry
          </button>
        </p>
      } @else {
        <p class="text-muted-foreground p-6 text-sm" i18n>Loading Issues…</p>
      }
    </div>
  `,
})
export class IssuesPage {
  readonly projectId = input.required<ProjectId>();
  protected readonly settings = inject(SettingsState);
  private readonly issuesState = inject(IssuesState);
  private readonly runtime = inject(EffectRuntime);
  private lastRefresh = 0;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly status = signal<ProjectIssuesState | null>(null);
  protected readonly statusError = signal(false);
  protected readonly retryStatus = signal(0);
  protected readonly issues = signal<ReadonlyArray<IssueSummary>>([]);
  private readonly serverMatches = signal<ReadonlyArray<IssueSummary>>([]);
  protected readonly hasMore = signal(false);
  private page = 1;
  private readonly filterLists = new Map<string, ReadonlyArray<IssueSummary>>();
  protected readonly selected = signal<IssueSummary | null>(null);
  protected readonly detail = signal<IssueDetail | null>(null);
  protected readonly error = signal('');
  protected readonly detailError = signal('');
  protected readonly listLoading = signal(true);
  protected readonly detailLoading = signal(false);
  protected readonly degraded = signal('');
  private readonly retryAt = signal<number | undefined>(undefined);
  private readonly now = signal(Date.now());
  protected readonly degradedMessage = computed(() => {
    const message = this.degraded();
    const reset = this.retryAt();
    if (message !== $localize`Rate limit reached` || reset === undefined) return message;
    if (this.status()?.kind === 'azure-boards')
      return $localize`Azure DevOps throttled · retry in ${Math.max(0, Math.ceil((reset - this.now()) / 1_000))}:seconds:s`;
    return $localize`Rate limit reached · resets ${new Date(reset).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}:time:`;
  });
  private readonly cachedAt = signal<number | undefined>(undefined);
  protected readonly cacheAge = computed(() => {
    const cachedAt = this.cachedAt();
    return cachedAt === undefined
      ? ''
      : ` ${Math.max(0, Math.floor((this.now() - cachedAt) / 60_000))}m`;
  });
  protected readonly query = signal('');
  protected readonly stateFilter = signal<'Open' | 'Closed' | 'All'>('Open');
  protected readonly assignedOnly = signal(false);
  protected readonly filtered = computed(() => {
    const matchesFilter = (issue: IssueSummary) =>
      (!this.assignedOnly() || issue.assignedToMe) &&
      (this.stateFilter() === 'All' || issue.isClosed === (this.stateFilter() === 'Closed'));
    const local = this.issues().filter(
      (issue) =>
        matchesFilter(issue) &&
        [
          issue.key,
          issue.title,
          issue.type,
          issue.state,
          issue.author,
          ...issue.labels,
          ...issue.assignees,
        ]
          .join(' ')
          .toLowerCase()
          .includes(this.query().toLowerCase()),
    );
    return [
      ...local,
      ...this.serverMatches().filter(
        (issue) => matchesFilter(issue) && !local.some((entry) => entry.key === issue.key),
      ),
    ];
  });
  constructor() {
    effect(() => {
      const target = this.issuesState.target();
      if (target === null || target.ref.projectId !== this.projectId()) return;
      this.issuesState.target.set(null);
      void this.runtime.run(
        DesktopApi.use((api) =>
          api['IssueTrackers.getIssue']({
            projectId: target.ref.projectId,
            key: target.ref.key,
            requireInScope: true,
          }),
        ).pipe(
          Effect.catch((error) =>
            typeof error.reason === 'string' &&
            ['NetworkUnavailable', 'RateLimited', 'TokenExpired', 'NotAuthenticated'].includes(
              error.reason,
            )
              ? DesktopApi.use((api) =>
                  api['IssueTrackers.getIssue']({
                    projectId: target.ref.projectId,
                    key: target.ref.key,
                    cacheOnly: true,
                  }),
                )
              : Effect.fail(error),
          ),
          Effect.tap((detail) => Effect.sync(() => this.open(detail))),
          Effect.catch(() =>
            DesktopApi.use((api) => api['Links.openExternal']({ url: target.url })).pipe(
              Effect.ignore,
            ),
          ),
        ),
      );
    });
    effect((onCleanup) => {
      const projectId = this.projectId();
      this.retryStatus();
      this.listLoading.set(true);
      this.status.set(null);
      this.statusError.set(false);
      this.issues.set([]);
      this.serverMatches.set([]);
      this.filterLists.clear();
      this.selected.set(null);
      const controller = new AbortController();
      const poll = () => {
        if (document.hasFocus() && this.status()?.status === 'available') this.refresh(true);
      };
      const timer = setInterval(poll, 60_000);
      const clock = setInterval(() => this.now.set(Date.now()), 1_000);
      const onFocus = () => {
        if (Date.now() - this.lastRefresh >= 30_000) poll();
      };
      window.addEventListener('focus', onFocus);
      void this.runtime.run(
        Stream.unwrap(
          DesktopApi.use((api) => Effect.succeed(api['IssueTrackers.changes']({ projectId }))),
        ).pipe(
          Stream.runForEach((state) =>
            Effect.sync(() => {
              if (state.projectId === projectId) {
                this.status.set(state);
                this.now.set(Date.now());
                this.cachedAt.set(state.cachedAt);
                if (state.status === 'available') {
                  this.degraded.set('');
                  untracked(() => this.loadCached());
                } else if (state.status === 'needs-reconnect' || state.status === 'scope-missing') {
                  this.degraded.set('');
                  untracked(() => this.loadCached(false));
                } else if (state.status === 'offline' || state.status === 'rate-limited') {
                  this.showReadError({
                    reason: state.status === 'offline' ? 'NetworkUnavailable' : 'RateLimited',
                    resetAt: state.resetAt,
                  });
                  untracked(() => this.loadCached(false));
                }
              }
            }),
          ),
          Effect.catchCause(() =>
            Effect.sync(() => {
              if (!controller.signal.aborted) this.statusError.set(true);
            }),
          ),
        ),
        { signal: controller.signal },
      );
      onCleanup(() => {
        controller.abort();
        clearInterval(timer);
        clearInterval(clock);
        if (this.searchTimer !== undefined) clearTimeout(this.searchTimer);
        window.removeEventListener('focus', onFocus);
      });
    });
  }
  protected retry(): void {
    this.retryStatus.update((value) => value + 1);
  }
  protected configure(): void {
    this.settings.showProject(this.projectId());
  }
  protected setStateFilter(value: string): void {
    if (value === 'Open' || value === 'Closed' || value === 'All') {
      this.stateFilter.set(value);
      this.changeFilter();
    }
  }
  protected setAssignedOnly(value: boolean): void {
    this.assignedOnly.set(value);
    this.changeFilter();
  }
  private filter(): { state: 'open' | 'closed' | 'all'; assignedOnly: boolean } {
    return {
      state:
        this.stateFilter() === 'Open' ? 'open' : this.stateFilter() === 'Closed' ? 'closed' : 'all',
      assignedOnly: this.assignedOnly(),
    };
  }
  private changeFilter(): void {
    this.serverMatches.set([]);
    if (this.query().trim().length >= 2) this.setQuery(this.query());
    const cached = this.filterLists.get(JSON.stringify(this.filter()));
    if (cached !== undefined) this.issues.set(cached);
    this.page = 1;
    if (cached === undefined)
      this.loadCached(!this.degraded() && this.status()?.status === 'available');
    else if (!this.degraded() && this.status()?.status === 'available') this.refresh(false, false);
  }
  protected setQuery(value: string): void {
    this.query.set(value);
    this.serverMatches.set([]);
    this.page = 1;
    this.hasMore.set(this.issues().length >= 100);
    if (this.searchTimer !== undefined) clearTimeout(this.searchTimer);
    if (
      value.trim().length < 2 ||
      this.degraded() ||
      this.status()?.status === 'needs-reconnect' ||
      this.status()?.status === 'scope-missing'
    )
      return;
    this.searchTimer = setTimeout(() => {
      if (
        this.degraded() ||
        this.status()?.status === 'needs-reconnect' ||
        this.status()?.status === 'scope-missing'
      )
        return;
      const projectId = this.projectId();
      const filter = this.filter();
      const filterKey = JSON.stringify(filter);
      void this.runtime.run(
        DesktopApi.use((api) =>
          api['IssueTrackers.listIssues']({ projectId, query: value.trim(), ...filter }),
        ).pipe(
          Effect.tap((results) =>
            Effect.sync(() => {
              if (
                this.projectId() !== projectId ||
                this.query() !== value ||
                JSON.stringify(this.filter()) !== filterKey
              )
                return;
              this.serverMatches.set(results);
              this.page = 1;
              this.hasMore.set(results.length === 100);
            }),
          ),
          Effect.catch((error) => Effect.sync(() => this.showReadError(error))),
        ),
      );
    }, 400);
  }
  private loadCached(refreshAfter = true): void {
    const filter = this.filter();
    const filterKey = JSON.stringify(filter);
    const projectId = this.projectId();
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['IssueTrackers.listIssues']({ projectId, cacheOnly: true, ...filter }),
      ).pipe(
        Effect.tap((issues) =>
          Effect.sync(() => {
            if (this.projectId() === projectId && JSON.stringify(this.filter()) === filterKey) {
              this.filterLists.set(filterKey, issues);
              this.issues.set(issues);
              if (!refreshAfter) this.listLoading.set(false);
            }
          }),
        ),
        Effect.catch(() =>
          Effect.sync(() => {
            if (
              !refreshAfter &&
              this.projectId() === projectId &&
              JSON.stringify(this.filter()) === filterKey
            ) {
              this.listLoading.set(false);
              this.error.set($localize`Could not load cached Issues.`);
            }
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (
              refreshAfter &&
              this.projectId() === projectId &&
              JSON.stringify(this.filter()) === filterKey
            )
              this.refresh(false, false);
          }),
        ),
      ),
    );
  }
  protected refresh(background = false, reconcile = true): void {
    this.lastRefresh = Date.now();
    const projectId = this.projectId();
    const filter = this.filter();
    const filterKey = JSON.stringify(filter);
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['IssueTrackers.listIssues']({
          projectId,
          background,
          reconcile,
          ...filter,
        }),
      ).pipe(
        Effect.tap((issues) =>
          Effect.sync(() => {
            if (this.projectId() !== projectId) return;
            const merged = issues;
            this.filterLists.set(filterKey, merged);
            if (JSON.stringify(this.filter()) !== filterKey) return;
            this.issues.set(merged);
            this.listLoading.set(false);
            if (!background) {
              this.page = 1;
              this.hasMore.set(issues.length === 100);
            }
            this.error.set('');
            this.degraded.set('');
            this.cachedAt.set(Date.now());
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (this.projectId() === projectId) {
              this.listLoading.set(false);
              this.showReadError(error);
            }
          }),
        ),
      ),
    );
  }
  protected loadMore(): void {
    const projectId = this.projectId();
    const page = this.page + 1;
    const query = this.query().trim();
    const filter = this.filter();
    const filterKey = JSON.stringify(filter);
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['IssueTrackers.listIssues']({
          projectId,
          page,
          ...filter,
          ...(query.length >= 2 ? { query } : {}),
        }),
      ).pipe(
        Effect.tap((issues) =>
          Effect.sync(() => {
            if (
              this.projectId() !== projectId ||
              JSON.stringify(this.filter()) !== filterKey ||
              this.query().trim() !== query
            )
              return;
            this.page = page;
            this.hasMore.set(issues.length === 100);
            if (query.length >= 2) {
              this.serverMatches.update((current) => [
                ...current,
                ...issues.filter((item) => !current.some((existing) => existing.key === item.key)),
              ]);
              return;
            }
            this.issues.update((current) => {
              const merged = [
                ...current,
                ...issues.filter((item) => !current.some((existing) => existing.key === item.key)),
              ];
              this.filterLists.set(filterKey, merged);
              return merged;
            });
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (this.projectId() === projectId) this.showReadError(error);
          }),
        ),
      ),
    );
  }
  protected referenceIssue(issue: IssueSummary): void {
    this.issuesState.reference.set({
      projectId: this.projectId(),
      key: issue.key,
      title: issue.title,
    });
  }
  protected open(issue: IssueSummary): void {
    const projectId = this.projectId();
    this.selected.set(issue);
    this.detail.set(null);
    this.detailLoading.set(true);
    this.detailError.set('');
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['IssueTrackers.getIssue']({
          projectId,
          key: issue.key,
          cacheOnly: true,
        }),
      ).pipe(
        Effect.tap((detail) =>
          Effect.sync(() => {
            if (this.projectId() === projectId && this.selected()?.key === issue.key) {
              this.detail.set(detail);
              this.detailLoading.set(false);
            }
          }),
        ),
        Effect.catch(() =>
          Effect.sync(() => {
            if (
              this.projectId() === projectId &&
              this.selected()?.key === issue.key &&
              (this.degraded() ||
                this.status()?.status === 'needs-reconnect' ||
                this.status()?.status === 'scope-missing')
            ) {
              this.detailError.set($localize`Not available offline.`);
              this.detailLoading.set(false);
            }
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (this.projectId() === projectId && this.selected()?.key === issue.key)
              this.refreshDetail(issue, projectId);
          }),
        ),
      ),
    );
  }
  private refreshDetail(issue: IssueSummary, projectId: ProjectId): void {
    if (
      this.degraded() ||
      this.status()?.status === 'needs-reconnect' ||
      this.status()?.status === 'scope-missing'
    )
      return;
    void this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.getIssue']({ projectId, key: issue.key })).pipe(
        Effect.tap((detail) =>
          Effect.sync(() => {
            if (this.projectId() === projectId && this.selected()?.key === issue.key) {
              this.detail.set(detail);
              this.detailLoading.set(false);
            }
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (this.projectId() === projectId && this.selected()?.key === issue.key) {
              this.showReadError(error, true);
              this.detailLoading.set(false);
            }
          }),
        ),
      ),
    );
  }
  private showReadError(error: unknown, detailRead = false): void {
    const reason =
      typeof error === 'object' && error !== null && 'reason' in error ? error.reason : undefined;
    const detail =
      typeof error === 'object' &&
      error !== null &&
      'detail' in error &&
      typeof error.detail === 'string'
        ? error.detail
        : undefined;
    if (reason === 'NetworkUnavailable') this.degraded.set($localize`Offline`);
    else if (reason === 'RateLimited') {
      const resetAt =
        typeof error === 'object' &&
        error !== null &&
        'resetAt' in error &&
        typeof error.resetAt === 'number'
          ? error.resetAt
          : undefined;
      this.retryAt.set(resetAt);
      this.now.set(Date.now());
      this.degraded.set($localize`Rate limit reached`);
    } else if (reason === 'NotAuthenticated' || reason === 'TokenExpired')
      this.degraded.set($localize`Reconnect the issue tracker`);
    else if (detailRead)
      this.detailError.set(detail ?? $localize`Could not reach the issue tracker.`);
    else this.error.set(detail ?? $localize`Could not reach the issue tracker.`);
    if (detailRead && this.degraded() && this.detail() === null)
      this.detailError.set($localize`Not available offline.`);
  }
}
