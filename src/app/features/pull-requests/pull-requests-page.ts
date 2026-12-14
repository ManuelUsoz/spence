import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorGitPullRequest } from '@ng-icons/phosphor-icons/regular';
import { Cause, Effect, Exit } from 'effect';
import { HlmBreadcrumbImports } from '@ui/breadcrumb';
import { HlmButtonImports } from '@ui/button';
import { HlmInputImports } from '@ui/input';
import { ListFilter, ListFilterSelect, type ListFilterOption } from '@ui/list-filter';
import { ListViewEmpty } from '@ui/list-view-empty';
import { HlmPopoverImports } from '@ui/popover';
import { toast } from '@ui/toast';
import { Timestamp, type ProjectId } from '../../../shared/projects/projects.rpc';
import {
  GitHostError,
  PullRequestNumber,
  type AddCommentTarget,
  type CheckRun,
  type CommentId,
  type HostCapabilities,
  type LocalBaseUpdateResult,
  type MergeMethod,
  type PostMergeActionsState,
  type ProjectPullRequestsState,
  type PullRequestCommentKind,
  type PullRequestDetail,
  type PullRequestRevision,
  type PullRequestSummary,
  type ReviewThread,
  type PullRequestUpdatePatch,
  type ReviewId,
  type ReviewSubmitEvent,
  type ReviewThreadId,
  type ViewedFileEntry,
} from '../../../shared/pull-requests/pull-requests.rpc';
import type { MetaReviewFinding } from '../../../shared/pull-requests/meta-review';
import {
  resolveMetaReviewSettings,
  type ResolvedMetaReviewSettings,
} from '../../../shared/settings/meta-review-settings';
import { DesktopApi, type DesktopApiShape } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { PullRequestsState } from '../../core/pull-requests-state';
import { PrCreateForm } from './pr-create-form';
import {
  PrDetailPane,
  type DiffLoadState,
  type PrConflictState,
  type PrDetailTab,
} from './pr-detail-pane';
import type { MetaReviewLoadState } from './pr-meta-review-summary';
import { PrRenderClient } from './pr-render-client';
import { formatCachedAge, formatResetTime, prStateLabel } from './pr-status';

type PrFilter = 'all' | 'mine' | 'reviewRequested';

type DetailLoadState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly detail: string }
  | { readonly status: 'loaded'; readonly value: PullRequestDetail };

/**
 * Dedicated Pull requests page (Variant D):
 * - 48px top toolbar (`All`, `Mine`, `Review requested`, search/filter, `#number` pin, `Refresh`, `Create PR`)
 * - Quiet degraded status strip (`Offline`, `Rate limit`, `Reconnect`)
 * - Unified full-bleed master-detail frame (`340px` left PR list + primary detail pane with `24px 32px` padding)
 */
