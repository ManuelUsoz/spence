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
    inputs: { projectId },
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
    await setup({ initial: [info('a', 'Alpha')] });
    fireEvent.click(await screen.findByTestId('terminal-create'));
    await waitFor(() => expect(screen.getAllByTestId('terminal-item')).toHaveLength(2));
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
    expect(screen.queryByTestId('terminal-selection-toolbar')).toBeNull();
    expect(screen.queryByTestId('terminal-send-to-session')).toBeNull();
    page.activeTerm()?.selectAll();
    expect(await screen.findByTestId('terminal-selection-toolbar')).toBeTruthy();
    fireEvent.click(await screen.findByTestId('terminal-send-to-session'));
    const quote = TestBed.inject(TerminalsState).pendingQuote();
    expect(quote?.text).toContain('composer-quote-xyz');
    expect(quote?.messageId).toBeUndefined();
  });

  it('shows the selected name and folder in the view header, with no Split right', async () => {
    await setup({ initial: [info('a', 'Alpha')] });
    expect((await screen.findByTestId('terminal-header-name')).textContent).toContain('Alpha');
    expect(screen.getByTestId('terminal-header-cwd').textContent).toContain('C:/p1');
    expect(screen.queryByText(/split right/i)).toBeNull();
    expect(screen.queryByLabelText(/split right/i)).toBeNull();
    expect(screen.getByLabelText('Clear')).toBeTruthy();
    expect(screen.getByLabelText('Restart')).toBeTruthy();
  });

  it('restarts a Terminal into a new selected one', async () => {
    const kills: string[] = [];
    await setup({ initial: [info('a', 'Alpha')], kills });
    fireEvent.click(await screen.findByTestId('terminal-restart'));
    await waitFor(() => expect(kills).toEqual(['a']));
    await waitFor(() =>
      expect(screen.getByTestId('terminal-header-name').textContent).toContain('Terminal'),
    );
    expect(screen.getAllByTestId('terminal-item')).toHaveLength(1);
  });

  it('shows the empty state with Open terminal and a shell select, no Run in picker', async () => {
    await setup({});
    expect(await screen.findByTestId('terminals-empty')).toBeTruthy();
    expect(screen.getByTestId('terminal-shell-select')).toBeTruthy();
    expect(screen.queryByText(/run in/i)).toBeNull();
    fireEvent.click(screen.getByTestId('terminal-open-empty'));
    await waitFor(() => expect(screen.getAllByTestId('terminal-item')).toHaveLength(1));
  });

  it('shows name and folder in each list row', async () => {
    await setup({ initial: [info('a', 'Alpha')] });
    const item = await screen.findByTestId('terminal-item');
    expect(item.textContent).toContain('Alpha');
    expect(item.textContent).toContain('C:/p1');
  });

  it('toasts when creating fails', async () => {
    const error = vi.spyOn(toast, 'error');
    await setup({ initial: [info('a', 'Alpha')], failCreate: true });
    fireEvent.click(await screen.findByTestId('terminal-create'));
    await waitFor(() => expect(error).toHaveBeenCalled());
  });

  it('uses h-12 headers and omits the project name from the Terminals heading', async () => {
    await setup({ initial: [info('a', 'Alpha')] });
    const sidebarHeader = await screen.findByTestId('terminals-sidebar-header');
    const terminalHeader = screen.getByTestId('terminal-header');
    expect(sidebarHeader.className).toContain('h-12');
    expect(terminalHeader.className).toContain('h-12');
    expect(sidebarHeader.textContent?.trim()).toBe('Terminals');
  });

  it('applies the app theme and mono font to xterm and reacts to color-scheme changes', async () => {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const originalMatchMedia = window.matchMedia.bind(window);
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
      if (query === '(prefers-color-scheme: dark)') {
        return {
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
            if (typeof cb === 'function') listeners.add(cb);
          },
          removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
            if (typeof cb === 'function') listeners.delete(cb);
          },
          dispatchEvent: () => true,
        } as MediaQueryList;
      }
      return originalMatchMedia(query);
    });

    const { fixture } = await setup({ initial: [info('a', 'Alpha')] });
    await screen.findByTestId('terminal-view');

    const page = fixture.componentInstance as unknown as {
      activeTerm: () => {
        options: {
          fontFamily?: string;
          theme?: {
            background?: string;
            foreground?: string;
            cursor?: string;
            selectionBackground?: string;
            green?: string;
          };
        };
      } | null;
    };

    const term = page.activeTerm();
    expect(term).not.toBeNull();
    expect(term?.options.fontFamily).toContain('Geist Mono Variable');
    const lightTheme = term?.options.theme;
    expect(lightTheme?.background).toBeTruthy();
    expect(lightTheme?.foreground).toBeTruthy();
    expect(lightTheme?.cursor).toBeTruthy();
    expect(lightTheme?.selectionBackground).toBeTruthy();
    expect(lightTheme?.green).toBeTruthy();

    document.documentElement.style.setProperty('--background', 'oklch(0.09 0 0)');
    try {
      for (const listener of listeners) {
        listener({ matches: true } as MediaQueryListEvent);
      }
      expect(term?.options.theme?.background).not.toBe(lightTheme?.background);
      expect(term?.options.theme?.selectionBackground).not.toBe(lightTheme?.selectionBackground);
    } finally {
      document.documentElement.style.removeProperty('--background');
    }
  });
});
