import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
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
    <div class="flex flex-col gap-2">
      <span class="text-muted-foreground text-xs" i18n>Issue tracker</span>
      @if (project().settings.issueTracker; as binding) {
        <p class="text-sm">{{ binding.canonicalPath }} · {{ binding.scope.label }}</p>
        <button hlmBtn variant="outline" size="sm" (click)="request(null)" i18n>Unbind</button>
      }
      <hlm-select [value]="kind()" (valueChange)="changeKind($event)">
        <hlm-select-trigger
          ><span>{{
            kind() === 'github-issues' ? 'GitHub Issues' : 'Azure Boards'
          }}</span></hlm-select-trigger
        >
        <hlm-select-content *hlmSelectPortal>
          <hlm-select-item value="github-issues">GitHub Issues</hlm-select-item>
          <hlm-select-item value="azure-boards">Azure Boards</hlm-select-item>
        </hlm-select-content>
      </hlm-select>
      <input
        hlmInput
        class="font-mono text-xs"
        placeholder="owner/repository or organization/project"
        i18n-placeholder
        [value]="path()"
        (input)="changePath($event)"
      />
      <button hlmBtn variant="outline" size="sm" (click)="discoverProjects()" i18n>
        Discover projects
      </button>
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
      <button hlmBtn variant="outline" size="sm" [disabled]="!path()" (click)="discover()" i18n>
        Choose scope
      </button>
      @if (scopes().length > 0) {
        <hlm-select
          data-testid="tracker-scope"
          [value]="scope()?.opaque ?? ''"
          (valueChange)="choose($event)"
        >
          <hlm-select-trigger>
            @if (scope(); as selected) {
              <span>{{ selected.label }}</span>
            } @else {
              <span i18n>Select a scope</span>
            }
          </hlm-select-trigger>
          <hlm-select-content *hlmSelectPortal>
            @for (item of scopes(); track item.opaque) {
              <hlm-select-item data-testid="tracker-scope-option" [value]="item.opaque">{{
                item.label
              }}</hlm-select-item>
            }
          </hlm-select-content>
        </hlm-select>
      }
      <button
        hlmBtn
        size="sm"
        data-testid="bind-tracker"
        [disabled]="scope() === null"
        (click)="bind()"
        i18n
      >
        Bind
      </button>
    </div>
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
      if (this.pending() === undefined) return;
      onCleanup(this.keymap.pushModal({ onEscape: () => this.pending.set(undefined) }));
    });
  }
  protected changeKind(value: unknown): void {
    if (value === 'github-issues' || value === 'azure-boards') this.kind.set(value);
    this.scopes.set([]);
    this.trackerProjects.set([]);
    this.scope.set(null);
  }
  protected changePath(event: Event): void {
    if (event.target instanceof HTMLInputElement) this.path.set(event.target.value);
    this.scopes.set([]);
    this.scope.set(null);
  }
  protected choose(value: unknown): void {
    this.scope.set(this.scopes().find((item) => item.opaque === value) ?? null);
  }
  protected chooseProject(value: unknown): void {
    if (typeof value === 'string') this.path.set(value);
    this.scopes.set([]);
    this.scope.set(null);
  }
  protected async discoverProjects(): Promise<void> {
    const kind = this.kind();
    const organization = this.path().split('/')[0] ?? '';
    const result = await this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.discoverProjects']({ kind, organization })),
    );
    if (kind !== this.kind() || organization !== (this.path().split('/')[0] ?? '')) return;
    if (result._tag === 'Success') this.trackerProjects.set(result.value);
    else toast.error($localize`Could not discover projects. Enter a path manually.`);
  }
  protected async discover(): Promise<void> {
    const kind = this.kind();
    const path = this.path().trim();
    const result = await this.runtime.run(
      DesktopApi.use((api) => api['IssueTrackers.discoverScopes']({ kind, path })),
    );
    if (kind !== this.kind() || path !== this.path().trim()) return;
    if (result._tag === 'Success') this.scopes.set(result.value);
    else {
      this.scopes.set([{ opaque: 'all', label: $localize`Entire project` }]);
      toast.error($localize`Could not discover scopes. You can still choose the entire project.`);
    }
  }
  protected bind(): void {
    const scope = this.scope();
    if (scope !== null)
      void this.request({ kind: this.kind(), canonicalPath: this.path().trim(), scope });
  }
  protected async request(binding: TrackerBinding | null): Promise<void> {
    const old = this.project().settings.issueTracker;
    if (
      old !== undefined &&
      binding !== null &&
      old.kind === binding.kind &&
      old.canonicalPath === binding.canonicalPath &&
      old.scope.opaque === binding.scope.opaque
    )
      return;
    if (old === undefined) {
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
  }
  protected oldLabel(): string {
    const b = this.project().settings.issueTracker;
    return b === undefined ? '' : `${b.canonicalPath} · ${b.scope.label}`;
  }
  protected newLabel(): string {
    const b = this.pending();
    return b === null || b === undefined
      ? $localize`Unbound`
      : `${b.canonicalPath} · ${b.scope.label}`;
  }
  protected onStateChange(state: string): void {
    if (state === 'closed') this.pending.set(undefined);
  }
  protected async confirm(): Promise<void> {
    const value = this.pending();
    this.pending.set(undefined);
    if (value !== undefined) await this.save(value);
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
    if (project._tag === 'Success') this.projects.changed(project.value);
  }
}
