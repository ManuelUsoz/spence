import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { HlmBadgeImports } from '@ui/badge';
import { HlmButtonImports } from '@ui/button';
import { HlmDropdownMenuImports } from '@ui/dropdown-menu';
import { toast } from '@ui/toast';
import { Cause, Effect, Exit, Option, Stream } from 'effect';
import type {
  ProjectWorktreesResult,
  WorktreeSession,
  WorktreeRemovalReview,
} from '../../../shared/worktrees/worktrees.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { onDevice } from '../../core/device-scope';
import { EffectRuntime } from '../../core/effect-runtime';
import { Tabs, titleOf } from '../../core/tabs';
import { SessionsState } from './sessions-state';
import type { DeviceProject } from './projects-state';

@Component({
  selector: 'app-worktrees-page',
  imports: [NgTemplateOutlet, HlmBadgeImports, HlmButtonImports, HlmDropdownMenuImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]' },
  template: `
    <section
      class="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-8"
      data-testid="worktrees-page"
      aria-labelledby="worktrees-title"
    >
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 id="worktrees-title" class="font-display text-2xl font-normal" i18n>Worktrees</h1>
          <p class="text-muted-foreground truncate text-sm">{{ project().name }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          @if (result()?._tag === 'Available') {
            <button
              hlmBtn
              type="button"
              variant="outline"
              size="sm"
              [disabled]="pruning()"
              (click)="confirmPrune()"
              i18n
            >
              Prune stale Worktrees
            </button>
          }
          <button hlmBtn type="button" variant="outline" size="sm" (click)="refresh()" i18n>
            Refresh
          </button>
        </div>
      </header>

      @if (result(); as inventory) {
        @if (inventory._tag === 'Available') {
          @if (inventory.entries.length === 0) {
            <p class="text-muted-foreground text-sm" i18n>No registered Worktrees.</p>
          }
          <ul class="border-border divide-border divide-y rounded-lg border">
            @for (entry of inventory.entries; track entry.path) {
              <li
                class="flex flex-wrap items-start justify-between gap-3 p-4"
                data-testid="project-worktree"
              >
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <div class="flex flex-wrap items-center gap-2">
                    @if (entry.branch !== null) {
                      <span class="font-mono text-sm wrap-anywhere">{{ entry.branch }}</span>
                    } @else if (entry.detached) {
                      <span data-testid="worktree-detached" class="text-sm" i18n
                        >Detached HEAD</span
                      >
                    } @else {
                      <span class="text-sm" i18n>Bare repository</span>
                    }
                    @if (entry.isPrimary) {
                      <span hlmBadge variant="secondary" data-testid="worktree-primary" i18n
                        >Primary checkout</span
                      >
                    }
                    @if (entry.missing) {
                      <span hlmBadge variant="outline" data-testid="worktree-missing" i18n
                        >Missing</span
                      >
                    }
                    @if (entry.locked) {
                      <span hlmBadge variant="outline" i18n>Locked</span>
                    }
                  </div>
                  <p
                    class="text-muted-foreground font-mono text-xs wrap-anywhere"
                    data-testid="worktree-path"
                  >
                    {{ entry.path }}
                  </p>
                  @if (entry.status; as status) {
                    <div class="text-muted-foreground flex flex-wrap items-center gap-x-3 text-sm">
                      @if (status.dirty) {
                        <span data-testid="worktree-dirty" i18n>Uncommitted changes</span>
                      } @else {
                        <span data-testid="worktree-clean" i18n>Clean</span>
                      }
                      @if (status.upstream; as upstream) {
                        <span class="tabular-nums" data-testid="worktree-upstream" i18n>
                          {{ upstream.ahead }} ahead · {{ upstream.behind }} behind
                        </span>
                      }
                    </div>
                  } @else if (!entry.missing && (entry.branch !== null || entry.detached)) {
                    <p class="text-muted-foreground text-sm" i18n>Git status unavailable</p>
                  }
                  @if (entry.createdFromBranch !== null) {
                    <p class="text-muted-foreground text-sm" data-testid="worktree-origin" i18n>
                      Created from
                      <span class="font-mono text-xs">{{ entry.createdFromBranch }}</span>
                    </p>
                  }
                  @if (entry.sessions.length > 0) {
                    <div class="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                      @if (entry.sessions.length === 1) {
                        @if (entry.sessions[0]; as session) {
                          <span class="wrap-anywhere">{{ sessionTitle(session) }}</span>
                        }
                      } @else {
                        <span i18n>{{ entry.sessions.length }} linked Sessions</span>
                      }
                      @if (anyRunning(entry.sessions)) {
                        <span hlmBadge variant="secondary" data-testid="worktree-running" i18n
                          >Running</span
                        >
                      }
                    </div>
                  }
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  @if (!entry.missing && (entry.branch !== null || entry.detached)) {
                    <button
                      hlmBtn
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="worktree-open-folder"
                      (click)="openFolder(entry.path)"
                      i18n
                    >
                      Open folder
                    </button>
                  }
                  @if (!entry.isPrimary && !entry.missing && !entry.locked) {
                    <button
                      hlmBtn
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="worktree-remove"
                      [attr.aria-disabled]="removing()"
                      (click)="reviewRemoval(entry.path, $event)"
                      i18n
                    >
                      Remove
                    </button>
                  }
                  @if (entry.sessions.length === 1) {
                    @if (entry.sessions[0]; as session) {
                      <button
                        hlmBtn
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="worktree-see-session"
                        (click)="openSession(session)"
                        i18n
                      >
                        See session
                      </button>
                    }
                  } @else if (entry.sessions.length > 1) {
                    <button
                      hlmBtn
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="worktree-see-session"
                      [hlmDropdownMenuTrigger]="sessionsMenu"
                      i18n
                    >
                      See session
                    </button>
                    <ng-template #sessionsMenu>
                      <hlm-dropdown-menu class="max-w-80">
                        @for (session of entry.sessions; track session.id) {
                          <button
                            type="button"
                            hlmDropdownMenuItem
                            (triggered)="openSession(session)"
                          >
                            <span class="min-w-0 truncate">{{ sessionTitle(session) }}</span>
                            @if (session.running) {
                              <span hlmBadge variant="secondary" i18n>Running</span>
                            }
                          </button>
                        }
                      </hlm-dropdown-menu>
                    </ng-template>
                  }
                </div>
              </li>
            }
          </ul>
        } @else if (inventory.reason === 'NonGit') {
          <p class="text-muted-foreground text-sm" i18n>This Project does not use Git.</p>
        } @else {
          <ng-container [ngTemplateOutlet]="loadError" />
        }
      } @else if (failed()) {
        <ng-container [ngTemplateOutlet]="loadError" />
      } @else {
        <p class="text-muted-foreground text-sm" role="status" i18n>Loading Worktrees…</p>
      }
    </section>
    <ng-template #loadError>
      <div class="flex flex-col items-start gap-2" role="status">
        <p class="text-sm" i18n>Could not load Worktrees.</p>
        @if (result(); as inventory) {
          @if (inventory._tag === 'Unavailable') {
            <p class="text-muted-foreground text-sm">{{ inventory.detail }}</p>
          }
        }
        <button hlmBtn type="button" variant="outline" size="sm" (click)="refresh()" i18n>
          Retry
        </button>
      </div>
    </ng-template>
  `,
})
export class WorktreesPage {
  readonly project = input.required<DeviceProject>();

