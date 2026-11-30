import { TestBed } from '@angular/core/testing';
import { Effect, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { IssueKey } from '../../../shared/issue-trackers/issue-key';
import { IssueTrackerError } from '../../../shared/issue-trackers/issue-tracker-error';
import { IssueTrackersRpcs } from '../../../shared/issue-trackers/issue-trackers.rpc';
import { ProjectId } from '../../../shared/projects/projects.rpc';
import { IssuesState } from '../../core/issues-state';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { IssuesPage } from './issues-page';

if (typeof Element.prototype.scrollIntoView !== 'function')
  Element.prototype.scrollIntoView = () => {};
if (typeof ResizeObserver === 'undefined')
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );

describe('IssuesPage', () => {
  it('offers retry when the tracker status cannot load', async () => {
    const projectId = ProjectId.make('p');
    let attempts = 0;
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.changes': () =>
        ++attempts === 1
          ? Stream.die('offline')
          : Stream.make({ projectId, status: 'unbound' as const }),
      'IssueTrackers.listIssues': () => Effect.die('unused'),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': () => Effect.die('unused'),
      'IssueTrackers.suggestBinding': () => Effect.die('unused'),
      'IssueTrackers.discoverProjects': () => Effect.die('unused'),
      'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
      'IssueTrackers.setBinding': () => Effect.die('unused'),
      'IssueTrackers.clearBinding': () => Effect.die('unused'),
    });
    await TestBed.configureTestingModule({
      imports: [IssuesPage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    }).compileComponents();
    const fixture = TestBed.createComponent(IssuesPage);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.textContent).toContain('Could not load tracker status');
    });
    root.querySelector<HTMLButtonElement>('[data-testid="retry-issue-status"]')?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.textContent).toContain('Set up issue tracker');
    });
  });
  it.each([
    ['unbound', 'Set up issue tracker'],
    ['disconnected', 'Open Settings'],
    ['needs-reconnect', 'Open Settings'],
    ['scope-missing', 'Choose scope'],
    ['tracker-unavailable', 'unavailable'],
  ] as const)('shows guidance for %s', async (status, text) => {
    const projectId = ProjectId.make('p');
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.changes': () => Stream.make({ projectId, status }),
      'IssueTrackers.listIssues': () => Effect.succeed([]),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': () => Effect.die('unused'),
      'IssueTrackers.suggestBinding': () => Effect.die('unused'),
      'IssueTrackers.discoverProjects': () => Effect.die('unused'),
      'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
      'IssueTrackers.setBinding': () => Effect.die('unused'),
      'IssueTrackers.clearBinding': () => Effect.die('unused'),
    });
    await TestBed.configureTestingModule({
      imports: [IssuesPage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    }).compileComponents();
    const fixture = TestBed.createComponent(IssuesPage);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.textContent).toContain(text);
    });
  });
  it('lists issues and filters them by state and local text', async () => {
    const projectId = ProjectId.make('p');
    let searched = '';
    let requestedState = '';
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.changes': () => Stream.make({ projectId, status: 'available' as const }),
      'IssueTrackers.listIssues': ({ query, state }) => {
        if (query !== undefined) searched = query;
        if (state !== undefined) requestedState = state;
        return Effect.succeed([
          {
            key: IssueKey.make('1'),
            title: 'Fix login',
            type: 'Bug',
            state: 'Active',
            isClosed: false,
            assignedToMe: false,
            labels: [],
            assignees: [],
            author: 'Alice',
            updatedAt: '',
            commentCount: 0,
            url: '',
          },
        ]);
      },
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': () => Effect.die('unused'),
      'IssueTrackers.suggestBinding': () => Effect.die('unused'),
      'IssueTrackers.discoverProjects': () => Effect.die('unused'),
      'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
      'IssueTrackers.setBinding': () => Effect.die('unused'),
      'IssueTrackers.clearBinding': () => Effect.die('unused'),
    });
    await TestBed.configureTestingModule({
      imports: [IssuesPage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    }).compileComponents();
    const fixture = TestBed.createComponent(IssuesPage);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.textContent).toContain('Fix login');
    });
    expect(root.textContent).toContain('Active');
    const row = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Fix login'),
    );
    row?.click();
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="reference-issue"]')?.click();
    expect(TestBed.inject(IssuesState).reference()).toEqual({
      projectId,
      key: IssueKey.make('1'),
      title: 'Fix login',
    });
    [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Back to Issues'))
      ?.click();
    fixture.detectChanges();
    const filterTrigger = root.querySelector<HTMLButtonElement>(
      '[data-testid="issue-filter-trigger"]',
    );
    expect(filterTrigger).not.toBeNull();
    filterTrigger?.click();
    fixture.detectChanges();
    const state = document.querySelector<HTMLButtonElement>('#issue-state-filter');
    expect(state).not.toBeNull();
    for (const [label, value] of [
      ['Closed', 'closed'],
      ['Open', 'open'],
    ] as const) {
      state?.click();
      await vi.waitFor(() => {
        fixture.detectChanges();
        const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
          (item) => item.textContent?.trim() === label,
        );
        expect(option).toBeDefined();
        option?.click();
      });
      await vi.waitFor(() => expect(requestedState).toBe(value));
      fixture.detectChanges();
    }
    const search = document.querySelector<HTMLInputElement>('[data-testid="issue-search"]');
    expect(search).not.toBeNull();
    if (search === null) return;
    search.value = 'missing';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const list = root.querySelector('[data-testid="issue-list-pane"]');
    expect(list?.textContent).not.toContain('Fix login');
    expect(root.querySelector('[data-testid="issue-breadcrumb-key"]')?.textContent).toContain('#1');
    await vi.waitFor(() => expect(searched).toBe('missing'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(list?.textContent).toContain('Fix login');
    });
  });
});

