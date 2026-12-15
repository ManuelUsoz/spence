import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { LeafPaneNode, PanelId, TabId } from '../../../shared/tabs/tabs.rpc';
import { PanelFrame } from './panel-frame';

/** Renders one `LeafPaneNode`'s single Panel. */
@Component({
  selector: 'app-pane-view',
  imports: [PanelFrame],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
    'data-testid': 'pane-view',
    '[attr.data-pane-id]': 'pane().id',
  },
  template: `
    @for (panel of pane().panels.slice(0, 1); track panel.id) {
      <app-panel-frame
        [tabId]="tabId()"
        [panel]="panel"
        [paneId]="pane().id"
        [projectId]="projectId()"
        [projectName]="projectName()"
        [focused]="focusedPanelId() === panel.id"
      />
    }
  `,
})
export class PaneView {
  readonly tabId = input<TabId | null>(null);
  readonly pane = input.required<LeafPaneNode>();
  readonly projectId = input.required<ProjectId>();
  readonly projectName = input('');
  readonly focusedPanelId = input<PanelId | null>(null);
}
