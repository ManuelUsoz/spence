import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { DeviceId } from '../../../shared/devices/devices.rpc';
import { ProjectId } from '../../../shared/projects/projects.rpc';
import { SessionId, type MessageSender } from '../../../shared/sessions/sessions.rpc';
import { MessageTrace } from './message-trace';

@Component({
  imports: [MessageTrace],
  template: ` <app-message-trace [sender]="sender()" (openSession)="opened.push($event)" /> `,
})
class Host {
  readonly sender = signal<MessageSender>({
    sessionId: SessionId.make('sess-b'),
    projectId: ProjectId.make('proj-1'),
    projectName: 'Spence',
    title: 'Worker B',
    by: 'agent',
    hops: 2,
    exchangeId: 'ex-1234567890abcdef',
    chain: [
      {
        deviceId: DeviceId.make('local'),
        sessionId: SessionId.make('sess-a'),
        sessionTitle: 'Coordinator A',
        projectId: ProjectId.make('proj-1'),
        projectName: 'Spence',
        by: 'agent',
      },
      {
        deviceId: DeviceId.make('local'),
        sessionId: SessionId.make('sess-b'),
        sessionTitle: 'Worker B',
        projectId: ProjectId.make('proj-1'),
        projectName: 'Spence',
        by: 'agent',
      },
    ],
  });
  readonly opened: Array<{
    readonly sessionId: SessionId;
    readonly title: string;
    readonly projectId: ProjectId;
  }> = [];
}

describe('MessageTrace', () => {
  it('stays collapsed by default and expands to show numbered hops and clickable local links', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="message-trace-details"]')).toBeNull();

    const toggle = fixture.nativeElement.querySelector(
      '[data-testid="message-trace-toggle"]',
    ) as HTMLButtonElement;
    expect(toggle.textContent?.trim()).toContain('2 hops');

    toggle.click();
    fixture.detectChanges();

    const hops = fixture.nativeElement.querySelectorAll('[data-testid="message-trace-hop"]');
    expect(hops).toHaveLength(2);
    expect(hops[0]?.textContent).toContain('Coordinator A');
    expect(hops[1]?.textContent).toContain('Worker B');

    const openButtons = fixture.nativeElement.querySelectorAll(
      '[data-testid="message-trace-hop-open"]',
    ) as NodeListOf<HTMLButtonElement>;
    expect(openButtons).toHaveLength(2);
    openButtons[0]?.click();
    expect(fixture.componentInstance.opened).toEqual([
      {
        sessionId: SessionId.make('sess-a'),
        title: 'Coordinator A',
        projectId: ProjectId.make('proj-1'),
      },
    ]);
  });

  it('renders cross-device hops without local open buttons and falls back gracefully when chain is absent', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.sender.set({
      sessionId: SessionId.make('remote-sess'),
      title: 'Backend API',
      projectName: 'api',
      by: 'agent',
      hops: 1,
      device: { id: DeviceId.make('dev-2'), name: 'Work Laptop' },
      permissionMode: 'ask',
    });
    fixture.detectChanges();

    const toggle = fixture.nativeElement.querySelector(
      '[data-testid="message-trace-toggle"]',
    ) as HTMLButtonElement;
    toggle.click();
    fixture.detectChanges();

    const hops = fixture.nativeElement.querySelectorAll('[data-testid="message-trace-hop"]');
    expect(hops).toHaveLength(1);
    expect(hops[0]?.textContent).toContain('Backend API');
    expect(hops[0]?.textContent).toContain('Work Laptop');
    expect(
      fixture.nativeElement.querySelectorAll('[data-testid="message-trace-hop-open"]'),
    ).toHaveLength(0);
  });
});
