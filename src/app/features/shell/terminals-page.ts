import {
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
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
import { Keymap } from '../../core/keymap';
import { TerminalsState } from '../../core/terminals-state';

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
  imports: [HlmAlertDialogImports, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col overflow-hidden', 'data-testid': 'terminals-page' },
  template: `
    <header class="border-border/60 flex h-9 shrink-0 items-center gap-1 border-b px-3">
      <h1 class="text-sm font-medium" i18n>Terminals · {{ projectName() }}</h1>
      <div class="ms-3 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        @for (terminal of terminals(); track terminal.id) {
          <span
            class="flex items-center rounded-md"
            [class.bg-accent]="terminal.id === selectedId()"
            data-testid="terminal-item"
          >
            <button
              hlmBtn
              type="button"
              variant="ghost"
              size="sm"
              class="font-normal"
              (click)="selectedId.set(terminal.id)"
            >
              {{ terminal.title }}
            </button>
            <button
              hlmBtn
              type="button"
              variant="ghost"
              size="sm"
              class="px-1.5"
              data-testid="terminal-close"
              aria-label="Close terminal"
              i18n-aria-label
              (click)="askClose(terminal)"
            >
              ×
            </button>
          </span>
        }
      </div>
      <button
        hlmBtn
        type="button"
        variant="outline"
        size="sm"
        data-testid="terminal-send-to-session"
        (click)="sendToSession()"
        i18n
      >
        Send selection to new Session
      </button>
      <button
        hlmBtn
        type="button"
        variant="outline"
        size="sm"
        data-testid="terminal-create"
        [disabled]="creating()"
        (click)="add()"
        i18n
      >
        New terminal
      </button>
    </header>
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
          <p class="text-muted-foreground p-6 text-sm" data-testid="terminals-empty" i18n>
            No terminals in this Project yet.
          </p>
        } @else {
          <div #view class="min-h-0 flex-1 overflow-hidden p-2" data-testid="terminal-view"></div>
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
  readonly projectName = input<string>('');

  private readonly runtime = inject(EffectRuntime);
  private readonly keymap = inject(Keymap);
  private readonly terminalsState = inject(TerminalsState);
  private readonly view = viewChild<ElementRef<HTMLElement>>('view');
  protected readonly activeTerm = signal<Terminal | null>(null);

  protected readonly terminals = signal<ReadonlyArray<TerminalInfo>>([]);
  protected readonly state = signal<'loading' | 'failed' | 'loaded'>('loading');
  protected readonly selectedId = signal<TerminalId | null>(null);
  protected readonly creating = signal(false);
  protected readonly closing = signal<TerminalInfo | null>(null);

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
    const term = new Terminal({ convertEol: false, cursorBlink: true });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    this.activeTerm.set(term);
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
      if (this.activeTerm() === term) this.activeTerm.set(null);
      observer?.disconnect();
      data.dispose();
      sized.dispose();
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
