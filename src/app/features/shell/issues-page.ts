import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { Effect, Stream } from 'effect';
import { MarkdownView } from '@ui/markdown';
import type {
  IssueDetail,
  IssueSummary,
  ProjectIssuesState,
} from '../../../shared/issue-trackers/issue-trackers.rpc';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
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
        <span>Issues</span
        ><button type="button" class="text-muted-foreground ms-auto text-sm" (click)="refresh()">
          Refresh
        </button>
      </header>
      @if (status(); as current) {
        @if (current.status !== 'available') {
          <div class="p-6 text-sm" data-testid="issues-guidance">
            @switch (current.status) {
              @case ('unbound') {
                <p>Configure an issue tracker for this Project.</p>
              }
              @case ('disconnected') {
                <p>The issue tracker account is disconnected.</p>
              }
              @case ('needs-reconnect') {
                <p>Reconnect the issue tracker account.</p>
              }
              @case ('scope-missing') {
                <p>The selected tracker scope is no longer available.</p>
              }
              @case ('tracker-unavailable') {
                <p>{{ current.detail || 'The issue tracker is unavailable.' }}</p>
              }
            }
            @if (current.status === 'unbound' || current.status === 'scope-missing') {
              <button type="button" class="underline" (click)="configure()">
                {{ current.status === 'scope-missing' ? 'Choose scope' : 'Configure tracker' }}
              </button>
            }
            @if (current.status === 'disconnected' || current.status === 'needs-reconnect') {
              <button type="button" class="underline" (click)="settings.show()">
                Open Settings
              </button>
            }
          </div>
        } @else {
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
                  placeholder="Search Issues"
                  [value]="query()"
                  (input)="query.set($any($event.target).value)"
                />
                <select
                  aria-label="Issue state"
                  class="bg-background text-sm"
                  [value]="stateFilter()"
                  (change)="setStateFilter($any($event.target).value)"
                >
                  <option>Open</option>
                  <option>Closed</option>
                  <option>All</option>
                </select>
                <select
                  aria-label="Assignee"
                  class="bg-background text-sm"
                  [value]="assignedOnly() ? 'me' : 'all'"
                  (change)="assignedOnly.set($any($event.target).value === 'me')"
                >
                  <option value="all">All</option>
                  <option value="me">Assigned to me</option>
                </select>
              </div>
              @if (error(); as message) {
                <p class="text-destructive p-3 text-sm">
                  {{ message }}
                  <button type="button" class="underline" (click)="refresh()">Retry</button>
                </p>
              }
              <div class="min-h-0 overflow-y-auto">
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
                      <span class="tabular-nums">{{ issue.commentCount }}</span> comments</span
                    ><span class="text-muted-foreground text-xs"
                      >{{ issue.labels.join(', ') }} {{ issue.assignees.join(', ') }}
                      {{ issue.updatedAt }}</span
                    >
                  </button>
                } @empty {
                  <p class="text-muted-foreground p-4 text-sm">No Issues found.</p>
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
                >
                  Back to Issues
                </button>
                <p class="text-muted-foreground font-mono text-xs">#{{ issue.key }}</p>
                <h2 class="text-lg">{{ issue.title }}</h2>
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
                } @else if (error(); as message) {
                  <p class="text-destructive mt-4 text-sm">
                    {{ message }}
                    <button type="button" class="underline" (click)="open(issue)">Retry</button>
                  </p>
                }
              } @else {
                <p class="text-muted-foreground text-sm">Select an Issue to see its details.</p>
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
          >
            Retry
          </button>
        </p>
      } @else {
        <p class="text-muted-foreground p-6 text-sm">Loading Issues…</p>
      }
    </div>
  `,
})
export class IssuesPage {
  readonly projectId = input.required<ProjectId>();
  protected readonly settings = inject(SettingsState);
  private readonly runtime = inject(EffectRuntime);
  protected readonly status = signal<ProjectIssuesState | null>(null);
  protected readonly statusError = signal(false);
  protected readonly retryStatus = signal(0);
  protected readonly issues = signal<ReadonlyArray<IssueSummary>>([]);
  protected readonly selected = signal<IssueSummary | null>(null);
  protected readonly detail = signal<IssueDetail | null>(null);
  protected readonly error = signal('');
  protected readonly query = signal('');
  protected readonly stateFilter = signal<'Open' | 'Closed' | 'All'>('Open');
  protected readonly assignedOnly = signal(false);
  protected readonly filtered = computed(() =>
    this.issues().filter(
      (issue) =>
        (!this.assignedOnly() || issue.assignedToMe) &&
        (this.stateFilter() === 'All' || issue.isClosed === (this.stateFilter() === 'Closed')) &&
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
    ),
  );
  constructor() {
    effect((onCleanup) => {
      const projectId = this.projectId();
      this.retryStatus();
      this.status.set(null);
      this.statusError.set(false);
      this.issues.set([]);
      this.selected.set(null);
      const controller = new AbortController();
      void this.runtime.run(
        Stream.unwrap(DesktopApi.use((api) => Effect.succeed(api['IssueTrackers.changes']()))).pipe(
          Stream.runForEach((state) =>
            Effect.sync(() => {
              if (state.projectId === projectId) {
                this.status.set(state);
                if (state.status === 'available') this.refresh();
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
      onCleanup(() => controller.abort());
    });
  }
  protected retry(): void {
    this.retryStatus.update((value) => value + 1);
  }
  protected configure(): void {
    this.settings.showProject(this.projectId());
  }
  protected setStateFilter(value: string): void {
    if (value === 'Open' || value === 'Closed' || value === 'All') this.stateFilter.set(value);
  }
  protected refresh(): void {
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['IssueTrackers.listIssues']({ projectId: this.projectId() }),
      ).pipe(
        Effect.tap((issues) =>
          Effect.sync(() => {
            this.issues.set(issues);
            this.error.set('');
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() =>
            this.error.set('detail' in error ? error.detail : 'Could not reach the issue tracker.'),
          ),
        ),
      ),
    );
  }
  protected open(issue: IssueSummary): void {
    this.selected.set(issue);
    this.detail.set(null);
    this.error.set('');
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['IssueTrackers.getIssue']({ projectId: this.projectId(), key: issue.key }),
      ).pipe(
        Effect.tap((detail) =>
          Effect.sync(() => {
            if (this.selected()?.key === issue.key) this.detail.set(detail);
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() =>
            this.error.set('detail' in error ? error.detail : 'Could not reach the issue tracker.'),
          ),
        ),
      ),
    );
  }
}