  protected readonly result = signal<ProjectWorktreesResult | null>(null);
  protected readonly failed = signal(false);
  private readonly runtime = inject(EffectRuntime);
  private readonly tabs = inject(Tabs);
  private readonly sessions = inject(SessionsState);
  protected readonly pruning = signal(false);
  protected readonly removing = signal(false);
  private readonly refreshCount = signal(0);

  constructor() {
    effect((onCleanup) => {
      const { id } = this.project();
      const abort = new AbortController();
      onCleanup(() => abort.abort());
      untracked(() => {
        this.result.set(null);
        this.failed.set(false);
      });
      void this.runtime.run(
        DesktopApi.use((api) => Effect.succeed(api['Session.changes']())).pipe(
          Stream.unwrap,
          Stream.filter((change) => change.projectId === id),
          Stream.debounce('250 millis'),
          Stream.runForEach(() => Effect.sync(() => this.refresh())),
        ),
        { signal: abort.signal },
      );
    });
    effect((onCleanup) => {
      const { id } = this.project();
      this.refreshCount();
      const abort = new AbortController();
      onCleanup(() => abort.abort());
      void this.load(id, abort.signal);
    });
  }

  protected confirmPrune(project = this.project()): void {
    this.sessions.requestConfirm({
      title: $localize`Prune stale Worktrees`,
      description: $localize`Remove Git registrations for missing Worktrees in ${project.name}? Existing checkout folders and Sessions are kept.`,
      confirmLabel: $localize`Prune`,
      destructive: true,
      onConfirm: () => this.prune(project),
    });
  }

