import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmSelectImports } from '@ui/select';
import type { Effort } from '../../../../shared/agents/agents.rpc';
import type {
  CoordinatorSettings,
  DivideAndConquerSettings,
  WorkflowTarget,
} from '../../../../shared/settings/settings.rpc';
import { SettingsRow } from './settings-row';
import { SettingsStore } from './settings-store';

type WorkflowSettingsKey = 'coordinator' | 'divideAndConquer';
type WorkflowRoleId = keyof CoordinatorSettings | keyof DivideAndConquerSettings;
type RoleSelections = Partial<Record<WorkflowRoleId, WorkflowTarget>>;

const isEffort = (value: unknown): value is Effort =>
  value === 'low' || value === 'medium' || value === 'high' || value === 'max';

@Component({
  selector: 'app-settings-workflows',
  imports: [SettingsRow, HlmSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.loaded(); as current) {
      <h2 class="mt-9 mb-1.5 text-sm font-semibold" i18n>Workflows</h2>
      @for (workflow of workflows; track workflow.key) {
        @if (workflow.key === 'coordinator') {
          <p class="text-muted-foreground mb-3 text-sm" i18n>
            New Sessions act as a Coordinator by default: the main Session delegates all work to
            Workers using the Agent, Model, and Effort below, with no separate Verifier review.
          </p>
        } @else {
          <p class="text-muted-foreground mt-5 mb-3 text-sm" i18n>
            <code class="font-mono text-xs">/divide-and-conquer</code> plans the work, breaks it
            into tasks, implements it, and verifies the result in fresh Sessions.
          </p>
        }
        @for (role of workflow.roles; track role.id) {
          @let target = selection(workflow.key, role.id);
          @let models = target ? (current.settings.agents[target.agentId]?.models ?? []) : [];
          <app-settings-row
            [label]="role.label"
            [controlId]="'workflow-agent-' + workflow.prefix + role.id"
          >
            <div class="flex flex-wrap justify-end gap-2">
              <hlm-select
                [value]="target?.agentId ?? ''"
                (valueChange)="selectAgent(workflow.key, role.id, $event)"
              >
                <hlm-select-trigger [buttonId]="'workflow-agent-' + workflow.prefix + role.id">
                  {{ agentName(target?.agentId) }}
                </hlm-select-trigger>
                <hlm-select-content *hlmSelectPortal>
                  @for (agent of current.agents; track agent.id) {
                    <hlm-select-item [value]="agent.id" [attr.data-value]="agent.id">{{
                      agent.name
                    }}</hlm-select-item>
                  }
                </hlm-select-content>
              </hlm-select>
              <hlm-select
                [attr.data-testid]="'workflow-model-' + workflow.prefix + role.id"
                [value]="target?.model ?? ''"
                (valueChange)="selectModel(workflow.key, role.id, $event)"
              >
                <hlm-select-trigger
                  [buttonId]="'workflow-model-button-' + workflow.prefix + role.id"
                >
                  {{ modelName(workflow.key, role.id) }}
                </hlm-select-trigger>
                <hlm-select-content *hlmSelectPortal>
                  @for (model of models; track model.id) {
                    <hlm-select-item [value]="model.id" [attr.data-value]="model.id">{{
                      model.name
                    }}</hlm-select-item>
                  } @empty {
                    <p class="text-muted-foreground px-2 py-1 text-sm" i18n>
                      Open a Session with this Agent to discover its Models.
                    </p>
                  }
                </hlm-select-content>
              </hlm-select>
              <hlm-select
                [attr.data-testid]="'workflow-effort-' + workflow.prefix + role.id"
                [value]="target?.effort ?? ''"
                (valueChange)="selectEffort(workflow.key, role.id, $event)"
              >
                <hlm-select-trigger
                  [buttonId]="'workflow-effort-button-' + workflow.prefix + role.id"
                >
                  {{ effortLabel(target?.effort) }}
                </hlm-select-trigger>
                <hlm-select-content *hlmSelectPortal>
                  @for (option of effortOptions; track option.value) {
                    <hlm-select-item [value]="option.value" [attr.data-value]="option.value">{{
                      option.label
                    }}</hlm-select-item>
                  }
                </hlm-select-content>
              </hlm-select>
            </div>
          </app-settings-row>
        }
      }
    }
  `,
})
export class SettingsWorkflows {
  protected readonly store = inject(SettingsStore);
  protected readonly effortOptions: ReadonlyArray<{ value: '' | Effort; label: string }> = [
    { value: '', label: $localize`Default effort` },
    { value: 'low', label: $localize`Low` },
    { value: 'medium', label: $localize`Medium` },
    { value: 'high', label: $localize`High` },
    { value: 'max', label: $localize`Max` },
  ];
  protected readonly workflows: ReadonlyArray<{
    key: WorkflowSettingsKey;
    prefix: string;
    roles: ReadonlyArray<{ id: WorkflowRoleId; label: string }>;
  }> = [
    {
      key: 'coordinator',
      prefix: '',
      roles: [{ id: 'worker', label: $localize`Worker` }],
    },
    {
      key: 'divideAndConquer',
      prefix: 'divide-and-conquer-',
      roles: [
        { id: 'planner', label: $localize`Planner` },
        { id: 'taskBreaker', label: $localize`Task Breaker` },
        { id: 'implementer', label: $localize`Implementer` },
        { id: 'verifier', label: $localize`Verifier` },
      ],
    },
  ];

  protected selection(
    workflow: WorkflowSettingsKey,
    role: WorkflowRoleId,
  ): WorkflowTarget | undefined {
    const selections: RoleSelections | undefined = this.store.loaded()?.settings[workflow];
    return selections?.[role];
  }

  protected agentName(id: string | undefined): string {
    return (
      this.store.loaded()?.agents.find((agent) => agent.id === id)?.name ?? $localize`Choose Agent`
    );
  }

  protected modelLabel(role: string): string {
    return $localize`Model for ${role}:role:`;
  }

  protected modelName(workflow: WorkflowSettingsKey, role: WorkflowRoleId): string {
    const current = this.store.loaded();
    const target = this.selection(workflow, role);
    if (target === undefined || target.model === '') return $localize`Choose Model`;
    return (
      current?.settings.agents[target.agentId]?.models.find((model) => model.id === target.model)
        ?.name ?? target.model
    );
  }

  protected effortLabel(effort: Effort | undefined): string {
    return (
      this.effortOptions.find((option) => option.value === (effort ?? ''))?.label ??
      $localize`Default effort`
    );
  }

  protected selectAgent(workflow: WorkflowSettingsKey, role: WorkflowRoleId, id: unknown): void {
    const current = this.store.loaded();
    const agent = current?.agents.find((candidate) => candidate.id === id);
    if (
      current === null ||
      agent === undefined ||
      this.selection(workflow, role)?.agentId === agent.id
    )
      return;
    const effort = this.selection(workflow, role)?.effort;
    void this.store.change({
      [workflow]: {
        [role]: {
          agentId: agent.id,
          model: '',
          ...(effort === undefined ? {} : { effort }),
        },
      },
    });
  }

  protected selectModel(workflow: WorkflowSettingsKey, role: WorkflowRoleId, id: unknown): void {
    const settings = this.store.loaded()?.settings;
    const target = this.selection(workflow, role);
    if (
      target === undefined ||
      typeof id !== 'string' ||
      settings?.agents[target.agentId]?.models.some((model) => model.id === id) !== true
    )
      return;
    void this.store.change({
      [workflow]: {
        [role]: {
          agentId: target.agentId,
          model: id,
          ...(target.effort === undefined ? {} : { effort: target.effort }),
        },
      },
    });
  }

  protected selectEffort(
    workflow: WorkflowSettingsKey,
    role: WorkflowRoleId,
    value: unknown,
  ): void {
    const target = this.selection(workflow, role);
    if (target === undefined) return;
    if (value === '') {
      if (target.effort === undefined) return;
      void this.store.change({
        [workflow]: { [role]: { agentId: target.agentId, model: target.model } },
      });
      return;
    }
    if (!isEffort(value) || target.effort === value) return;
    void this.store.change({
      [workflow]: { [role]: { agentId: target.agentId, model: target.model, effort: value } },
    });
  }
}
