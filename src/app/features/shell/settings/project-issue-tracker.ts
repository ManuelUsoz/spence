import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { HlmAlertDialogImports } from '@ui/alert-dialog';
import { HlmButtonImports } from '@ui/button';
import { HlmInputImports } from '@ui/input';
import { HlmSelectImports } from '@ui/select';
import { toast } from '@ui/toast';
import type {
  TrackerScope,
  TrackerProject,
} from '../../../../shared/issue-trackers/issue-trackers.rpc';
import type { Project, TrackerBinding } from '../../../../shared/projects/projects.rpc';
import { DesktopApi } from '../../../core/desktop-api';
import { EffectRuntime } from '../../../core/effect-runtime';
import { Keymap } from '../../../core/keymap';
import { ProjectsState } from '../projects-state';

@Component({
  selector: 'app-project-issue-tracker',
  imports: [HlmAlertDialogImports, HlmButtonImports, HlmInputImports, HlmSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="border-border/60 flex flex-col gap-4 rounded-xl border p-4">
      <h3 tabindex="-1" class="text-sm font-medium" i18n>Issue tracker</h3>
      @let binding = project().settings.issueTracker;
      @if (binding && !editing()) {
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex min-w-0 flex-col gap-1">
            <p class="font-mono text-xs break-all">{{ binding.canonicalPath }}</p>
            <p class="text-muted-foreground text-sm">{{ scopeLabel(binding.scope) }}</p>
          </div>
          <div class="flex items-center gap-2">
            <button hlmBtn type="button" variant="outline" size="sm" (click)="edit(binding)" i18n>
              Edit tracker
            </button>
            <button
              hlmBtn
              type="button"
              variant="ghost"
              size="sm"
              [disabled]="saving()"
              (click)="request(null)"
              i18n
            >
              Unbind
            </button>
          </div>
        </div>
      } @else {
        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" [for]="'tracker-provider-' + project().id" i18n
              >Provider</label
            >
            <hlm-select [value]="kind()" (valueChange)="changeKind($event)">
              <hlm-select-trigger [buttonId]="'tracker-provider-' + project().id">
                <span>{{ kind() === 'github-issues' ? 'GitHub Issues' : 'Azure Boards' }}</span>
              </hlm-select-trigger>
              <hlm-select-content *hlmSelectPortal>
                <hlm-select-item value="github-issues">GitHub Issues</hlm-select-item>
                <hlm-select-item value="azure-boards">Azure Boards</hlm-select-item>
              </hlm-select-content>
            </hlm-select>
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" [for]="'tracker-path-' + project().id" i18n
              >Tracker project</label
            >
            <div class="flex flex-wrap items-center gap-2">
              <input
                hlmInput
                [id]="'tracker-path-' + project().id"
                class="min-w-48 flex-1 font-mono text-xs"
                [placeholder]="
                  kind() === 'github-issues' ? 'owner/repository' : 'organization/project'
                "
                [value]="path()"
                (input)="changePath($event)"
              />
              <button
                hlmBtn
                type="button"
                variant="outline"
                size="sm"
                [disabled]="browsing()"
                (click)="discoverProjects()"
                i18n
              >
                Browse projects
              </button>
            </div>
            @if (trackerProjects().length > 0) {
              <hlm-select [value]="path()" (valueChange)="chooseProject($event)">
                <hlm-select-trigger><span i18n>Choose a project</span></hlm-select-trigger>
                <hlm-select-content *hlmSelectPortal>
                  @for (item of trackerProjects(); track item.canonicalPath) {
                    <hlm-select-item [value]="item.canonicalPath">{{
                      item.canonicalPath
                    }}</hlm-select-item>
                  }
                </hlm-select-content>
              </hlm-select>
            }
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium" [for]="'tracker-scope-' + project().id" i18n
              >Scope</label
            >
            <p class="text-muted-foreground text-xs" role="status">
              @if (!hasProjectPath()) {
                <span i18n>Enter a tracker project to see its scopes.</span>
              } @else if (scopeError()) {
                <span i18n
                  >Could not load specific scopes. You can still choose the entire project.</span
                >
                <button hlmBtn type="button" size="xs" variant="link" (click)="retryScopes()" i18n>
                  Retry
                </button>
              } @else {
                <span i18n>Required. Choose which issues to show in Spence.</span>
              }
            </p>
            <hlm-select
              data-testid="tracker-scope"
              [disabled]="scopes().length === 0"
              [value]="scope()?.opaque ?? ''"
              (valueChange)="choose($event)"
            >
              <hlm-select-trigger [buttonId]="'tracker-scope-' + project().id">
                @if (scope(); as selected) {
                  <span>{{ scopeLabel(selected) }}</span>
                } @else if (hasProjectPath() && scopes().length === 0) {
                  <span i18n>Loading scopes…</span>
                } @else {
                  <span i18n>Select a scope</span>
                }
              </hlm-select-trigger>
              <hlm-select-content *hlmSelectPortal>
                @for (item of scopes(); track item.opaque) {
                  <hlm-select-item data-testid="tracker-scope-option" [value]="item.opaque">{{
                    scopeLabel(item)
                  }}</hlm-select-item>
                }
              </hlm-select-content>
            </hlm-select>
          </div>
        </div>
        <div class="border-border/60 flex flex-wrap items-center gap-2 border-t pt-3">
          <button
            hlmBtn
            type="button"
            size="sm"
            data-testid="bind-tracker"
            [disabled]="!canSave()"
            (click)="bind()"
          >
            @if (binding) {
              <span i18n>Save tracker changes</span>
            } @else {
              <span i18n>Connect tracker</span>
            }
          </button>
          @if (binding) {
            <button
              hlmBtn
              type="button"
              variant="ghost"
              size="sm"
              (click)="editing.set(false)"
              i18n
            >
              Cancel
            </button>
          }
        </div>
      }
    </section>
    <hlm-alert-dialog
      [state]="pending() === undefined ? 'closed' : 'open'"
      (stateChanged)="onStateChange($event)"
    >
      <hlm-alert-dialog-content *hlmAlertDialogPortal="let ctx">
        @if (pending() !== undefined) {
          <hlm-alert-dialog-header>
            <h2 hlmAlertDialogTitle i18n>Change issue tracker binding?</h2>
            <p hlmAlertDialogDescription i18n>
              {{ project().name }}: {{ oldLabel() }} → {{ newLabel() }}.
              {{ impact().drafts }} drafts, {{ impact().attachments }} attachments will be removed.
            </p>
          </hlm-alert-dialog-header>
          <hlm-alert-dialog-footer>
            <button hlmAlertDialogCancel (click)="pending.set(undefined)" i18n>Cancel</button>
            <button hlmAlertDialogAction variant="destructive" (click)="confirm()">
              @if (pending() === null) {
                <span i18n>Unbind</span>
              } @else {
                <span i18n>Rebind</span>
              }
            </button>
          </hlm-alert-dialog-footer>
        }
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class ProjectIssueTracker {
  readonly project = input.required<Project>();
  protected readonly kind = signal<'github-issues' | 'azure-boards'>('github-issues');
  protected readonly path = signal('');
  protected readonly editing = signal(false);
  protected readonly browsing = signal(false);
  protected readonly saving = signal(false);
  protected readonly scopeError = signal(false);
  private readonly scopeRetry = signal(0);
  protected readonly hasProjectPath = computed(() => /^[^/]+\/[^/]+$/.test(this.path().trim()));
  protected readonly canSave = computed(() => {
    const scope = this.scope();
    const binding = this.project().settings.issueTracker;
    return (
      !this.saving() &&
      this.hasProjectPath() &&
      scope !== null &&
      (binding === undefined ||
        binding.kind !== this.kind() ||
        binding.canonicalPath !== this.path().trim() ||
        binding.scope.opaque !== scope.opaque)
    );
  });
  protected readonly scopes = signal<ReadonlyArray<TrackerScope>>([]);
  protected readonly trackerProjects = signal<ReadonlyArray<TrackerProject>>([]);
  protected readonly scope = signal<TrackerScope | null>(null);
  protected readonly pending = signal<TrackerBinding | null | undefined>(undefined);
  protected readonly impact = signal({ drafts: 0, attachments: 0 });
  private readonly runtime = inject(EffectRuntime);
  private readonly keymap = inject(Keymap);
  private readonly projects = inject(ProjectsState);
  constructor() {
    effect((onCleanup) => {
      const project = this.project();
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      if (project.settings.issueTracker !== undefined) return;
      void this.runtime
        .run(
          DesktopApi.use((api) => api['IssueTrackers.suggestBinding']({ projectId: project.id })),
          { signal: controller.signal },
        )
        .then((result) => {
          if (
            controller.signal.aborted ||
            result._tag !== 'Success' ||
            result.value === null ||
            this.path() !== ''
          )
            return;
          this.kind.set(result.value.kind);
          this.path.set(result.value.canonicalPath);
        });
    });
    effect((onCleanup) => {
      const project = this.project();
      const kind = this.kind();
      const path = this.path().trim();
      this.scopeRetry();
      const editing = this.editing();
      if (project.settings.issueTracker !== undefined && !editing) return;
      if (!this.hasProjectPath()) return;

      const controller = new AbortController();
      const timer = setTimeout(() => {
        void this.loadScopes(kind, path, controller.signal);
      }, 300);
      onCleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    });
    effect((onCleanup) => {
      if (this.pending() === undefined) return;
      onCleanup(this.keymap.pushModal({ onEscape: () => this.pending.set(undefined) }));
    });
  }
  protected edit(binding: TrackerBinding): void {
    this.kind.set(binding.kind);
    this.path.set(binding.canonicalPath);
    this.resetScopes();
    this.scope.set(binding.scope);
    this.trackerProjects.set([]);
    this.editing.set(true);
  }

  protected changeKind(value: unknown): void {
    if ((value !== 'github-issues' && value !== 'azure-boards') || value === this.kind()) return;
    this.kind.set(value);
    this.trackerProjects.set([]);
    this.resetScopes();
  }

  protected changePath(event: Event): void {
    if (event.target instanceof HTMLInputElement) this.setPath(event.target.value);
  }

  private setPath(value: string): void {
    const previous = this.path();
    this.path.set(value);
    if (previous.split('/')[0] !== value.split('/')[0]) this.trackerProjects.set([]);
    if (previous.trim() !== value.trim()) this.resetScopes();
  }

  private resetScopes(): void {
    this.scopes.set([]);
    this.scope.set(null);
    this.scopeError.set(false);
  }

  protected choose(value: unknown): void {
    this.scope.set(this.scopes().find((item) => item.opaque === value) ?? null);
  }

  protected chooseProject(value: unknown): void {
    if (typeof value === 'string') this.setPath(value);
  }

  protected async discoverProjects(): Promise<void> {
    const kind = this.kind();
    const organization = this.path().split('/')[0]?.trim() ?? '';
    this.browsing.set(true);
    try {
      const result = await this.runtime.run(
        DesktopApi.use((api) => api['IssueTrackers.discoverProjects']({ kind, organization })),
      );
      if (kind !== this.kind() || organization !== (this.path().split('/')[0]?.trim() ?? ''))
        return;
      if (result._tag === 'Failure') {
        toast.error($localize`Could not discover projects. Enter a path manually.`);
      } else {
        this.trackerProjects.set(result.value);
        if (result.value.length === 0)
          toast.info($localize`No projects found. Enter a path manually.`);
      }
    } finally {
      this.browsing.set(false);
    }
  }

  protected retryScopes(): void {
    this.resetScopes();
    this.scopeRetry.update((value) => value + 1);
  }

  private async loadScopes(
    kind: TrackerBinding['kind'],
    path: string,
    signal: AbortSignal,
  ): Promise<void> {
    const result = await this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.discoverScopes']({ kind, path })),
      { signal },
    );
    if (signal.aborted || kind !== this.kind() || path !== this.path().trim()) return;
    const entireProject = { opaque: 'all', label: 'Entire project' };
    this.scopeError.set(result._tag === 'Failure');
    this.scopes.set([
      entireProject,
      ...(result._tag === 'Success' ? result.value.filter((item) => item.opaque !== 'all') : []),
    ]);
  }

  protected bind(): void {
    const scope = this.scope();
    if (this.canSave() && scope !== null)
      void this.request({ kind: this.kind(), canonicalPath: this.path().trim(), scope });
  }

  protected async request(binding: TrackerBinding | null): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      if (this.project().settings.issueTracker === undefined) {
        await this.save(binding);
        return;
      }
      const result = await this.runtime.run(
        DesktopApi.use((api) =>
          api['IssueTrackers.getBindingImpact']({ projectId: this.project().id }),
        ),
      );
      if (result._tag === 'Success') {
        this.impact.set(result.value);
        this.pending.set(binding);
      } else toast.error($localize`Could not check affected drafts.`);
    } finally {
      this.saving.set(false);
    }
  }
  protected scopeLabel(scope: TrackerScope): string {
    return scope.opaque === 'all' ? $localize`Entire project` : scope.label;
  }

  protected oldLabel(): string {
    const b = this.project().settings.issueTracker;
    return b === undefined ? '' : `${b.canonicalPath} · ${this.scopeLabel(b.scope)}`;
  }
  protected newLabel(): string {
    const b = this.pending();
    return b === null || b === undefined
      ? $localize`Unbound`
      : `${b.canonicalPath} · ${this.scopeLabel(b.scope)}`;
  }
  protected onStateChange(state: string): void {
    if (state === 'closed') this.pending.set(undefined);
  }
  protected async confirm(): Promise<void> {
    const value = this.pending();
    this.pending.set(undefined);
    if (value === undefined || this.saving()) return;
    this.saving.set(true);
    try {
      await this.save(value);
    } finally {
      this.saving.set(false);
    }
  }
  private async save(binding: TrackerBinding | null): Promise<void> {
    const projectId = this.project().id;
    const result = await this.runtime.run(
      DesktopApi.use((api) =>
        binding === null
          ? api['IssueTrackers.clearBinding']({ projectId })
          : api['IssueTrackers.setBinding']({ projectId, binding }),
      ),
    );
    if (result._tag === 'Failure') {
      toast.error($localize`Could not change the issue tracker binding.`);
      return;
    }
    const project = await this.runtime.run(
      DesktopApi.use((api) => api['Projects.check']({ id: projectId })),
    );
    if (project._tag === 'Success') {
      this.projects.changed(project.value);
      this.editing.set(false);
      this.resetScopes();
      this.trackerProjects.set([]);
    }
  }
}
