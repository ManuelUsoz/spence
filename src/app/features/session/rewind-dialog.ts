import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
} from '@angular/core';
import { HlmAlertDialogImports } from '@ui/alert-dialog';
import type {
  PlannedRewindCommit,
  PlannedRewindFile,
  RewindBranchChange,
  RewindFileEffect,
} from '../../../shared/sessions/rewind.rpc';
import type { TurnId } from '../../../shared/sessions/sessions.rpc';
import { Keymap } from '../../core/keymap';

export interface RewindReview {
  readonly turnId: TurnId;
  readonly token: string;
  readonly turnsRemoved: number;
  readonly files: ReadonlyArray<PlannedRewindFile>;
  readonly commits: ReadonlyArray<PlannedRewindCommit>;
  readonly branchChange?: RewindBranchChange;
  readonly sharedSessionTitles: ReadonlyArray<string>;
}

/** Confirmation modal for Session rewind, listing exact files, commits, and branch changes affected. */
@Component({
  selector: 'app-rewind-dialog',
  imports: [HlmAlertDialogImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-alert-dialog
      [state]="review() === null ? 'closed' : 'open'"
      (stateChanged)="onStateChange($event)"
    >
      <hlm-alert-dialog-content
        *hlmAlertDialogPortal="let ctx"
        class="max-w-lg sm:max-w-lg"
        data-testid="rewind-confirm-dialog"
      >
        @if (review(); as pending) {
          <hlm-alert-dialog-header>
            <h2
              hlmAlertDialogTitle
              class="font-display text-xl font-normal"
              data-testid="rewind-heading"
              i18n
            >
              Rewind to this Turn?
            </h2>
            <p hlmAlertDialogDescription data-testid="rewind-description" i18n>
              This removes later Messages and restores your files. It cannot be undone.
            </p>
          </hlm-alert-dialog-header>

          <div class="flex flex-col gap-3 text-xs">
            <p class="text-muted-foreground" data-testid="rewind-turns-summary">
              {{ turnsRemovedText(pending.turnsRemoved) }}
            </p>

            @if (pending.branchChange; as branch) {
              <div
                class="bg-muted/40 border-border/60 rounded-md border px-2.5 py-2"
                data-testid="rewind-branch-change"
              >
                <span class="text-muted-foreground" i18n>Branch: </span>
                <span class="font-mono">{{ branch.from }}</span>
                <span class="text-muted-foreground"> → </span>
                <span class="font-mono">{{ branch.to }}</span>
              </div>
            }

            @if (pending.commits.length > 0) {
              <div class="flex flex-col gap-1" data-testid="rewind-commits">
                <p class="text-muted-foreground font-medium">
                  {{ commitsHeading(pending.commits.length) }}
                </p>
                <ul class="border-border/60 max-h-32 overflow-auto rounded-md border px-2.5 py-1.5">
                  @for (commit of pending.commits; track commit.sha) {
                    <li class="flex items-baseline gap-2 py-0.5" data-testid="rewind-commit">
                      <span class="text-muted-foreground shrink-0 font-mono">
                        {{ commit.shortSha }}
                      </span>
                      <span class="min-w-0 flex-1 truncate">{{ commit.subject }}</span>
                    </li>
                  }
                </ul>
              </div>
            }

            @if (pending.files.length > 0) {
              <div class="flex flex-col gap-1" data-testid="rewind-files">
                <p class="text-muted-foreground font-medium">
                  {{ filesHeading(pending.files.length) }}
                </p>
                <ul class="border-border/60 max-h-48 overflow-auto rounded-md border px-2.5 py-1.5">
                  @for (file of pending.files; track file.path) {
                    <li class="flex gap-2 py-0.5" data-testid="rewind-file">
                      <span class="min-w-0 flex-1 truncate font-mono">{{ file.path }}</span>
                      <span class="text-muted-foreground shrink-0">
                        {{ effectText(file.effect) }}
                      </span>
                    </li>
                  }
                </ul>
              </div>
            }

            @if (
              pending.files.length === 0 &&
              pending.commits.length === 0 &&
              pending.branchChange === undefined
            ) {
              <p class="text-muted-foreground" data-testid="rewind-no-file-changes" i18n>
                No file or commit changes to revert — only the conversation will rewind.
              </p>
            }

            @if (pending.sharedSessionTitles.length > 0) {
              <p class="text-muted-foreground" data-testid="rewind-shared-sessions">
                {{ sharedSessionsText(pending.sharedSessionTitles) }}
              </p>
            }
          </div>

          <hlm-alert-dialog-footer>
            <button
              hlmAlertDialogCancel
              data-testid="rewind-cancel"
              [disabled]="busy()"
              (click)="onCancel()"
              i18n
            >
              Cancel
            </button>
            <button
              hlmAlertDialogAction
              variant="destructive"
              data-testid="rewind-confirm"
              [disabled]="busy()"
              (click)="confirmed.emit()"
              i18n
            >
              Rewind
            </button>
          </hlm-alert-dialog-footer>
        }
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class RewindDialog {
  readonly review = input<RewindReview | null>(null);
  readonly busy = input(false);
  readonly cancelled = output<void>();
  readonly confirmed = output<void>();

  private readonly keymap = inject(Keymap);
  private readonly open = computed(() => this.review() !== null);

  constructor() {
    effect((onCleanup) => {
      if (!this.open()) return;
      const release = this.keymap.pushModal({ onEscape: () => this.onCancel() });
      onCleanup(release);
    });
  }

  protected onCancel(): void {
    if (this.busy()) return;
    this.cancelled.emit();
  }

  protected onStateChange(next: string): void {
    if (next === 'closed') this.onCancel();
  }

  protected turnsRemovedText(count: number): string {
    return count === 1
      ? $localize`Removes 1 Turn from this Session.`
      : $localize`Removes ${count}:count: Turns from this Session.`;
  }

  protected commitsHeading(count: number): string {
    return count === 1
      ? $localize`Commits to rewind (1)`
      : $localize`Commits to rewind (${count}:count:)`;
  }

  protected filesHeading(count: number): string {
    return count === 1
      ? $localize`Files affected (1)`
      : $localize`Files affected (${count}:count:)`;
  }

  protected effectText(effect: RewindFileEffect): string {
    switch (effect) {
      case 'Restore':
        return $localize`Restore`;
      case 'Remove':
        return $localize`Delete`;
      case 'Recreate':
        return $localize`Recreate`;
    }
  }

  protected sharedSessionsText(titles: ReadonlyArray<string>): string {
    const names = titles.join(', ');
    return titles.length === 1
      ? $localize`Shared Session will start a fresh Agent context: ${names}:names:.`
      : $localize`Shared Sessions will start fresh Agent contexts: ${names}:names:.`;
  }
}
