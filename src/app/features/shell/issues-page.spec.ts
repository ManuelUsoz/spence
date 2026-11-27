import { TestBed } from '@angular/core/testing';
import { Effect, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { IssueKey } from '../../../shared/issue-trackers/issue-key';
import { IssueTrackersRpcs } from '../../../shared/issue-trackers/issue-trackers.rpc';
import { ProjectId } from '../../../shared/projects/projects.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { IssuesPage } from './issues-page';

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
      expect(root.textContent).toContain('Configure tracker');
    });
  });
  it.each([
    ['unbound', 'Configure tracker'],
    ['disconnected', 'Open Settings'],
    ['needs-reconnect', 'Open Settings'],
    ['scope-missing', 'Choose scope'],
    ['tracker-unavailable', 'unavailable'],
  ] as const)('shows guidance for %s', async (status, text) => {
    const projectId = ProjectId.make('p');
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.changes': () => Stream.make({ projectId, status }),
      'IssueTrackers.listIssues': () => Effect.die('unused'),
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
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.changes': () => Stream.make({ projectId, status: 'available' as const }),
      'IssueTrackers.listIssues': () =>
        Effect.succeed([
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
        ]),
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
    const search = root.querySelector<HTMLInputElement>('[data-testid="issue-search"]');
    expect(search).not.toBeNull();
    if (search === null) return;
    search.value = 'missing';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Fix login');
  });
});
