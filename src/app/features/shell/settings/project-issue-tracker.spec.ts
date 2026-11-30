import { TestBed } from '@angular/core/testing';
import { Deferred, Effect, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { IssueTrackersRpcs } from '../../../../shared/issue-trackers/issue-trackers.rpc';
import { ProjectId } from '../../../../shared/projects/projects.rpc';
import { makeDesktopTestLayer } from '../../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../../core/effect-runtime';
import { ProjectIssueTracker } from './project-issue-tracker';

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

describe('Project issue tracker', () => {
  it('discards scopes returned for a path the user has changed', async () => {
    const deferred = Effect.runSync(
      Deferred.make<ReadonlyArray<{ readonly opaque: string; readonly label: string }>>(),
    );
    const discoverScopes = vi.fn(({ path }: { path: string }) =>
      path === 'old/repo' ? Deferred.await(deferred) : Effect.succeed([]),
    );
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.listIssues': () => Effect.die('unused'),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.changes': () => Stream.empty,
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': discoverScopes,
      'IssueTrackers.suggestBinding': () => Effect.succeed(null),
      'IssueTrackers.discoverProjects': () => Effect.succeed([]),
      'IssueTrackers.getBindingImpact': () => Effect.succeed({ drafts: 0, attachments: 0 }),
      'IssueTrackers.setBinding': () => Effect.void,
      'IssueTrackers.clearBinding': () => Effect.void,
    });
    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });
    const fixture = TestBed.createComponent(ProjectIssueTracker);
    fixture.componentRef.setInput('project', {
      id: ProjectId.make('p'),
      name: 'Demo',
      path: '/demo',
      addedAt: 0,
      lastUsedAt: 0,
      settings: {},
      folderMissing: false,
    });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('Missing path');
    input.value = 'old/repo';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(discoverScopes.mock.calls.some(([request]) => request.path === 'old/repo')).toBe(true),
    );
    input.value = 'new/repo';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    Effect.runSync(Deferred.succeed(deferred, [{ opaque: 'label:old', label: 'Old scope' }]));
    await fixture.whenStable();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        root.querySelector<HTMLButtonElement>('[data-testid="tracker-scope"] button')?.disabled,
      ).toBe(false);
    });
    root.querySelector<HTMLButtonElement>('[data-testid="tracker-scope"] button')?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        Array.from(document.querySelectorAll('[data-testid="tracker-scope-option"]')).map(
          (option) => option.textContent?.trim(),
        ),
      ).toEqual(['Entire project']);
    });
    expect(root.querySelector<HTMLButtonElement>('[data-testid="bind-tracker"]')?.disabled).toBe(
      true,
    );
  });
  it('does not bind before a scope is selected', async () => {
    const save = vi.fn(() => Effect.void);
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.listIssues': () => Effect.die('unused'),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.changes': () => Stream.empty,
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': () =>
        Effect.succeed([{ opaque: 'all', label: 'Entire project' }]),
      'IssueTrackers.suggestBinding': () => Effect.succeed(null),
      'IssueTrackers.discoverProjects': () => Effect.succeed([]),
      'IssueTrackers.getBindingImpact': () => Effect.succeed({ drafts: 0, attachments: 0 }),
      'IssueTrackers.setBinding': save,
      'IssueTrackers.clearBinding': () => Effect.void,
    });
    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });
    const fixture = TestBed.createComponent(ProjectIssueTracker);
    fixture.componentRef.setInput('project', {
      id: ProjectId.make('p'),
      name: 'Demo',
      path: '/demo',
      addedAt: 0,
      lastUsedAt: 0,
      settings: {},
      folderMissing: false,
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="bind-tracker"]').disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('asks before unbinding and names affected drafts', async () => {
    const clear = vi.fn(() => Effect.void);
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.listIssues': () => Effect.die('unused'),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.changes': () => Stream.empty,
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': () => Effect.succeed([]),
      'IssueTrackers.suggestBinding': () => Effect.succeed(null),
      'IssueTrackers.discoverProjects': () => Effect.succeed([]),
      'IssueTrackers.getBindingImpact': () => Effect.succeed({ drafts: 2, attachments: 3 }),
      'IssueTrackers.setBinding': () => Effect.void,
      'IssueTrackers.clearBinding': clear,
    });
    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });
    const fixture = TestBed.createComponent(ProjectIssueTracker);
    fixture.componentRef.setInput('project', {
      id: ProjectId.make('p'),
      name: 'Demo',
      path: '/demo',
      addedAt: 0,
      lastUsedAt: 0,
      settings: {
        issueTracker: {
          kind: 'github-issues',
          canonicalPath: 'owner/repo',
          scope: { opaque: 'all', label: 'Entire project' },
        },
      },
      folderMissing: false,
    });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const button = Array.from(root.querySelectorAll('button')).find(
      (element) => element.textContent?.trim() === 'Unbind',
    );
    if (!(button instanceof HTMLButtonElement)) throw new Error('Missing unbind');
    button.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(document.body.textContent).toContain('2 drafts, 3 attachments');
    });
    expect(document.body.textContent).toContain('Demo');
    expect(document.body.textContent).toContain('owner/repo');
    expect(clear).not.toHaveBeenCalled();
    const confirm = Array.from(document.body.querySelectorAll('button')).find(
      (element) => element.textContent?.trim() === 'Unbind' && element !== button,
    );
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('Missing confirmation');
    confirm.click();
    await vi.waitFor(() => expect(clear).toHaveBeenCalledOnce());
  });

  it('asks before rebinding and names both bindings and affected drafts', async () => {
    const save = vi.fn(() => Effect.void);
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.listIssues': () => Effect.die('unused'),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.changes': () => Stream.empty,
      'IssueTrackers.getAccount': () => Effect.die('unused'),
      'IssueTrackers.connectAzure': () => Effect.die('unused'),
      'IssueTrackers.verifyAzure': () => Effect.die('unused'),
      'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
      'IssueTrackers.discoverScopes': () =>
        Effect.succeed([{ opaque: 'all', label: 'Entire project' }]),
      'IssueTrackers.suggestBinding': () => Effect.succeed(null),
      'IssueTrackers.discoverProjects': () => Effect.succeed([]),
      'IssueTrackers.getBindingImpact': () => Effect.succeed({ drafts: 1, attachments: 2 }),
      'IssueTrackers.setBinding': save,
      'IssueTrackers.clearBinding': () => Effect.void,
    });
    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });
    const fixture = TestBed.createComponent(ProjectIssueTracker);
    fixture.componentRef.setInput('project', {
      id: ProjectId.make('p'),
      name: 'Demo',
      path: '/demo',
      addedAt: 0,
      lastUsedAt: 0,
      settings: {
        issueTracker: {
          kind: 'github-issues',
          canonicalPath: 'old/repo',
          scope: { opaque: 'all', label: 'Entire project' },
        },
      },
      folderMissing: false,
    });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('input')).toBeNull();
    const edit = Array.from(root.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Edit tracker',
    );
    expect(edit).toBeDefined();
    edit?.click();
    fixture.detectChanges();
    const input = root.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('Missing path');
    input.value = 'new/repo';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        root.querySelector<HTMLButtonElement>('[data-testid="tracker-scope"] button')?.disabled,
      ).toBe(false);
    });
    const trigger = root.querySelector<HTMLButtonElement>('[data-testid="tracker-scope"] button');
    trigger?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      const option = document.querySelector<HTMLElement>('[data-testid="tracker-scope-option"]');
      if (option === null) throw new Error('Missing scope option');
      option.click();
    });
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="bind-tracker"]')?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(document.body.textContent).toContain('1 drafts, 2 attachments');
    });
    expect(document.body.textContent).toContain('old/repo');
    expect(document.body.textContent).toContain('new/repo');
    expect(save).not.toHaveBeenCalled();
  });
});