@Component({
  selector: 'app-pull-requests-page',
  imports: [
    HlmBreadcrumbImports,
    HlmButtonImports,
    HlmInputImports,
    HlmPopoverImports,
    ListFilter,
    ListFilterSelect,
    ListViewEmpty,
    NgIcon,
    PrDetailPane,
    PrCreateForm,
  ],
  providers: [provideIcons({ phosphorGitPullRequest })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
    'data-testid': 'pull-requests-page',
  },
  template: `
    <!-- 48px Top Toolbar -->
    <header
      class="border-border/60 flex h-12 min-w-0 shrink-0 items-center justify-between gap-3 border-b px-4"
      data-testid="pull-requests-header"
    >
      @if (activeTab() === 'files' && selectedNumber() !== null && !createMode()) {
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="sm"
          class="text-muted-foreground hover:text-foreground -ml-1 h-7 shrink-0 gap-1 rounded-lg px-2 text-xs font-normal transition-[opacity,transform,color] duration-180 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-[opacity,color] motion-reduce:duration-120 starting:-translate-x-1 starting:opacity-0 motion-reduce:starting:translate-x-0"
          data-testid="pr-list-toggle"
          [attr.aria-expanded]="!listCollapsed()"
          (click)="togglePrList()"
        >
          <span aria-hidden="true">{{ listCollapsed() ? '‹' : '›' }}</span>
          <span i18n>Pull requests</span>
        </button>
      }
      <nav hlmBreadcrumb aria-label="Breadcrumb" i18n-aria-label class="min-w-0 flex-1">
        <ol hlmBreadcrumbList class="flex-nowrap items-center text-sm">
          @if (projectName(); as name) {
            <li hlmBreadcrumbItem class="min-w-0">
              <span
                class="text-muted-foreground max-w-36 truncate"
                data-testid="pull-requests-project-name"
                >{{ name }}</span
              >
            </li>
            <li hlmBreadcrumbSeparator class="text-muted-foreground/60 select-none">/</li>
          }
          <li hlmBreadcrumbItem class="shrink-0">
            @if (selectedNumber() !== null || createMode()) {
              <button
                type="button"
                class="hover:bg-accent text-muted-foreground hover:text-foreground focus-visible:ring-ring -mx-2 h-7 rounded-lg px-2 transition-colors outline-none focus-visible:ring-2"
                data-testid="pr-breadcrumb-root"
                (click)="clearSelection()"
                i18n
              >
                Pull requests
              </button>
            } @else {
              <span hlmBreadcrumbPage class="font-medium" data-testid="pr-breadcrumb-root" i18n
                >Pull requests</span
              >
            }
          </li>
          @if (createMode()) {
            <li hlmBreadcrumbSeparator class="text-muted-foreground/60 select-none">/</li>
            <li hlmBreadcrumbItem class="shrink-0">
              <span hlmBreadcrumbPage class="font-medium" data-testid="pr-breadcrumb-create" i18n
                >New Pull request</span
              >
            </li>
          } @else if (selectedNumber(); as num) {
            <li hlmBreadcrumbSeparator class="text-muted-foreground/60 select-none">/</li>
            <li hlmBreadcrumbItem class="shrink-0">
              @if (activeTab() === 'files' && activeFilePath() !== null) {
                <button
                  type="button"
                  class="hover:bg-accent text-muted-foreground hover:text-foreground focus-visible:ring-ring -mx-2 h-7 rounded-lg px-2 font-mono text-xs tabular-nums transition-colors outline-none focus-visible:ring-2"
                  data-testid="pr-breadcrumb-pr"
                  (click)="onActiveTabChange('overview')"
                >
                  #{{ num }}
                </button>
              } @else {
                <span
                  hlmBreadcrumbPage
                  class="font-mono text-xs font-medium tabular-nums"
                  data-testid="pr-breadcrumb-pr"
                  >#{{ num }}</span
                >
              }
            </li>
            @if (activeTab() === 'files' && activeFilePath(); as filePath) {
              <li hlmBreadcrumbSeparator class="text-muted-foreground/60 select-none">/</li>
              <li hlmBreadcrumbItem class="min-w-0">
                <span
                  hlmBreadcrumbPage
                  class="max-w-64 truncate font-mono text-xs"
                  [title]="filePath"
                  data-testid="pr-breadcrumb-file"
                  >{{ filePath }}</span
                >
              </li>
            }
          }
        </ol>
      </nav>

      @if (projectId(); as pid) {
        <div
          class="border-border/40 bg-background/70 flex shrink-0 items-center gap-0.5 rounded-full border p-0.5 shadow-2xs backdrop-blur-md"
        >
          <app-list-filter
            [title]="filterTitle"
            [searchLabel]="filterSearchLabel"
            testIdPrefix="pr"
            searchTestId="pr-search-input"
            [active]="hasActiveFilter()"
            [query]="searchQuery()"
            [options]="filterControls"
            (queryChange)="searchQuery.set($event)"
            (reset)="resetFilters()"
          />
          <ng-template #filterControls>
            <app-list-filter-select
              controlId="pr-list-filter"
              [label]="filterOptionLabel"
              [options]="filterOptions"
              [value]="filter()"
              (valueChange)="filter.set($event)"
            />
          </ng-template>

          <!-- Pin by Number Floating Menu -->
          <hlm-popover
            [sideOffset]="6"
            align="end"
            [state]="lookupPopoverState()"
            (stateChanged)="lookupPopoverState.set($event === 'open' ? 'open' : 'closed')"
          >
            <button
              hlmPopoverTrigger
              hlmBtn
              type="button"
              variant="ghost"
              size="sm"
              class="text-muted-foreground gap-1.5 rounded-full font-normal"
              data-testid="pr-lookup-trigger"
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
                <line x1="4" x2="20" y1="9" y2="9" />
                <line x1="4" x2="20" y1="15" y2="15" />
                <line x1="10" x2="8" y1="3" y2="21" />
                <line x1="16" x2="14" y1="3" y2="21" />
              </svg>
              <span i18n>Pin</span>
            </button>
            <div
              *hlmPopoverPortal="let ctx"
              hlmPopoverContent
              class="w-64 gap-2.5 rounded-xl p-3"
              data-testid="pr-lookup-popover"
            >
              <span class="text-xs font-medium" i18n>Pin by number</span>
              <form class="flex items-center gap-1.5" (submit)="lookupNumber($event, pid)">
                <input
                  hlmInput
                  type="text"
                  class="h-7 flex-1 font-mono text-xs"
                  placeholder="#123"
                  aria-label="Look up Pull request by number"
                  i18n-aria-label
                  data-testid="pr-lookup-input"
                  [value]="lookupInput()"
                  (input)="lookupInput.set($any($event.target).value)"
                />
                <button
                  hlmBtn
                  type="submit"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2.5 text-xs"
                  data-testid="pr-lookup-submit"
                  [disabled]="lookingUp()"
                  i18n
                >
                  Pin
                </button>
              </form>
              @if (lookupError(); as err) {
                <p class="text-destructive text-xs" data-testid="pr-lookup-error">{{ err }}</p>
              }
            </div>
          </hlm-popover>

          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground gap-1.5 rounded-full font-normal"
            data-testid="pull-requests-refresh"
            (click)="retryProject()"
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

          <button
            hlmBtn
            type="button"
            variant="default"
            size="sm"
            class="h-7 gap-1 rounded-full px-3 text-xs"
            data-testid="pr-create-button"
            (click)="openCreate()"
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
              <path d="M5 12h14" />
              <path d="M12 5v14" />
            </svg>
            <span i18n>Create PR</span>
          </button>
        </div>
      }
    </header>

    <!-- Quiet Degraded Status Strip -->
    @if (degradedBanner(); as banner) {
      <div
        class="border-border/60 bg-muted/40 flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
        data-testid="pr-degraded-strip"
      >
        <span class="text-muted-foreground">{{ banner.message }}</span>
        @if (banner.action === 'reconnect') {
          <button
            hlmBtn
            type="button"
            variant="outline"
            size="sm"
            class="h-6 px-2 text-xs"
            data-testid="pr-degraded-reconnect"
            (click)="triggerOpenSettings()"
            i18n
          >
            Reconnect
          </button>
        } @else {
          <button
            hlmBtn
            type="button"
            variant="outline"
            size="sm"
            class="h-6 px-2 text-xs"
            data-testid="pr-degraded-retry"
            (click)="retryProject()"
            i18n
          >
            Retry
          </button>
        }
      </div>
    }

    <!-- Body -->
    @if (projectId() === null) {
      <app-list-view-empty data-testid="pull-requests-view">
        <ng-icon empty-icon name="phosphorGitPullRequest" size="22" aria-hidden="true" />
        <span empty-title i18n>Select a Project to view Pull requests.</span>
      </app-list-view-empty>
    } @else if (projectState(); as state) {
      @if (state._tag === 'Unavailable') {
        <app-list-view-empty data-testid="pull-requests-view">
          <ng-icon empty-icon name="phosphorGitPullRequest" size="22" aria-hidden="true" />
          <span empty-title i18n>Pull requests are unavailable</span>
          <p
            empty-description
            class="text-muted-foreground text-sm"
            data-testid="pr-unavailable-detail"
          >
            {{ state.detail }}
          </p>
        </app-list-view-empty>
      } @else if (state.accountStatus === 'disconnected' && state.summaries.length === 0) {
        <app-list-view-empty data-testid="pull-requests-view">
          <ng-icon empty-icon name="phosphorGitPullRequest" size="22" aria-hidden="true" />
          <span empty-title data-testid="pr-empty-disconnected" i18n
            >Connect GitHub to view Pull requests.</span
          >
          <button
            hlmBtn
            type="button"
            size="sm"
            data-testid="pr-connect-github"
            (click)="triggerOpenSettings()"
            i18n
          >
            Connect GitHub
          </button>
        </app-list-view-empty>
      } @else if (state.summaries.length === 0 && extraSummaries().length === 0) {
        <app-list-view-empty data-testid="pull-requests-view">
          <ng-icon empty-icon name="phosphorGitPullRequest" size="22" aria-hidden="true" />
          <span empty-title data-testid="pr-empty-repo" i18n
            >No Pull requests in {{ projectName() }} yet.</span
          >
        </app-list-view-empty>
      } @else {
        <!-- Unified Master-Detail Frame (ChangesFrame geometry) -->
        <div class="@container flex min-h-0 min-w-0 flex-1" data-testid="pull-requests-view">
          <aside
            class="border-border/60 flex min-h-0 flex-col transition-[width,min-width,max-width,opacity,border-color] ease-[var(--ease-drawer)] motion-reduce:transition-[opacity,border-color] motion-reduce:duration-150 motion-reduce:ease-out data-[view=viewer]:@max-3xl:hidden"
            [class]="
              listCollapsed()
                ? 'pointer-events-none w-0 max-w-0 min-w-0 overflow-hidden border-r-0 opacity-0 duration-200'
                : 'w-full overflow-y-auto opacity-100 duration-250 @3xl:w-[768px] @3xl:max-w-[50%] @3xl:min-w-[320px] @3xl:shrink-0 @3xl:resize-x @3xl:border-r'
            "
            [attr.data-view]="narrowPane()"
            [attr.data-testid]="listCollapsed() ? null : 'pr-list-pane'"
            [attr.aria-hidden]="listCollapsed() ? 'true' : null"
            [attr.inert]="listCollapsed() ? '' : null"
          >
            <div
              class="min-w-0 transition-transform duration-200 ease-[var(--ease-drawer)] [contain:layout_style] motion-reduce:transition-none @3xl:min-w-[320px]"
              [class]="
                listCollapsed() ? '-translate-x-3 motion-reduce:translate-x-0' : 'translate-x-0'
              "
            >
              @if (filteredSummaries().length === 0) {
                <p class="text-muted-foreground p-6 text-center text-sm" i18n>
                  No matching Pull requests.
                </p>
              } @else {
                <ul class="flex w-full max-w-3xl flex-col gap-1 p-2">
                  @for (pr of filteredSummaries(); track pr.ref.number) {
                    @let selected = selectedNumber() === pr.ref.number && !createMode();
                    <li>
                      <div
                        class="flex items-center gap-2 rounded-lg transition-colors"
                        [class]="selected ? 'bg-accent/70' : 'hover:bg-accent/40'"
                      >
                        <button
                          type="button"
                          class="focus-visible:ring-ring min-w-0 flex-1 rounded-lg px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset"
                          [attr.data-testid]="'pr-list-item-' + pr.ref.number"
                          [attr.aria-current]="selected ? 'true' : null"
                          (click)="selectPr(pr.ref.number)"
                        >
                          <span
                            class="line-clamp-2 text-sm font-medium wrap-anywhere"
                            [title]="pr.title"
                          >
                            {{ pr.title }}
                          </span>
                          <span
                            class="text-muted-foreground mt-1 flex flex-wrap items-center gap-1.5 text-xs"
                          >
                            <span class="font-mono tabular-nums">#{{ pr.ref.number }}</span>
                            <span aria-hidden="true">·</span>
                            <span class="shrink-0">{{ prStateLabel(pr.state) }}</span>
                            <span aria-hidden="true">·</span>
                            <span class="min-w-0 truncate">{{ pr.author.login }}</span>
                            @if (pr.commentCount > 0) {
                              <span aria-hidden="true">·</span>
                              <span class="shrink-0 tabular-nums" i18n>{pr.commentCount, plural,
                                =1 {1 comment}
                                other {{{ pr.commentCount }} comments}
                              }</span>
                            }
                            @if (
                              (pr.state === 'open' || pr.state === 'draft') &&
                              pr.checkRollup === 'failing'
                            ) {
                              <span aria-hidden="true">·</span>
                              <span class="text-destructive shrink-0" i18n>Checks failing</span>
                            }
                            @if (pr.isPinned) {
                              <span aria-hidden="true">·</span>
                              <span class="shrink-0" i18n>Pinned</span>
                            }
                          </span>
                        </button>

                        @if (pr.isPinned) {
                          <button
                            type="button"
                            class="text-muted-foreground hover:text-foreground mr-2 shrink-0 px-1 text-xs"
                            aria-label="Unpin Pull request"
                            i18n-aria-label
                            [attr.data-testid]="'pr-unpin-' + pr.ref.number"
                            (click)="unpinPr(pr.ref.number)"
                          >
                            ×
                          </button>
                        }
                      </div>
                    </li>
                  }
                </ul>
              }
            </div>
          </aside>

          @if (createMode() || selectedNumber() !== null) {
            <section
              class="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable] data-[view=list]:@max-3xl:hidden"
              [attr.data-view]="narrowPane()"
              data-testid="pr-viewer-pane"
            >
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground focus-visible:ring-ring border-border/60 flex h-9 shrink-0 items-center gap-1 border-b px-3 text-left text-xs outline-none focus-visible:ring-2 @3xl:hidden"
                data-testid="pr-viewer-back"
                (click)="narrowPane.set('list')"
                i18n
              >
                ← Back to Pull requests
              </button>

              <div class="min-h-0 flex-1">
                @if (createMode()) {
                  @if (projectId(); as pid) {
                    <app-pr-create-form
                      [projectId]="pid"
                      [worktreePath]="createWorktreePath()"
                      (cancelled)="closeCreateMode()"
                      (created)="onPrCreated($event)"
                    />
                  }
                } @else {
                  @switch (detailLoad().status) {
                    @case ('loading') {
                      <p class="text-muted-foreground px-8 py-6 text-sm" i18n>
                        Loading Pull request…
                      </p>
                    }
                    @case ('failed') {
                      @if (detailLoad(); as failed) {
                        @if (failed.status === 'failed') {
                          <div class="space-y-3 px-8 py-6" data-testid="pr-detail-error">
                            <p class="text-muted-foreground text-sm">{{ failed.detail }}</p>
                            <button
                              hlmBtn
                              type="button"
                              variant="outline"
                              size="sm"
                              (click)="reloadSelected()"
                              i18n
                            >
                              Retry
                            </button>
                          </div>
                        }
                      }
                    }
                    @case ('loaded') {
                      @if (detailLoad(); as loaded) {
                        @if (loaded.status === 'loaded') {
                          <app-pr-detail-pane
                            [detail]="loaded.value"
                            [diffState]="diffLoad()"
                            [viewedFiles]="viewedFiles()"
                            [renderClient]="renderClient"
                            [selectedThreadId]="prState.selectedThreadId()"
                            [selectedCheckId]="prState.selectedCheckId()"
                            [capabilities]="projectCapabilities()"
                            [readOnly]="degradedBanner() !== null"
                            [merging]="merging()"
                            [autoMergeBusy]="autoMergeBusy()"
                            [lastBaseUpdate]="lastBaseUpdate()"
                            [postMergeStatus]="postMergeStatus()"
                            [updatingBase]="updatingBase()"
                            [switchingBase]="switchingBase()"
                            [mutating]="mutating()"
                            [conflictState]="conflictState()"
                            [activeTab]="activeTab()"
                            [metaReviewState]="metaReviewLoad()"
                            [metaReviewEnabled]="metaReviewSettings().enabled"
                            [reviewingFilePaths]="reviewingFilePaths()"
                            [diffMode]="diffMode()"
                            (diffModeChange)="diffMode.set($event)"
                            (runMetaReview)="handleRunMetaReview()"
                            (reviewFile)="handleReviewFile($event)"
                            (deepReviewInSession)="deepReviewInSession(loaded.value)"
                            (referenceFinding)="referenceFindingInSession(loaded.value, $event)"
                            (activeTabChange)="onActiveTabChange($event)"
                            (activeFileChange)="onActiveFileChange($event)"
                            (toggleFileViewed)="onToggleFileViewed($event)"
                            (retryDiff)="reloadDiffOnly()"
                            (openLink)="openExternal($event)"
                            (mergeRequested)="onMergeRequested($event)"
                            (autoMergeToggled)="onAutoMergeToggled($event)"
                            (updateLocalBase)="onUpdateLocalBase()"
                            (switchToBase)="onSwitchToBase($event)"
                            (referencePr)="referencePrInSession(loaded.value)"
                            (startSession)="startSessionFromPr(loaded.value)"
                            (referenceThread)="referenceThreadInSession(loaded.value, $event)"
                            (referenceCheck)="referenceCheckInSession(loaded.value, $event)"
                            (saveEdit)="handleSaveEdit($event)"
                            (clearConflict)="conflictState.set(null)"
                            (addComment)="handleAddComment($event)"
                            (editComment)="handleEditComment($event)"
                            (deleteComment)="handleDeleteComment($event)"
                            (submitReview)="handleSubmitReview($event)"
                            (deletePendingReview)="handleDeletePendingReview($event)"
                            (resolveThread)="handleResolveThread($event)"
                          />
                        }
                      }
                    }
                  }
                }
              </div>
            </section>
          } @else if (filteredSummaries().length > 0) {
            <app-list-view-empty compact class="hidden @3xl:flex">
              <span empty-hint i18n>Select a Pull request to see its details.</span>
            </app-list-view-empty>
          }
        </div>
      }
    } @else {
      <div class="flex flex-1 items-center justify-center p-8" data-testid="pull-requests-view">
        <p class="text-muted-foreground text-sm" i18n>Loading Pull requests…</p>
      </div>
    }
  `,
})
export class PullRequestsPage {
  readonly projectId = input<ProjectId | null>(null);
  readonly projectName = input<string>('');
  readonly openSettings = output<void>();

