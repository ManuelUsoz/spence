import { inject, Injector, type ApplicationConfig } from '@angular/core';
import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withHashLocation } from '@angular/router';
import { provideHlmSidebarConfig } from '@ui/sidebar';
import { routes } from './app.routes';
import { AGENT_INSTALL_OFFER } from './core/agent-install-offer';
import { BROWSER_PANE_VIEW } from './core/browser-pane';
import { CHANGES_PANE_VIEW } from './core/changes-pane';
import { FLOW_PANE_VIEW, STEP_DETAILS_VIEW } from './core/flow-pane';
import { WORKERS_PANE_VIEW } from './core/workers-pane';
import { StepDetails } from './features/session/step-details';
import { PANEL_DEFINITION, type PanelDefinition } from './core/panel-registry';
import { PULL_REQUESTS_PAGE_VIEW } from './core/pull-requests-state';
import { Tabs } from './core/tabs';
import { AgentInstallOffer } from './features/agent-install/agent-install';
import { BrowserPane } from './features/browser/browser-pane';
import { ChangesPage } from './features/changes/changes-page';
import { FlowPane } from './features/flow/flow-pane';
import { PullRequestsPage } from './features/pull-requests/pull-requests-page';
import { SessionTab } from './features/session/session-tab';
import { WorkersPanelHost } from './features/session/workers-panel';

const createSessionPanelDefinition = (): PanelDefinition => {
  const injector = inject(Injector);
  return {
    kind: 'Session',
    component: SessionTab,
    headerMeta: (context, resolveSessionTitle) => {
      const spec = context.panel.spec;
      if (spec._tag !== 'Session' || spec.draft === true || spec.sessionId === undefined) {
        return { title: $localize`New Session`, untitled: true };
      }
      const title = resolveSessionTitle(spec.sessionId);
      return title === null
        ? { title: $localize`New Session`, untitled: true }
        : { title, untitled: false };
    },
    inputs: (context) => {
      const device = injector.get(Tabs).projectDevice(context.projectId);
      return {
        panel: context.panel,
        paneId: context.paneId ?? null,
        projectId: context.projectId,
        projectName: context.projectName,
        focused: context.focused,
        ...(device === undefined ? {} : { device }),
      };
    },
  };
};

const createChangesPanelDefinition = (): PanelDefinition => {
  const injector = inject(Injector);
  return {
    kind: 'Changes',
    component: ChangesPage,
    defaultTitle: $localize`Changes`,
    headerMeta: () => ({ title: $localize`Changes`, untitled: false }),
    inputs: (context) => {
      const sessionId =
        context.panel.spec._tag === 'Changes' ? context.panel.spec.sessionId : undefined;
      const tabs = injector.get(Tabs);
      return {
        sessionId,
        running:
          sessionId !== undefined &&
          (tabs.liveState(sessionId)?.runningTurn !== undefined ||
            tabs.sessionStatus(sessionId)?.status === 'working'),
      };
    },
  };
};

const workersPanelDefinition: PanelDefinition = {
  kind: 'Workers',
  component: WorkersPanelHost,
  defaultTitle: $localize`Workers`,
  headerMeta: () => ({ title: $localize`Workers`, untitled: false }),
  inputs: (context) => ({
    panel: context.panel,
    paneId: context.paneId ?? null,
    projectId: context.projectId,
  }),
};

// Hash routing: the packaged app loads from file://, where path URLs do not resolve.
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withHashLocation()),
    provideHlmSidebarConfig({ defaultOpen: false }),
    { provide: AGENT_INSTALL_OFFER, useValue: AgentInstallOffer },
    { provide: BROWSER_PANE_VIEW, useValue: BrowserPane },
    { provide: CHANGES_PANE_VIEW, useValue: ChangesPage },
    { provide: FLOW_PANE_VIEW, useValue: FlowPane },
    { provide: WORKERS_PANE_VIEW, useValue: WorkersPanelHost },
    { provide: STEP_DETAILS_VIEW, useValue: StepDetails },
    { provide: PULL_REQUESTS_PAGE_VIEW, useValue: PullRequestsPage },
    // Register Panel types with the extensible Panel registry (Session covers local, Worker, and Remote Sessions).
    { provide: PANEL_DEFINITION, multi: true, useFactory: createSessionPanelDefinition },
    { provide: PANEL_DEFINITION, multi: true, useFactory: createChangesPanelDefinition },
    { provide: PANEL_DEFINITION, multi: true, useValue: workersPanelDefinition },
  ],
};
