import { ChangeDetectionStrategy, Component, inject, resource, signal } from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { SettingsState } from './settings-state';

@Component({
  selector: 'app-agent-readiness',
  imports: [HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-full items-center justify-center px-6 py-12' },
  template: `
    <section class="flex w-full max-w-md flex-col gap-4" aria-labelledby="agent-readiness-title">
      <div>
        <h1 id="agent-readiness-title" class="font-display text-xl" i18n>Agent readiness</h1>
        <p class="text-muted-foreground mt-1 text-sm" i18n>
          Add a Project and start a Session to verify Agent sign-in.
        </p>
      </div>

      <div aria-live="polite">
        @if (readiness.isLoading()) {
          <p class="text-muted-foreground text-sm" i18n>Checking installed Agents…</p>
        } @else if (readiness.value(); as result) {
          @if (result._tag === 'Success' && result.value.length > 0) {
            <ul class="border-border divide-border divide-y rounded-lg border">
              @for (agent of result.value; track agent.id) {
                <li
                  class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm"
                >
                  <span>{{ agent.name }}</span>
                  @if (agent.installed) {
                    <span class="text-muted-foreground" i18n>Installed · Sign-in unchecked</span>
                  } @else {
                    <span class="text-muted-foreground" i18n>Not installed</span>
                  }
                </li>
              }
            </ul>
          } @else {
            <p class="text-destructive text-sm" i18n>Could not check installed Agents.</p>
          }
        }
      </div>
      <div class="flex flex-wrap gap-2">
        <button hlmBtn type="button" variant="outline" size="sm" (click)="settings.show()" i18n>
          Open Settings
        </button>
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="sm"
          [disabled]="readiness.isLoading()"
          (click)="rescan()"
          i18n
        >
          Check again
        </button>
      </div>
    </section>
  `,
})
export class AgentReadiness {
  private readonly runtime = inject(EffectRuntime);
  private readonly rescans = signal(0);
  protected readonly settings = inject(SettingsState);
  protected readonly readiness = resource({
    params: () => this.rescans(),
    loader: ({ abortSignal, params }) =>
      this.runtime.run(
        DesktopApi.use((api) => (params === 0 ? api['Agents.list']() : api['Agents.rescan']())),
        { signal: abortSignal },
      ),
  });

  protected rescan(): void {
    this.rescans.update((count) => count + 1);
  }
}
