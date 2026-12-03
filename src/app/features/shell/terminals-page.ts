import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  computed,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  phosphorEraser,
  phosphorPlus,
  phosphorArrowClockwise,
  phosphorX,
} from '@ng-icons/phosphor-icons/regular';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { HlmAlertDialogImports } from '@ui/alert-dialog';
import { HlmButtonImports } from '@ui/button';
import { toast } from '@ui/toast';
import { Effect, Exit, Stream } from 'effect';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { TerminalId, TerminalInfo } from '../../../shared/terminals/terminals.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { FontPresets, fontPresetOf } from '../../core/font-presets';
import { Keymap } from '../../core/keymap';
import { TerminalsState } from '../../core/terminals-state';
import { readTerminalTheme } from './terminal-theme';

const list = Effect.fnUntraced(function* (projectId: ProjectId) {
  const api = yield* DesktopApi;
  return yield* api['Terminals.list']({ projectId });
});

const create = Effect.fnUntraced(function* (projectId: ProjectId, cols: number, rows: number) {
  const api = yield* DesktopApi;
  return yield* api['Terminals.create']({ projectId, cols, rows });
});

const kill = Effect.fnUntraced(function* (id: TerminalId) {
  const api = yield* DesktopApi;
  return yield* api['Terminals.kill']({ id });
});

const write = Effect.fnUntraced(function* (id: TerminalId, data: string) {
  const api = yield* DesktopApi;
  return yield* api['Terminals.write']({ id, data });
});

const resize = Effect.fnUntraced(function* (id: TerminalId, cols: number, rows: number) {
  const api = yield* DesktopApi;
  return yield* api['Terminals.resize']({ id, cols, rows });
});

