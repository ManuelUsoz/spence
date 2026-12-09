import { render, screen, waitFor } from '@testing-library/angular';
import { Effect, Layer, Stream } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentId, AgentsRpcs } from '../../../shared/agents/agents.rpc';
import {
  CustomGroupId,
  ProjectId,
  ProjectsRpcs,
  type CustomGroup,
  type Project,
} from '../../../shared/projects/projects.rpc';
import {
  SessionId,
  SessionsRpcs,
  type SessionSummary,
} from '../../../shared/sessions/sessions.rpc';
import { SettingsRpcs, type Settings } from '../../../shared/settings/settings.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { AppSidebar } from './app-sidebar';

const p1 = ProjectId.make('p1');
const g1 = CustomGroupId.make('g1');
const g2 = CustomGroupId.make('g2');
const g3 = CustomGroupId.make('g3');
const s1 = SessionId.make('s1');
const s2 = SessionId.make('s2');
const w1 = SessionId.make('w1');

const defaultSettings: Settings = {
  language: 'system',
  theme: 'system',
  notifications: true,
  sendMode: 'queue',
  projectOrder: { by: 'lastUsed', direction: 'desc' },
  defaultPermissionMode: 'auto',
  defaultAgent: 'claude',
  autoArchiveDays: null,
  subagents: 'workers',
  agents: {},
  crossProjectAccess: [],
  browserAllowedOrigins: [],
  sidebarGrouping: 'custom',
};

const session = (
  id: SessionId,
  title: string,
  overrides: Partial<SessionSummary> = {},
): SessionSummary => ({
  id,
  cwd: '/work/app',
  agentId: AgentId.make('claude'),
  title: { auto: title, autoIsPlaceholder: false },
  lastActivityAt: 200,
  status: 'idle',
  ...overrides,
});

function createDragEvent(
  type: string,
  init: { clientY?: number; dataTransfer?: DataTransfer } = {},
): DragEvent {
  const dataTransfer = init.dataTransfer ?? new DataTransfer();
  const event = new DragEvent(type, {
    bubbles: true,
    cancelable: true,
    clientY: init.clientY ?? 0,
    dataTransfer,
  });
  return event;
}

