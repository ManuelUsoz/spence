import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  effect,
  inject,
  signal,
  viewChildren,
  type ElementRef,
} from '@angular/core';
import { Cause, Option } from 'effect';
import { HlmButton } from '@ui/button';
import { HlmInputImports } from '@ui/input';
import { HlmSelectImports } from '@ui/select';
import { HlmTextareaImports } from '@ui/textarea';
import { toast } from '@ui/toast';
import type { DeviceId } from '../../../../shared/devices/devices.rpc';
import type {
  PermissionMode,
  ProjectId,
  ProjectMetaReviewOverride,
} from '../../../../shared/projects/projects.rpc';
import {
  ContextPolicyAction,
  DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  DEFAULT_META_REVIEW_SETTINGS,
  DEFAULT_SIDEBAR_GROUPING,
  SidebarGroupingMode,
  type ContextPolicy,
} from '../../../../shared/settings/settings.rpc';
import { Schema } from 'effect';
import { DesktopApi } from '../../../core/desktop-api';
import { onDevice } from '../../../core/device-scope';
import { EffectRuntime } from '../../../core/effect-runtime';
import { RemoteDevices } from '../../../core/remote-devices';
import { ProjectsState } from '../projects-state';
import { SettingsState } from '../settings-state';
import { SettingsStore } from './settings-store';
import { ProjectIssueTracker } from './project-issue-tracker';

const getDefault = (device: DeviceId | undefined) =>
  DesktopApi.use((api) => api['ExecutionSettings.get']()).pipe(onDevice(device));

const setMode = (id: ProjectId, mode: PermissionMode | null, device: DeviceId | undefined) =>
  DesktopApi.use((api) =>
    api['Projects.setSettings']({ id, patch: { defaultPermissionMode: mode } }),
  ).pipe(onDevice(device));

const setSetupCommand = (
  id: ProjectId,
  worktreeSetupCommand: string | null,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) =>
    api['Projects.setSettings']({ id, patch: { worktreeSetupCommand } }),
  ).pipe(onDevice(device));

const setTargetRemote = (
  id: ProjectId,
  targetRemote: string | null,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.setSettings']({ id, patch: { targetRemote } })).pipe(
    onDevice(device),
  );

const setWorktreeFiles = (
  id: ProjectId,
  worktreeFiles: ReadonlyArray<string> | null,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.setSettings']({ id, patch: { worktreeFiles } })).pipe(
    onDevice(device),
  );

const setPrMetaReview = (
  id: ProjectId,
  prMetaReview: ProjectMetaReviewOverride | null,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.setSettings']({ id, patch: { prMetaReview } })).pipe(
    onDevice(device),
  );

const setContextPolicy = (
  id: ProjectId,
  contextPolicy: ContextPolicy | null,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.setSettings']({ id, patch: { contextPolicy } })).pipe(
    onDevice(device),
  );

const setSidebarGrouping = (
  id: ProjectId,
  sidebarGrouping: SidebarGroupingMode | null,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.setSettings']({ id, patch: { sidebarGrouping } })).pipe(
    onDevice(device),
  );

const isContextPolicyAction = Schema.is(ContextPolicyAction);
const isSidebarGroupingMode = Schema.is(SidebarGroupingMode);

