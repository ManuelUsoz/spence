import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ProjectId } from '../../../shared/projects/projects.rpc';
import { SessionId, type Notice } from '../../../shared/sessions/sessions.rpc';
import type { ThreadAside } from './thread';
import { ThreadAsideComponent } from './thread-aside';

const makeSentAside = (description: string, queued = false): ThreadAside => ({
  key: 'aside-1',
  afterMessage: null,
  item: {
    _tag: 'Notice',
    severity: 'info',
    title: 'Sent to Worker in Spence',
    description,
    sent: {
      id: 'ex-1',
      sessionId: SessionId.make('worker-1'),
      projectId: ProjectId.make('proj-1'),
      projectName: 'Spence',
      title: 'Outage analysis worker',
      queued,
    },
  },
});

@Component({
  imports: [ThreadAsideComponent],
  template: ` <app-thread-aside [item]="aside()" (openRecipient)="opened.push($event)" /> `,
})
class Host {
  readonly aside = signal<ThreadAside>(makeSentAside('Check `conf/logback.xml` and report back.'));
  readonly opened: Array<NonNullable<Notice['sent']>> = [];
}

describe('ThreadAsideComponent (sent messages)', () => {
  it('renders short sent messages expanded with formatted Markdown and clickable recipient', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const body = root.querySelector('[data-testid="message-sent-body"]');
    expect(body).not.toBeNull();
    expect(root.querySelector('[data-testid="message-sent-preview"]')).toBeNull();
    expect(body?.querySelector('code')?.textContent).toBe('conf/logback.xml');

    const recipient = root.querySelector(
      '[data-testid="message-sent-recipient"]',
    ) as HTMLButtonElement;
    recipient.click();
    expect(fixture.componentInstance.opened).toHaveLength(1);
    expect(fixture.componentInstance.opened[0]?.sessionId).toBe(SessionId.make('worker-1'));
  });

  it('starts long sent messages collapsed with a preview and expands on click', () => {
    const longPrompt = [
      'The user confirmed the incident is 14 Dec on `node02`.',
      '',
      '1. Inspect `conf/logback.xml` and `application.conf`.',
      '2. Zoom in on the 2 hours before the outage.',
      '3. Re-rank the hypotheses with `file:line` references.',
      '4. Summarize remaining gaps.',
    ].join('\n');

    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.aside.set(makeSentAside(longPrompt, true));
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="message-sent-body"]')).toBeNull();
    const preview = root.querySelector('[data-testid="message-sent-preview"]') as HTMLButtonElement;
    expect(preview).not.toBeNull();
    expect(preview.textContent).toContain('The user confirmed the incident');
    expect(root.textContent).toContain('Queued');

    const toggle = root.querySelector('[data-testid="message-sent-toggle"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    preview.click();
    fixture.detectChanges();

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const body = root.querySelector('[data-testid="message-sent-body"]');
    expect(body).not.toBeNull();
    expect(body?.querySelectorAll('ol li')).toHaveLength(4);
    expect(body?.querySelector('code')?.textContent).toBe('node02');
  });
});
