import { Injectable, signal } from '@angular/core';
import type {
  ComposerDiffComment,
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
  readonly diffComments?: ReadonlyArray<ComposerDiffComment>;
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
  private readonly pending = signal(new Map<SessionId, ComposerSubmission>());
  private readonly traces = new Map<SessionId, WorktreePreparationSnapshot>();
  private readonly active = new Set<SessionId>();

  submission(id: SessionId): ComposerSubmission | undefined {
    return this.pending().get(id);
  }

  trace(id: SessionId): WorktreePreparationSnapshot | undefined {
    return this.traces.get(id);
  }

  saveTrace(id: SessionId, trace: WorktreePreparationSnapshot): void {
    this.traces.set(id, trace);
  }

  isActive(id: SessionId): boolean {
    return this.active.has(id);
  }

  async run(
    id: SessionId,
    submission: ComposerSubmission,
    prepare: () => Promise<boolean>,
  ): Promise<boolean> {
    this.pending.update((messages) => new Map(messages).set(id, submission));
    this.active.add(id);
    try {
      return await prepare();
    } finally {
      this.active.delete(id);
    }
  }

  consume(id: SessionId): void {
    this.pending.update((messages) => {
      const copy = new Map(messages);
      copy.delete(id);
      return copy;
    });
  }
}