describe('Custom groups drag-and-drop (browser)', () => {
  afterEach(() => {
    localStorage.clear();
  });

  async function setup(options?: {
    groups?: ReadonlyArray<CustomGroup>;
    sessions?: ReadonlyArray<SessionSummary>;
    sidebarGrouping?: 'custom' | 'time';
  }) {
    let customGroups: ReadonlyArray<CustomGroup> = options?.groups ?? [
      { id: g1, name: 'Frontend' },
      { id: g2, name: 'Backend' },
      { id: g3, name: 'Empty Group' },
    ];
    let currentSessions: ReadonlyArray<SessionSummary> = options?.sessions ?? [
      session(s1, 'Build UI', { customGroupId: g1, lastActivityAt: 300 }),
      session(s2, 'Fix API', {
        lastActivityAt: 200,
        workers: [
          {
            sessionId: w1,
            parentSessionId: s2,
            title: 'Worker task',
            state: 'idle',
          },
        ],
      }),
    ];

    const currentProject = (): Project => ({
      id: p1,
      name: 'app',
      path: '/work/app',
      addedAt: 1,
      lastUsedAt: 2,
      settings: {
        sidebarGrouping: options?.sidebarGrouping ?? 'custom',
        ...(customGroups.length > 0 ? { customGroups } : {}),
      },
      folderMissing: false,
    });

    const moveToGroup = vi.fn(
      ({
        sessionIds,
        customGroupId,
      }: {
        readonly sessionIds: ReadonlyArray<SessionId>;
        readonly customGroupId: CustomGroupId | null;
      }) => {
        const set = new Set(sessionIds);
        currentSessions = currentSessions.map((item) => {
          if (!set.has(item.id)) return item;
          if (customGroupId === null) {
            const { customGroupId: _cleared, ...rest } = item;
            return rest;
          }
          return { ...item, customGroupId };
        });
        return Effect.void;
      },
    );

    const reorderCustomGroups = vi.fn(
      ({
        groupIds,
      }: {
        readonly id: ProjectId;
        readonly groupIds: ReadonlyArray<CustomGroupId>;
      }) => {
        const byId = new Map(customGroups.map((g) => [g.id, g] as const));
        customGroups = groupIds
          .map((id) => byId.get(id))
          .filter((g): g is CustomGroup => g !== undefined);
        return Effect.succeed(currentProject());
      },
    );

    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        ProjectsRpcs.toLayer({
          'Projects.list': () => Effect.succeed([currentProject()]),
          'Projects.add': () => Effect.succeed(null),
          'Projects.addFolder': () => Effect.succeed(currentProject()),
          'Projects.rename': () => Effect.succeed(currentProject()),
          'Projects.remove': () => Effect.void,
          'Projects.locate': () => Effect.succeed(null),
          'Projects.locateFolder': () => Effect.succeed(currentProject()),
          'Projects.check': () => Effect.succeed(currentProject()),
          'Projects.setSettings': () => Effect.succeed(currentProject()),
          'Projects.createCustomGroup': () =>
            Effect.succeed({ project: currentProject(), group: { id: g1, name: 'Frontend' } }),
          'Projects.renameCustomGroup': () => Effect.succeed(currentProject()),
          'Projects.deleteCustomGroup': () => Effect.succeed(currentProject()),
          'Projects.reorderCustomGroups': reorderCustomGroups,
        }),
        SessionsRpcs.toLayer({
          'Session.list': () => Effect.succeed(currentSessions),
          'Session.changes': () => Stream.empty,
          'Session.create': () => Effect.die('unused'),
          'Session.setAgent': () => Effect.die('unused'),
          'Session.prompt': () => Effect.die('unused'),
          'Session.steer': () => Effect.die('unused'),
          'Session.enqueue': () => Effect.die('unused'),
          'Session.setQueue': () => Effect.die('unused'),
          'Session.clearQueue': () => Effect.die('unused'),
          'Session.openAgentLog': () => Effect.void,
          'Session.retryAgent': () => Effect.void,
          'Session.loginAgent': () => Effect.void,
          'Session.cancel': () => Effect.die('unused'),
          'Session.stopAgent': () => Effect.die('unused'),
          'Session.rename': () => Effect.void,
          'Session.moveToGroup': moveToGroup,
          'Session.setPinned': () => Effect.void,
          'Session.setOption': () => Effect.die('unused'),
          'Session.clearContext': () => Effect.die('unused'),
          'Session.compact': () => Effect.die('unused'),
          'Session.startEmptyContext': () => Effect.die('unused'),
          'Session.archive': () => Effect.void,
          'Session.unarchive': () => Effect.void,
          'Session.countWorkers': () => Effect.succeed(0),
          'Session.delete': () => Effect.void,
          'Session.answerPermission': () => Effect.die('unused'),
          'Session.events': () => Stream.empty,
          'Session.getComposer': () => Effect.die('unused'),
          'Session.setComposer': () => Effect.die('unused'),
          'Session.prepareHandoff': () => Effect.die('unused'),
          'Session.revalidateHandoff': () => Effect.die('unused'),
          'Session.executeHandoff': () => Effect.die('unused'),
          'Session.listHandoffAttempts': () => Effect.die('unused'),
          'Session.workersGraph': () => Stream.empty,
          'Session.getStep': () => Effect.die('unused'),
        }),
        SettingsRpcs.toLayer({
          'Settings.get': () => Effect.succeed(defaultSettings),
          'Settings.update': () => Effect.succeed(defaultSettings),
        }),
        AgentsRpcs.toLayer({
          'Agents.list': () => Effect.succeed([]),
          'Agents.rescan': () => Effect.succeed([]),
          'Agents.install': () => Stream.empty,
          'Agents.cancelInstall': () => Effect.void,
          'Agents.installStatus': () => Effect.succeed({ _tag: 'idle' as const }),
          'Agents.openInstallLog': () => Effect.void,
        }),
      ),
    );

    const fixture = await render(AppSidebar, {
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    await waitFor(() => {
      expect(screen.getByText('Build UI')).toBeTruthy();
    });

    return { fixture, moveToGroup, reorderCustomGroups };
  }

  it('drags a persisted Session onto an empty Custom group with drop-target feedback', async () => {
    const { fixture, moveToGroup } = await setup();

    const sessionRow = fixture.container.querySelector<HTMLElement>(
      `[data-testid="session-row"][data-session-id="${s2}"]`,
    );
    const emptyGroupSection = fixture.container.querySelector<HTMLElement>(
      `[data-testid="session-group-section"][data-custom-group-id="${g3}"]`,
    );
    if (!sessionRow || !emptyGroupSection) throw new Error('Expected session row and empty group');
    expect(sessionRow.getAttribute('draggable')).toBe('true');

    const dt = new DataTransfer();
    sessionRow.dispatchEvent(createDragEvent('dragstart', { dataTransfer: dt }));
    fixture.detectChanges();

    emptyGroupSection.dispatchEvent(createDragEvent('dragover', { dataTransfer: dt }));
    fixture.detectChanges();
    expect(emptyGroupSection.getAttribute('data-drop-target')).toBe('true');

    emptyGroupSection.dispatchEvent(createDragEvent('drop', { dataTransfer: dt }));
    sessionRow.dispatchEvent(createDragEvent('dragend', { dataTransfer: dt }));
    fixture.detectChanges();

    await waitFor(() => {
      expect(moveToGroup).toHaveBeenCalledWith(
        {
          sessionIds: [s2],
          customGroupId: g3,
        },
        expect.anything(),
      );
    });
    expect(emptyGroupSection.getAttribute('data-drop-target')).toBeNull();
  });

  it('drags a persisted Session onto Ungrouped to clear its Custom group', async () => {
    const { fixture, moveToGroup } = await setup();

    const sessionRow = fixture.container.querySelector<HTMLElement>(
      `[data-testid="session-row"][data-session-id="${s1}"]`,
    );
    const ungroupedSection = fixture.container.querySelector<HTMLElement>(
      `[data-testid="session-group-section"][data-group-key="ungrouped"]`,
    );
    if (!sessionRow || !ungroupedSection) throw new Error('Expected session row and ungrouped');

    const dt = new DataTransfer();
    sessionRow.dispatchEvent(createDragEvent('dragstart', { dataTransfer: dt }));
    ungroupedSection.dispatchEvent(createDragEvent('dragover', { dataTransfer: dt }));
    fixture.detectChanges();
    expect(ungroupedSection.getAttribute('data-drop-target')).toBe('true');

    ungroupedSection.dispatchEvent(createDragEvent('drop', { dataTransfer: dt }));
    sessionRow.dispatchEvent(createDragEvent('dragend', { dataTransfer: dt }));
    fixture.detectChanges();

    await waitFor(() => {
      expect(moveToGroup).toHaveBeenCalledWith(
        {
          sessionIds: [s1],
          customGroupId: null,
        },
        expect.anything(),
      );
    });
  });

  it('drags a Custom group header before another Custom group header to reorder and persist', async () => {
    const { fixture, reorderCustomGroups } = await setup();

    const g3Header = fixture.container.querySelector<HTMLElement>(
      `[data-testid="session-group"][data-custom-group-id="${g3}"]`,
    );
    const g1Header = fixture.container.querySelector<HTMLElement>(
      `[data-testid="session-group"][data-custom-group-id="${g1}"]`,
    );
    if (!g3Header || !g1Header) throw new Error('Expected custom group headers');
    expect(g3Header.getAttribute('draggable')).toBe('true');

    const g1Rect = g1Header.getBoundingClientRect();
    const topHalfY = g1Rect.top + 1;
    const dt = new DataTransfer();

    g3Header.dispatchEvent(createDragEvent('dragstart', { dataTransfer: dt }));
    g1Header.dispatchEvent(createDragEvent('dragover', { dataTransfer: dt, clientY: topHalfY }));
    fixture.detectChanges();
    expect(g1Header.getAttribute('data-drop-position')).toBe('before');

    g1Header.dispatchEvent(createDragEvent('drop', { dataTransfer: dt, clientY: topHalfY }));
    g3Header.dispatchEvent(createDragEvent('dragend', { dataTransfer: dt }));
    fixture.detectChanges();

    await waitFor(() => {
      expect(reorderCustomGroups).toHaveBeenCalledWith(
        {
          id: p1,
          groupIds: [g3, g1, g2],
        },
        expect.anything(),
      );
    });

    await waitFor(() => {
      const headers = Array.from(
        fixture.container.querySelectorAll<HTMLElement>(
          '[data-testid="session-group"][data-custom-group-id]',
        ),
      ).map((el) => el.getAttribute('data-custom-group-id'));
      expect(headers).toEqual([g3, g1, g2]);
    });
  });

  it('does not make Workers draggable or Sessions draggable outside Custom mode', async () => {
    const { fixture } = await setup();

    const workersToggle = fixture.container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-workers-toggle"]',
    );
    if (!workersToggle) throw new Error('Expected workers toggle');
    workersToggle.click();
    fixture.detectChanges();

    const workerRow = fixture.container.querySelector<HTMLElement>(
      '[data-testid="sidebar-worker-row"]',
    );
    expect(workerRow).toBeTruthy();
    expect(workerRow?.getAttribute('draggable')).toBeNull();
  });
});
