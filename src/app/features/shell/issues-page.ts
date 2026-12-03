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
import { NgTemplateOutlet } from '@angular/common';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorRecord } from '@ng-icons/phosphor-icons/regular';
import { HlmBadgeImports } from '@ui/badge';
import { HlmBreadcrumbImports } from '@ui/breadcrumb';
import { HlmButtonImports } from '@ui/button';
import { ListFilter, ListFilterSelect, type ListFilterOption } from '@ui/list-filter';
import { ListViewEmpty } from '@ui/list-view-empty';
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
  imports: [
    HlmBadgeImports,
    HlmBreadcrumbImports,
    HlmButtonImports,
    ListFilter,
    ListFilterSelect,
    ListViewEmpty,
    MarkdownView,
    NgIcon,
    NgTemplateOutlet,
  ],
  providers: [provideIcons({ phosphorRecord })],
  host: { class: 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header
      class="border-border/60 flex h-12 min-w-0 shrink-0 items-center justify-between gap-3 border-b px-4"
    >
      <nav hlmBreadcrumb aria-label="Breadcrumb" i18n-aria-label class="min-w-0 flex-1">
        <ol hlmBreadcrumbList class="flex-nowrap items-center text-sm">
          @if (projectName(); as name) {
            <li hlmBreadcrumbItem class="min-w-0">
              <span
                class="text-muted-foreground max-w-36 truncate"
                data-testid="issues-project-name"
                >{{ name }}</span
              >
            </li>
            <li hlmBreadcrumbSeparator class="text-muted-foreground/60 select-none">/</li>
          }
          <li hlmBreadcrumbItem class="shrink-0">
            @if (selected() !== null) {
              <button
                type="button"
                class="hover:bg-accent text-muted-foreground hover:text-foreground focus-visible:ring-ring -mx-2 h-7 rounded-lg px-2 transition-colors outline-none focus-visible:ring-2"
                data-testid="issues-breadcrumb-root"
                (click)="clearSelection()"
                i18n
              >
                Issues
              </button>
            } @else {
              <span hlmBreadcrumbPage class="font-medium" data-testid="issues-breadcrumb-root" i18n
                >Issues</span
              >
            }
          </li>
          @if (selected(); as issue) {
            <li hlmBreadcrumbSeparator class="text-muted-foreground/60 select-none">/</li>
            <li hlmBreadcrumbItem class="min-w-0">
              <span
                hlmBreadcrumbPage
                class="truncate font-mono text-xs tabular-nums"
                data-testid="issue-breadcrumb-key"
                >#{{ issue.key }}</span
              >
            </li>
          }
        </ol>
      </nav>
      @if (canBrowse()) {
        <div
          class="border-border/40 bg-background/70 flex shrink-0 items-center gap-0.5 rounded-full border p-0.5 shadow-2xs backdrop-blur-md"
        >
          <app-list-filter
            [title]="filterTitle"
            [searchLabel]="filterSearchLabel"
            testIdPrefix="issue"
            searchTestId="issue-search"
            [active]="hasActiveFilter()"
            [query]="query()"
            [options]="filterOptions"
            (queryChange)="setQuery($event)"
            (reset)="resetFilters()"
          />
          <ng-template #filterOptions>
            <div class="grid grid-cols-2 gap-2">
              <app-list-filter-select
                controlId="issue-state-filter"
                [label]="stateLabel"
                [options]="stateOptions"
                [value]="stateFilter()"
                (valueChange)="setStateFilter($event)"
              />
              <app-list-filter-select
                controlId="issue-assignee-filter"
                [label]="assigneeLabel"
                [options]="assigneeOptions"
                [value]="assignedOnly() ? 'me' : 'all'"
                (valueChange)="setAssignedOnly($event === 'me')"
              />
            </div>
          </ng-template>
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground gap-1.5 rounded-full font-normal"
            [disabled]="status()?.status !== 'available'"
            (click)="refresh()"
          >
            <svg
              class="size-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            <span i18n>Refresh</span>
          </button>
        </div>
      }
    </header>
    @if (degraded()) {
      <div class="text-muted-foreground border-border/60 border-b px-4 py-2 text-sm" role="status">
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
        <app-list-view-empty data-testid="issues-guidance">
          <ng-icon empty-icon name="phosphorRecord" size="22" aria-hidden="true" />
          <span empty-title>{{ guidanceTitle() }}</span>
          @if (current.status === 'unbound') {
            <p empty-description class="text-muted-foreground text-sm" i18n>
              Connect this Project to GitHub Issues or Azure Boards. Choose the entire tracker
              project or narrow which issues appear here.
            </p>
          }
          @if (current.status === 'tracker-unavailable' && current.detail) {
            <p empty-description class="text-muted-foreground text-sm">{{ current.detail }}</p>
          }
          @if (current.status === 'unbound') {
            <button hlmBtn type="button" size="sm" (click)="configure()" i18n>
              Set up issue tracker
            </button>
          }
          @if (current.status === 'disconnected') {
            <button hlmBtn type="button" size="sm" (click)="settings.show()" i18n>
              Open Settings
            </button>
          }
        </app-list-view-empty>
      } @else {
        @if (current.status === 'scope-missing') {
          <div class="border-border/60 border-b px-4 py-2 text-sm" role="status">
            <span i18n>The selected tracker scope is no longer available.</span>
            <button type="button" class="underline" (click)="configure()" i18n>Choose scope</button>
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
        <div class="@container flex min-h-0 min-w-0 flex-1" data-testid="issues-view">
          <aside
            class="border-border/60 flex min-h-0 w-full flex-col overflow-hidden @3xl:w-[768px] @3xl:max-w-[50%] @3xl:min-w-[320px] @3xl:shrink-0 @3xl:resize-x @3xl:border-r data-[view=viewer]:@max-3xl:hidden"
            [attr.data-view]="narrowPane()"
            data-testid="issue-list-pane"
          >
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
                <ul class="flex w-full max-w-3xl flex-col gap-1 p-2">
                  @for (issue of filtered(); track issue.key) {
                    @let active = selected()?.key === issue.key;
                    <li>
                      <button
                        type="button"
                        class="focus-visible:ring-ring w-full rounded-lg px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset"
                        [class]="active ? 'bg-accent/70' : 'hover:bg-accent/40'"
                        [attr.aria-current]="active ? 'true' : null"
                        (click)="open(issue)"
                      >
                        <span
                          class="line-clamp-2 text-sm font-medium wrap-anywhere"
                          [title]="issue.title"
                          >{{ issue.title }}</span
                        >
                        <span
                          class="text-muted-foreground mt-1 flex flex-wrap items-center gap-1.5 text-xs"
                        >
                          <span class="font-mono tabular-nums">#{{ issue.key }}</span>
                          <span hlmBadge variant="outline">{{ issue.type }}</span>
                          <ng-container
                            *ngTemplateOutlet="issueStatus; context: { $implicit: issue }"
                          />
                          <span>{{ issue.author }}</span>
                          @if (issue.commentCount > 0) {
                            <span class="tabular-nums" i18n>{issue.commentCount, plural,
                              =1 {1 comment}
                              other {{{ issue.commentCount }} comments}
                            }</span>
                          }
                        </span>
                        <span class="text-muted-foreground block truncate text-xs">
                          {{ issue.labels.join(', ') }} {{ issue.assignees.join(', ') }}
                          {{ issue.updatedAt }}
                        </span>
                      </button>
                    </li>
                  } @empty {
                    <li class="text-muted-foreground p-4 text-center text-sm" i18n>
                      No Issues found.
                    </li>
                  }
                </ul>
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
          </aside>
          @if (selected(); as issue) {
            <section
              class="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto data-[view=list]:@max-3xl:hidden"
              [attr.data-view]="narrowPane()"
              data-testid="issue-viewer-pane"
            >
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground focus-visible:ring-ring border-border/60 flex h-9 shrink-0 items-center gap-1 border-b px-3 text-left text-xs outline-none focus-visible:ring-2 @3xl:hidden"
                (click)="narrowPane.set('list')"
                i18n
              >
                ← Back to Issues
              </button>
              <div class="px-4 py-5 sm:px-8">
                <header class="flex flex-wrap items-start justify-between gap-3 pb-1">
                  <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                    <h2 class="text-lg font-medium tracking-tight wrap-anywhere">
                      {{ issue.title }}
                    </h2>
                    <div class="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                      <span class="font-mono tabular-nums">#{{ issue.key }}</span>
                      <span hlmBadge variant="outline">{{ issue.type }}</span>
                      <ng-container
                        *ngTemplateOutlet="issueStatus; context: { $implicit: issue }"
                      />
                    </div>
                  </div>
                  <button
                    hlmBtn
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="reference-issue"
                    (click)="referenceIssue(issue)"
                    i18n
                  >
                    Reference in Session
                  </button>
                </header>
                @if (detail(); as full) {
                  <app-markdown-view class="mt-5 text-sm" [text]="full.body" [richHtml]="true" />
                  @for (comment of full.comments; track $index) {
                    <article class="border-border mt-4 border-t pt-3 text-sm">
                      <p class="text-muted-foreground">
                        {{ comment.author }} · {{ comment.createdAt }}
                      </p>
                      <app-markdown-view [text]="comment.body" [richHtml]="true" />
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
              </div>
            </section>
          } @else if (filtered().length > 0) {
            <app-list-view-empty compact class="hidden @3xl:flex">
              <span empty-hint i18n>Select an issue to see its details.</span>
            </app-list-view-empty>
          }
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
    <ng-template #issueStatus let-issue>
      <span hlmBadge variant="secondary" class="gap-1.5">
        <span
          class="size-1.5 shrink-0 rounded-full bg-current"
          [class]="issue.isClosed ? 'text-muted-foreground/70' : 'text-chart-2'"
          aria-hidden="true"
        ></span>
        {{ issue.state }}
      </span>
    </ng-template>
  `,
})
export class IssuesPage {
  readonly projectId = input.required<ProjectId>();
  readonly projectName = input('');
  protected readonly narrowPane = signal<'list' | 'viewer'>('list');
  protected readonly settings = inject(SettingsState);
  private readonly issuesState = inject(IssuesState);
  private readonly runtime = inject(EffectRuntime);
  private lastRefresh = 0;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly status = signal<ProjectIssuesState | null>(null);
  protected readonly guidanceTitle = computed(() => {
    const status = this.status()?.status;
    if (status === 'unbound') return $localize`Set up Issues`;
    if (status === 'disconnected') return $localize`The issue tracker account is disconnected.`;
    return $localize`The issue tracker is unavailable.`;
  });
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
  protected readonly stateLabel = $localize`Issue state`;
  protected readonly assigneeLabel = $localize`Assignee`;
  protected readonly stateOptions: ReadonlyArray<ListFilterOption<'Open' | 'Closed' | 'All'>> = [
    { value: 'Open', label: $localize`Open` },
    { value: 'Closed', label: $localize`Closed` },
    { value: 'All', label: $localize`All states` },
  ];
  protected readonly assigneeOptions: ReadonlyArray<ListFilterOption<'all' | 'me'>> = [
    { value: 'all', label: $localize`Anyone` },
    { value: 'me', label: $localize`Assigned to me` },
  ];
  protected readonly filterTitle = $localize`Filter Issues`;
  protected readonly filterSearchLabel = $localize`Search Issues`;
  protected readonly canBrowse = computed(() => {
    const status = this.status()?.status;
    return (
      status !== undefined &&
      status !== 'unbound' &&
      status !== 'disconnected' &&
      status !== 'tracker-unavailable'
    );
  });
  protected readonly query = signal('');
  protected readonly stateFilter = signal<'Open' | 'Closed' | 'All'>('Open');
  protected readonly assignedOnly = signal(false);
  protected readonly hasActiveFilter = computed(
    () => this.stateFilter() !== 'Open' || this.assignedOnly() || this.query().trim() !== '',
  );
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
      this.clearSelection();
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
    this.settings.showProject(this.projectId(), 'issue-tracker');
  }
  protected resetFilters(): void {
    const filtersChanged = this.stateFilter() !== 'Open' || this.assignedOnly();
    this.stateFilter.set('Open');
    this.assignedOnly.set(false);
    this.setQuery('');
    if (filtersChanged) this.changeFilter();
  }
  protected setStateFilter(value: unknown): void {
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
  protected clearSelection(): void {
    this.selected.set(null);
    this.narrowPane.set('list');
  }

  protected open(issue: IssueSummary): void {
    this.narrowPane.set('viewer');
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
