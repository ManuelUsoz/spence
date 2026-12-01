import type { ComposerQuote } from '../../shared/sessions/sessions.rpc';
import type { PanelId } from '../../shared/tabs/tabs.rpc';
import { Injectable, signal } from '@angular/core';

/** Whether the Terminals page is open, and the Terminal output waiting to become a quote in a new Session. */
@Injectable({ providedIn: 'root' })
export class TerminalsState {
  readonly open = signal(false);
  readonly pendingQuote = signal<ComposerQuote | null>(null);
  readonly pendingDraft = signal<{ quote: ComposerQuote; panelId: PanelId } | null>(null);
}