/** Full-screen page of the active Project's Terminals: a strip to pick, create and close them, and the live xterm. */
@Component({
  selector: 'app-terminals-page',
  imports: [HlmAlertDialogImports, HlmButtonImports, NgIcon],
  viewProviders: [
    provideIcons({ phosphorEraser, phosphorPlus, phosphorArrowClockwise, phosphorX }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col overflow-hidden', 'data-testid': 'terminals-page' },
  template: `
    @switch (state()) {
      @case ('loading') {
        <p class="text-muted-foreground p-6 text-sm" data-testid="terminals-loading" i18n>
          Loading terminals…
        </p>
      }
      @case ('failed') {
        <p class="text-destructive p-6 text-sm" data-testid="terminals-failed" i18n>
          Could not load the terminals.
        </p>
      }
      @default {
        @if (selectedId() === null) {
          <div
            class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
            data-testid="terminals-empty"
          >
            <h2 class="font-display text-xl font-normal" i18n>Open a terminal</h2>
            <p class="text-muted-foreground max-w-sm text-sm" i18n>
              A shell in this Project's folder. Run scripts, then send a selection to the Composer.
            </p>
            <div class="flex items-center gap-2">
              <select
                class="border-input bg-background h-8 rounded-md border px-2 text-sm"
                data-testid="terminal-shell-select"
                aria-label="Shell"
                i18n-aria-label
              >
                <option i18n>Default shell</option>
              </select>
              <button
                hlmBtn
                type="button"
                size="sm"
                data-testid="terminal-open-empty"
                [disabled]="creating()"
                (click)="add()"
                i18n
              >
                Open terminal
              </button>
            </div>
          </div>
        } @else {
          <div class="flex min-h-0 flex-1">
            <div class="border-border/60 flex w-56 shrink-0 flex-col border-e">
              <div
                class="border-border/60 flex h-12 shrink-0 items-center gap-1 border-b ps-4 pe-2"
                data-testid="terminals-sidebar-header"
              >
                <h1 class="min-w-0 flex-1 truncate text-sm font-medium" i18n>Terminals</h1>
                <button
                  hlmBtn
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-testid="terminal-create"
                  aria-label="New terminal"
                  i18n-aria-label
                  title="New terminal"
                  i18n-title
                  [disabled]="creating()"
                  (click)="add()"
                >
                  <ng-icon name="phosphorPlus" aria-hidden="true" />
                </button>
              </div>
              <ul class="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
                @for (terminal of terminals(); track terminal.id) {
                  <li
                    class="flex items-center rounded-md"
                    [class.bg-accent]="terminal.id === selectedId()"
                    data-testid="terminal-item"
                  >
                    <button
                      type="button"
                      class="flex min-w-0 flex-1 flex-col px-2 py-1 text-start"
                      (click)="selectedId.set(terminal.id)"
                    >
                      <span class="flex items-center gap-1.5 text-sm">
                        <span
                          class="size-1.5 shrink-0 rounded-full"
                          [class.bg-green-500]="terminal.running"
                          [class.bg-muted-foreground]="!terminal.running"
                          data-testid="terminal-status"
                        ></span>
                        <span class="truncate">{{ terminal.title }}</span>
                      </span>
                      <span class="text-muted-foreground truncate font-mono text-xs">{{
                        terminal.cwd
                      }}</span>
                    </button>
                  </li>
                }
              </ul>
            </div>
            <div class="flex min-h-0 min-w-0 flex-1 flex-col">
              @if (selected(); as current) {
                <div
                  class="border-border/60 flex h-12 shrink-0 items-center gap-2 border-b px-4"
                  data-testid="terminal-header"
                >
                  <span class="truncate text-sm font-semibold" data-testid="terminal-header-name">{{
                    current.title
                  }}</span>
                  <span
                    class="bg-muted text-muted-foreground min-w-0 truncate rounded px-1.5 py-0.5 font-mono text-xs"
                    data-testid="terminal-header-cwd"
                    >{{ current.cwd }}</span
                  >
                  <span class="text-muted-foreground shrink-0 text-xs" i18n>Default shell</span>
                  <div class="flex-1"></div>
                  <button
                    hlmBtn
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-testid="terminal-clear"
                    aria-label="Clear"
                    i18n-aria-label
                    title="Clear"
                    i18n-title
                    (click)="clear()"
                  >
                    <ng-icon name="phosphorEraser" aria-hidden="true" />
                  </button>
                  <button
                    hlmBtn
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-testid="terminal-restart"
                    aria-label="Restart"
                    i18n-aria-label
                    title="Restart"
                    i18n-title
                    [disabled]="creating()"
                    (click)="restart(current)"
                  >
                    <ng-icon name="phosphorArrowClockwise" aria-hidden="true" />
                  </button>
                  <div class="bg-border/60 mx-0.5 h-4 w-px" aria-hidden="true"></div>
                  <button
                    hlmBtn
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-testid="terminal-close"
                    aria-label="Close terminal"
                    i18n-aria-label
                    title="Close terminal"
                    i18n-title
                    (click)="askClose(current)"
                  >
                    <ng-icon name="phosphorX" aria-hidden="true" />
                  </button>
                </div>
              }
              <div class="relative min-h-0 flex-1">
                <div
                  #view
                  class="bg-background h-full min-h-0 overflow-hidden px-4 py-3"
                  data-testid="terminal-view"
                ></div>
                @if (hasSelection()) {
                  <div
                    class="bg-popover text-popover-foreground border-border absolute end-4 top-3 z-10 flex items-center gap-1 rounded-lg border p-1 shadow-md"
                    data-testid="terminal-selection-toolbar"
                  >
                    <button
                      hlmBtn
                      type="button"
                      variant="default"
                      size="sm"
                      data-testid="terminal-send-to-session"
                      (click)="sendToSession()"
                      i18n
                    >
                      Ask in Session
                    </button>
                    <button
                      hlmBtn
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid="terminal-copy"
                      (click)="copySelection()"
                      i18n
                    >
                      Copy
                    </button>
                  </div>
                }
              </div>
            </div>
          </div>
        }
      }
    }
    <hlm-alert-dialog
      [state]="closing() === null ? 'closed' : 'open'"
      (stateChanged)="onStateChange($event)"
    >
      <hlm-alert-dialog-content
        *hlmAlertDialogPortal="let ctx"
        class="max-w-lg sm:max-w-lg"
        data-testid="terminal-close-dialog"
      >
        <hlm-alert-dialog-header>
          <h2 hlmAlertDialogTitle class="font-display text-xl font-normal" i18n>
            Close {{ closing()?.title }}?
          </h2>
          <p hlmAlertDialogDescription i18n>
            The process running in this terminal and everything it started will be stopped.
          </p>
        </hlm-alert-dialog-header>
        <hlm-alert-dialog-footer>
          <button hlmAlertDialogCancel data-testid="terminal-close-cancel" (click)="cancel()" i18n>
            Cancel
          </button>
          <button
            hlmAlertDialogAction
            variant="destructive"
            data-testid="terminal-close-confirm"
            (click)="confirmClose()"
            i18n
          >
            Close terminal
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class TerminalsPage {
  readonly projectId = input.required<ProjectId>();

  private readonly document = inject(DOCUMENT);
  private readonly runtime = inject(EffectRuntime);
  private readonly fontPresets = inject(FontPresets);
  private readonly keymap = inject(Keymap);
  private readonly terminalsState = inject(TerminalsState);
  private readonly view = viewChild<ElementRef<HTMLElement>>('view');
  protected readonly activeTerm = signal<Terminal | null>(null);
  private activeFit: FitAddon | null = null;
  protected readonly hasSelection = signal(false);

  protected readonly terminals = signal<ReadonlyArray<TerminalInfo>>([]);
  protected readonly state = signal<'loading' | 'failed' | 'loaded'>('loading');
  protected readonly selectedId = signal<TerminalId | null>(null);
  protected readonly creating = signal(false);
  protected readonly closing = signal<TerminalInfo | null>(null);
  protected readonly selected = computed(
    () => this.terminals().find((t) => t.id === this.selectedId()) ?? null,
  );

  constructor() {
    effect(() => {
      const projectId = this.projectId();
      untracked(() => void this.load(projectId));
    });
    effect((onCleanup) => {
      const host = this.view()?.nativeElement;
      const id = this.selectedId();
      if (host === undefined || id === null) return;
      onCleanup(untracked(() => this.attach(host, id)));
    });
    effect(() => {
      const preset = this.fontPresets.active();
      const term = this.activeTerm();
      if (term === null) return;
      const nextFont = fontPresetOf(preset).mono;
      if (term.options.fontFamily !== nextFont) {
        term.options.fontFamily = nextFont;
        try {
          this.activeFit?.fit();
        } catch {
          // Not laid out yet.
        }
      }
    });
    effect((onCleanup) => {
      if (this.closing() === null) return;
      onCleanup(this.keymap.pushModal({ onEscape: () => this.cancel() }));
    });
  }

  private async load(projectId: ProjectId): Promise<void> {
    this.state.set('loading');
    const exit = await this.runtime.run(list(projectId));
    if (projectId !== this.projectId()) return;
    if (!Exit.isSuccess(exit)) {
      this.state.set('failed');
      return;
    }
    this.terminals.set(exit.value);
    this.selectedId.set(exit.value[0]?.id ?? null);
    this.state.set('loaded');
  }

  /** Binds an xterm to the Terminal's output (scrollback first, then live), input and size. Returns the teardown. */
  private attach(host: HTMLElement, id: TerminalId): () => void {
    if (typeof window.matchMedia !== 'function') return () => undefined;
    const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
    const root = this.document.documentElement;
    const term = new Terminal({
      convertEol: false,
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: fontPresetOf(this.fontPresets.active()).mono,
      fontSize: 13,
      fontWeight: '400',
      fontWeightBold: '600',
      lineHeight: 1.45,
      scrollback: 5000,
      theme: readTerminalTheme(root, colorScheme.matches),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    this.activeFit = fit;
    this.activeTerm.set(term);
    this.hasSelection.set(false);
    const onColorSchemeChange = (event: MediaQueryListEvent) => {
      term.options.theme = readTerminalTheme(root, event.matches);
    };
    colorScheme.addEventListener('change', onColorSchemeChange);
    const selection = term.onSelectionChange(() => this.hasSelection.set(term.hasSelection()));
    const abort = new AbortController();
    const safeFit = () => {
      try {
        fit.fit();
      } catch {
        // Not laid out yet.
      }
    };
    safeFit();
    const data = term.onData((chunk) => void this.runtime.run(write(id, chunk)));
    const sized = term.onResize(({ cols, rows }) => void this.runtime.run(resize(id, cols, rows)));
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(safeFit);
    observer?.observe(host);
    void this.runtime.run(
      Effect.gen(function* () {
        const api = yield* DesktopApi;
        yield* api['Terminals.output']({ id }).pipe(
          Stream.runForEach((chunk) => Effect.sync(() => term.write(chunk))),
        );
      }),
      { signal: abort.signal },
    );
    return () => {
      abort.abort();
      colorScheme.removeEventListener('change', onColorSchemeChange);
      if (this.activeTerm() === term) {
        this.activeTerm.set(null);
        this.activeFit = null;
      }
      observer?.disconnect();
      data.dispose();
      sized.dispose();
      selection.dispose();
      this.hasSelection.set(false);
      term.dispose();
    };
  }

  protected async add(): Promise<void> {
    if (this.creating()) return;
    this.creating.set(true);
    const exit = await this.runtime.run(create(this.projectId(), 80, 24));
    this.creating.set(false);
    if (!Exit.isSuccess(exit)) {
      toast.error($localize`Could not open a terminal.`);
      return;
    }
    this.terminals.update((all) => [...all, exit.value]);
    this.selectedId.set(exit.value.id);
  }

  protected clear(): void {
    this.activeTerm()?.clear();
  }

  /** Kills the Terminal and opens a fresh one in the same Project, selecting it. */
  protected async restart(terminal: TerminalInfo): Promise<void> {
    if (this.creating()) return;
    this.creating.set(true);
    const killed = await this.runtime.run(kill(terminal.id));
    if (!Exit.isSuccess(killed)) {
      this.creating.set(false);
      toast.error($localize`Could not close the terminal.`);
      return;
    }
    const exit = await this.runtime.run(create(this.projectId(), 80, 24));
    this.creating.set(false);
    const rest = this.terminals().filter((t) => t.id !== terminal.id);
    if (!Exit.isSuccess(exit)) {
      this.terminals.set(rest);
      this.selectedId.set(rest[0]?.id ?? null);
      toast.error($localize`Could not open a terminal.`);
      return;
    }
    this.terminals.set([...rest, exit.value]);
    this.selectedId.set(exit.value.id);
  }

  protected async copySelection(): Promise<void> {
    const text = this.activeTerm()?.getSelection() ?? '';
    if (text === '') return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast.error($localize`Could not copy the selection.`);
    }
  }

  protected sendToSession(): void {
    const text = this.activeTerm()?.getSelection().trim() ?? '';
    if (text === '') {
      toast.error($localize`Select some terminal output first.`);
      return;
    }
    this.terminalsState.pendingQuote.set({ text });
  }

  protected askClose(terminal: TerminalInfo): void {
    if (terminal.running) this.closing.set(terminal);
    else void this.close(terminal);
  }

  protected cancel(): void {
    this.closing.set(null);
  }

  protected onStateChange(next: string): void {
    if (next === 'closed') this.cancel();
  }

  protected async confirmClose(): Promise<void> {
    const terminal = this.closing();
    if (terminal === null) return;
    this.closing.set(null);
    await this.close(terminal);
  }

  private async close(terminal: TerminalInfo): Promise<void> {
    const exit = await this.runtime.run(kill(terminal.id));
    if (!Exit.isSuccess(exit)) {
      toast.error($localize`Could not close the terminal.`);
      return;
    }
    const rest = this.terminals().filter((t) => t.id !== terminal.id);
    this.terminals.set(rest);
    if (this.selectedId() === terminal.id) this.selectedId.set(rest[0]?.id ?? null);
  }
}