it('polls only while the Issues page window has focus', async () => {
  const projectId = ProjectId.make('p');
  let polls = 0;
  const issue = {
    key: IssueKey.make('1'),
    title: 'Previously open',
    type: 'Issue',
    state: 'open',
    isClosed: false,
    assignedToMe: true,
    labels: [],
    assignees: [],
    author: '',
    updatedAt: '',
    commentCount: 0,
    url: '',
  };
  const handlers = IssueTrackersRpcs.toLayer({
    'IssueTrackers.changes': () => Stream.make({ projectId, status: 'available' as const }),
    'IssueTrackers.listIssues': ({ background }) => {
      if (background) polls++;
      return Effect.succeed(background ? [] : [issue]);
    },
    'IssueTrackers.lookupByKey': () => Effect.die('unused'),
    'IssueTrackers.getIssue': () => Effect.die('unused'),
    'IssueTrackers.getAccount': () => Effect.die('unused'),
    'IssueTrackers.connectAzure': () => Effect.die('unused'),
    'IssueTrackers.verifyAzure': () => Effect.die('unused'),
    'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
    'IssueTrackers.discoverScopes': () => Effect.die('unused'),
    'IssueTrackers.suggestBinding': () => Effect.die('unused'),
    'IssueTrackers.discoverProjects': () => Effect.die('unused'),
    'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
    'IssueTrackers.setBinding': () => Effect.die('unused'),
    'IssueTrackers.clearBinding': () => Effect.die('unused'),
  });
  await TestBed.configureTestingModule({
    imports: [IssuesPage],
    providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
  }).compileComponents();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const fixture = TestBed.createComponent(IssuesPage);
  fixture.componentRef.setInput('projectId', projectId);
  fixture.detectChanges();
  await fixture.whenStable();
  try {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Previously open');
    await vi.advanceTimersByTimeAsync(60_000);
    fixture.detectChanges();
    expect(polls).toBe(1);
    expect(fixture.nativeElement.textContent).not.toContain('Previously open');
    focus.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(polls).toBe(1);
  } finally {
    fixture.destroy();
    focus.mockRestore();
    vi.useRealTimers();
  }
});

it.each(['available', 'scope-missing'] as const)(
  'keeps cached Issues readable with tracker status %s',
  async (status) => {
    const projectId = ProjectId.make('p');
    const issue = {
      key: IssueKey.make('1'),
      title: 'Cached issue',
      type: 'Bug',
      state: 'Active',
      isClosed: false,
      assignedToMe: false,
      labels: [],
      assignees: [],
      author: 'Alice',
      updatedAt: '',
      commentCount: 0,
      url: '',
    };
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.changes': () => Stream.make({ projectId, status }),
      'IssueTrackers.listIssues': ({ cacheOnly }) =>
        cacheOnly
          ? Effect.succeed([issue])
          : Effect.fail(new IssueTrackerError({ reason: 'NetworkUnavailable', detail: 'Offline' })),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': ({ cacheOnly }) =>
        cacheOnly
          ? Effect.succeed({ ...issue, body: 'Cached description', comments: [], linked: [] })
          : Effect.fail(new IssueTrackerError({ reason: 'NetworkUnavailable', detail: 'Offline' })),
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': () => Effect.die('unused'),
      'IssueTrackers.suggestBinding': () => Effect.die('unused'),
      'IssueTrackers.discoverProjects': () => Effect.die('unused'),
      'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
      'IssueTrackers.setBinding': () => Effect.die('unused'),
      'IssueTrackers.clearBinding': () => Effect.die('unused'),
    });
    await TestBed.configureTestingModule({
      imports: [IssuesPage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    }).compileComponents();
    const fixture = TestBed.createComponent(IssuesPage);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.textContent).toContain('Cached issue');
      expect(root.textContent).toContain(status === 'available' ? 'Offline' : 'Choose scope');
    });
    const button = [...root.querySelectorAll('button')].find((element) =>
      element.textContent?.includes('Cached issue'),
    );
    button?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.textContent).toContain('Cached description');
    });
  },
);

