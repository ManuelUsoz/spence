import { describe, expect, it } from '@effect/vitest';
import { DeviceId } from '../devices/devices.rpc';
import { ProjectId } from '../projects/projects.rpc';
import { SessionId } from '../sessions/sessions.rpc';
import { PaneId, PanelId, TabId, type WorkspaceState } from './tabs.rpc';
import {
  EMPTY_WORKSPACE,
  activateTab,
  allTabPanels,
  allWorkspaceSessionIds,
  attachDraftSession,
  closePanel,
  closeTab,
  createSinglePaneTab,
  findSessionPanel,
  normalizeWorkspace,
  openDraftTab,
  openSessionTab,
  promoteDraftSession,
  pruneProject,
  pruneSession,
  renameTab,
  reorderTabs,
  setSessionWallpaperInWorkspace,
  stripDrafts,
  visibleSessionIds,
  visibleSessionTargets,
} from './workspace-layout';

const p1 = ProjectId.make('p1');
const p2 = ProjectId.make('p2');
const s1 = SessionId.make('s1');
const s2 = SessionId.make('s2');
const s3 = SessionId.make('s3');

const makeIds = () => {
  let next = 0;
  return () => {
    next += 1;
    return {
      tabId: TabId.make(`tab-${next}`),
      paneId: PaneId.make(`pane-${next}`),
      panelId: PanelId.make(`panel-${next}`),
    };
  };
};

