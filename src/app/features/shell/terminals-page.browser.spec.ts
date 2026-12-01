import { TestBed } from '@angular/core/testing';
import { render, screen, fireEvent, waitFor } from '@testing-library/angular';
import { toast } from '@ui/toast';
import { Effect, Stream } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectId } from '../../../shared/projects/projects.rpc';
import {
  TerminalId,
  TerminalsError,
  TerminalsRpcs,
  type TerminalInfo,
} from '../../../shared/terminals/terminals.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { TerminalsState } from '../../core/terminals-state';
import { TerminalsPage } from './terminals-page';

const projectId = ProjectId.make('p1');
const info = (id: string, title: string): TerminalInfo => ({
  id: TerminalId.make(id),
  projectId,
  title,
  cwd: 'C:/p1',
  running: true,
  exitCode: null,
});

const setup = (options: {
  initial?: TerminalInfo[];
  failCreate?: boolean;
  scrollback?: string;
  kills?: string[];
}) => {
  const terminals = [...(options.initial ?? [])];
  const layer = makeDesktopTestLayer(
    TerminalsRpcs.toLayer({
      'Terminals.list': () => Effect.succeed([...terminals]),
      'Terminals.create': () => {
        if (options.failCreate) {
          return Effect.fail(new TerminalsError({ reason: 'SpawnFailed', detail: 'nope' }));
        }
        const created = info(`t${terminals.length + 1}`, `Terminal ${terminals.length + 1}`);
        terminals.push(created);
        return Effect.succeed(created);
      },
      'Terminals.write': () => Effect.void,
      'Terminals.resize': () => Effect.void,
      'Terminals.kill': ({ id }) =>
        Effect.sync(() => {
          options.kills?.push(id);
          terminals.splice(
            terminals.findIndex((t) => t.id === id),
            1,
          );
        }),
      'Terminals.output': () =>
        Stream.concat(Stream.make(options.scrollback ?? 'hello-scrollback'), Stream.never),
    }),
  );
  return render(TerminalsPage, {
    inputs: { projectId, projectName: 'P1' },
    providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
  });
};

afterEach(() => vi.restoreAllMocks());

describe('TerminalsPage', () => {
  it('lists the Terminals of the Project', async () => {
    await setup({ initial: [info('a', 'Alpha'), info('b', 'Beta')] });
    const items = await screen.findAllByTestId('terminal-item');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Alpha'),
      expect.stringContaining('Beta'),
    ]);
  });

  it('creates a Terminal', async () => {
    await setup({});
    fireEvent.click(await screen.findByTestId('terminal-create'));
    await waitFor(() => expect(screen.getAllByTestId('terminal-item')).toHaveLength(1));
  });

  it('replays the scrollback when mounted again', async () => {
    const first = await setup({ initial: [info('a', 'Alpha')] });
    await waitFor(() =>
      expect(screen.getByTestId('terminal-view').textContent).toContain('hello-scrollback'),
    );
    first.fixture.destroy();
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
    await setup({ initial: [info('a', 'Alpha')], scrollback: 'again-scrollback' });
    await waitFor(() =>
      expect(screen.getByTestId('terminal-view').textContent).toContain('again-scrollback'),
    );
  });

  it('asks in a modal before closing a running Terminal', async () => {
    const kills: string[] = [];
    await setup({ initial: [info('a', 'Alpha')], kills });
    fireEvent.click(await screen.findByTestId('terminal-close'));
    expect(kills).toEqual([]);
    fireEvent.click(await screen.findByTestId('terminal-close-confirm'));
    await waitFor(() => expect(kills).toEqual(['a']));
    await waitFor(() => expect(screen.queryAllByTestId('terminal-item')).toHaveLength(0));
  });

  it('sends selection to Composer', async () => {
    const { fixture } = await setup({
      initial: [info('a', 'Alpha')],
      scrollback: 'composer-quote-xyz',
    });
    await waitFor(() =>
      expect(screen.getByTestId('terminal-view').textContent).toContain('composer-quote-xyz'),
    );
    const page = fixture.componentInstance as unknown as {
      activeTerm: () => { selectAll: () => void } | null;
    };
    page.activeTerm()?.selectAll();
    fireEvent.click(await screen.findByTestId('terminal-send-to-session'));
    const quote = TestBed.inject(TerminalsState).pendingQuote();
    expect(quote?.text).toContain('composer-quote-xyz');
    expect(quote?.messageId).toBeUndefined();
  });

  it('toasts when creating fails', async () => {
    const error = vi.spyOn(toast, 'error');
    await setup({ failCreate: true });
    fireEvent.click(await screen.findByTestId('terminal-create'));
    await waitFor(() => expect(error).toHaveBeenCalled());
  });
});