@Component({
  selector: 'app-settings-projects',
  imports: [HlmButton, HlmInputImports, HlmSelectImports, HlmTextareaImports, ProjectIssueTracker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="mt-9 mb-1.5 text-sm font-semibold" i18n>Projects</h2>
    @if (rows().length > 0) {
      <p class="text-muted-foreground mb-3 text-xs" i18n>Default permission mode</p>
      <ul>
        @for (row of rows(); track row.project.id) {
          @let project = row.project;
          @let inherited = defaults().get(project.device);
          @let pending = state.savingProjectMode();
          @let selection =
            (pending?.id === project.id ? pending?.mode : project.settings.defaultPermissionMode) ??
            'inherit';
          <li
            #projectRow
            class="border-border/60 flex scroll-mt-6 flex-col gap-3 border-t py-3"
            data-testid="settings-project-row"
            [attr.data-project-id]="project.id"
          >
            <div class="flex items-center justify-between gap-4">
              <div class="min-w-0">
                <label class="block text-sm break-words" [for]="'project-mode-' + project.id">
                  {{ project.name }}
                  <span class="sr-only" i18n>Default permission mode</span>
                </label>
                @if (row.duplicate) {
                  <p class="text-muted-foreground font-mono text-xs break-all">
                    {{ project.path }}
                  </p>
                }
                @if (row.deviceName; as name) {
                  <p class="text-muted-foreground text-xs" data-testid="project-settings-device">
                    {{ name }}
                  </p>
                }
              </div>
              @if (inherited === undefined) {
                <span
                  class="text-muted-foreground text-xs"
                  data-testid="project-settings-loading"
                  i18n
                  >Loading…</span
                >
              } @else if (inherited === 'failed') {
                <span class="text-destructive text-xs" data-testid="project-settings-failed" i18n
                  >Could not load Settings.</span
                >
              } @else {
                <hlm-select
                  class="shrink-0"
                  data-testid="project-permission"
                  [value]="selection"
                  [disabled]="pending !== null"
                  (valueChange)="change(project.id, project.device, selection, $event)"
                >
                  <hlm-select-trigger [buttonId]="'project-mode-' + project.id">
                    @switch (selection) {
                      @case ('ask') {
                        <span i18n>Ask</span>
                      }
                      @case ('auto') {
                        <span i18n>Auto</span>
                      }
                      @default {
                        <span>{{ inheritedLabel(inherited) }}</span>
                      }
                    }
                  </hlm-select-trigger>
                  <hlm-select-content *hlmSelectPortal>
                    <hlm-select-item value="inherit" data-testid="project-mode-inherit">{{
                      inheritedLabel(inherited)
                    }}</hlm-select-item>
                    <hlm-select-item value="ask" data-testid="project-mode-ask" i18n
                      >Ask</hlm-select-item
                    >
                    <hlm-select-item value="auto" data-testid="project-mode-auto" i18n
                      >Auto</hlm-select-item
                    >
                  </hlm-select-content>
                </hlm-select>
              }
            </div>
            <div class="flex items-center justify-between gap-4">
              <label
                class="text-muted-foreground text-xs"
                [for]="'project-sidebar-grouping-' + project.id"
                i18n
              >
                Sidebar grouping
              </label>
              <hlm-select
                class="shrink-0"
                data-testid="project-sidebar-grouping"
                [value]="project.settings.sidebarGrouping ?? 'inherit'"
                (valueChange)="changeSidebarGrouping(project.id, project.device, $event)"
              >
                <hlm-select-trigger [buttonId]="'project-sidebar-grouping-' + project.id">
                  @switch (project.settings.sidebarGrouping ?? 'inherit') {
                    @case ('time') {
                      <span i18n>Time</span>
                    }
                    @case ('flat') {
                      <span i18n>Flat</span>
                    }
                    @case ('worktree') {
                      <span i18n>Worktree</span>
                    }
                    @case ('agent') {
                      <span i18n>Agent</span>
                    }
                    @case ('status') {
                      <span i18n>Status</span>
                    }
                    @case ('custom') {
                      <span i18n>Custom</span>
                    }
                    @default {
                      <span>{{ inheritedGroupingLabel() }}</span>
                    }
                  }
                </hlm-select-trigger>
                <hlm-select-content *hlmSelectPortal>
                  <hlm-select-item value="inherit" data-testid="project-grouping-inherit">{{
                    inheritedGroupingLabel()
                  }}</hlm-select-item>
                  <hlm-select-item value="time" data-testid="project-grouping-time" i18n
                    >Time</hlm-select-item
                  >
                  <hlm-select-item value="flat" data-testid="project-grouping-flat" i18n
                    >Flat</hlm-select-item
                  >
                  <hlm-select-item value="worktree" data-testid="project-grouping-worktree" i18n
                    >Worktree</hlm-select-item
                  >
                  <hlm-select-item value="agent" data-testid="project-grouping-agent" i18n
                    >Agent</hlm-select-item
                  >
                  <hlm-select-item value="status" data-testid="project-grouping-status" i18n
                    >Status</hlm-select-item
                  >
                  <hlm-select-item value="custom" data-testid="project-grouping-custom" i18n
                    >Custom</hlm-select-item
                  >
                </hlm-select-content>
              </hlm-select>
            </div>
            <div class="flex flex-col gap-1">
              <label
                class="text-muted-foreground text-xs"
                [for]="'project-setup-' + project.id"
                i18n
              >
                Worktree setup command
              </label>
              <input
                #setupInput
                hlmInput
                [id]="'project-setup-' + project.id"
                class="h-8 font-mono text-xs"
                data-testid="project-worktree-setup"
                placeholder="Auto-detect (e.g. npm ci, mvn test-compile)"
                i18n-placeholder
                [value]="project.settings.worktreeSetupCommand ?? ''"
                (blur)="
                  changeSetupCommand(
                    project.id,
                    project.device,
                    project.settings.worktreeSetupCommand ?? '',
                    setupInput.value
                  )
                "
                (keydown.enter)="setupInput.blur()"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label
                class="text-muted-foreground text-xs"
                [for]="'project-worktree-files-' + project.id"
                i18n
              >
                Files to copy into new Worktrees
              </label>
              <textarea
                #filesInput
                hlmTextarea
                [id]="'project-worktree-files-' + project.id"
                class="min-h-16 font-mono text-xs"
                data-testid="project-worktree-files"
                placeholder="One Project-relative file per line (e.g. .env.local)"
                i18n-placeholder
                [value]="project.settings.worktreeFiles?.join('\\n') ?? ''"
                [disabled]="savingWorktreeFiles().has(project.id)"
                (blur)="
                  changeWorktreeFiles(
                    project.id,
                    project.device,
                    project.settings.worktreeFiles,
                    filesInput
                  )
                "
              ></textarea>
            </div>
            <div class="flex flex-col gap-1">
              <label
                class="text-muted-foreground text-xs"
                [for]="'project-target-remote-' + project.id"
                i18n
              >
                Pull request target remote
              </label>
              <input
                #targetRemoteInput
                hlmInput
                [id]="'project-target-remote-' + project.id"
                class="h-8 font-mono text-xs"
                data-testid="project-target-remote"
                placeholder="Auto (upstream → origin)"
                i18n-placeholder
                [value]="project.settings.targetRemote ?? ''"
                (blur)="
                  changeTargetRemote(
                    project.id,
                    project.device,
                    project.settings.targetRemote ?? '',
                    targetRemoteInput.value
                  )
                "
                (keydown.enter)="targetRemoteInput.blur()"
              />
            </div>
            <div class="flex flex-col gap-2" data-testid="project-meta-review-section">
              @let metaOverride = project.settings.prMetaReview;
              @let globalMeta = globalMetaReview();
              <div class="flex items-center justify-between gap-2">
                <span class="text-muted-foreground text-xs" i18n>Pull request Meta-review</span>
                @if (metaOverride !== undefined) {
                  <button
                    hlmBtn
                    type="button"
                    variant="ghost"
                    size="xs"
                    data-testid="project-meta-review-reset"
                    (click)="resetMetaReview(project.id, project.device)"
                    i18n
                  >
                    Reset to global
                  </button>
                }
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div class="flex flex-col gap-1">
                  <label
                    class="text-muted-foreground text-xs"
                    [for]="'project-meta-enabled-' + project.id"
                    i18n
                  >
                    Enabled
                  </label>
                  <hlm-select
                    data-testid="project-meta-review-enabled"
                    [value]="boolOverrideValue(metaOverride?.enabled)"
                    (valueChange)="
                      changeMetaBool(project.id, project.device, metaOverride, 'enabled', $event)
                    "
                  >
                    <hlm-select-trigger [buttonId]="'project-meta-enabled-' + project.id">
                      {{ boolOverrideLabel(metaOverride?.enabled, globalMeta.enabled) }}
                    </hlm-select-trigger>
                    <hlm-select-content *hlmSelectPortal>
                      <hlm-select-item value="inherit" data-value="inherit">
                        {{ boolOverrideLabel(undefined, globalMeta.enabled) }}
                      </hlm-select-item>
                      <hlm-select-item value="on" data-value="on" i18n>Enabled</hlm-select-item>
                      <hlm-select-item value="off" data-value="off" i18n>Disabled</hlm-select-item>
                    </hlm-select-content>
                  </hlm-select>
                </div>
                <div class="flex flex-col gap-1">
                  <label
                    class="text-muted-foreground text-xs"
                    [for]="'project-meta-autorun-' + project.id"
                    i18n
                  >
                    Auto-run on open
                  </label>
                  <hlm-select
                    data-testid="project-meta-review-auto-run"
                    [value]="boolOverrideValue(metaOverride?.autoRunOnOpen)"
                    (valueChange)="
                      changeMetaBool(
                        project.id,
                        project.device,
                        metaOverride,
                        'autoRunOnOpen',
                        $event
                      )
                    "
                  >
                    <hlm-select-trigger [buttonId]="'project-meta-autorun-' + project.id">
                      {{ boolOverrideLabel(metaOverride?.autoRunOnOpen, globalMeta.autoRunOnOpen) }}
                    </hlm-select-trigger>
                    <hlm-select-content *hlmSelectPortal>
                      <hlm-select-item value="inherit" data-value="inherit">
                        {{ boolOverrideLabel(undefined, globalMeta.autoRunOnOpen) }}
                      </hlm-select-item>
                      <hlm-select-item value="on" data-value="on" i18n>Enabled</hlm-select-item>
                      <hlm-select-item value="off" data-value="off" i18n>Disabled</hlm-select-item>
                    </hlm-select-content>
                  </hlm-select>
                </div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div class="flex flex-col gap-1">
                  <label
                    class="text-muted-foreground text-xs"
                    [for]="'project-meta-agent-' + project.id"
                    i18n
                  >
                    Agent
                  </label>
                  <hlm-select
                    data-testid="project-meta-review-agent"
                    [value]="metaOverride?.agentId ?? 'inherit'"
                    (valueChange)="
                      changeMetaAgent(project.id, project.device, metaOverride, $event)
                    "
                  >
                    <hlm-select-trigger [buttonId]="'project-meta-agent-' + project.id">
                      {{ agentOverrideLabel(metaOverride?.agentId, globalMeta.agentId) }}
                    </hlm-select-trigger>
                    <hlm-select-content *hlmSelectPortal>
                      <hlm-select-item value="inherit" data-value="inherit">
                        {{ agentOverrideLabel(undefined, globalMeta.agentId) }}
                      </hlm-select-item>
                      @for (agent of availableAgents(); track agent.id) {
                        <hlm-select-item [value]="agent.id" [attr.data-value]="agent.id">
                          {{ agent.name }}
                        </hlm-select-item>
                      }
                    </hlm-select-content>
                  </hlm-select>
                </div>
                <div class="flex flex-col gap-1">
                  <label
                    class="text-muted-foreground text-xs"
                    [for]="'project-meta-effort-' + project.id"
                    i18n
                  >
                    Effort
                  </label>
                  <hlm-select
                    data-testid="project-meta-review-effort"
                    [value]="metaOverride?.effort ?? 'inherit'"
                    (valueChange)="
                      changeMetaEffort(project.id, project.device, metaOverride, $event)
                    "
                  >
                    <hlm-select-trigger [buttonId]="'project-meta-effort-' + project.id">
                      {{ effortOverrideLabel(metaOverride?.effort) }}
                    </hlm-select-trigger>
                    <hlm-select-content *hlmSelectPortal>
                      <hlm-select-item value="inherit" data-value="inherit" i18n
                        >Inherit from global</hlm-select-item
                      >
                      <hlm-select-item value="lastUsed" data-value="lastUsed" i18n
                        >Last used</hlm-select-item
                      >
                      <hlm-select-item value="low" data-value="low" i18n>Low</hlm-select-item>
                      <hlm-select-item value="medium" data-value="medium" i18n
                        >Medium</hlm-select-item
                      >
                      <hlm-select-item value="high" data-value="high" i18n>High</hlm-select-item>
                      <hlm-select-item value="max" data-value="max" i18n>Max</hlm-select-item>
                    </hlm-select-content>
                  </hlm-select>
                </div>
              </div>
              <div class="flex flex-col gap-1">
                <label
                  class="text-muted-foreground text-xs"
                  [for]="'project-meta-instructions-' + project.id"
                  i18n
                >
                  Custom instructions
                </label>
                <textarea
                  #metaInstructionsInput
                  hlmTextarea
                  [id]="'project-meta-instructions-' + project.id"
                  class="min-h-14 text-xs"
                  data-testid="project-meta-review-instructions"
                  placeholder="Inherit from global"
                  i18n-placeholder
                  [value]="metaOverride?.customInstructions ?? ''"
                  (blur)="
                    changeMetaInstructions(
                      project.id,
                      project.device,
                      metaOverride,
                      metaInstructionsInput.value
                    )
                  "
                ></textarea>
              </div>
            </div>
            @if (project.device === undefined) {
              <app-project-issue-tracker data-project-issue-tracker [project]="project" />
            }
            @let ctxOverride = project.settings.contextPolicy;
            <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label
                class="text-muted-foreground text-xs"
                [for]="'project-context-policy-' + project.id"
                i18n
              >
                Context usage policy
              </label>
              <div class="flex flex-wrap items-center gap-2">
                <hlm-select
                  data-testid="project-context-policy-action"
                  [value]="ctxOverride?.action ?? 'inherit'"
                  (valueChange)="
                    changeContextPolicyAction(project.id, project.device, ctxOverride, $event)
                  "
                >
                  <hlm-select-trigger [buttonId]="'project-context-policy-' + project.id">
                    @switch (ctxOverride?.action) {
                      @case ('off') {
                        <span i18n>Off</span>
                      }
                      @case ('nudge') {
                        <span i18n>Nudge near Composer</span>
                      }
                      @case ('autoCompact') {
                        <span i18n>Auto-compact</span>
                      }
                      @case ('promptHandoff') {
                        <span i18n>Prompt Summary handoff</span>
                      }
                      @default {
                        <span i18n>Inherit from global</span>
                      }
                    }
                  </hlm-select-trigger>
                  <hlm-select-content *hlmSelectPortal>
                    <hlm-select-item value="inherit" data-value="inherit" i18n>
                      Inherit from global
                    </hlm-select-item>
                    <hlm-select-item value="off" data-value="off" i18n>Off</hlm-select-item>
                    <hlm-select-item value="nudge" data-value="nudge" i18n>
                      Nudge near Composer
                    </hlm-select-item>
                    <hlm-select-item value="autoCompact" data-value="autoCompact" i18n>
                      Auto-compact
                    </hlm-select-item>
                    <hlm-select-item value="promptHandoff" data-value="promptHandoff" i18n>
                      Prompt Summary handoff
                    </hlm-select-item>
                  </hlm-select-content>
                </hlm-select>
                @if (ctxOverride !== undefined && ctxOverride.action !== 'off') {
                  <hlm-select
                    data-testid="project-context-policy-threshold"
                    [value]="'' + ctxOverride.thresholdPercent"
                    (valueChange)="
                      changeContextPolicyThreshold(project.id, project.device, ctxOverride, $event)
                    "
                  >
                    <hlm-select-trigger>
                      <span>{{ ctxOverride.thresholdPercent }}%</span>
                    </hlm-select-trigger>
                    <hlm-select-content *hlmSelectPortal>
                      <hlm-select-item value="70" data-value="70">70%</hlm-select-item>
                      <hlm-select-item value="75" data-value="75">75%</hlm-select-item>
                      <hlm-select-item value="80" data-value="80">80%</hlm-select-item>
                      <hlm-select-item value="85" data-value="85">85%</hlm-select-item>
                      <hlm-select-item value="90" data-value="90">90%</hlm-select-item>
                    </hlm-select-content>
                  </hlm-select>
                }
              </div>
            </div>
          </li>
        }
      </ul>
    } @else if (projects.state().status === 'loading') {
      <p class="text-muted-foreground py-3 text-sm" i18n>Loading…</p>
    } @else if (projects.state().status === 'failed') {
      <p class="text-destructive py-3 text-sm" i18n>Could not load Projects.</p>
    } @else {
      <p class="text-muted-foreground py-3 text-sm" i18n>No Projects yet.</p>
    }
  `,
})
export class SettingsProjects {
  protected readonly state = inject(SettingsState);
  protected readonly projects = inject(ProjectsState);
  private readonly store = inject(SettingsStore, { optional: true });
  private readonly devices = inject(RemoteDevices);
  private readonly runtime = inject(EffectRuntime);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly projectRows = viewChildren<ElementRef<HTMLElement>>('projectRow');
  protected readonly savingWorktreeFiles = signal<ReadonlySet<ProjectId>>(new Set());

  protected readonly rows = computed(() => {
    const projects = this.projects.ordered();
    const counts = new Map<string, number>();
    for (const project of projects) {
      const name = project.name.toLocaleLowerCase();
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return projects.map((project) => ({
      project,
      duplicate: (counts.get(project.name.toLocaleLowerCase()) ?? 0) > 1,
      deviceName: project.device === undefined ? null : this.devices.nameOf(project.device),
    }));
  });

  protected readonly defaults = signal<
    ReadonlyMap<DeviceId | undefined, PermissionMode | 'failed'>
  >(new Map());

  constructor() {
    effect((onCleanup) => {
      const devices = [undefined, ...this.devices.online().map((device) => device.id)];
      // Refresh inherited labels after a Sessions setting changes.
      this.store?.executionLoaded();
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      for (const device of devices) {
        void this.runtime.run(getDefault(device), { signal: controller.signal }).then((exit) => {
          if (controller.signal.aborted) return;
          const mode = exit._tag === 'Success' ? exit.value.defaultPermissionMode : 'failed';
          this.defaults.update((current) => new Map(current).set(device, mode));
        });
      }
    });
    afterRenderEffect({
      write: () => {
        const id = this.state.projectId();
        if (id === null) return;
        const row = this.projectRows().find(
          (entry) => entry.nativeElement.dataset['projectId'] === id,
        );
        if (row === undefined) return;
        const tracker =
          this.state.projectSection() === 'issue-tracker'
            ? row.nativeElement.querySelector<HTMLElement>('[data-project-issue-tracker] h3')
            : null;
        (tracker ?? row.nativeElement).scrollIntoView?.({ block: 'start' });
        tracker?.focus({ preventScroll: true });
        this.state.projectSection.set(null);
        this.state.projectId.set(null);
      },
    });
  }

  protected inheritedLabel(mode: PermissionMode): string {
    return mode === 'ask'
      ? $localize`Use global default (Ask)`
      : $localize`Use global default (Auto)`;
  }

  protected async change(
    id: ProjectId,
    device: DeviceId | undefined,
    current: PermissionMode | 'inherit',
    value: unknown,
  ): Promise<void> {
    if (this.state.savingProjectMode() !== null || value === current) return;
    if (value !== 'inherit' && value !== 'ask' && value !== 'auto') return;
    const mode = value === 'inherit' ? null : value;
    this.state.savingProjectMode.set({ id, mode });
    // Apply the pending value before the RPC so a fast failure also resets Helm's selection.
    this.changeDetector.detectChanges();
    try {
      const exit = await this.runtime.run(setMode(id, mode, device));
      if (exit._tag === 'Success') this.projects.changed(exit.value);
      else toast.error($localize`Could not change the Project settings.`);
    } finally {
      this.state.savingProjectMode.set(null);
    }
  }

  protected async changeSetupCommand(
    id: ProjectId,
    device: DeviceId | undefined,
    current: string,
    rawValue: string,
  ): Promise<void> {
    const trimmed = rawValue.trim();
    if (trimmed === current.trim()) return;
    const command = trimmed.length === 0 ? null : trimmed;
    const exit = await this.runtime.run(setSetupCommand(id, command, device));
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not change the Project settings.`);
  }

  protected async changeTargetRemote(
    id: ProjectId,
    device: DeviceId | undefined,
    current: string,
    rawValue: string,
  ): Promise<void> {
    const trimmed = rawValue.trim();
    if (trimmed === current.trim()) return;
    const targetRemote = trimmed.length === 0 ? null : trimmed;
    const exit = await this.runtime.run(setTargetRemote(id, targetRemote, device));
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not change the Project settings.`);
  }

  protected async changeWorktreeFiles(
    id: ProjectId,
    device: DeviceId | undefined,
    current: ReadonlyArray<string> | undefined,
    input: HTMLTextAreaElement,
  ): Promise<void> {
    const files = input.value
      .split(/\r?\n/)
      .map((file) => file.trim())
      .filter(Boolean);
    if (this.savingWorktreeFiles().has(id) || files.join('\n') === (current ?? []).join('\n'))
      return;
    this.savingWorktreeFiles.update((ids) => new Set(ids).add(id));
    try {
      const exit = await this.runtime.run(
        setWorktreeFiles(id, files.length === 0 ? null : files, device),
      );
      if (exit._tag === 'Success') {
        this.projects.changed(exit.value);
        input.value = exit.value.settings.worktreeFiles?.join('\n') ?? '';
      } else {
        const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
        const title = $localize`Could not save the Project files.`;
        if (failure?._tag === 'ProjectsError' && failure.reason === 'InvalidWorktreeFile') {
          toast.error(title, {
            description: failure.detail,
            action: {
              label: $localize`Edit Project files`,
              onClick: () => input.focus(),
            },
          });
        } else {
          toast.error(title, {
            action: {
              label: $localize`Retry`,
              onClick: () => {
                if (input.isConnected) void this.changeWorktreeFiles(id, device, current, input);
              },
            },
          });
        }
      }
    } finally {
      this.savingWorktreeFiles.update((ids) => new Set([...ids].filter((saved) => saved !== id)));
    }
  }

  protected globalMetaReview() {
    return this.store?.loaded()?.settings.pullRequests?.metaReview ?? DEFAULT_META_REVIEW_SETTINGS;
  }

  protected availableAgents() {
    return this.store?.loaded()?.agents ?? [];
  }

  protected boolOverrideValue(value: boolean | undefined): 'inherit' | 'on' | 'off' {
    if (value === undefined) return 'inherit';
    return value ? 'on' : 'off';
  }

  protected boolOverrideLabel(value: boolean | undefined, globalValue: boolean): string {
    if (value === true) return $localize`Enabled`;
    if (value === false) return $localize`Disabled`;
    return globalValue ? $localize`Inherit from global (On)` : $localize`Inherit from global (Off)`;
  }

  protected agentOverrideLabel(agentId: string | undefined, globalAgentId: string): string {
    if (agentId === undefined) {
      const globalName =
        this.availableAgents().find((a) => a.id === globalAgentId)?.name ?? globalAgentId;
      return $localize`Inherit from global (${globalName})`;
    }
    return this.availableAgents().find((a) => a.id === agentId)?.name ?? agentId;
  }

  protected effortOverrideLabel(effort: ProjectMetaReviewOverride['effort']): string {
    switch (effort) {
      case undefined:
        return $localize`Inherit from global`;
      case 'lastUsed':
        return $localize`Last used`;
      case 'low':
        return $localize`Low`;
      case 'medium':
        return $localize`Medium`;
      case 'high':
        return $localize`High`;
      case 'max':
        return $localize`Max`;
    }
  }

  protected async resetMetaReview(id: ProjectId, device: DeviceId | undefined): Promise<void> {
    await this.saveMetaReview(id, device, null);
  }

  protected async changeMetaBool(
    id: ProjectId,
    device: DeviceId | undefined,
    current: ProjectMetaReviewOverride | undefined,
    field: 'enabled' | 'autoRunOnOpen',
    rawValue: unknown,
  ): Promise<void> {
    if (rawValue !== 'inherit' && rawValue !== 'on' && rawValue !== 'off') return;
    const nextValue = rawValue === 'inherit' ? undefined : rawValue === 'on';
    if (current?.[field] === nextValue) return;
    const next: ProjectMetaReviewOverride = { ...(current ?? {}) };
    if (nextValue === undefined) {
      delete (next as Record<string, unknown>)[field];
    } else {
      (next as Record<string, unknown>)[field] = nextValue;
    }
    await this.saveMetaReview(id, device, Object.keys(next).length === 0 ? null : next);
  }

  protected async changeMetaAgent(
    id: ProjectId,
    device: DeviceId | undefined,
    current: ProjectMetaReviewOverride | undefined,
    rawValue: unknown,
  ): Promise<void> {
    const value = typeof rawValue === 'string' ? rawValue : undefined;
    if (value === undefined) return;
    const nextAgent = value === 'inherit' ? undefined : value;
    if (current?.agentId === nextAgent) return;
    const next: ProjectMetaReviewOverride = { ...(current ?? {}) };
    if (nextAgent === undefined) {
      delete (next as Record<string, unknown>)['agentId'];
      delete (next as Record<string, unknown>)['model'];
    } else {
      (next as Record<string, unknown>)['agentId'] = nextAgent;
      (next as Record<string, unknown>)['model'] = 'lastUsed';
    }
    await this.saveMetaReview(id, device, Object.keys(next).length === 0 ? null : next);
  }

  protected async changeMetaEffort(
    id: ProjectId,
    device: DeviceId | undefined,
    current: ProjectMetaReviewOverride | undefined,
    rawValue: unknown,
  ): Promise<void> {
    if (
      rawValue !== 'inherit' &&
      rawValue !== 'lastUsed' &&
      rawValue !== 'low' &&
      rawValue !== 'medium' &&
      rawValue !== 'high' &&
      rawValue !== 'max'
    ) {
      return;
    }
    const nextEffort = rawValue === 'inherit' ? undefined : rawValue;
    if (current?.effort === nextEffort) return;
    const next: ProjectMetaReviewOverride = { ...(current ?? {}) };
    if (nextEffort === undefined) {
      delete (next as Record<string, unknown>)['effort'];
    } else {
      (next as Record<string, unknown>)['effort'] = nextEffort;
    }
    await this.saveMetaReview(id, device, Object.keys(next).length === 0 ? null : next);
  }

  protected async changeMetaInstructions(
    id: ProjectId,
    device: DeviceId | undefined,
    current: ProjectMetaReviewOverride | undefined,
    rawValue: string,
  ): Promise<void> {
    const trimmed = rawValue.trim();
    const currentTrimmed = (current?.customInstructions ?? '').trim();
    if (trimmed === currentTrimmed) return;
    const next: ProjectMetaReviewOverride = { ...(current ?? {}) };
    if (trimmed.length === 0) {
      delete (next as Record<string, unknown>)['customInstructions'];
    } else {
      (next as Record<string, unknown>)['customInstructions'] = trimmed;
    }
    await this.saveMetaReview(id, device, Object.keys(next).length === 0 ? null : next);
  }

  private async saveMetaReview(
    id: ProjectId,
    device: DeviceId | undefined,
    override: ProjectMetaReviewOverride | null,
  ): Promise<void> {
    const exit = await this.runtime.run(setPrMetaReview(id, override, device));
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not change the Project settings.`);
  }

  protected async changeContextPolicyAction(
    id: ProjectId,
    device: DeviceId | undefined,
    current: ContextPolicy | undefined,
    value: unknown,
  ): Promise<void> {
    if (value === 'inherit') {
      const exit = await this.runtime.run(setContextPolicy(id, null, device));
      if (exit._tag === 'Success') this.projects.changed(exit.value);
      else toast.error($localize`Could not change the Project settings.`);
      return;
    }
    if (!isContextPolicyAction(value)) return;
    const next: ContextPolicy = {
      action: value,
      thresholdPercent: current?.thresholdPercent ?? DEFAULT_CONTEXT_NUDGE_THRESHOLD,
    };
    const exit = await this.runtime.run(setContextPolicy(id, next, device));
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not change the Project settings.`);
  }

  protected async changeContextPolicyThreshold(
    id: ProjectId,
    device: DeviceId | undefined,
    current: ContextPolicy,
    value: unknown,
  ): Promise<void> {
    if (typeof value !== 'string') return;
    const parsed = Number.parseInt(value, 10);
    if (!Number.isInteger(parsed) || parsed < 50 || parsed > 95) return;
    const next: ContextPolicy = { action: current.action, thresholdPercent: parsed };
    const exit = await this.runtime.run(setContextPolicy(id, next, device));
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not change the Project settings.`);
  }

  protected inheritedGroupingLabel(): string {
    const mode = this.store?.loaded()?.settings.sidebarGrouping ?? DEFAULT_SIDEBAR_GROUPING;
    const label = (() => {
      switch (mode) {
        case 'time':
          return $localize`Time`;
        case 'flat':
          return $localize`Flat`;
        case 'worktree':
          return $localize`Worktree`;
        case 'agent':
          return $localize`Agent`;
        case 'status':
          return $localize`Status`;
        case 'custom':
          return $localize`Custom`;
      }
    })();
    return $localize`Default (${label}:mode:)`;
  }

  protected async changeSidebarGrouping(
    id: ProjectId,
    device: DeviceId | undefined,
    value: unknown,
  ): Promise<void> {
    if (value !== 'inherit' && !isSidebarGroupingMode(value)) return;
    const sidebarGrouping = value === 'inherit' ? null : value;
    const exit = await this.runtime.run(setSidebarGrouping(id, sidebarGrouping, device));
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not change the Project settings.`);
  }
}
