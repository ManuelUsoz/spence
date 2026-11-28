import { TestBed } from '@angular/core/testing';
import { Effect, Stream } from 'effect';
import { describe, expect, it } from 'vitest';
import { IssueTrackersRpcs } from '../../../../shared/issue-trackers/issue-trackers.rpc';
import { makeDesktopTestLayer } from '../../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../../core/effect-runtime';
import { SettingsIssueTrackers } from './settings-issue-trackers';

describe('SettingsIssueTrackers', () => {
  it('shows GitHub delegation and supports session-only Azure account entry', async () => {
    let token = '';
    const handlers = IssueTrackersRpcs.toLayer({
      'IssueTrackers.listIssues': () => Effect.die('unused'),
      'IssueTrackers.lookupByKey': () => Effect.die('unused'),
      'IssueTrackers.getIssue': () => Effect.die('unused'),
      'IssueTrackers.changes': () => Stream.empty,
      'IssueTrackers.getAccount': () =>
        Effect.succeed({ status: 'disconnected' as const, secretStorageAvailable: false }),
      'IssueTrackers.connectAzure': (input) =>
        Effect.sync(() => {
          token = `${input.persistMode}:${input.token}`;
        }),
      'IssueTrackers.verifyAzure': () => Effect.void,
      'IssueTrackers.disconnectAzure': () => Effect.void,
      'IssueTrackers.discoverScopes': () => Effect.succeed([]),
      'IssueTrackers.suggestBinding': () => Effect.succeed(null),
      'IssueTrackers.discoverProjects': () => Effect.succeed([]),
      'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
      'IssueTrackers.setBinding': () => Effect.die('unused'),
      'IssueTrackers.clearBinding': () => Effect.die('unused'),
    });
    await TestBed.configureTestingModule({
      imports: [SettingsIssueTrackers],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    }).compileComponents();
    const fixture = TestBed.createComponent(SettingsIssueTrackers);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).toContain('Uses your GitHub account from Git hosts');
    expect(root.textContent).toContain('session-only');
    const input = root.querySelector('input');
    expect(input).not.toBeNull();
    if (input === null) return;
    input.value = 'pat';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="azure-connect"]')?.click();
    await fixture.whenStable();
    expect(token).toBe('session-only:pat');
  });
});
