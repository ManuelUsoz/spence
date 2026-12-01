import { NgTemplateOutlet } from '@angular/common';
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
} from '@angular/core';
import { Effect, Exit, Stream } from 'effect';
import { HlmAutocompleteImports } from '@ui/autocomplete';
import { HlmButtonImports } from '@ui/button';
import { HlmDropdownMenuImports } from '@ui/dropdown-menu';
import { HlmInputImports } from '@ui/input';
import { HlmSkeletonImports } from '@ui/skeleton';
import { HlmSwitchImports } from '@ui/switch';
import { HlmTraceImports } from '@ui/trace';
import { toast } from '@ui/toast';
import type { SessionId } from '../../../shared/sessions/sessions.rpc';
import type { ChangesResult } from '../../../shared/source-control/source-control.rpc';
import type {
  WorktreePrepResult,
  WorktreeSetupRecovery,
  PullRequestWorktreeRef,
  WorktreePrepStep,
} from '../../../shared/worktrees/worktrees.rpc';
import { computePrWorktreeBranch } from '../../../shared/pull-requests/pr-worktree-branch';
import { DEFAULT_PULL_REQUEST_SETTINGS } from '../../../shared/settings/settings.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { prepareRejectionText, unavailableText } from '../../core/git-text';
import {
  type PendingPrWorktreeStart,
  PullRequestsState,
  checkRollupDotClass,
} from '../../core/pull-requests-state';

import { WorktreePreparation, type WorktreePreparationSnapshot } from './worktree-preparation';

const loadChanges = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  return yield* api['SourceControl.changes']({ sessionId });
});

const loadWorktrees = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  return yield* api['Worktrees.list']({ sessionId });
});

const loadBranches = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  return yield* api['SourceControl.branches']({ sessionId });
});

export type WorktreeRecovery = WorktreeSetupRecovery | 'retryCheckout';

const prepareDraftStream = Effect.fnUntraced(function* (
  sessionId: SessionId,
  branch: string,
  base: string | undefined,
  setupCommand: string | null,
  copyProjectFiles: boolean,
  prRef: PullRequestWorktreeRef | undefined,
  recovery: WorktreeSetupRecovery | undefined,
  onStep: (step: WorktreePrepStep) => void,
) {
  const api = yield* DesktopApi;
  let finalResult: WorktreePrepResult | undefined;
  yield* api['Worktrees.prepareDraftStream']({
    sessionId,
    branch,
    ...(base === undefined ? {} : { base }),
    setupCommand,
    ...(copyProjectFiles ? {} : { copyProjectFiles: false }),
    ...(recovery === undefined ? {} : { recovery }),
    ...(prRef === undefined ? {} : { prRef }),
  }).pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        if (event._tag === 'Step') onStep(event.step);
        else finalResult = event.result;
      }),
    ),
  );
  return finalResult;
});

/** `Fix the flaky e2e` -> `wt/fix-the-flaky-e2e`: a branch name after the first line of a text, at most 48 characters. */
export const branchNameFor = (text: string | null): string => {
  const firstLine = (text ?? '').split(/\r?\n/)[0] ?? '';
  const slug = firstLine
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44)
    .replace(/-+$/g, '');
  return `wt/${slug.length > 0 ? slug : 'new-work'}`;
};

type Mode = 'current' | 'new';

/**
 * The quiet line under the composer. It names the checkout the Session works in. Before the first message it
 * offers a choice: keep working in the current checkout, or start in a new worktree (from a branch you pick, on a
 * branch you can name). Nothing is created until the message is sent. It also shows the lines added and removed,
 * which opens the Changes view. It shows nothing for a folder that is not a Git repository.
 */