it('loads the next page on request', async () => {
  const projectId = ProjectId.make('p');
  const makeIssue = (key: number) => ({
    key: IssueKey.make(String(key)),
    title: `Issue ${key}`,
    type: 'Issue',
    state: 'open',
    isClosed: false,
    assignedToMe: false,
    labels: [],
    assignees: [],
    author: '',
    updatedAt: '',
    commentCount: 0,
    url: '',
  });
  const handlers = IssueTrackersRpcs.toLayer({
    'IssueTrackers.changes': () => Stream.make({ projectId, status: 'available' as const }),
    'IssueTrackers.listIssues': ({ page }) =>
      Effect.succeed(
        page === 2
          ? [makeIssue(101)]
          : Array.from({ length: 100 }, (_, index) => makeIssue(index + 1)),
      ),
    'IssueTrackers.lookupByKey': () => Effect.die('unused'),
    'IssueTrackers.getIssue': () => Effect.die('unused'),
    'IssueTrackers.getAccount': () => Effect.die('unused'),
    'IssueTrackers.connectAzure': () => Effect.die('unused'),
    'IssueTrackers.verifyAzure': () => Effect.die('unused'),
    'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
    'IssueTrackers.discoverScopes': () => Effect.die('unused'),
    'IssueTrackers.suggestBinding': () => Effect.die('unused'),
    'IssueTrackers.discoverProjects': () => Effect.die('unused'),
    'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
    'IssueTrackers.setBinding': () => Effect.die('unused'),
    'IssueTrackers.clearBinding': () => Effect.die('unused'),
  });
  await TestBed.configureTestingModule({
    imports: [IssuesPage],
    providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
  }).compileComponents();
  const fixture = TestBed.createComponent(IssuesPage);
  fixture.componentRef.setInput('projectId', projectId);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.textContent).toContain('Load more');
  });
  [...root.querySelectorAll('button')]
    .find((button) => button.textContent?.includes('Load more'))
    ?.click();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.textContent).toContain('Issue 101');
  });
});

it('shows cached Issues when tracker discovery starts offline', async () => {
  const projectId = ProjectId.make('p');
  const handlers = IssueTrackersRpcs.toLayer({
    'IssueTrackers.changes': () =>
      Stream.make({ projectId, status: 'offline' as const, cachedAt: Date.now() - 12 * 60_000 }),
    'IssueTrackers.listIssues': () =>
      Effect.succeed([
        {
          key: IssueKey.make('1'),
          title: 'Cached issue',
          type: 'Issue',
          state: 'open',
          isClosed: false,
          assignedToMe: false,
          labels: [],
          assignees: [],
          author: '',
          updatedAt: '',
          commentCount: 0,
          url: '',
        },
      ]),
    'IssueTrackers.lookupByKey': () => Effect.die('unused'),
    'IssueTrackers.getIssue': () => Effect.die('unused'),
    'IssueTrackers.getAccount': () => Effect.die('unused'),
    'IssueTrackers.connectAzure': () => Effect.die('unused'),
    'IssueTrackers.verifyAzure': () => Effect.die('unused'),
    'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
    'IssueTrackers.discoverScopes': () => Effect.die('unused'),
    'IssueTrackers.suggestBinding': () => Effect.die('unused'),
    'IssueTrackers.discoverProjects': () => Effect.die('unused'),
    'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
    'IssueTrackers.setBinding': () => Effect.die('unused'),
    'IssueTrackers.clearBinding': () => Effect.die('unused'),
  });
  await TestBed.configureTestingModule({
    imports: [IssuesPage],
    providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
  }).compileComponents();
  const fixture = TestBed.createComponent(IssuesPage);
  fixture.componentRef.setInput('projectId', projectId);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.textContent).toContain('Offline');
    expect(root.textContent).toContain('cached 12m');
    expect(root.textContent).toContain('Cached issue');
  });
});

