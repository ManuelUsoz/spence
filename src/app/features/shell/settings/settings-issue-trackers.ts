import { ChangeDetectionStrategy, Component, effect, inject, output, signal } from '@angular/core';
import { HlmAlertDialogImports } from '@ui/alert-dialog';
import { HlmButtonImports } from '@ui/button';
import { HlmInputImports } from '@ui/input';
import { toast } from '@ui/toast';
import { DesktopApi } from '../../../core/desktop-api';
import { EffectRuntime } from '../../../core/effect-runtime';
import { Keymap } from '../../../core/keymap';
import type { TrackerAccountState } from '../../../../shared/issue-trackers/issue-trackers.rpc';

@Component({
  selector: 'app-settings-issue-trackers',
  imports: [HlmAlertDialogImports, HlmButtonImports, HlmInputImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="mt-9 mb-1.5 text-sm font-semibold" i18n>Issue trackers</h2>
    <div
      class="border-border/60 flex flex-wrap items-center justify-between gap-3 border-t py-4 text-sm"
    >
      <div class="flex flex-col gap-1">
        <h3 class="font-medium">GitHub</h3>
        <p class="text-muted-foreground" i18n>Uses your GitHub account from Git hosts</p>
      </div>
      <button hlmBtn variant="outline" size="sm" type="button" (click)="openGitHosts.emit()" i18n>
        Go to Git hosts
      </button>
    </div>
    <div class="border-border/60 flex flex-col items-start gap-2 border-t py-4 text-sm">
      <h3 class="font-medium">Azure DevOps</h3>
      @if (failed()) {
        <p class="text-destructive" i18n>Could not load Issue tracker accounts.</p>
        <button hlmBtn variant="outline" (click)="load()" i18n>Retry</button>
      } @else if (state(); as account) {
        @if (!account.secretStorageAvailable) {
          <p class="text-muted-foreground" i18n>
            Secure storage is unavailable. Use session-only authentication; the token stays in
            memory until you quit.
          </p>
        }
        @if (account.status === 'connected') {
          <p class="text-muted-foreground" i18n>Connected</p>
          <div class="flex flex-wrap items-center gap-2">
            <button hlmBtn variant="outline" size="sm" [disabled]="busy()" (click)="verify()" i18n>
              Verify
            </button>
            <button
              hlmBtn
              variant="outline"
              [disabled]="busy()"
              size="sm"
              (click)="confirmDisconnect.set(true)"
              i18n
            >
              Disconnect
            </button>
          </div>
        } @else {
          <p class="text-muted-foreground" i18n>
            Enter a Personal Access Token with Work Items: Read and Project and Team: read.
          </p>
          <div class="flex w-full max-w-lg flex-wrap items-center gap-2">
            <input
              hlmInput
              class="min-w-40 flex-1"
              type="password"
              autocomplete="off"
              aria-label="Azure DevOps personal access token"
              i18n-aria-label
              [value]="token()"
              (input)="onInput($event)"
            />
            <button
              hlmBtn
              size="sm"
              data-testid="azure-connect"
              [disabled]="busy() || !token().trim()"
              (click)="connect()"
              i18n
            >
              Connect
            </button>
          </div>
        }
      } @else {
        <p i18n>Loading…</p>
      }
    </div>
    <hlm-alert-dialog
      [state]="confirmDisconnect() ? 'open' : 'closed'"
      (stateChanged)="dialogState($event)"
    >
      <hlm-alert-dialog-content *hlmAlertDialogPortal="let ctx">
        <hlm-alert-dialog-header
          ><h2 hlmAlertDialogTitle i18n>Disconnect Azure DevOps?</h2>
          <p hlmAlertDialogDescription i18n>
            This removes the token and clears cached Issues on this Device. Project bindings remain
            disconnected.
          </p></hlm-alert-dialog-header
        >
        <hlm-alert-dialog-footer>
          <button hlmAlertDialogCancel (click)="confirmDisconnect.set(false)" i18n>Cancel</button>
          <button hlmAlertDialogAction variant="destructive" (click)="disconnect()" i18n>
            Disconnect
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class SettingsIssueTrackers {
  readonly openGitHosts = output<void>();
  private readonly runtime = inject(EffectRuntime);
  private readonly keymap = inject(Keymap);
  protected readonly state = signal<TrackerAccountState | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  protected readonly token = signal('');
  protected readonly confirmDisconnect = signal(false);
  constructor() {
    effect((cleanup) => {
      if (this.confirmDisconnect())
        cleanup(this.keymap.pushModal({ onEscape: () => this.confirmDisconnect.set(false) }));
    });
    void this.load();
  }
  protected onInput(event: Event): void {
    if (event.target instanceof HTMLInputElement) this.token.set(event.target.value);
  }
  protected dialogState(state: string): void {
    if (state === 'closed') this.confirmDisconnect.set(false);
  }
  protected async load(): Promise<void> {
    const result = await this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.getAccount']()),
    );
    this.failed.set(result._tag !== 'Success');
    if (result._tag === 'Success') this.state.set(result.value);
  }
  protected async connect(): Promise<void> {
    const token = this.token().trim();
    const persistMode = this.state()?.secretStorageAvailable ? 'secure' : 'session-only';
    this.busy.set(true);
    const result = await this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.connectAzure']({ token, persistMode })),
    );
    this.busy.set(false);
    if (result._tag !== 'Success') {
      toast.error($localize`Could not connect Azure DevOps. Check your token and try again.`);
      return;
    }
    this.token.set('');
    await this.load();
  }
  protected async verify(): Promise<void> {
    this.busy.set(true);
    const result = await this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.verifyAzure']()),
    );
    this.busy.set(false);
    if (result._tag === 'Success') toast.success($localize`Azure DevOps account verified.`);
    else
      toast.error(
        $localize`Could not verify Azure DevOps. Check your token and permissions, then try again.`,
      );
  }
  protected async disconnect(): Promise<void> {
    this.confirmDisconnect.set(false);
    this.busy.set(true);
    const result = await this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.disconnectAzure']()),
    );
    this.busy.set(false);
    if (result._tag !== 'Success') {
      toast.error($localize`Could not disconnect Azure DevOps. Try again.`);
      return;
    }
    await this.load();
  }
}