  protected readonly prState = inject(PullRequestsState);
  private readonly runtime = inject(EffectRuntime);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly renderClient = new PrRenderClient();
  protected readonly filter = signal<PrFilter>('all');
  protected readonly searchQuery = signal('');
  protected readonly lookupInput = signal('');
  protected readonly lookingUp = signal(false);
  protected readonly lookupError = signal<string | null>(null);
  protected readonly createMode = signal(false);
  protected readonly createWorktreePath = signal<string | null>(null);
  protected readonly narrowPane = signal<'list' | 'viewer'>('list');
  protected readonly listCollapsed = signal(false);
  protected readonly activeTab = signal<PrDetailTab>('overview');
  protected readonly activeFilePath = signal<string | null>(null);
  protected readonly filterOptionLabel = $localize`Pull request filters`;
  protected readonly filterOptions: ReadonlyArray<ListFilterOption<PrFilter>> = [
    { value: 'all', label: $localize`All` },
    { value: 'mine', label: $localize`Mine` },
    { value: 'reviewRequested', label: $localize`Review requested` },
  ];
  protected readonly filterTitle = $localize`Filter Pull requests`;
  protected readonly filterSearchLabel = $localize`Filter Pull requests…`;
  protected readonly lookupPopoverState = signal<'open' | 'closed'>('closed');
  protected readonly hasActiveFilter = computed(
    () => this.filter() !== 'all' || this.searchQuery().trim().length > 0,
  );
  protected readonly extraSummaries = signal<ReadonlyArray<PullRequestSummary>>([]);
  protected readonly detailLoad = signal<DetailLoadState>({ status: 'idle' });
  protected readonly diffLoad = signal<DiffLoadState>({ status: 'loading' });
  protected readonly diffMode = signal<'guided' | 'raw'>('guided');
  protected readonly metaReviewLoad = signal<MetaReviewLoadState>({ status: 'idle' });
  protected readonly reviewingFilePaths = signal<ReadonlySet<string>>(new Set());
  protected readonly metaReviewSettings = signal<ResolvedMetaReviewSettings>(
    resolveMetaReviewSettings(undefined, undefined),
  );
  private metaReviewLoadSeq = 0;
  private metaReviewKey: string | null = null;
  protected readonly viewedFiles = signal<Readonly<Record<string, ViewedFileEntry>>>({});
  protected readonly merging = signal(false);
  protected readonly autoMergeBusy = signal(false);
  protected readonly updatingBase = signal(false);
  protected readonly switchingBase = signal(false);
  protected readonly lastBaseUpdate = signal<LocalBaseUpdateResult | null>(null);
  protected readonly postMergeStatus = signal<PostMergeActionsState | null>(null);
  protected readonly mutating = signal(false);
  protected readonly conflictState = signal<PrConflictState | null>(null);
  private readonly detailPane = viewChild(PrDetailPane);