it('returns from offline to live Issues after Retry', async () => {
  const projectId = ProjectId.make('p');
  let attempts = 0;
  const handlers = IssueTrackersRpcs.toLayer({
    'IssueTrackers.changes': () =>
      Stream.make({
        projectId,
        status: ++attempts === 1 ? ('offline' as const) : ('available' as const),
      }),
    'IssueTrackers.listIssues': ({ cacheOnly }) =>
      Effect.succeed([
        {
          key: IssueKey.make('1'),
          title: cacheOnly ? 'Cached issue' : 'Fresh issue',
          type: 'Issue',
          state: 'open',
          isClosed: false,
          assignedToMe: false,
          labels: [],
          assignees: [],
          author: '',
          updatedAt: '',
          commentCount: 0,
          url: '',
        },
      ]),
    'IssueTrackers.lookupByKey': () => Effect.die('unused'),
    'IssueTrackers.getIssue': () => Effect.die('unused'),
    'IssueTrackers.getAccount': () => Effect.die('unused'),
    'IssueTrackers.connectAzure': () => Effect.die('unused'),
    'IssueTrackers.verifyAzure': () => Effect.die('unused'),
    'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
    'IssueTrackers.discoverScopes': () => Effect.die('unused'),
    'IssueTrackers.suggestBinding': () => Effect.die('unused'),
    'IssueTrackers.discoverProjects': () => Effect.die('unused'),
    'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
    'IssueTrackers.setBinding': () => Effect.die('unused'),
    'IssueTrackers.clearBinding': () => Effect.die('unused'),
  });
  await TestBed.configureTestingModule({
    imports: [IssuesPage],
    providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
  }).compileComponents();
  const fixture = TestBed.createComponent(IssuesPage);
  fixture.componentRef.setInput('projectId', projectId);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.textContent).toContain('Offline');
  });
  [...root.querySelectorAll('button')]
    .find((button) => button.textContent?.includes('Retry'))
    ?.click();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.textContent).toContain('Fresh issue');
    expect(root.textContent).not.toContain('Offline');
  });
});

it('ignores a list response from a previously selected Project', async () => {
  const first = ProjectId.make('first');
  const second = ProjectId.make('second');
  let release:
    | ((
        value: ReadonlyArray<{
          key: ReturnType<typeof IssueKey.make>;
          title: string;
          type: string;
          state: string;
          isClosed: boolean;
          assignedToMe: boolean;
          labels: string[];
          assignees: string[];
          author: string;
          updatedAt: string;
          commentCount: number;
          url: string;
        }>,
      ) => void)
    | undefined;
  const delayed = new Promise<
    ReadonlyArray<{
      key: ReturnType<typeof IssueKey.make>;
      title: string;
      type: string;
      state: string;
      isClosed: boolean;
      assignedToMe: boolean;
      labels: string[];
      assignees: string[];
      author: string;
      updatedAt: string;
      commentCount: number;
      url: string;
    }>
  >((resolve) => {
    release = resolve;
  });
  let requested = false;
  const makeIssue = (title: string) => ({
    key: IssueKey.make('1'),
    title,
    type: 'Issue',
    state: 'open',
    isClosed: false,
    assignedToMe: false,
    labels: [],
    assignees: [],
    author: '',
    updatedAt: '',
    commentCount: 0,
    url: '',
  });
  const handlers = IssueTrackersRpcs.toLayer({
    'IssueTrackers.changes': ({ projectId }) =>
      Stream.make({ projectId, status: 'available' as const }),
    'IssueTrackers.listIssues': ({ projectId, cacheOnly }) =>
      cacheOnly
        ? Effect.succeed([])
        : projectId === first
          ? Effect.promise(() => {
              requested = true;
              return delayed;
            })
          : Effect.succeed([makeIssue('Second Project')]),
    'IssueTrackers.lookupByKey': () => Effect.die('unused'),
    'IssueTrackers.getIssue': () => Effect.die('unused'),
    'IssueTrackers.getAccount': () => Effect.die('unused'),
    'IssueTrackers.connectAzure': () => Effect.die('unused'),
    'IssueTrackers.verifyAzure': () => Effect.die('unused'),
    'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
    'IssueTrackers.discoverScopes': () => Effect.die('unused'),
    'IssueTrackers.suggestBinding': () => Effect.die('unused'),
    'IssueTrackers.discoverProjects': () => Effect.die('unused'),
    'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
    'IssueTrackers.setBinding': () => Effect.die('unused'),
    'IssueTrackers.clearBinding': () => Effect.die('unused'),
  });
  await TestBed.configureTestingModule({
    imports: [IssuesPage],
    providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
  }).compileComponents();
  const fixture = TestBed.createComponent(IssuesPage);
  fixture.componentRef.setInput('projectId', first);
  fixture.detectChanges();
  await vi.waitFor(() => expect(requested).toBe(true));
  fixture.componentRef.setInput('projectId', second);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.textContent).toContain('Second Project');
  });
  release?.([makeIssue('First Project')]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.textContent).not.toContain('First Project');
    expect(root.textContent).toContain('Second Project');
  });
});