  private async prune(project: DeviceProject): Promise<void> {
    this.pruning.set(true);
    const exit = await this.runtime.run(
      DesktopApi.use((api) => api['Worktrees.prune']({ projectId: project.id })),
    );
    this.pruning.set(false);
    this.refresh();
    if (Exit.isFailure(exit)) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      toast.error($localize`Could not prune stale Worktrees.`, {
        ...(failure?._tag === 'WorktreesError' ? { description: failure.detail } : {}),
        action: {
          label: $localize`Retry`,
          onClick: () => this.confirmPrune(project),
        },
      });
    }
  }

  protected async reviewRemoval(path: string, event?: Event): Promise<void> {
    if (this.removing()) return;
    const opener = event?.currentTarget;
    const project = this.project();
    this.removing.set(true);
    const exit = await this.runtime.run(
      DesktopApi.use((api) => api['Worktrees.reviewRemoval']({ projectId: project.id, path })).pipe(
        onDevice(project.device),
      ),
    );
    this.removing.set(false);
    const current = this.project();
    if (current.id !== project.id || current.device !== project.device) return;
    if (Exit.isFailure(exit)) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      this.removalFailed(path, failure?._tag === 'WorktreesError' ? failure.detail : undefined);
      return;
    }
    const review = exit.value;
    if (review._tag === 'Refused') {
      this.removalRefused(path, review);
      return;
    }

    const kind = {
      staged: $localize`Staged`,
      unstaged: $localize`Unstaged`,
      untracked: $localize`Untracked`,
      ignored: $localize`Ignored`,
    };
    this.sessions.requestConfirm({
      title: $localize`Remove Worktree?`,
      ...(opener instanceof HTMLElement ? { opener } : {}),
      description:
        review.changes.length === 0
          ? $localize`Git will remove the checkout folder. Linked Transcripts are kept.`
          : $localize`Git will remove the checkout folder and discard the listed changes. Linked Transcripts are kept.`,
      details: [
        {
          title: $localize`Checkout`,
          rows: [
            { text: review.path, monospace: true },
            review.branch === null
              ? { text: $localize`Detached HEAD` }
              : { text: review.branch, monospace: true },
          ],
        },
        {
          title: $localize`Uncommitted changes`,
          rows:
            review.changes.length === 0
              ? [{ text: $localize`No changes` }]
              : review.changes.map((change) => ({
                  label: kind[change.kind],
                  text: change.path,
                  monospace: true,
                })),
        },
        {
          title: $localize`Linked Sessions`,
          rows:
            review.sessions.length === 0
              ? [{ text: $localize`No linked Sessions` }]
              : review.sessions.map((session) => ({ text: this.sessionTitle(session) })),
        },
      ],
      ...(review.deleteInto === null
        ? {}
        : {
            optionLabel: $localize`Also delete local branch ${review.branch}:branch: (merged into ${review.deleteInto}:target:)`,
          }),
      confirmLabel: $localize`Remove`,
      destructive: true,
      onConfirm: (deleteBranch) => this.remove(project, review, deleteBranch),
    });
  }

  private async remove(
    project: DeviceProject,
    review: Extract<WorktreeRemovalReview, { _tag: 'Review' }>,
    deleteBranch: boolean,
  ): Promise<void> {
    this.removing.set(true);
    const exit = await this.runtime.run(
      DesktopApi.use((api) =>
        api['Worktrees.remove']({
          projectId: project.id,
          path: review.path,
          revision: review.revision,
          deleteBranch,
        }),
      ).pipe(onDevice(project.device)),
    );
    this.removing.set(false);
    this.refresh();
    if (Exit.isFailure(exit)) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      this.removalFailed(
        review.path,
        failure?._tag === 'WorktreesError' ? failure.detail : undefined,
      );
      return;
    }
    if (exit.value._tag === 'Refused') {
      this.removalRefused(review.path, exit.value);
    } else if (exit.value.branchWarning !== undefined) {
      toast.warning($localize`Worktree removed. Local branch kept.`, {
        description: exit.value.branchWarning,
      });
    }
  }

  private removalRefused(
    path: string,
    refusal: Extract<WorktreeRemovalReview, { _tag: 'Refused' }>,
  ): void {
    const session = refusal.sessions[0];
    if (session === undefined) {
      this.removalFailed(path, refusal.detail);
      return;
    }
    toast.error($localize`Could not remove the Worktree.`, {
      description: refusal.detail,
      action: { label: $localize`Open Session`, onClick: () => this.openSession(session) },
    });
  }

  private removalFailed(path: string, detail?: string): void {
    const project = this.project();
    toast.error($localize`Could not remove the Worktree.`, {
      ...(detail === undefined ? {} : { description: detail }),
      action: {
        label: $localize`Review again`,
        onClick: () => {
          const current = this.project();
          if (current.id === project.id && current.device === project.device)
            void this.reviewRemoval(path);
        },
      },
    });
  }

  protected refresh(): void {
    this.refreshCount.update((count) => count + 1);
  }

  private async load(projectId: DeviceProject['id'], signal: AbortSignal): Promise<void> {
    const exit = await this.runtime.run(
      DesktopApi.use((api) => api['Worktrees.listProject']({ projectId })),
      { signal },
    );
    if (signal.aborted) return;
    this.result.set(Exit.isSuccess(exit) ? exit.value : null);
    this.failed.set(Exit.isFailure(exit));
  }

  protected readonly sessionTitle = (session: WorktreeSession): string =>
    titleOf(session.title) ?? $localize`Untitled Session`;

  protected anyRunning(sessions: ReadonlyArray<WorktreeSession>): boolean {
    return sessions.some((session) => session.running);
  }

  protected async openFolder(path: string): Promise<void> {
    const { id: projectId, device } = this.project();
    const exit = await this.runtime.run(
      DesktopApi.use((api) => api['Worktrees.openFolder']({ projectId, path })),
    );
    if (Exit.isSuccess(exit)) return;

    const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    const checkoutUnavailable =
      failure?._tag === 'WorktreesError' && failure.reason === 'CheckoutUnavailable';
    const detail = failure?._tag === 'WorktreesError' ? failure.detail : undefined;
    toast.error($localize`Could not open the Worktree folder.`, {
      testId: 'worktree-open-folder-error',
      duration: 15_000,
      ...(detail ? { description: detail } : {}),
      action: {
        label: checkoutUnavailable ? $localize`Refresh` : $localize`Try again`,
        onClick: () => {
          const current = this.project();
          if (current.id !== projectId || current.device !== device) return;
          if (checkoutUnavailable) this.refresh();
          else void this.openFolder(path);
        },
      },
    });
  }

  protected openSession(session: WorktreeSession): void {
    const project = this.project();
    const target = {
      id: session.id,
      projectId: session.projectId ?? project.id,
      title: this.sessionTitle(session),
      status: session.status,
      ...(project.device === undefined ? {} : { device: project.device }),
    };
    if (session.workerAncestors === undefined) this.tabs.open(target);
    else this.tabs.openWorkerFromPanel(target, session.workerAncestors);
  }
}
