import { TestBed } from '@angular/core/testing';
import { render, screen, fireEvent, waitFor } from '@testing-library/angular';
import { Effect, Stream } from 'effect';
import { describe, expect, it } from 'vitest';
import { ProjectId } from '../../../shared/projects/projects.rpc';
import { TerminalId, TerminalsRpcs } from '../../../shared/terminals/terminals.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { TerminalsState } from '../../core/terminals-state';
import { TerminalsPage } from './terminals-page';

const projectId = ProjectId.make('p1');

describe('Terminal output sent to a new Session', () => {
  it('queues the selection as a quote without messageId', async () => {
    const layer = makeDesktopTestLayer(
      TerminalsRpcs.toLayer({
        'Terminals.list': () =>
          Effect.succeed([
            {
              id: TerminalId.make('a'),
              projectId,
              title: 'Alpha',
              cwd: 'C:/p1',
              running: true,
              exitCode: null,
            },
          ]),
        'Terminals.create': () => Effect.die('unused'),
        'Terminals.write': () => Effect.void,
        'Terminals.resize': () => Effect.void,
        'Terminals.kill': () => Effect.void,
        'Terminals.output': () => Stream.concat(Stream.make('build-failed-xyz'), Stream.never),
      }),
    );
    const { fixture } = await render(TerminalsPage, {
      inputs: { projectId, projectName: 'P1' },
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });
    await waitFor(() =>
      expect(screen.getByTestId('terminal-view').textContent).toContain('build-failed-xyz'),
    );
    const page = fixture.componentInstance as unknown as {
      activeTerm: () => { selectAll: () => void } | null;
    };
    page.activeTerm()?.selectAll();
    fireEvent.click(await screen.findByTestId('terminal-send-to-session'));
    const quote = TestBed.inject(TerminalsState).pendingQuote();
    expect(quote?.text).toContain('build-failed-xyz');
    expect(quote?.messageId).toBeUndefined();
  });
});
