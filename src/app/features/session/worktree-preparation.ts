import { Injectable, signal } from '@angular/core';
import type {
  ComposerPullRequestAttachment,
  ComposerQuote,
  ComposerDraft,
  MessagePart,
  SessionId,
} from '../../../shared/sessions/sessions.rpc';
import type { WorkflowKind } from '../../../shared/settings/settings.rpc';
import type {
  PullRequestWorktreeRef,
  WorktreePrepStep,
} from '../../../shared/worktrees/worktrees.rpc';
import type { ComposerPaste } from './composer-pastes';
import type { Attached } from './images';

export interface ComposerSubmission {
  readonly text: string;
  readonly trimmed: string;
  readonly images: ReadonlyArray<Attached>;
  readonly quotes: ReadonlyArray<ComposerQuote>;
  readonly pastes: ReadonlyArray<ComposerPaste>;
  readonly parts: ReadonlyArray<MessagePart>;
  readonly workflow: WorkflowKind | undefined;
  readonly pullRequests: ReadonlyArray<ComposerPullRequestAttachment>;
  readonly issues: NonNullable<ComposerDraft['issues']>;
}

export interface WorktreePreparationSnapshot {
  readonly steps: ReadonlyArray<WorktreePrepStep>;
  readonly failure: 'checkout' | 'setup' | null;
  readonly message: string | null;
  readonly branch: string;
  readonly base: string | null;
  readonly setupCommand: string;
  readonly copyProjectFiles: boolean;
  readonly prRef: PullRequestWorktreeRef | undefined;
}

/** A SessionView can unmount while its first Message is waiting on the checkout. */
@Injectable({ providedIn: 'root' })
export class WorktreePreparation {
  readonly messages = signal(new Map<SessionId, ComposerSubmission>());
  readonly traces = new Map<SessionId, WorktreePreparationSnapshot>();
  readonly active = new Set<SessionId>();

  keep(id: SessionId, message: ComposerSubmission): void {
    this.messages.update((messages) => new Map(messages).set(id, message));
  }

  consume(id: SessionId): void {
    this.messages.update((messages) => {
      const copy = new Map(messages);
      copy.delete(id);
      return copy;
    });
  }
}