  protected readonly prStateLabel = prStateLabel;

  protected readonly projectState = computed<ProjectPullRequestsState | null>(() =>
    this.prState.stateForProject(this.projectId()),
  );

  protected readonly projectCapabilities = computed<HostCapabilities | null>(() => {
    const state = this.projectState();
    return state?._tag === 'Available' ? state.capabilities : null;
  });

  protected readonly selectedNumber = computed<PullRequestNumber | null>(() =>
    this.prState.selectedPrNumber(),
  );

  protected readonly degradedBanner = computed(
    (): { readonly message: string; readonly action: 'retry' | 'reconnect' } | null => {
      const state = this.projectState();
      if (state?._tag !== 'Available') return null;
      if (
        state.accountStatus === 'needs-reconnect' ||
        state.syncStatus.status === 'needs-reconnect'
      ) {
        return {
          message: $localize`Reconnect GitHub in Settings · cached`,
          action: 'reconnect',
        };
      }
      if (state.syncStatus.status === 'offline') {
        const age = formatCachedAge(state.lastSyncedAt);
        return {
          message: $localize`Offline · cached ${age}`,
          action: 'retry',
        };
      }
      if (state.syncStatus.status === 'rate-limited') {
        const time = formatResetTime(state.syncStatus.resetAt);
        return {
          message: $localize`GitHub rate limit reached · resets at ${time} · cached`,
          action: 'retry',
        };
      }
      return null;
    },
  );

