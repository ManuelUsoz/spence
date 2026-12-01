import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideExternalLink,
  lucideGitMerge,
  lucideGitPullRequest,
  lucideGitPullRequestClosed,
  lucideGitPullRequestDraft,
} from '@ng-icons/lucide';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import { parsePullRequestUrl } from '../../../shared/pull-requests/pr-url';
import type {
  PullRequestState,
  PullRequestSummary,
} from '../../../shared/pull-requests/pull-requests.rpc';
import { PullRequestsState } from '../../core/pull-requests-state';

const prStateLabel = (state: PullRequestState): string => {
  switch (state) {
    case 'open':
      return $localize`Open`;
    case 'draft':
      return $localize`Draft`;
    case 'merged':
      return $localize`Merged`;
    case 'closed':
      return $localize`Closed`;
  }
};

const prStateIcon = (state: PullRequestState | undefined): string => {
  switch (state) {
    case 'open':
      return 'lucideGitPullRequest';
    case 'draft':
      return 'lucideGitPullRequestDraft';
    case 'merged':
      return 'lucideGitMerge';
    case 'closed':
      return 'lucideGitPullRequestClosed';
    case undefined:
      return 'lucideGitPullRequest';
  }
};

const prStateIconClass = (state: PullRequestState | undefined): string => {
  switch (state) {
    case 'open':
      return 'text-diff-add';
    case 'draft':
      return 'text-muted-foreground';
    case 'merged':
      return 'text-working';
    case 'closed':
      return 'text-destructive';
    case undefined:
      return 'text-muted-foreground';
  }
};

const isRedundantLabel = (
  rawLabel: string,
  url: string,
  displayRepo: string,
  number: number,
): boolean => {
  const trimmed = rawLabel.trim();
  if (trimmed === '') return true;
  if (trimmed === url) return true;
  const lower = trimmed.toLowerCase();
  const repoLower = displayRepo.toLowerCase();
  return (
    lower === `#${number}` ||
    lower === `pr #${number}` ||
    lower === `pr${number}` ||
    lower === `${repoLower}#${number}` ||
    lower === `${repoLower} #${number}`
  );
};

/**
 * Inline Pull request link chip rendered inside Agent Markdown replies.
 * Opens the in-app Pull requests module for the active project's connected repo,
 * or falls back to the external browser for other repos, disconnected accounts,
 * or Ctrl/Cmd+click / middle-click.
 */
@Component({
  selector: 'app-pr-link-chip',
  imports: [NgIcon],
  providers: [
    provideIcons({
      lucideExternalLink,
      lucideGitMerge,
      lucideGitPullRequest,
      lucideGitPullRequestClosed,
      lucideGitPullRequestDraft,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline' },
  template: `
    @if (parsed(); as pr) {
      <a
        class="bg-muted/60 hover:bg-muted border-border/70 text-foreground inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 align-baseline text-xs leading-tight no-underline transition-colors"
        [href]="url()"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="pr-link-chip"
        [attr.data-pr-number]="pr.number"
        [attr.data-pr-state]="summary()?.state ?? null"
        [attr.data-pr-external]="matchesActiveProject() ? null : 'true'"
        [title]="tooltip()"
        (click)="onClick($event)"
        (auxclick)="onAuxClick($event)"
      >
        <ng-icon
          [name]="iconName()"
          size="12"
          [class]="'shrink-0 ' + iconClass()"
          aria-hidden="true"
        />
        <span class="shrink-0 font-mono text-xs tabular-nums" data-testid="pr-link-chip-ref">{{
          matchesActiveProject() ? '#' + pr.number : pr.displayRepo + ' #' + pr.number
        }}</span>
        @if (summary(); as s) {
          <span class="text-muted-foreground shrink-0" aria-hidden="true">·</span>
          <span class="max-w-64 truncate" data-testid="pr-link-chip-title">{{ s.title }}</span>
        }
        @if (!matchesActiveProject()) {
          <ng-icon
            name="lucideExternalLink"
            size="11"
            class="text-muted-foreground shrink-0"
            aria-hidden="true"
            data-testid="pr-link-chip-external-icon"
          />
        }
      </a>
    }
  `,
})
export class PrLinkChip {
  readonly url = input.required<string>();
  readonly label = input('');
  readonly projectId = input<ProjectId | null>(null);
  readonly settled = input(true);
  readonly openExternal = output<string>();

  private readonly prState = inject(PullRequestsState);

  protected readonly parsed = computed(() => parsePullRequestUrl(this.url()));

  protected readonly matchesActiveProject = computed(() => {
    const pr = this.parsed();
    const state = this.prState.stateForProject(this.projectId());
    return (
      pr !== null &&
      state?._tag === 'Available' &&
      state.accountStatus === 'connected' &&
      state.repo.host === pr.host &&
      state.repo.canonicalPath.toLowerCase() === pr.canonicalPath
    );
  });

  protected readonly summary = computed<PullRequestSummary | null>(() => {
    const pr = this.parsed();
    if (pr === null || !this.matchesActiveProject()) return null;
    return this.prState.summaryForProject(this.projectId(), pr.number);
  });

  protected readonly iconName = computed(() => prStateIcon(this.summary()?.state));
  protected readonly iconClass = computed(() => prStateIconClass(this.summary()?.state));

  protected readonly tooltip = computed(() => {
    const pr = this.parsed();
    if (pr === null) return this.url();
    const s = this.summary();
    const base =
      s !== null
        ? `#${pr.number} · ${s.title} (${prStateLabel(s.state)})`
        : this.matchesActiveProject()
          ? `#${pr.number}`
          : `${pr.displayRepo} #${pr.number}`;
    const customLabel = this.label().trim();
    if (isRedundantLabel(customLabel, this.url(), pr.displayRepo, pr.number)) {
      return base;
    }
    return `${base} — "${customLabel}"`;
  });

  constructor() {
    effect(() => {
      if (!this.settled() || !this.matchesActiveProject()) return;
      const pid = this.projectId();
      const pr = this.parsed();
      if (pid === null || pr === null) return;
      if (this.summary() !== null) return;
      this.prState.resolveSummary(pid, pr.number);
    });
  }

  protected onClick(event: MouseEvent): void {
    event.preventDefault();
    const pid = this.projectId();
    const pr = this.parsed();
    if (
      pid === null ||
      pr === null ||
      !this.matchesActiveProject() ||
      event.ctrlKey ||
      event.metaKey
    ) {
      this.openExternal.emit(this.url());
      return;
    }
    this.prState.openPrPage(pid, pr.number);
  }

  protected onAuxClick(event: MouseEvent): void {
    if (event.button !== 1) return;
    event.preventDefault();
    this.openExternal.emit(this.url());
  }
}
