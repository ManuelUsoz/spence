import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
} from '@angular/core';
import { HlmAlertDialogImports } from '@ui/alert-dialog';
import { HlmCheckboxImports } from '@ui/checkbox';
import { Keymap } from '../../core/keymap';
import { SessionsState } from './sessions-state';

/** Shared confirmation dialog for archiving running Turns, deleting Sessions, and removing Projects. */
@Component({
  selector: 'app-session-confirm-dialog',
  imports: [HlmAlertDialogImports, HlmCheckboxImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-alert-dialog
      [state]="state.confirm() === null ? 'closed' : 'open'"
      (stateChanged)="onStateChange($event)"
    >
      <hlm-alert-dialog-content
        *hlmAlertDialogPortal="let ctx"
        data-testid="session-confirm-dialog"
      >
        @if (state.confirm(); as prompt) {
          <hlm-alert-dialog-header>
            <h2
              hlmAlertDialogTitle
              class="font-display text-xl font-normal"
              data-testid="confirm-title"
            >
              {{ prompt.title }}
            </h2>
            <p hlmAlertDialogDescription data-testid="confirm-description">
              {{ prompt.description }}
            </p>
          </hlm-alert-dialog-header>
          @if (prompt.details; as details) {
            <div class="flex max-h-[45vh] flex-col gap-3 overflow-y-auto text-sm">
              @for (section of details; track section.title) {
                <section>
                  <h3 class="font-medium">{{ section.title }}</h3>
                  <ul class="text-muted-foreground">
                    @for (row of section.rows; track $index) {
                      <li class="wrap-anywhere">
                        @if (row.label) {
                          <span>{{ row.label }} </span>
                        }
                        <span [class.font-mono]="row.monospace" [class.text-xs]="row.monospace">{{
                          row.text
                        }}</span>
                      </li>
                    }
                  </ul>
                </section>
              }
            </div>
          }
          @if (prompt.optionLabel) {
            <div class="flex items-start gap-2 text-sm">
              <hlm-checkbox
                class="mt-0.5"
                inputId="confirm-option"
                [checked]="optionChecked()"
                (checkedChange)="optionChecked.set($event)"
                aria-labelledby="confirm-option-label"
              />
              <label id="confirm-option-label" for="confirm-option">{{ prompt.optionLabel }}</label>
            </div>
          }
          <hlm-alert-dialog-footer>
            <button
              hlmAlertDialogCancel
              data-testid="confirm-cancel"
              (click)="state.dismissConfirm()"
              i18n
            >
              Cancel
            </button>
            <button
              hlmAlertDialogAction
              [variant]="prompt.destructive ? 'destructive' : 'default'"
              data-testid="confirm-action"
              (click)="state.runConfirm(optionChecked())"
            >
              {{ prompt.confirmLabel }}
            </button>
          </hlm-alert-dialog-footer>
        }
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class SessionConfirmDialog {
  protected readonly state = inject(SessionsState);
  protected readonly optionChecked = linkedSignal({
    source: this.state.confirm,
    computation: () => false,
  });
  private readonly keymap = inject(Keymap);
  private readonly open = computed(() => this.state.confirm() !== null);

  constructor() {
    effect((onCleanup) => {
      if (!this.open()) return;
      const opener = this.state.confirm()?.opener;
      const release = this.keymap.pushModal({
        onEscape: () => this.state.dismissConfirm(),
        ...(opener === undefined ? {} : { opener }),
      });
      onCleanup(release);
    });
  }

  protected onStateChange(next: string): void {
    if (next === 'closed') this.state.dismissConfirm();
  }
}