@Component({
  selector: 'app-composer-status',
  imports: [
    HlmAutocompleteImports,
    HlmButtonImports,
    HlmDropdownMenuImports,
    HlmInputImports,
    HlmSkeletonImports,
    HlmSwitchImports,
    HlmTraceImports,
    NgTemplateOutlet,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-h-9' },
  template: `
    @if (loading()) {
      <div
        class="flex h-9 items-center gap-2 ps-3.5 pe-4"
        role="status"
        data-testid="composer-status-loading"
      >
        <span class="sr-only" i18n>Loading checkout details…</span>
        <span hlmSkeleton class="bg-muted-foreground/15 h-3 w-16" aria-hidden="true"></span>
        <span hlmSkeleton class="bg-muted-foreground/15 ms-auto h-3 w-12" aria-hidden="true"></span>
        <span hlmSkeleton class="bg-muted-foreground/15 h-3 w-12" aria-hidden="true"></span>
      </div>
    } @else if (repo(); as info) {
      <div
        class="text-muted-foreground flex h-9 items-center gap-1 ps-3.5 pe-2 text-xs"
        data-testid="composer-status"
      >
        @if (canSelect() && !preparing() && failure() === null) {
          <button
            type="button"
            class="hover:bg-accent hover:text-foreground focus-visible:ring-ring -ms-1.5 flex h-6.5 min-w-0 items-center gap-1.5 rounded-lg px-1.5 outline-none focus-visible:ring-2"
            data-testid="composer-status-branch"
            aria-haspopup="menu"
            [attr.aria-label]="chipLabel()"
            title="Where this Session works"
            i18n-title
            [hlmDropdownMenuTrigger]="modeMenu"
            [side]="preferUpward() ? 'top' : 'bottom'"
          >
            <ng-container *ngTemplateOutlet="branchIcon" />
            @if (mode() === 'new') {
              <span class="truncate" i18n>New worktree</span>
            } @else {
              <span class="truncate font-mono text-[11.5px]">{{ branch() }}</span>
            }
            <svg
              class="size-2.5 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        } @else {
          <span
            class="-ms-1.5 flex h-6.5 min-w-0 items-center gap-1.5 px-1.5"
            data-testid="composer-status-branch"
            [attr.aria-label]="chipLabel()"
          >
            <ng-container *ngTemplateOutlet="branchIcon" />
            <span class="truncate font-mono text-[11.5px]">{{ branch() }}</span>
          </span>
        }
        <span class="flex-1"></span>
        <button
          type="button"
          class="hover:bg-accent focus-visible:ring-ring flex h-6.5 items-center gap-1.5 rounded-lg px-2 text-xs tabular-nums outline-none focus-visible:ring-2"
          data-testid="composer-status-changes"
          [attr.aria-label]="changesLabel()"
          (click)="openChanges.emit()"
        >
          @if (info.files.length === 0) {
            <span i18n>No changes</span>
          } @else {
            <span class="text-diff-add" data-testid="composer-status-added">+{{ added() }}</span>
            <span class="text-diff-del" data-testid="composer-status-removed"
              >−{{ removed() }}</span
            >
          }
        </button>
        @if (showPrPill()) {
          <button
            type="button"
            class="hover:bg-accent hover:text-foreground focus-visible:ring-ring flex h-6.5 items-center gap-1.5 rounded-lg px-2 text-xs outline-none focus-visible:ring-2"
            data-testid="composer-status-pr"
            (click)="openPr()"
          >
            @if (linkedPr(); as pr) {
              <span
                class="size-1.5 shrink-0 rounded-full"
                [class]="prCheckDotClass(pr.checkRollup)"
                aria-hidden="true"
              ></span>
              <span class="font-mono tabular-nums">#{{ pr.ref.number }}</span>
            } @else {
              <span i18n>Create PR</span>
            }
          </button>
        }
      </div>
      @if (
        canSelect() && mode() === 'new' && !preparing() && failure() !== 'setup' && !copyFailed()
      ) {
        <div
          class="text-muted-foreground flex items-center gap-2 px-3.5 pb-2 text-xs"
          data-testid="composer-status-new-worktree"
        >
          <span i18n>From</span>
          <hlm-autocomplete
            class="w-48"
            data-testid="composer-status-from"
            [(value)]="base"
            [(search)]="baseSearch"
          >
            <hlm-autocomplete-input placeholder="Search branches" i18n-placeholder />
            <ng-template hlmAutocompletePortal>
              <hlm-autocomplete-content>
                <hlm-autocomplete-empty i18n>No branches</hlm-autocomplete-empty>
                <div hlmAutocompleteList class="max-h-56">
                  @for (name of matchingBranches(); track name) {
                    <hlm-autocomplete-item [value]="name" data-testid="composer-status-from-item">{{
                      name
                    }}</hlm-autocomplete-item>
                  }
                </div>
              </hlm-autocomplete-content>
            </ng-template>
          </hlm-autocomplete>
          <input
            hlmInput
            class="h-8 min-w-0 flex-1 font-mono text-xs"
            data-testid="composer-status-worktree-name"
            aria-label="New branch name"
            i18n-aria-label
            [placeholder]="autoName()"
            [value]="nameInput()"
            (input)="nameInput.set($any($event.target).value)"
          />
        </div>
        <div class="text-muted-foreground flex items-center gap-2 px-3.5 pb-2 text-xs">
          <label for="composer-status-setup-command" class="shrink-0" i18n>Setup</label>
          <input
            #setupInput
            id="composer-status-setup-command"
            hlmInput
            class="h-8 min-w-0 flex-1 font-mono text-xs"
            data-testid="composer-status-setup-command"
            placeholder="None (skip project setup)"
            i18n-placeholder
            [value]="setupCommandInput()"
            (input)="onSetupInput(setupInput.value)"
          />
        </div>
        @if (hasProjectFiles()) {
          <div
            class="text-muted-foreground flex items-center justify-between gap-2 px-3.5 pb-2 text-xs"
          >
            <label [id]="'copy-project-files-' + sessionId()" i18n>Copy Project files</label>
            <hlm-switch
              size="sm"
              [aria-labelledby]="'copy-project-files-' + sessionId()"
              [checked]="copyProjectFiles()"
              (checkedChange)="copyProjectFiles.set($event)"
            />
          </div>
        }
        <p class="text-muted-foreground px-3.5 pb-2 text-xs" i18n>
          Created when you send the first message. Uncommitted changes stay in the current checkout.
        </p>
      }
      @if (prepSteps().length > 0) {
        <div hlmTrace class="px-3.5 pb-2" data-testid="worktree-prep-steps">
          @for (step of prepSteps(); track step.id) {
            @if (step.output) {
              <div
                hlmTraceCollapsible
                [attr.data-step-id]="step.id"
                [expanded]="expandedSteps().has(step.id)"
                (expandedChange)="setStepExpanded(step.id, $event)"
              >
                <button
                  hlmTraceCollapsibleTrigger
                  hlmTraceLine
                  [status]="traceStatus(step.status)"
                  [attr.data-testid]="step.status === 'failed' ? 'worktree-prep-details' : null"
                  class="w-full"
                >
                  <span hlmTraceTitle>{{ step.title }}</span>
                  @if (step.detail; as detail) {
                    <span class="text-muted-foreground truncate font-mono text-xs">{{
                      detail
                    }}</span>
                  }
                  @if (step.status === 'failed') {
                    <span class="text-muted-foreground shrink-0 text-xs" i18n>View details</span>
                  }
                  <span class="text-muted-foreground ms-auto shrink-0 text-xs">{{
                    stepStatusLabel(step.status)
                  }}</span>
                </button>
                <hlm-trace-collapsible-content>
                  <pre class="max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap">{{
                    step.output
                  }}</pre>
                </hlm-trace-collapsible-content>
              </div>
            } @else {
              <div
                hlmTraceLine
                [status]="traceStatus(step.status)"
                class="w-full"
                [attr.data-step-id]="step.id"
              >
                <span hlmTraceTitle>{{ step.title }}</span>
                @if (step.detail; as detail) {
                  <span class="text-muted-foreground truncate font-mono text-xs">{{ detail }}</span>
                }
                <span class="text-muted-foreground ms-auto shrink-0 text-xs">{{
                  stepStatusLabel(step.status)
                }}</span>
              </div>
            }
          }
        </div>
      } @else if (preparing()) {
        <p
          class="text-muted-foreground px-3.5 pb-2 text-xs"
          data-testid="composer-status-preparing"
          i18n
        >
          Preparing the worktree…
        </p>
      }
      @if (message(); as text) {
        <p
          class="text-destructive px-3.5 pb-2 text-xs"
          data-testid="composer-status-message"
          role="status"
        >
          {{ text }}
        </p>
      }
      @if (failure(); as failed) {
        <div class="flex flex-wrap gap-2 px-3.5 pb-2">
          <button
            hlmBtn
            variant="outline"
            size="sm"
            type="button"
            data-testid="worktree-prep-retry"
            (click)="recover.emit(failed === 'setup' ? 'retrySetup' : 'retryCheckout')"
          >
            @if (failed === 'setup') {
              <ng-container i18n>Retry setup</ng-container>
            } @else {
              <ng-container i18n>Retry</ng-container>
            }
          </button>
          @if (failed === 'setup') {
            <button
              hlmBtn
              variant="ghost"
              size="sm"
              type="button"
              data-testid="worktree-prep-skip"
              (click)="recover.emit('skipSetup')"
              i18n
            >
              Continue without setup
            </button>
          }
        </div>
      }
    }

    <ng-template #branchIcon>
      <svg
        class="size-3.5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <line x1="6" x2="6" y1="3" y2="15" />
        <circle cx="18" cy="6" r="3" />
        <circle cx="6" cy="18" r="3" />
        <path d="M18 9a9 9 0 0 1-9 9" />
      </svg>
    </ng-template>

    <ng-template #modeMenu>
      <hlm-dropdown-menu class="w-64 rounded-xl" data-testid="mode-menu">
        <button
          type="button"
          hlmDropdownMenuItem
          class="h-auto items-start justify-start gap-2 py-2 text-start"
          data-testid="mode-current"
          (triggered)="choose('current')"
        >
          <span class="w-3 shrink-0 text-center" aria-hidden="true">{{
            mode() === 'current' ? '✓' : ''
          }}</span>
          <span class="flex min-w-0 flex-1 flex-col items-start text-start">
            <span i18n>Current checkout</span>
            <span class="text-muted-foreground truncate font-mono text-xs">{{ branch() }}</span>
          </span>
        </button>
        <button
          type="button"
          hlmDropdownMenuItem
          class="h-auto items-start justify-start gap-2 py-2 text-start"
          data-testid="mode-new"
          (triggered)="choose('new')"
        >
          <span class="w-3 shrink-0 text-center" aria-hidden="true">{{
            mode() === 'new' ? '✓' : ''
          }}</span>
          <span class="flex min-w-0 flex-1 flex-col items-start text-start">
            <span i18n>New worktree</span>
            <span class="text-muted-foreground text-xs">
              {{ newWorktreeSubtitle }}
            </span>
          </span>
        </button>
      </hlm-dropdown-menu>
    </ng-template>
  `,
})
export class ComposerStatus {
  readonly sessionId = input.required<SessionId>();
  /** Reads the folder again when a running Turn ends, since that is when its edits are done. */
  readonly running = input<boolean>(false);
  /** Whether the Composer is pinned to the bottom of the screen so the branch menu should prefer opening upward. */
  readonly preferUpward = input<boolean>(false);
  readonly openChanges = output<void>();

  private readonly runtime = inject(EffectRuntime);
  private readonly destroyRef = inject(DestroyRef);
  private readonly prState = inject(PullRequestsState);
  private readonly preparation = inject(WorktreePreparation);
  protected readonly newWorktreeSubtitle = $localize`Its own branch and files`;
  private pendingPrRef: PullRequestWorktreeRef | undefined;
  /** Counts reads; an answer for another Session or an older read is dropped. */
  private seq = 0;
  private readonly result = signal<ChangesResult | 'loading' | null>('loading');
  protected readonly loading = computed(() => this.result() === 'loading');

  /** The Session has not run a Turn yet, so it can still start in a new worktree. */
  protected readonly canSelect = signal(false);
  private readonly currentWorktreePath = signal<string | null>(null);
  protected readonly mode = signal<Mode>('current');
  private readonly branches = signal<ReadonlyArray<string>>([]);
  /** The branch the new worktree starts from. */
  protected readonly base = signal<string | null>(null);
  protected readonly baseSearch = signal('');
  /** What the user typed as the new branch's name; empty means the name made from the message. */
  protected readonly nameInput = signal('');
  protected readonly detectedSetupCommand = signal<string | null>(null);
  protected readonly setupCommandInput = signal('');
  protected readonly hasProjectFiles = signal(false);
  protected readonly copyProjectFiles = signal(true);
  private readonly setupCommandEdited = signal(false);
  protected readonly prepSteps = signal<ReadonlyArray<WorktreePrepStep>>([]);
  protected readonly copyFailed = computed(() =>
    this.prepSteps().some((step) => step.id === 'copyProjectFiles' && step.status === 'failed'),
  );
  private readonly draftText = signal('');
  protected readonly preparing = signal(false);
  readonly requiresPreparation = computed(() => this.canSelect() && this.mode() === 'new');
  protected readonly expandedSteps = signal(new Set<WorktreePrepStep['id']>());

  protected setStepExpanded(id: WorktreePrepStep['id'], open: boolean): void {
    this.expandedSteps.update((steps) => {
      const next = new Set(steps);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected readonly failure = signal<'checkout' | 'setup' | null>(null);
  readonly recover = output<WorktreeRecovery>();
  protected readonly message = signal<string | null>(null);

  /** Null until read, and for a folder that has no Git view. */
  protected readonly repo = computed(() => {
    const result = this.result();
    return result !== 'loading' && result?._tag === 'Available' ? result : null;
  });
  readonly branch = computed(() => {
    const head = this.repo()?.head;
    if (head === undefined) return '';
    return head._tag === 'Detached' ? head.commit.slice(0, 7) : head.branch;
  });
  protected readonly linkedPrLink = computed(() => {
    const head = this.repo()?.head;
    if (head === undefined || head._tag === 'Detached') return null;
    return this.prState.linkForBranch(head.branch);
  });
  protected readonly linkedPr = computed(() => this.linkedPrLink()?.primary ?? null);
  protected readonly showPrPill = computed(() => {
    const activeId = this.prState.activeProjectId();
    const state = this.prState.stateForProject(activeId);
    return state?._tag === 'Available';
  });

  protected readonly prCheckDotClass = checkRollupDotClass;

  protected openPr(): void {
    const linked = this.linkedPr();
    if (linked !== null) {
      this.prState.openPrPage(this.prState.activeProjectId(), linked.ref.number);
      return;
    }
    this.prState.openCreatePr(this.prState.activeProjectId(), this.currentWorktreePath());
  }
  protected readonly added = computed(() =>
    (this.repo()?.files ?? []).reduce((sum, file) => sum + (file.additions ?? 0), 0),
  );
  protected readonly removed = computed(() =>
    (this.repo()?.files ?? []).reduce((sum, file) => sum + (file.deletions ?? 0), 0),
  );
  protected readonly chipLabel = computed(() => {
    const name = this.branch();
    return this.mode() === 'new' ? $localize`New worktree` : $localize`Checkout: ${name}`;
  });
  protected readonly changesLabel = computed(() => {
    const files = this.repo()?.files.length ?? 0;
    const added = this.added();
    const removed = this.removed();
    return files === 0
      ? $localize`No changes`
      : $localize`Changes: ${files} files, ${added} added, ${removed} removed`;
  });
  protected readonly autoName = computed(() => branchNameFor(this.draftText()));
  /** The branches that match what is typed in the "from" box. */
  protected readonly matchingBranches = computed(() => {
    const search = this.baseSearch().trim().toLowerCase();
    const all = this.branches();
    // A chosen branch fills the box: show everything again until the user types something else.
    return search === '' || search === (this.base() ?? '').toLowerCase()
      ? all
      : all.filter((name) => name.toLowerCase().includes(search));
  });

  constructor() {
    const refresh = setInterval(() => {
      if (this.running()) this.read();
    }, 5000);
    this.destroyRef.onDestroy(() => clearInterval(refresh));
    effect(() => {
      const id = this.sessionId();
      untracked(() => {
        const saved = this.preparation.trace(id);
        const pending = this.preparation.submission(id) !== undefined;
        this.result.set('loading');
        this.canSelect.set(false);
        this.mode.set(pending ? 'new' : 'current');
        this.nameInput.set(pending ? (saved?.branch ?? '') : '');
        this.base.set(pending ? (saved?.base ?? null) : null);
        this.baseSearch.set(this.base() ?? '');
        this.detectedSetupCommand.set(null);
        this.setupCommandInput.set(pending ? (saved?.setupCommand ?? '') : '');
        this.setupCommandEdited.set(pending);
        this.hasProjectFiles.set(false);
        this.copyProjectFiles.set(pending ? (saved?.copyProjectFiles ?? true) : true);
        this.prepSteps.set(saved?.steps ?? []);
        this.preparing.set(false);
        this.failure.set(pending ? (saved?.failure ?? 'checkout') : null);
        this.pendingPrRef = pending ? saved?.prRef : undefined;
        this.message.set(saved?.message ?? null);
        this.read();
        if (pending) this.loadBases();
      });
    });
    let wasRunning = false;
    effect(() => {
      const running = this.running();
      if (wasRunning && !running) untracked(() => this.read());
      wasRunning = running;
    });
  }

  private read(): void {
    const seq = ++this.seq;
    const sessionId = this.sessionId();
    void this.runtime.run(loadChanges(sessionId)).then((exit) => {
      if (seq !== this.seq) return;
      this.result.set(Exit.isSuccess(exit) ? exit.value : null);
    });
    void this.runtime.run(loadWorktrees(sessionId)).then((exit) => {
      if (seq !== this.seq) return;
      if (Exit.isSuccess(exit) && exit.value._tag === 'Available') {
        this.canSelect.set(exit.value.canSelect);
        this.currentWorktreePath.set(
          exit.value.entries.find((entry) => entry.isCurrent)?.path ?? null,
        );
        const cmd = exit.value.setupCommand ?? null;
        this.hasProjectFiles.set(exit.value.hasProjectFiles ?? false);
        this.detectedSetupCommand.set(cmd);
        if (!this.setupCommandEdited()) {
          this.setupCommandInput.set(cmd ?? '');
        }
      } else {
        this.canSelect.set(false);
      }
    });
  }

  protected onSetupInput(value: string): void {
    this.setupCommandEdited.set(true);
    this.setupCommandInput.set(value);
  }

  protected traceStatus(
    status: WorktreePrepStep['status'],
  ): 'running' | 'error' | 'pending' | undefined {
    switch (status) {
      case 'running':
        return 'running';
      case 'failed':
        return 'error';
      case 'pending':
        return 'pending';
      case 'done':
      case 'skipped':
        return undefined;
    }
  }

  protected stepStatusLabel(status: WorktreePrepStep['status']): string {
    switch (status) {
      case 'pending':
        return $localize`Pending`;
      case 'running':
        return $localize`Running…`;
      case 'done':
        return $localize`Done`;
      case 'skipped':
        return $localize`Skipped`;
      case 'failed':
        return $localize`Failed`;
    }
  }

  protected choose(mode: Mode): void {
    this.message.set(null);
    this.mode.set(mode);
    if (mode === 'new') this.loadBases();
  }

  /** The local branches the new worktree can start from; the current branch is the default. */
  private loadBases(): void {
    const sessionId = this.sessionId();
    void this.runtime.run(loadBranches(sessionId)).then((exit) => {
      if (sessionId !== this.sessionId()) return;
      if (!Exit.isSuccess(exit) || exit.value._tag !== 'Available') return;
      const names = exit.value.branches.map((entry) => entry.name);
      this.branches.set(names);
      if (this.base() === null || !names.includes(this.base() ?? '')) {
        const current = this.branch();
        const start = names.includes(current) ? current : (names[0] ?? null);
        this.base.set(start);
        this.baseSearch.set(start ?? '');
      }
    });
  }

  /** Configures this draft Session for a Pull request: reuses matching checkout or pre-sets lazy PR Worktree. */
  async configureForPr(start: PendingPrWorktreeStart): Promise<void> {
    if (!this.canSelect()) return;
    const sessionId = this.sessionId();
    const [branchesExit, settingsExit] = await Promise.all([
      this.runtime.run(loadBranches(sessionId)),
      this.runtime.run(DesktopApi.use((api) => api['Settings.get']())),
    ]);
    if (sessionId !== this.sessionId()) return;
    const existingNames =
      Exit.isSuccess(branchesExit) && branchesExit.value._tag === 'Available'
        ? new Set(branchesExit.value.branches.map((b) => b.name))
        : new Set<string>();
    const pattern =
      Exit.isSuccess(settingsExit) && settingsExit.value.pullRequests !== undefined
        ? settingsExit.value.pullRequests.worktreeBranchPattern
        : DEFAULT_PULL_REQUEST_SETTINGS.worktreeBranchPattern;

    if (!start.pr.isCrossRepo && this.branch() === start.pr.headRef) {
      this.pendingPrRef = undefined;
      this.mode.set('current');
      return;
    }

    const computedBranch = computePrWorktreeBranch({
      number: start.pr.ref.number,
      headRef: start.pr.headRef,
      author: start.pr.author.login,
      isCrossRepo: start.pr.isCrossRepo,
      pattern,
      existingBranches: existingNames,
    });
    this.pendingPrRef = { remoteName: start.targetRemoteName, number: start.pr.ref.number };
    this.nameInput.set(computedBranch);
    this.mode.set('new');
    this.loadBases();
  }

  /**
   * Called when the first message is sent. In "New worktree" mode it creates the worktree, runs any project
   * setup command, and moves the draft Session into it first; false means the message must not be sent.
   */
  async prepare(
    messageText: string,
    recovery?: WorktreeRecovery,
    signal?: AbortSignal,
  ): Promise<boolean> {
    this.draftText.set(messageText);
    if (recovery === undefined && !this.requiresPreparation()) return true;
    if (this.preparing()) return false;
    const branch = this.nameInput().trim() || branchNameFor(messageText);
    const trimmedSetup = this.setupCommandInput().trim();
    const setupCommand = trimmedSetup.length > 0 ? trimmedSetup : null;
    const copyProjectFiles = this.copyProjectFiles();
    this.preparing.set(true);
    this.message.set(null);
    this.failure.set(null);
    const setupRecovery = recovery === 'retryCheckout' ? undefined : recovery;
    if (setupRecovery === undefined)
      this.prepSteps.set([
        {
          id: 'createWorktree',
          title: $localize`Create worktree`,
          detail: branch,
          status: 'pending',
        },
        ...(copyProjectFiles && this.hasProjectFiles()
          ? [
              {
                id: 'copyProjectFiles',
                title: $localize`Copy Project files`,
                status: 'pending',
              } as const,
            ]
          : []),
        {
          id: 'setupProject',
          title: $localize`Prepare project`,
          ...(setupCommand === null ? {} : { detail: setupCommand }),
          status: 'pending',
        },
        { id: 'startSession', title: $localize`Start session in worktree`, status: 'pending' },
      ]);
    const sessionId = this.sessionId();
    this.saveTrace(setupRecovery === undefined ? 'checkout' : 'setup');
    const exit = await this.runtime.run(
      prepareDraftStream(
        sessionId,
        branch,
        this.base() ?? undefined,
        setupCommand,
        copyProjectFiles,
        this.pendingPrRef,
        setupRecovery,
        (step) => {
          if (sessionId !== this.sessionId() || signal?.aborted) return;
          const translated =
            step.id === 'copyProjectFiles'
              ? { ...step, title: $localize`Copy Project files` }
              : step;
          this.prepSteps.update((steps) => {
            const exists = steps.some((existing) => existing.id === step.id);
            return exists
              ? steps.map((existing) => (existing.id === step.id ? translated : existing))
              : [...steps, translated];
          });
          this.saveTrace(setupRecovery === undefined ? 'checkout' : 'setup');
        },
      ),
      signal === undefined ? {} : { signal },
    );
    if (sessionId !== this.sessionId() || signal?.aborted) return false;
    this.preparing.set(false);
    if (!Exit.isSuccess(exit) || exit.value === undefined) {
      const message =
        setupRecovery === undefined
          ? $localize`Could not create the worktree.`
          : $localize`Could not resume worktree setup.`;
      this.failPreparation(setupRecovery === undefined ? 'checkout' : 'setup', message, message);
      return false;
    }
    const result = exit.value;
    if (result._tag === 'Prepared') {
      this.mode.set('current');
      this.pendingPrRef = undefined;
      this.nameInput.set('');
      this.saveTrace(null);
      this.read();
      return true;
    }
    if (result._tag === 'SetupFailed') {
      this.failPreparation('setup', $localize`Worktree setup command failed.`, result.detail);
      return false;
    }
    if (result._tag === 'CopyFailed') {
      this.failPreparation('checkout', $localize`Could not copy Project files.`, result.detail);
      return false;
    }
    const message =
      result._tag === 'Unavailable'
        ? unavailableText(result.reason)
        : prepareRejectionText(result.reason);
    this.failPreparation('checkout', message, result.detail);
    return false;
  }

  private failPreparation(kind: 'checkout' | 'setup', message: string, detail: string): void {
    this.failure.set(kind);
    this.message.set(message);
    if (!this.prepSteps().some((step) => step.status === 'failed')) {
      const id = kind === 'setup' ? 'setupProject' : 'createWorktree';
      this.prepSteps.update((steps) =>
        steps.map((step) =>
          step.id === id ? { ...step, status: 'failed', output: detail } : step,
        ),
      );
    }
    this.saveTrace(kind);
    const failed = this.prepSteps().find((step) => step.status === 'failed');
    if (failed !== undefined) {
      toast.error(message, {
        action: {
          label: $localize`View details`,
          onClick: () => {
            if (this.destroyRef.destroyed) return;
            this.setStepExpanded(failed.id, true);
          },
        },
      });
    }
  }

  private saveTrace(failure: WorktreePreparationSnapshot['failure']): void {
    this.preparation.saveTrace(this.sessionId(), {
      steps: this.prepSteps(),
      failure,
      message: this.message(),
      branch: this.nameInput(),
      base: this.base(),
      setupCommand: this.setupCommandInput(),
      copyProjectFiles: this.copyProjectFiles(),
      prRef: this.pendingPrRef,
    });
  }
}