  protected readonly filteredSummaries = computed<ReadonlyArray<PullRequestSummary>>(() => {
    const state = this.projectState();
    if (state?._tag !== 'Available') return [];

    const byNumber = new Map<number, PullRequestSummary>();
    for (const s of state.summaries) {
      byNumber.set(s.ref.number, s);
    }
    for (const s of this.extraSummaries()) {
      if (!byNumber.has(s.ref.number)) {
        byNumber.set(s.ref.number, s);
      }
    }

    const activeFilter = this.filter();
    const q = this.searchQuery().trim().toLowerCase();

    return Array.from(byNumber.values()).filter((pr) => {
      if (activeFilter === 'mine' && !pr.viewerRoles.includes('author')) return false;
      if (activeFilter === 'reviewRequested' && !pr.viewerRoles.includes('reviewer')) return false;
      if (q.length === 0) return true;
      return (
        pr.title.toLowerCase().includes(q) ||
        `#${pr.ref.number}`.includes(q) ||
        pr.headRef.toLowerCase().includes(q) ||
        pr.baseRef.toLowerCase().includes(q) ||
        pr.author.login.toLowerCase().includes(q)
      );
    });
  });

  private loadSeq = 0;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.renderClient.dispose();
    });

    effect(() => {
      const req = this.prState.createRequested();
      if (req !== null) {
        this.createWorktreePath.set(req.worktreePath);
        this.createMode.set(true);
        this.narrowPane.set('viewer');
      }
    });

    effect(() => {
      const pid = this.projectId();
      const num = this.selectedNumber();
      if (pid === null || num === null) {
        this.detailLoad.set({ status: 'idle' });
        return;
      }
      untracked(() => this.fetchPr(pid, num));
    });
  }

  protected openCreate(): void {
    this.createWorktreePath.set(null);
    this.createMode.set(true);
    this.activeTab.set('overview');
    this.listCollapsed.set(false);
    this.activeFilePath.set(null);
    this.narrowPane.set('viewer');
  }

  protected clearSelection(): void {
    this.createMode.set(false);
    this.createWorktreePath.set(null);
    this.prState.clearCreateRequest();
    this.activeTab.set('overview');
    this.listCollapsed.set(false);
    this.activeFilePath.set(null);
    this.narrowPane.set('list');
    this.prState.selectedPrNumber.set(null);
    this.prState.setActiveView({
      projectId: this.projectId(),
      prPageOpen: true,
      activePrNumber: null,
    });
  }

  protected togglePrList(): void {
    this.listCollapsed.update((collapsed) => !collapsed);
  }

  protected onActiveTabChange(tab: PrDetailTab): void {
    this.activeTab.set(tab);
    if (tab === 'files') {
      this.listCollapsed.set(true);
      const pid = this.projectId();
      const detailState = this.detailLoad();
      if (pid !== null && detailState.status === 'loaded') {
        const key = `${pid}:${detailState.value.ref.number}:${detailState.value.headSha}`;
        if (this.metaReviewKey === key) {
          const current = this.metaReviewLoad();
          if (
            current.status === 'idle' &&
            this.metaReviewSettings().enabled &&
            this.metaReviewSettings().autoRunOnOpen
          ) {
            this.handleRunMetaReview();
          }
          return;
        }
      }
      this.loadMetaReviewForCurrentPr({ allowAutoRun: true });
    } else {
      this.listCollapsed.set(false);
      this.activeFilePath.set(null);
    }
  }

  private loadMetaReviewForCurrentPr(options: { readonly allowAutoRun: boolean }): void {
    const pid = this.projectId();
    const detailState = this.detailLoad();
    if (pid === null || detailState.status !== 'loaded') return;
    const detail = detailState.value;
    const key = `${pid}:${detail.ref.number}:${detail.headSha}`;
    this.metaReviewKey = key;
    const seq = ++this.metaReviewLoadSeq;
    if (this.activeTab() === 'files' && this.metaReviewLoad().status !== 'loaded') {
      this.metaReviewLoad.set({ status: 'loading' });
    }

    const program = Effect.gen(function* () {
      const api = yield* DesktopApi;
      const [settings, projects, lookup] = yield* Effect.all([
        api['Settings.get']().pipe(Effect.catchCause(() => Effect.succeed(undefined))),
        api['Projects.list']().pipe(Effect.catchCause(() => Effect.succeed([]))),
        api['PullRequests.getMetaReview']({
          projectId: pid,
          number: detail.ref.number,
          headSha: detail.headSha,
        }).pipe(Effect.catchCause(() => Effect.succeed({ current: null, latest: null }))),
      ]);
      const project = projects.find((p) => p.id === pid);
      const resolved = resolveMetaReviewSettings(settings, project?.settings);
      return { resolved, lookup };
    });

    void this.runtime.run(program).then((exit) => {
      if (seq !== this.metaReviewLoadSeq) return;
      if (!Exit.isSuccess(exit)) {
        if (this.metaReviewKey === key) {
          this.metaReviewKey = null;
        }
        this.metaReviewLoad.set({ status: 'idle' });
        return;
      }
      const result = exit.value;
      this.metaReviewSettings.set(result.resolved);
      if (result.lookup.current !== null) {
        this.metaReviewLoad.set({ status: 'loaded', record: result.lookup.current, stale: false });
      } else if (result.lookup.latest !== null) {
        this.metaReviewLoad.set({
          status: 'loaded',
          record: result.lookup.latest,
          stale: result.lookup.latest.headSha !== detail.headSha,
        });
      } else if (
        (options.allowAutoRun || this.activeTab() === 'files') &&
        result.resolved.enabled &&
        result.resolved.autoRunOnOpen
      ) {
        this.handleRunMetaReview();
      } else {
        this.metaReviewLoad.set({ status: 'idle' });
      }
    });
  }

  protected handleRunMetaReview(): void {
    const pid = this.projectId();
    const detailState = this.detailLoad();
    if (pid === null || detailState.status !== 'loaded') return;
    const detail = detailState.value;
    const mode: 'initial' | 're-review' =
      this.metaReviewLoad().status === 'loaded' ? 're-review' : 'initial';
    const seq = ++this.metaReviewLoadSeq;
    this.metaReviewLoad.set({ status: 'running' });

    const program = Effect.gen(function* () {
      const api = yield* DesktopApi;
      return yield* api['PullRequests.runMetaReview']({
        projectId: pid,
        number: detail.ref.number,
        headSha: detail.headSha,
        mode,
      });
    });

    void this.runtime.run(program).then((exit) => {
      if (seq !== this.metaReviewLoadSeq) return;
      if (Exit.isSuccess(exit)) {
        this.metaReviewLoad.set({ status: 'loaded', record: exit.value, stale: false });
        return;
      }
      const err = Cause.squash(exit.cause);
      const detailMsg =
        err instanceof GitHostError && err.detail.length > 0
          ? err.detail
          : err instanceof Error && err.message.length > 0
            ? err.message
            : $localize`Could not run Meta-review.`;
      this.metaReviewLoad.set({ status: 'failed', detail: detailMsg });
    });
  }

  protected handleReviewFile(path: string): void {
    const pid = this.projectId();
    const detailState = this.detailLoad();
    if (pid === null || detailState.status !== 'loaded') return;
    if (this.reviewingFilePaths().has(path)) return;

    const detail = detailState.value;
    const seq = this.metaReviewLoadSeq;
    this.reviewingFilePaths.update((prev) => {
      const next = new Set(prev);
      next.add(path);
      return next;
    });

    const program = Effect.gen(function* () {
      const api = yield* DesktopApi;
      return yield* api['PullRequests.reviewFile']({
        projectId: pid,
        number: detail.ref.number,
        headSha: detail.headSha,
        path,
      });
    });

    void this.runtime.run(program).then((exit) => {
      this.reviewingFilePaths.update((prev) => {
        if (!prev.has(path)) return prev;
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      if (seq !== this.metaReviewLoadSeq) return;
      if (Exit.isSuccess(exit)) {
        this.metaReviewLoad.set({ status: 'loaded', record: exit.value });
        return;
      }
      const err = Cause.squash(exit.cause);
      const detailMsg =
        err instanceof GitHostError && err.detail.length > 0
          ? err.detail
          : err instanceof Error && err.message.length > 0
            ? err.message
            : $localize`Could not review file.`;
      toast.error(detailMsg);
    });
  }

  protected referenceFindingInSession(
    detail: PullRequestDetail,
    payload: { readonly path: string; readonly finding: MetaReviewFinding },
  ): void {
    const pid = this.projectId();
    if (pid === null) return;
    this.prState.referenceInSession({
      kind: 'pullRequest',
      projectId: pid,
      ref: detail.ref,
      title: `${detail.title} — [${payload.finding.severity}] ${payload.finding.title}`,
      state: detail.state,
      headSha: detail.headSha,
      url: detail.url,
      path: payload.path,
      line: payload.finding.anchor?.startLine ?? null,
    });
  }

  protected deepReviewInSession(detail: PullRequestDetail): void {
    const pid = this.projectId();
    if (pid === null) return;
    const state = this.metaReviewLoad();
    const suffix =
      state.status === 'loaded' ? ` — Meta-review (${state.record.summary.riskLevel} risk)` : '';
    this.prState.referenceInSession({
      kind: 'pullRequest',
      projectId: pid,
      ref: detail.ref,
      title: `${detail.title}${suffix}`,
      state: detail.state,
      headSha: detail.headSha,
      url: detail.url,
    });
  }

  protected onActiveFileChange(path: string | null): void {
    this.activeFilePath.set(this.activeTab() === 'files' ? path : null);
  }

  protected resetFilters(): void {
    this.filter.set('all');
    this.searchQuery.set('');
  }

  protected closeCreateMode(): void {
    this.createMode.set(false);
    this.createWorktreePath.set(null);
    this.prState.clearCreateRequest();
  }

  protected onPrCreated(summary: PullRequestSummary): void {
    this.createMode.set(false);
    this.createWorktreePath.set(null);
    this.prState.clearCreateRequest();
    const pid = this.projectId();
    if (pid !== null) {
      this.prState.refreshProject(pid);
    }
    this.selectPr(summary.ref.number);
  }

  protected selectPr(num: PullRequestNumber): void {
    this.createMode.set(false);
    this.activeTab.set('overview');
    this.activeFilePath.set(null);
    this.narrowPane.set('viewer');
    this.prState.selectedPrNumber.set(num);
    this.prState.setActiveView({
      projectId: this.projectId(),
      prPageOpen: true,
      activePrNumber: num,
    });
  }

  protected reloadSelected(): void {
    const pid = this.projectId();
    const num = this.selectedNumber();
    if (pid !== null && num !== null) {
      this.fetchPr(pid, num, true);
    }
  }

  protected reloadDiffOnly(): void {
    const pid = this.projectId();
    const num = this.selectedNumber();
    if (pid === null || num === null) return;
    this.diffLoad.set({ status: 'loading' });
    this.loadViewedFiles(pid, num, this.loadSeq);
    void this.runtime.run(
      DesktopApi.use((api) => api['PullRequests.getDiff']({ projectId: pid, number: num })).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            if (Exit.isSuccess(exit)) {
              this.diffLoad.set({ status: 'loaded', diff: exit.value });
            } else {
              this.diffLoad.set({ status: 'failed', detail: $localize`Could not load diff.` });
            }
          }),
        ),
      ),
    );
  }

  protected onToggleFileViewed(event: {
    readonly path: string;
    readonly patchHash: string;
    readonly viewed: boolean;
  }): void {
    const pid = this.projectId();
    const num = this.selectedNumber();
    if (pid === null || num === null) return;

    this.viewedFiles.update((prev) => {
      const next: Record<string, ViewedFileEntry> = { ...prev };
      if (event.viewed) {
        next[event.path] = {
          patchHash: event.patchHash,
          viewedAt: Timestamp.make(Date.now()),
        };
      } else {
        delete next[event.path];
      }
      return next;
    });

    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.setFileViewed']({
          projectId: pid,
          number: num,
          path: event.path,
          patchHash: event.patchHash,
          viewed: event.viewed,
        }),
      ).pipe(Effect.ignore),
    );
  }

  private loadViewedFiles(pid: ProjectId, num: PullRequestNumber, seq: number): void {
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.listViewedFiles']({ projectId: pid, number: num }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            if (seq !== this.loadSeq) return;
            if (Exit.isSuccess(exit)) {
              this.viewedFiles.set(exit.value);
            }
          }),
        ),
      ),
    );
  }

  private fetchPr(pid: ProjectId, num: PullRequestNumber, bypassEtag = false): void {
    const seq = ++this.loadSeq;
    this.detailLoad.set({ status: 'loading' });
    this.diffLoad.set({ status: 'loading' });
    this.viewedFiles.set({});
    this.metaReviewKey = null;
    this.metaReviewLoad.set({ status: 'idle' });
    this.lastBaseUpdate.set(null);
    this.postMergeStatus.set(null);
    this.loadViewedFiles(pid, num, seq);

    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.getDetail']({
          projectId: pid,
          number: num,
          ...(bypassEtag ? { bypassEtag: true } : {}),
        }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            if (seq !== this.loadSeq) return;
            if (Exit.isSuccess(exit)) {
              this.detailLoad.set({ status: 'loaded', value: exit.value });
              if (exit.value.state === 'merged') {
                this.loadPostMergeStatus(pid, exit.value.baseRef, exit.value.headRef);
              }
              this.loadMetaReviewForCurrentPr({ allowAutoRun: this.activeTab() === 'files' });
            } else {
              this.detailLoad.set({
                status: 'failed',
                detail: $localize`Could not load Pull request details.`,
              });
            }
          }),
        ),
      ),
    );

    void this.runtime.run(
      DesktopApi.use((api) => api['PullRequests.getDiff']({ projectId: pid, number: num })).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            if (seq !== this.loadSeq) return;
            if (Exit.isSuccess(exit)) {
              this.diffLoad.set({ status: 'loaded', diff: exit.value });
            } else {
              this.diffLoad.set({ status: 'failed', detail: $localize`Could not load diff.` });
            }
          }),
        ),
      ),
    );
  }

  protected lookupNumber(event: Event, pid: ProjectId): void {
    event.preventDefault();
    const raw = this.lookupInput().trim().replace(/^#/, '');
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      this.lookupError.set($localize`Enter a valid Pull request number (e.g. #123).`);
      return;
    }
    this.lookupError.set(null);
    this.lookingUp.set(true);
    const num = PullRequestNumber.make(parsed);

    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.lookupByNumber']({ projectId: pid, number: num }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            this.lookingUp.set(false);
            if (Exit.isSuccess(exit)) {
              const summary = exit.value;
              this.extraSummaries.update((prev) => [
                summary,
                ...prev.filter((s) => s.ref.number !== summary.ref.number),
              ]);
              this.lookupInput.set('');
              this.lookupPopoverState.set('closed');
              this.selectPr(summary.ref.number);
            } else {
              this.lookupError.set($localize`Pull request #${parsed} was not found.`);
            }
          }),
        ),
      ),
    );
  }

  protected unpinPr(num: PullRequestNumber): void {
    const pid = this.projectId();
    if (pid === null) return;
    this.extraSummaries.update((prev) => prev.filter((s) => s.ref.number !== num));
    if (this.selectedNumber() === num) {
      this.activeTab.set('overview');
      this.activeFilePath.set(null);
      this.prState.selectedPrNumber.set(null);
      this.prState.setActiveView({ projectId: pid, prPageOpen: true, activePrNumber: null });
    }
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.unpinNumber']({ projectId: pid, number: num }),
      ).pipe(Effect.ignore),
    );
  }

  protected retryProject(): void {
    const pid = this.projectId();
    if (pid === null) return;
    this.prState.refreshProject(pid);
    const num = this.selectedNumber();
    if (num !== null) this.fetchPr(pid, num, true);
  }

  protected triggerOpenSettings(): void {
    this.openSettings.emit();
    this.prState.requestOpenSettings();
  }

  protected openExternal(url: string): void {
    void this.runtime.run(
      DesktopApi.use((api) => api['Links.openExternal']({ url })).pipe(Effect.ignore),
    );
  }

  private loadPostMergeStatus(pid: ProjectId, baseRef: string, headRef: string): void {
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.getPostMergeStatus']({ projectId: pid, baseRef, headRef }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            if (Exit.isSuccess(exit)) {
              this.postMergeStatus.set(exit.value);
            }
          }),
        ),
      ),
    );
  }

  protected onMergeRequested(input: {
    readonly method: MergeMethod;
    readonly expectedHeadSha: string;
    readonly commitTitle?: string;
    readonly commitMessage?: string;
  }): void {
    const pid = this.projectId();
    const num = this.selectedNumber();
    if (pid === null || num === null) return;
    this.merging.set(true);
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.merge']({
          projectId: pid,
          number: num,
          expectedHeadSha: input.expectedHeadSha,
          method: input.method,
          ...(input.commitTitle !== undefined ? { commitTitle: input.commitTitle } : {}),
          ...(input.commitMessage !== undefined ? { commitMessage: input.commitMessage } : {}),
        }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            this.merging.set(false);
            if (Exit.isSuccess(exit)) {
              const { detail, baseUpdate } = exit.value;
              this.detailLoad.set({ status: 'loaded', value: detail });
              this.lastBaseUpdate.set(baseUpdate);
              this.prState.refreshProject(pid);
              this.loadPostMergeStatus(pid, detail.baseRef, detail.headRef);
              if (baseUpdate?._tag === 'Skipped') {
                toast.info(baseUpdate.detail);
              }
            } else {
              const errStr = String(exit.cause);
              if (errStr.includes('Conflict')) {
                toast.error($localize`Head commit changed on GitHub. Refreshed Pull request.`);
                this.fetchPr(pid, num, true);
              } else {
                toast.error($localize`Could not merge Pull request.`);
              }
            }
          }),
        ),
      ),
    );
  }

  protected onAutoMergeToggled(input: {
    readonly enabled: boolean;
    readonly method?: MergeMethod;
    readonly expectedHeadSha?: string;
  }): void {
    const pid = this.projectId();
    const num = this.selectedNumber();
    if (pid === null || num === null) return;
    this.autoMergeBusy.set(true);
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.setAutoMerge']({
          projectId: pid,
          number: num,
          enabled: input.enabled,
          ...(input.method !== undefined ? { method: input.method } : {}),
          ...(input.expectedHeadSha !== undefined
            ? { expectedHeadSha: input.expectedHeadSha }
            : {}),
        }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            this.autoMergeBusy.set(false);
            if (Exit.isSuccess(exit)) {
              this.detailLoad.set({ status: 'loaded', value: exit.value });
            } else {
              toast.error($localize`Could not update auto-merge.`);
            }
          }),
        ),
      ),
    );
  }

  protected referencePrInSession(detail: PullRequestDetail): void {
    const pid = this.projectId();
    if (pid === null) return;
    this.prState.referenceInSession({
      kind: 'pullRequest',
      projectId: pid,
      ref: detail.ref,
      title: detail.title,
      state: detail.state,
      headSha: detail.headSha,
      url: detail.url,
    });
  }

  protected referenceThreadInSession(detail: PullRequestDetail, thread: ReviewThread): void {
    const pid = this.projectId();
    if (pid === null) return;
    this.prState.referenceInSession({
      kind: 'reviewThread',
      projectId: pid,
      ref: detail.ref,
      title: detail.title,
      state: detail.state,
      headSha: detail.headSha,
      url: detail.url,
      threadId: thread.id,
      path: thread.path,
      line: thread.line,
    });
  }

  protected referenceCheckInSession(detail: PullRequestDetail, check: CheckRun): void {
    const pid = this.projectId();
    if (pid === null) return;
    this.prState.referenceInSession({
      kind: 'checkRun',
      projectId: pid,
      ref: detail.ref,
      title: detail.title,
      state: detail.state,
      headSha: detail.headSha,
      url: detail.url,
      checkId: check.id,
      checkName: check.name,
      checkUrl: check.url,
    });
  }

  protected startSessionFromPr(detail: PullRequestDetail): void {
    const pid = this.projectId();
    if (pid === null) return;
    const state = this.projectState();
    const targetRemoteName = state?._tag === 'Available' ? state.targetRemoteName : 'origin';
    this.prState.startSessionFromPr(pid, detail, targetRemoteName);
  }

  private runDetailMutation(
    fn: (
      api: DesktopApiShape,
      projectId: ProjectId,
      number: PullRequestNumber,
    ) => ReturnType<DesktopApiShape['PullRequests.update']>,
    options?: { readonly onSuccess?: () => void },
  ): void {
    const pid = this.projectId();
    const num = this.selectedNumber();
    if (pid === null || num === null) return;
    this.mutating.set(true);
    void this.runtime.run(
      DesktopApi.use((api) => fn(api, pid, num)).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            this.mutating.set(false);
            if (Exit.isSuccess(exit)) {
              this.detailLoad.set({ status: 'loaded', value: exit.value });
              options?.onSuccess?.();
              return;
            }
            const err = Cause.squash(exit.cause);
            if (err instanceof GitHostError && err.reason === 'Conflict' && err.latestDetail) {
              this.conflictState.set({
                conflictingFields: err.conflictingFields ?? [],
                latestDetail: err.latestDetail,
              });
              this.detailLoad.set({ status: 'loaded', value: err.latestDetail });
              return;
            }
            const message =
              err instanceof GitHostError ? err.detail : $localize`Pull request action failed.`;
            toast.error(message);
          }),
        ),
      ),
    );
  }

  protected onUpdateLocalBase(): void {
    const pid = this.projectId();
    const loaded = this.detailLoad();
    if (pid === null || loaded.status !== 'loaded') return;
    const { baseRef, headRef } = loaded.value;
    this.updatingBase.set(true);
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.updateLocalBaseBranch']({ projectId: pid, baseRef }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            this.updatingBase.set(false);
            if (Exit.isSuccess(exit)) {
              this.lastBaseUpdate.set(exit.value);
              this.loadPostMergeStatus(pid, baseRef, headRef);
              if (exit.value._tag === 'Skipped') {
                toast.error(exit.value.detail);
              }
            } else {
              toast.error($localize`Could not update local base branch.`);
            }
          }),
        ),
      ),
    );
  }

  protected onSwitchToBase(worktreePath: string): void {
    const pid = this.projectId();
    const loaded = this.detailLoad();
    if (pid === null || loaded.status !== 'loaded') return;
    const { baseRef, headRef } = loaded.value;
    this.switchingBase.set(true);
    void this.runtime.run(
      DesktopApi.use((api) =>
        api['PullRequests.switchToBaseBranch']({ projectId: pid, worktreePath, baseRef }),
      ).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            this.switchingBase.set(false);
            if (Exit.isSuccess(exit)) {
              if (exit.value._tag === 'Switched') {
                toast.success($localize`Switched Worktree to ${baseRef}.`);
                this.prState.refreshProject(pid);
              } else {
                toast.error(exit.value.detail);
              }
              this.loadPostMergeStatus(pid, baseRef, headRef);
            } else {
              toast.error($localize`Could not switch to base branch.`);
            }
          }),
        ),
      ),
    );
  }

  protected handleSaveEdit(event: {
    readonly revision: PullRequestRevision;
    readonly patch: PullRequestUpdatePatch;
    readonly baseline: PullRequestUpdatePatch;
  }): void {
    this.conflictState.set(null);
    this.runDetailMutation(
      (api, projectId, number) =>
        api['PullRequests.update']({
          projectId,
          number,
          revision: event.revision,
          patch: event.patch,
          baseline: event.baseline,
        }),
      { onSuccess: () => this.detailPane()?.closeEditForm() },
    );
  }

  protected handleAddComment(event: {
    readonly body: string;
    readonly target: AddCommentTarget;
  }): void {
    this.runDetailMutation((api, projectId, number) =>
      api['PullRequests.addComment']({
        projectId,
        number,
        body: event.body,
        target: event.target,
      }),
    );
  }

  protected handleEditComment(event: {
    readonly commentId: CommentId;
    readonly kind: PullRequestCommentKind;
    readonly body: string;
  }): void {
    this.runDetailMutation((api, projectId, number) =>
      api['PullRequests.editComment']({
        projectId,
        number,
        commentId: event.commentId,
        kind: event.kind,
        body: event.body,
      }),
    );
  }

  protected handleDeleteComment(event: {
    readonly commentId: CommentId;
    readonly kind: PullRequestCommentKind;
  }): void {
    this.runDetailMutation((api, projectId, number) =>
      api['PullRequests.deleteComment']({
        projectId,
        number,
        commentId: event.commentId,
        kind: event.kind,
      }),
    );
  }

  protected handleSubmitReview(event: {
    readonly reviewId?: ReviewId;
    readonly event: ReviewSubmitEvent;
    readonly body: string;
  }): void {
    this.runDetailMutation((api, projectId, number) =>
      api['PullRequests.submitReview']({
        projectId,
        number,
        ...(event.reviewId !== undefined ? { reviewId: event.reviewId } : {}),
        event: event.event,
        body: event.body,
      }),
    );
  }

  protected handleDeletePendingReview(event: { readonly reviewId: ReviewId }): void {
    this.runDetailMutation((api, projectId, number) =>
      api['PullRequests.deletePendingReview']({
        projectId,
        number,
        reviewId: event.reviewId,
      }),
    );
  }

  protected handleResolveThread(event: {
    readonly threadId: ReviewThreadId;
    readonly resolved: boolean;
  }): void {
    this.runDetailMutation((api, projectId, number) =>
      event.resolved
        ? api['PullRequests.resolveThread']({
            projectId,
            number,
            threadId: event.threadId,
          })
        : api['PullRequests.unresolveThread']({
            projectId,
            number,
            threadId: event.threadId,
          }),
    );
  }
}