describe('workspace-layout', () => {
  it('opens a single-Pane Session Tab per Project and enforces max 1 Panel per SessionId', () => {
    const createIds = makeIds();
    const first = openSessionTab(EMPTY_WORKSPACE, { projectId: p1, sessionId: s1, createIds });
    expect(first.created).toBe(true);
    expect(first.workspace.activeProjectId).toBe(p1);
    expect(first.workspace.projects).toHaveLength(1);
    expect(first.workspace.projects[0]?.activeTabId).toBe(first.tabId);
    expect(allWorkspaceSessionIds(first.workspace)).toEqual(new Set([s1]));
    expect(visibleSessionIds(first.workspace)).toEqual(new Set([s1]));

    // Opening another Session in p2 switches activeProjectId while leaving p1's Tab alive.
    const second = openSessionTab(first.workspace, { projectId: p2, sessionId: s2, createIds });
    expect(second.created).toBe(true);
    expect(second.workspace.activeProjectId).toBe(p2);
    expect(allWorkspaceSessionIds(second.workspace)).toEqual(new Set([s1, s2]));
    expect(visibleSessionIds(second.workspace)).toEqual(new Set([s2]));

    // Re-opening s1 focuses its existing Tab and switches back to p1 without creating a duplicate.
    const refocused = openSessionTab(second.workspace, { projectId: p1, sessionId: s1, createIds });
    expect(refocused.created).toBe(false);
    expect(refocused.tabId).toBe(first.tabId);
    expect(refocused.panelId).toBe(first.panelId);
    expect(refocused.workspace.activeProjectId).toBe(p1);
    expect(refocused.workspace.projects[0]?.tabs).toHaveLength(1);

    const studio = DeviceId.make('studio');
    const remote = openSessionTab(refocused.workspace, {
      projectId: p2,
      device: studio,
      sessionId: s3,
      createIds,
    });
    expect(visibleSessionTargets(remote.workspace)).toEqual([{ device: studio, sessionId: s3 }]);
    expect(visibleSessionTargets(refocused.workspace)).toEqual([{ sessionId: s1 }]);
  });

  it('opens new draft Tabs on demand vs reusing an existing Project draft, and attaches/promotes drafts', () => {
    const createIds = makeIds();
    const d1 = openDraftTab(EMPTY_WORKSPACE, { projectId: p1, createIds });
    expect(d1.created).toBe(true);
    const d2 = openDraftTab(d1.workspace, { projectId: p1, createIds });
    expect(d2.created).toBe(true);
    expect(d2.tabId).not.toBe(d1.tabId);
    expect(d2.workspace.projects[0]?.tabs).toHaveLength(2);

    // Reusing existing draft focuses the first draft in p1.
    const reused = openDraftTab(d2.workspace, { projectId: p1, createIds, reuseExisting: true });
    expect(reused.created).toBe(false);
    expect(reused.tabId).toBe(d1.tabId);
    expect(reused.workspace.projects[0]?.activeTabId).toBe(d1.tabId);

    // Attaching a SessionId keeps draft: true; promoting clears draft: true.
    const attached = attachDraftSession(reused.workspace, d1.panelId, s1);
    expect(findSessionPanel(attached, s1)?.panel.spec).toEqual({
      _tag: 'Session',
      sessionId: s1,
      draft: true,
    });
    const promoted = promoteDraftSession(attached, d1.panelId, s1);
    expect(findSessionPanel(promoted, s1)?.panel.spec).toEqual({
      _tag: 'Session',
      sessionId: s1,
    });
  });

  it('renames Tabs cleanly and clears customTitle on blank input', () => {
    const createIds = makeIds();
    const { workspace, tabId } = openSessionTab(EMPTY_WORKSPACE, {
      projectId: p1,
      sessionId: s1,
      createIds,
    });

    const renamed = renameTab(workspace, tabId, '  Auth bugfix  ');
    expect(renamed.projects[0]?.tabs[0]?.customTitle).toBe('Auth bugfix');

    const cleared = renameTab(renamed, tabId, '   ');
    expect(cleared.projects[0]?.tabs[0]?.customTitle).toBeUndefined();
    expect('customTitle' in (cleared.projects[0]?.tabs[0] ?? {})).toBe(false);
  });

  it('closes Tabs shifting activeTabId to same index else previous else undefined, preserving other Projects', () => {
    const createIds = makeIds();
    let ws = openSessionTab(EMPTY_WORKSPACE, { projectId: p1, sessionId: s1, createIds }).workspace;
    const second = openSessionTab(ws, { projectId: p1, sessionId: s2, createIds });
    ws = openSessionTab(second.workspace, { projectId: p1, sessionId: s3, createIds }).workspace;
    ws = activateTab(ws, second.tabId);

    const tabsP1 = ws.projects[0]?.tabs ?? [];
    expect(tabsP1).toHaveLength(3);

    // Closing middle active tab activates the third tab (same index 1).
    ws = closeTab(ws, second.tabId);
    expect(ws.projects[0]?.tabs.map((t) => t.id)).toEqual([tabsP1[0]!.id, tabsP1[2]!.id]);
    expect(ws.projects[0]?.activeTabId).toBe(tabsP1[2]!.id);

    // Closing last active tab shifts left to index 0.
    ws = closeTab(ws, tabsP1[2]!.id);
    expect(ws.projects[0]?.tabs.map((t) => t.id)).toEqual([tabsP1[0]!.id]);
    expect(ws.projects[0]?.activeTabId).toBe(tabsP1[0]!.id);

    // Closing the final Tab leaves p1 with no tabs while keeping activeProjectId = p1.
    ws = closeTab(ws, tabsP1[0]!.id);
    expect(ws.projects).toEqual([]);
    expect(ws.activeProjectId).toBe(p1);
  });

  it('closing a Panel closes empty Tabs', () => {
    const tabId = TabId.make('t1');
    const pane1 = PaneId.make('pane-1');
    const pA = PanelId.make('pa');

    const initial: WorkspaceState = {
      activeProjectId: p1,
      projects: [
        {
          projectId: p1,
          activeTabId: tabId,
          tabs: [
            createSinglePaneTab({
              tabId,
              paneId: pane1,
              panelId: pA,
              spec: { _tag: 'Session', sessionId: s1 },
            }),
          ],
        },
      ],
    };

    const afterClose = closePanel(initial, pA);
    expect(afterClose.projects).toEqual([]);
  });

  it('prunes deleted Sessions, sessionWallpapers, drafts, and removed Projects cleanly', () => {
    const tab1 = createSinglePaneTab({
      tabId: TabId.make('t1'),
      paneId: PaneId.make('pane-single'),
      panelId: PanelId.make('panel-draft'),
      spec: { _tag: 'Session', sessionId: s3, draft: true },
    });
    const tab2 = createSinglePaneTab({
      tabId: TabId.make('t2'),
      paneId: PaneId.make('pane-1'),
      panelId: PanelId.make('p-s1'),
      spec: { _tag: 'Session', sessionId: s1 },
    });
    const tab2b = createSinglePaneTab({
      tabId: TabId.make('t2b'),
      paneId: PaneId.make('pane-2'),
      panelId: PanelId.make('p-s2'),
      spec: { _tag: 'Session', sessionId: s2 },
    });
    const s4 = SessionId.make('s4');
    const ws: WorkspaceState = {
      activeProjectId: p1,
      sessionWallpapers: {
        [s1]: 'cobalt-halftone',
        [s2]: 'amber-halftone',
        [s3]: 'rose-halftone',
        [s4]: 'emerald-halftone',
      },
      projects: [
        { projectId: p1, activeTabId: tab1.id, tabs: [tab1, tab2, tab2b] },
        {
          projectId: p2,
          activeTabId: TabId.make('t3'),
          tabs: [
            createSinglePaneTab({
              tabId: TabId.make('t3'),
              paneId: PaneId.make('pane-p2'),
              panelId: PanelId.make('panel-p2'),
              spec: { _tag: 'Session', sessionId: s4 },
            }),
          ],
        },
      ],
    };

    // Pruning s1 removes Session s1's Tab and removes s1's wallpaper entry.
    const prunedS1 = pruneSession(ws, s1);
    expect(prunedS1.projects[0]?.tabs.map((t) => t.id)).toEqual([tab1.id, tab2b.id]);
    expect(prunedS1.sessionWallpapers?.[s1]).toBeUndefined();
    expect(prunedS1.sessionWallpapers?.[s2]).toBe('amber-halftone');

    // Stripping drafts drops tab1 (sole draft panel) and shifts activeTabId to tab2b while cleaning draft wallpapers.
    const stripped = stripDrafts(prunedS1, (id) => id === undefined || id === s3);
    expect(stripped.projects[0]?.tabs.map((t) => t.id)).toEqual([tab2b.id]);
    expect(stripped.projects[0]?.activeTabId).toBe(tab2b.id);
    expect(stripped.sessionWallpapers?.[s3]).toBeUndefined();
    expect(stripped.sessionWallpapers?.[s4]).toBe('emerald-halftone');

    // Pruning p1 removes p1 and falls back activeProjectId to p2.
    const prunedP1 = pruneProject(stripped, p1);
    expect(prunedP1.projects.map((p) => p.projectId)).toEqual([p2]);
    expect(prunedP1.activeProjectId).toBe(p2);
  });

  it('normalizes duplicates, 1-Panel-per-Leaf (promoting stacked Sessions), and legacy aux Panels', () => {
    const leaf1 = PaneId.make('leaf1');
    const leaf2 = PaneId.make('leaf2');
    const malformed: WorkspaceState = {
      activeProjectId: p1,
      projects: [
        {
          projectId: p1,
          activeTabId: TabId.make('missing-tab'),
          tabs: [
            {
              id: TabId.make('t1'),
              focusedPanelId: PanelId.make('nonexistent'),
              layout: {
                rootPaneId: leaf1,
                nodes: [
                  {
                    _tag: 'Leaf',
                    id: leaf1,
                    panels: [
                      {
                        id: PanelId.make('p1'),
                        spec: { _tag: 'Session', sessionId: s1 },
                      },
                      {
                        id: PanelId.make('p-aux'),
                        spec: { _tag: 'Changes', sessionId: s1 },
                      },
                      {
                        id: PanelId.make('p-stacked'),
                        spec: { _tag: 'Session', sessionId: s3 },
                      },
                    ],
                  },
                  {
                    _tag: 'Leaf',
                    id: leaf2,
                    panels: [
                      {
                        id: PanelId.make('p3-dup'),
                        spec: { _tag: 'Session', sessionId: s1 },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const normalized = normalizeWorkspace(malformed);
    const tabs = normalized.projects[0]!.tabs;
    expect(normalized.projects[0]!.activeTabId).toBe(tabs[0]!.id);
    // leaf1 kept p1 (s1), dropped legacy Changes panel, promoted stacked s3 to a new Tab, and dropped duplicate s1 in leaf2.
    expect(tabs).toHaveLength(2);
    expect(tabs[0]!.layout.rootPaneId).toBe(leaf1);
    expect(tabs[0]!.layout.nodes).toHaveLength(1);
    expect(allTabPanels(tabs[0]!).map((p) => p.spec)).toEqual([{ _tag: 'Session', sessionId: s1 }]);
    expect(tabs[0]!.focusedPanelId).toBe(PanelId.make('p1'));
    expect(allTabPanels(tabs[1]!).map((p) => p.spec)).toEqual([{ _tag: 'Session', sessionId: s3 }]);
  });

  it('replaces a Session in its Pane while preserving existing Session uniqueness', () => {
    const createIds = makeIds();
    const base = openSessionTab(EMPTY_WORKSPACE, { projectId: p1, sessionId: s1, createIds });
    const worker = openSessionTab(base.workspace, {
      projectId: p1,
      sessionId: s2,
      replacePanelId: base.panelId,
      workerAncestors: [s1],
      createIds,
    });
    expect(worker.tabId).toBe(base.tabId);
    expect(worker.tab.layout.rootPaneId).toBe(base.tab.layout.rootPaneId);
    expect(worker.panelId).not.toBe(base.panelId);
    expect(allTabPanels(worker.tab)).toEqual([
      {
        id: worker.panelId,
        spec: { _tag: 'Session', sessionId: s2, workerAncestors: [s1], retainedSessions: [s1] },
      },
    ]);

    const elsewhere = openSessionTab(worker.workspace, { projectId: p2, sessionId: s3, createIds });
    const alreadyOpen = openSessionTab(elsewhere.workspace, {
      projectId: p1,
      sessionId: s3,
      replacePanelId: worker.panelId,
      createIds,
    });
    expect(alreadyOpen.tabId).toBe(elsewhere.tabId);
    expect(alreadyOpen.workspace.activeProjectId).toBe(p2);
    expect(findSessionPanel(alreadyOpen.workspace, s2)?.panel.id).toBe(worker.panelId);
  });

  it('stores per-session wallpapers and preserves sessionWallpapers across layout transforms', () => {
    const createIds = makeIds();
    const first = openSessionTab(EMPTY_WORKSPACE, { projectId: p1, sessionId: s1, createIds });
    const withBg = setSessionWallpaperInWorkspace(first.workspace, s1, 'cobalt-halftone');
    expect(withBg.sessionWallpapers).toEqual({ [s1]: 'cobalt-halftone' });
    // Setting the same wallpaper is a no-op reference identity return.
    expect(setSessionWallpaperInWorkspace(withBg, s1, 'cobalt-halftone')).toBe(withBg);

    const updatedBg = setSessionWallpaperInWorkspace(withBg, s2, 'rose-halftone');
    const afterOpen = openSessionTab(updatedBg, {
      projectId: p1,
      sessionId: s2,
      createIds,
    }).workspace;
    expect(afterOpen.sessionWallpapers).toEqual({
      [s1]: 'cobalt-halftone',
      [s2]: 'rose-halftone',
    });
  });

  it('reorders Tabs within a Project without affecting other Projects or activeTabId', () => {
    const createIds = makeIds();
    const t1 = openSessionTab(EMPTY_WORKSPACE, { projectId: p1, sessionId: s1, createIds });
    const t2 = openSessionTab(t1.workspace, { projectId: p1, sessionId: s2, createIds });
    const t3 = openSessionTab(t2.workspace, { projectId: p1, sessionId: s3, createIds });
    const otherProj = openSessionTab(t3.workspace, {
      projectId: p2,
      sessionId: SessionId.make('s4'),
      createIds,
    });
    const ws = activateTab(otherProj.workspace, t2.tabId);

    const movedRight = reorderTabs(ws, p1, t1.tabId, t3.tabId);
    expect(movedRight.projects[0]?.tabs.map((t) => t.id)).toEqual([t2.tabId, t3.tabId, t1.tabId]);
    expect(movedRight.projects[0]?.activeTabId).toBe(t2.tabId);
    expect(movedRight.projects[1]?.tabs.map((t) => t.id)).toEqual([otherProj.tabId]);

    const movedLeft = reorderTabs(movedRight, p1, t1.tabId, t2.tabId);
    expect(movedLeft.projects[0]?.tabs.map((t) => t.id)).toEqual([t1.tabId, t2.tabId, t3.tabId]);
    expect(movedLeft.projects[0]?.activeTabId).toBe(t2.tabId);

    // No-op when fromTabId === toTabId or missing.
    expect(reorderTabs(movedLeft, p1, t1.tabId, t1.tabId)).toBe(movedLeft);
    expect(reorderTabs(movedLeft, p1, t1.tabId, otherProj.tabId)).toBe(movedLeft);
  });
});
