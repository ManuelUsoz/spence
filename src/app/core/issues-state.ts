import type { ComposerDraft, IssuePart } from '../../shared/sessions/sessions.rpc';
import type { PanelId } from '../../shared/tabs/tabs.rpc';
import type { ProjectId } from '../../shared/projects/projects.rpc';
import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class IssuesState {
  readonly open = signal(false);
  readonly target = signal<IssuePart | null>(null);
  readonly reference = signal<NonNullable<ComposerDraft['issues']>[number] | null>(null);
  readonly pendingDraft = signal<{
    issue: NonNullable<ComposerDraft['issues']>[number];
    panelId: PanelId;
  } | null>(null);
  readonly configureProject = signal<ProjectId | null>(null);
  readonly openSettings = signal(0);
}
