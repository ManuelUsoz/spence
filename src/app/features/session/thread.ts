import type { DiffHunk, DiffLine } from '@ui/diff';
import { capOutputTail } from '../../../shared/sessions/output-tail';
import type { PermissionMode } from '../../../shared/projects/projects.rpc';
import type { WorkflowKind } from '../../../shared/settings/settings.rpc';
import type {
  ContextCleared,
  ForkTarget,
  HandoffBoundary,
  ImagePart,
  IssuePart,
  Compaction,
  LiveState,
  MessageId,
  MessageSender,
  MessagePart,
  Notice,
  Plan,
  SessionStreamItem,
  Step,
  StepDelta,
  StepKind,
  TranscriptItem,
  PermissionOption,
  PermissionRequest,
  PermissionRequestId,
  PermissionState,
  PullRequestPart,
  QuotePart,
  StepId,
  TurnId,
  TurnOutcome,
  TurnUsage,
  WorkerInfo,
} from '../../../shared/sessions/sessions.rpc';

/** What a Turn is doing right now, for the Ticker. */
export type TurnActivity = 'starting' | 'thinking' | 'step' | 'writing';

/** A Turn's work beside its Messages: what the Ticker shows while it runs and the Receipt folds when it ends. */
export interface TurnWork {
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly workflow?: WorkflowKind;
  /** In the order they started; an update replaces the Step with its id. */
  readonly steps: ReadonlyArray<Step>;
  /** Every Thought of the Turn, joined. */
  readonly thought: string;
  /** Time spent thinking, over the Thoughts that are over. */
  readonly thoughtMs: number;
  /** When the Thought being written started; null while the Agent is not thinking. */
  readonly thinkingSince: number | null;
  readonly activity: TurnActivity;
  /** The Turn's Plan, replaced whole; shown in the Dock, never in the thread. */
  readonly plan: Plan | null;
  /** Agent-reported usage and cost for the finished Turn, when available. */
  readonly usage?: TurnUsage;
}

/** A Notice or Compaction, in the thread after the Message that came before it. */
export interface ThreadAside {
  readonly key: string;
  readonly afterMessage: MessageId | null;
  readonly item: Notice | Compaction | HandoffBoundary;
}

/** One Message in the thread, its text parts joined. */
export interface ThreadMessage {
  readonly id: MessageId;
  readonly turnId: TurnId;
  readonly role: 'user' | 'agent';
  readonly text: string;
  /** Its Images, shown above the text. */
  readonly images: ReadonlyArray<ImagePart>;
  /** Its Pull request snapshots, shown as clickable pills. */
  readonly pullRequests: ReadonlyArray<PullRequestPart>;
  readonly issues: ReadonlyArray<IssuePart>;
  /** Quoted excerpts from earlier Agent responses. */
  readonly quotes: ReadonlyArray<QuotePart>;
  /** The Message was injected into its Turn with Steer. */
  readonly steer: boolean;
  /** Set on a merged row: the ids of every consecutive Agent Message it joins. */
  readonly mergedIds?: ReadonlyArray<MessageId>;
  /** Another Session sent it: shown as from that Session, not as the user's own Message. */
  readonly from?: MessageSender;
}

/** A divider marking where the Agent's memory started over. */
export interface ThreadDivider {
  /** The divider is shown before the Message at this index; `messages.length` means after the last one. */
  readonly beforeIndex: number;
  readonly reason: ContextCleared['reason'];
}

/** A Step the Agent took, kept for the Receipt and Permission previews. */
export type ThreadStep = Step;

/** A Permission request about a Step, as shown in the Dock and recorded on the Receipt. */
export interface ThreadPermission {
  readonly turnId: TurnId;
  readonly stepId: StepId;
  readonly id: PermissionRequestId;
  readonly options: ReadonlyArray<PermissionOption>;
  readonly state: PermissionState;
  readonly workflowSource?: PermissionRequest['workflowSource'];
}

/** What the Session view shows: folded from `Session.events`. */
export interface Thread {
  readonly live: LiveState | null;
  /** The Session's current Permission mode, from the live state. */
  readonly permissionMode: PermissionMode | null;
  readonly messages: ReadonlyArray<ThreadMessage>;
  /** The Turn that started and has not ended. */
  readonly running: TurnId | null;
  /** How each ended Turn ended. */
  readonly outcomes: ReadonlyMap<TurnId, TurnOutcome>;
  /** Dividers marking where the Agent's memory started over. */
  readonly dividers: ReadonlyArray<ThreadDivider>;
  /** Steps seen so far, latest version by id. */
  readonly steps: ReadonlyArray<ThreadStep>;
  /** Permission requests seen so far, latest version by id. */
  readonly permissions: ReadonlyArray<ThreadPermission>;
  /** The last Transcript `seq` folded in: a resubscription asks for what came after it. */
  readonly lastSeq: number;
  /** Transcript generation incremented on Session rewind. */
  readonly generation: number;
  /** Each Turn's Steps, Thought and Plan. */
  readonly work: ReadonlyMap<TurnId, TurnWork>;
  /** Notices and Compactions, in order. */
  readonly asides: ReadonlyArray<ThreadAside>;
}

export const emptyThread: Thread = {
  live: null,
  permissionMode: null,
  messages: [],
  running: null,
  outcomes: new Map(),
  dividers: [],
  steps: [],
  permissions: [],
  lastSeq: 0,
  generation: 0,
  work: new Map(),
  asides: [],
};

const startWork = (at: number, workflow?: WorkflowKind): TurnWork => ({
  startedAt: at,
  endedAt: null,
  ...(workflow === undefined ? {} : { workflow }),
  steps: [],
  thought: '',
  thoughtMs: 0,
  thinkingSince: null,
  activity: 'starting',
  plan: null,
});

/** The Thought being written is over at `at`. */
const stopThinking = (work: TurnWork, at: number): TurnWork =>
  work.thinkingSince === null
    ? work
    : { ...work, thoughtMs: work.thoughtMs + (at - work.thinkingSince), thinkingSince: null };

const think = (work: TurnWork, at: number, text: string, separator: string): TurnWork => ({
  ...work,
  thought: work.thought === '' ? text : work.thought + separator + text,
  thinkingSince: work.thinkingSince ?? at,
  activity: 'thinking',
});

const mergeIncomingStep = (known: Step | undefined, incoming: Step): Step => {
  if (known === undefined) return incoming;
  const output = incoming.output !== '' ? incoming.output : known.output;
  const outputTruncated =
    incoming.outputTruncated === true || (incoming.output === '' && known.outputTruncated === true);
  return {
    ...incoming,
    output,
    ...(outputTruncated ? { outputTruncated: true } : {}),
  };
};

const applyStepDelta = (step: Step, delta: StepDelta): Step => {
  const capped = capOutputTail(step.output + delta.output);
  const outputTruncated =
    step.outputTruncated === true || delta.truncated === true || capped.truncated;
  return {
    ...step,
    output: capped.text,
    ...(outputTruncated ? { outputTruncated: true } : {}),
  };
};

const putStep = (steps: ReadonlyArray<Step>, step: Step): ReadonlyArray<Step> =>
  steps.some((known) => known.id === step.id)
    ? steps.map((known) => (known.id === step.id ? mergeIncomingStep(known, step) : known))
    : [...steps, step];

const patchStepDelta = (steps: ReadonlyArray<Step>, delta: StepDelta): ReadonlyArray<Step> =>
  steps.map((known) => (known.id === delta.id ? applyStepDelta(known, delta) : known));

/** The Turn's work after one Transcript item that happened at `at`. */
const foldWork = (work: TurnWork, item: TranscriptItem, at: number): TurnWork => {
  switch (item._tag) {
    case 'Thought':
      return think(work, at, item.text, '\n\n');
    case 'ThoughtDelta':
      return think(work, at, item.text, '');
    case 'Step':
      return { ...stopThinking(work, at), steps: putStep(work.steps, item), activity: 'step' };
    case 'StepDelta':
      return { ...work, steps: patchStepDelta(work.steps, item) };
    case 'Message':
    case 'MessageDelta':
      return { ...stopThinking(work, at), activity: 'writing' };
    case 'Plan':
      return { ...work, plan: item };
    case 'TurnEnded':
      return {
        ...stopThinking(work, at),
        endedAt: at,
        ...(item.usage === undefined ? {} : { usage: item.usage }),
      };
    case 'TurnStarted':
    case 'PermissionRequest':
    case 'Compaction':
    case 'Notice':
    case 'ContextCleared':
    case 'HandoffBoundary':
      return work;
  }
};

/** The aside list with a Notice, Compaction, or HandoffBoundary added, or a Compaction replaced in place. */
const putAside = (thread: Thread, item: Notice | Compaction | HandoffBoundary, seq: number) => {
  const key =
    item._tag === 'Compaction'
      ? item.id
      : item._tag === 'HandoffBoundary'
        ? `handoff-${seq}`
        : `notice-${seq}`;
  if (thread.asides.some((aside) => aside.key === key)) {
    return thread.asides.map((aside) => (aside.key === key ? { ...aside, item } : aside));
  }
  return [...thread.asides, { key, afterMessage: thread.messages.at(-1)?.id ?? null, item }];
};

/** Which Turn an item belongs to: its own, or (for items without one) the running Turn. */
const turnOf = (thread: Thread, item: TranscriptItem): TurnId | null => {
  switch (item._tag) {
    case 'TurnStarted':
    case 'TurnEnded':
    case 'Thought':
    case 'Step':
      return item.turnId;
    case 'Message':
      return item.role === 'agent' ? item.turnId : null;
    case 'MessageDelta':
      return thread.messages.some((message) => message.id === item.id && message.role === 'agent')
        ? thread.running
        : null;
    case 'StepDelta':
      return thread.steps.find((step) => step.id === item.id)?.turnId ?? thread.running;
    case 'ThoughtDelta':
    case 'Plan':
      return thread.running;
    case 'PermissionRequest':
    case 'Compaction':
    case 'Notice':
    case 'ContextCleared':
    case 'HandoffBoundary':
      return null;
  }
};

/** The thread with the item folded into its Turn's work. */
const withWork = (thread: Thread, item: TranscriptItem, at: number): Thread => {
  if (item._tag === 'TurnStarted') {
    return { ...thread, work: new Map(thread.work).set(item.turnId, startWork(at, item.workflow)) };
  }
  const turnId = turnOf(thread, item);
  const work = turnId === null ? undefined : thread.work.get(turnId);
  if (turnId === null || work === undefined) return thread;
  return { ...thread, work: new Map(thread.work).set(turnId, foldWork(work, item, at)) };
};

const textOf = (parts: ReadonlyArray<MessagePart>): string =>
  parts.map((part) => (part._tag === 'text' ? part.text : '')).join('');

const imagesOf = (parts: ReadonlyArray<MessagePart>): ReadonlyArray<ImagePart> =>
  parts.filter((part): part is ImagePart => part._tag === 'image');

const replaceStep = (
  steps: ReadonlyArray<ThreadStep>,
  step: ThreadStep,
): ReadonlyArray<ThreadStep> => {
  const index = steps.findIndex((existing) => existing.id === step.id);
  if (index === -1) return [...steps, step];
  const next = [...steps];
  next[index] = mergeIncomingStep(next[index], step);
  return next;
};

const replacePermission = (
  permissions: ReadonlyArray<ThreadPermission>,
  request: ThreadPermission,
): ReadonlyArray<ThreadPermission> => {
  const index = permissions.findIndex((existing) => existing.id === request.id);
  if (index === -1) return [...permissions, request];
  const next = [...permissions];
  next[index] = request;
  return next;
};

/** Folds one stream item into the thread. A Transcript event at or below `lastSeq` was seen already. */
export const foldThread = (thread: Thread, streamed: SessionStreamItem): Thread => {
  if (streamed._tag === 'Live') {
    return {
      ...thread,
      live: streamed.state,
      permissionMode: streamed.state.options.permissionMode,
    };
  }
  if (streamed._tag === 'TranscriptReset') {
    const base: Thread = {
      ...emptyThread,
      live: thread.live,
      permissionMode: thread.permissionMode,
      generation: streamed.generation,
    };
    return streamed.events.reduce(
      (acc, event) => foldThread(acc, { _tag: 'Transcript', event }),
      base,
    );
  }
  const { seq, at, item } = streamed.event;
  if (seq <= thread.lastSeq) return thread;
  const next = { ...thread, lastSeq: seq };
  switch (item._tag) {
    case 'TurnStarted':
      return { ...withWork(next, item, at), running: item.turnId };
    case 'TurnEnded': {
      const duplicateDetail =
        item.outcome._tag === 'failed' && item.outcome.reason === 'agentError'
          ? item.outcome.detail.trim()
          : null;
      const last = thread.messages.at(-1);
      const messages =
        duplicateDetail !== null &&
        duplicateDetail.length > 0 &&
        last !== undefined &&
        last.turnId === item.turnId &&
        last.role === 'agent' &&
        last.images.length === 0 &&
        last.text.trim() === duplicateDetail
          ? thread.messages.slice(0, -1)
          : thread.messages;
      return {
        ...withWork(next, item, at),
        messages,
        running: thread.running === item.turnId ? null : thread.running,
        outcomes: new Map(thread.outcomes).set(item.turnId, item.outcome),
      };
    }
    case 'Message':
      return {
        ...withWork(next, item, at),
        messages: [
          ...thread.messages,
          {
            id: item.id,
            turnId: item.turnId,
            role: item.role,
            text: textOf(item.parts),
            images: imagesOf(item.parts),
            pullRequests: item.parts.filter(
              (part): part is PullRequestPart => part._tag === 'pullRequest',
            ),
            issues: item.parts.filter((part): part is IssuePart => part._tag === 'issue'),
            quotes: item.parts.filter((part): part is QuotePart => part._tag === 'quote'),
            steer: item.steer === true,
            ...(item.from === undefined ? {} : { from: item.from }),
          },
        ],
      };
    case 'MessageDelta':
      return {
        ...withWork(next, item, at),
        messages: thread.messages.map((message) =>
          message.id === item.id ? { ...message, text: message.text + item.text } : message,
        ),
      };
    case 'ContextCleared':
      return {
        ...next,
        dividers: [
          ...thread.dividers,
          { beforeIndex: thread.messages.length, reason: item.reason },
        ],
      };
    case 'Step':
      return {
        ...withWork(next, item, at),
        steps: replaceStep(thread.steps, item),
      };
    case 'StepDelta':
      return {
        ...withWork(next, item, at),
        steps: patchStepDelta(thread.steps, item),
      };
    case 'PermissionRequest':
      return {
        ...next,
        permissions: replacePermission(thread.permissions, {
          turnId: item.turnId,
          stepId: item.stepId,
          id: item.id,
          options: item.options,
          state: item.state,
          ...(item.workflowSource === undefined ? {} : { workflowSource: item.workflowSource }),
        }),
      };
    // Kept in the Transcript; the thread shows them in later issues.
    case 'Thought':
    case 'ThoughtDelta':
    case 'Plan':
      return withWork(next, item, at);
    case 'Notice':
    case 'Compaction':
    case 'HandoffBoundary':
      return { ...next, asides: putAside(thread, item, seq) };
  }
};

export const permissionMark = (
  step: ThreadStep,
  permissions: ReadonlyArray<ThreadPermission>,
): 'auto' | 'rejected' | null => {
  const request = permissions.find((permission) => permission.stepId === step.id);
  if (request === undefined) return null;
  const { state } = request;
  if (state._tag === 'answered') {
    if (state.by === 'policy') return 'auto';
    const selected = request.options.find((option) => option.id === state.optionId);
    if (
      selected !== undefined &&
      (selected.kind === 'rejectOnce' || selected.kind === 'rejectAlways')
    ) {
      return 'rejected';
    }
  }
  if (state._tag === 'cancelled') return 'rejected';
  return null;
};
/** The work of `turnId`, if the thread has folded any. */
export const turnWork = (thread: Thread, turnId: TurnId): TurnWork | undefined =>
  thread.work.get(turnId);

/** The work of the Turn that is running, if any. */
export const runningWork = (thread: Thread): TurnWork | null => {
  const turnId = thread.running;
  if (turnId === null) return null;
  const work = thread.work.get(turnId);
  return work ?? null;
};

/** `true` when `index` is the last Message of its Turn. */
export const isLastMessageOfTurn = (thread: Thread, index: number): boolean => {
  const message = thread.messages[index];
  if (message === undefined) return false;
  const next = thread.messages[index + 1];
  return next === undefined || next.turnId !== message.turnId;
};

/** Milliseconds as a compact elapsed string: `mm:ss` when under an hour, else `h:mm:ss`. */
export const formatElapsed = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const mmss = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return hours === 0 ? mmss : `${hours}:${mmss}`;
};

/** Compact per-Step duration: `ms` under 1 s, `1.2s` under 10 s, `12s` under 1 min, else `mm:ss` / `h:mm:ss`. */
export const formatStepDuration = (ms: number): string => {
  const clamped = Math.max(0, ms);
  if (clamped < 1_000) return `${Math.round(clamped)}ms`;
  if (clamped < 10_000) return `${(Math.round(clamped / 100) / 10).toFixed(1)}s`;
  if (clamped < 60_000) return `${Math.round(clamped / 1000)}s`;
  return formatElapsed(clamped);
};

/** The target to show in the Ticker for a Step: file path, command, search text, etc. */
export const stepTarget = (step: Step): string => {
  switch (step.kind) {
    case 'read':
    case 'edit':
    case 'delete':
    case 'move':
      return step.files[0] ?? step.title;
    case 'execute':
    case 'search':
    case 'fetch':
    case 'other':
      return step.title;
  }
};

/** The current Plan entry: the first one that is not completed. */
export const currentPlanEntry = (plan: Plan): Plan['entries'][number] | undefined =>
  plan.entries.find((entry) => entry.status !== 'completed') ?? plan.entries.at(-1);

/** How many Plan entries are completed. */
export const completedPlanCount = (plan: Plan): number =>
  plan.entries.filter((entry) => entry.status === 'completed').length;

/** Lines in a diff, preserving repeated lines and their order. */
export const diffLines = (
  before: string | undefined,
  after: string,
): ReadonlyArray<{ mark: '-' | '+' | ' '; text: string }> => {
  const oldLines = before === undefined ? [] : before.split('\n');
  const newLines = after.split('\n');
  const lengths = Array.from({ length: oldLines.length + 1 }, () =>
    Array<number>(newLines.length + 1).fill(0),
  );
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      const row = lengths[i];
      if (row === undefined) continue;
      row[j] =
        oldLines[i] === newLines[j]
          ? 1 + (lengths[i + 1]?.[j + 1] ?? 0)
          : Math.max(lengths[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const result: { mark: '-' | '+' | ' '; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < oldLines.length || j < newLines.length) {
    const oldLine = oldLines[i];
    const newLine = newLines[j];
    if (oldLine !== undefined && oldLine === newLine) {
      result.push({ mark: ' ', text: oldLine });
      i++;
      j++;
    } else if (
      oldLine !== undefined &&
      (newLine === undefined || (lengths[i + 1]?.[j] ?? 0) >= (lengths[i]?.[j + 1] ?? 0))
    ) {
      result.push({ mark: '-', text: oldLine });
      i++;
    } else if (newLine !== undefined) {
      result.push({ mark: '+', text: newLine });
      j++;
    }
  }
  return result;
};

/** Added and removed line counts for a diff, shown as `+a −d`. */
export const diffStats = (
  before: string | undefined,
  after: string,
): { added: number; removed: number } => {
  const lines = diffLines(before, after);
  const added = lines.filter((line) => line.mark === '+').length;
  const removed = lines.filter((line) => line.mark === '-').length;
  return { added, removed };
};

/** Converts a `Diff` payload (`before`/`after`) into a single unified `DiffHunk` for `@ui/diff`. */
export const hunksForDiff = (diff: {
  readonly before?: string;
  readonly after: string;
}): ReadonlyArray<DiffHunk> => {
  let oldLine = 0;
  let newLine = 0;
  const lines: DiffLine[] = diffLines(diff.before, diff.after).map((line) => {
    switch (line.mark) {
      case '-':
        return { kind: 'delete', oldLine: ++oldLine, text: line.text };
      case '+':
        return { kind: 'add', newLine: ++newLine, text: line.text };
      case ' ':
        return { kind: 'context', oldLine: ++oldLine, newLine: ++newLine, text: line.text };
    }
  });
  return [
    {
      header: `@@ -${oldLine === 0 ? 0 : 1},${oldLine} +${newLine === 0 ? 0 : 1},${newLine} @@`,
      lines,
    },
  ];
};

/** A file touched by a Turn's Steps, with combined diff and line stats when available. */
export interface TouchedFile {
  readonly path: string;
  readonly name: string;
  readonly diff: { readonly before?: string; readonly after: string } | null;
  readonly stats: { readonly added: number; readonly removed: number } | null;
}

/** All files touched across a Turn's Steps (from `Step.files` and `Step.diffs`), in order of first touch. */
export const touchedFiles = (work: TurnWork): ReadonlyArray<TouchedFile> => {
  const files = new Map<string, { before?: string; after: string } | null>();
  for (const step of work.steps) {
    for (const path of step.files) {
      if (!files.has(path)) files.set(path, null);
    }
    for (const diff of step.diffs) {
      const previous = files.get(diff.path) ?? null;
      files.set(
        diff.path,
        previous === null
          ? { ...(diff.before === undefined ? {} : { before: diff.before }), after: diff.after }
          : { ...previous, after: diff.after },
      );
    }
  }
  return [...files].map(([path, diff]) => ({
    path,
    name: path.split(/[\\/]/).at(-1) ?? path,
    diff,
    stats: diff === null ? null : diffStats(diff.before, diff.after),
  }));
};

/** `true` when the Step target represents a command or file path rendered in monospace. */
export const isMachineStepTarget = (step: Step): boolean =>
  step.kind === 'execute' ||
  ((step.kind === 'read' ||
    step.kind === 'edit' ||
    step.kind === 'delete' ||
    step.kind === 'move') &&
    step.files.length > 0);

/** Maps a `StepStatus` to the `hlmTraceLine` `status` attribute. */
export const traceStepStatus = (
  status: Step['status'],
): 'running' | 'error' | 'pending' | undefined => {
  switch (status) {
    case 'running':
      return 'running';
    case 'failed':
      return 'error';
    case 'pending':
      return 'pending';
    case 'done':
    case 'cancelled':
      return undefined;
  }
};

/** All changed files across a Turn's Steps, with their diffs. */
export const changedFiles = (
  work: TurnWork,
): ReadonlyArray<{ path: string; diff: { before?: string; after: string } }> => {
  const files = new Map<string, { before?: string; after: string }>();
  for (const step of work.steps) {
    for (const diff of step.diffs) {
      const previous = files.get(diff.path);
      files.set(diff.path, previous === undefined ? diff : { ...previous, after: diff.after });
    }
  }
  return [...files].map(([path, diff]) => ({ path, diff }));
};

/** The kind of Step as a presentational label for tooltips / accessible names. */
export const stepKindLabel = (kind: StepKind): string => {
  switch (kind) {
    case 'read':
      return $localize`Reading`;
    case 'edit':
      return $localize`Editing`;
    case 'delete':
      return $localize`Deleting`;
    case 'move':
      return $localize`Moving`;
    case 'search':
      return $localize`Searching`;
    case 'execute':
      return $localize`Running`;
    case 'fetch':
      return $localize`Fetching`;
    case 'other':
      return $localize`Working`;
  }
};

/** A readable activity label for the Ticker's accessible name. */
export const activityLabel = (activity: TurnActivity): string => {
  switch (activity) {
    case 'starting':
      return $localize`Starting`;
    case 'thinking':
      return $localize`Thinking`;
    case 'step':
      return $localize`Working`;
    case 'writing':
      return $localize`Writing`;
  }
};

/** One visual row in the thread: a Message, a Ticker, an aside, a Receipt, an outcome line, or a Fork marker. */
export type ThreadRow =
  | { readonly type: 'message'; readonly message: ThreadMessage }
  | { readonly type: 'ticker'; readonly turnId: TurnId }
  | { readonly type: 'aside'; readonly aside: ThreadAside }
  | { readonly type: 'receipt'; readonly turnId: TurnId }
  | {
      readonly type: 'workers';
      readonly turnId: TurnId;
      readonly workers: ReadonlyArray<WorkerInfo>;
    }
  | { readonly type: 'outcome'; readonly turnId: TurnId; readonly outcome: TurnOutcome }
  | { readonly type: 'verifyAgain'; readonly turnId: TurnId; readonly originalTurnId: TurnId }
  | { readonly type: 'fork'; readonly turnId: TurnId; readonly fork: ForkTarget };

/** `true` when a later user Message belongs to the same Turn (a Steer joined it). */
const hasLaterUserMessage = (thread: Thread, index: number): boolean => {
  const message = thread.messages[index];
  if (message === undefined) return false;
  return thread.messages
    .slice(index + 1)
    .some((later) => later.role === 'user' && later.turnId === message.turnId);
};

const appendTurnEndRows = (
  rows: ThreadRow[],
  thread: Thread,
  turnId: TurnId,
  forks: ReadonlyArray<ForkTarget>,
): void => {
  const outcome = thread.outcomes.get(turnId);
  if (outcome !== undefined && outcome._tag !== 'done') {
    rows.push({ type: 'outcome', turnId, outcome });
  }
  const retry = thread.live?.verificationRetries?.find((choice) => choice.turnId === turnId);
  if (retry !== undefined) rows.push({ type: 'verifyAgain', ...retry });
  const work = thread.work.get(turnId);
  if (work !== undefined && work.endedAt !== null) {
    rows.push({ type: 'receipt', turnId });
  }
  const workers = (thread.live?.workers ?? []).filter((worker) => worker.turnId === turnId);
  if (workers.length > 0) rows.push({ type: 'workers', turnId, workers });
  for (const fork of forks) {
    if (fork.sourceTurnId === turnId) {
      rows.push({ type: 'fork', turnId, fork });
    }
  }
};

/** The thread flattened into rows, in the order they appear on screen. */
export const threadRows = (
  thread: Thread,
  forks: ReadonlyArray<ForkTarget> = [],
): ReadonlyArray<ThreadRow> => {
  const rows: ThreadRow[] = [];
  const emittedTurns = new Set<TurnId>();
  for (const aside of thread.asides) {
    if (aside.afterMessage === null) rows.push({ type: 'aside', aside });
  }
  for (let i = 0; i < thread.messages.length; i++) {
    let message = thread.messages[i];
    if (message === undefined) continue;
    const turnOfMessage = message.turnId;
    // Long Turns fold their older updates one by one instead, so they stay separate rows.
    if (
      message.role === 'agent' &&
      thread.messages.filter((m) => m.role === 'agent' && m.turnId === turnOfMessage).length <= 5
    ) {
      const ids = [message.id];
      let text = message.text;
      let next = thread.messages[i + 1];
      while (
        next !== undefined &&
        next.role === 'agent' &&
        next.turnId === message.turnId &&
        next.from === undefined &&
        message.from === undefined &&
        next.images.length === 0 &&
        !thread.asides.some((aside) => aside.afterMessage === thread.messages[i]?.id)
      ) {
        ids.push(next.id);
        text = text.trim() === '' ? next.text : `${text}\n\n${next.text}`;
        i++;
        next = thread.messages[i + 1];
      }
      if (ids.length > 1) message = { ...message, text, mergedIds: ids };
    }
    emittedTurns.add(message.turnId);
    rows.push({ type: 'message', message });
    if (
      message.role === 'user' &&
      thread.running === message.turnId &&
      !hasLaterUserMessage(thread, i)
    ) {
      rows.push({ type: 'ticker', turnId: message.turnId });
    }
    const afterMessageAsides = thread.asides.filter(
      (aside) => aside.afterMessage === thread.messages[i]?.id,
    );
    for (const aside of afterMessageAsides) {
      if (aside.item._tag === 'Notice') rows.push({ type: 'aside', aside });
    }
    if (isLastMessageOfTurn(thread, i)) {
      appendTurnEndRows(rows, thread, message.turnId, forks);
    }
    for (const aside of afterMessageAsides) {
      if (aside.item._tag !== 'Notice') rows.push({ type: 'aside', aside });
    }
  }
  for (const turnId of thread.outcomes.keys()) {
    if (!emittedTurns.has(turnId)) {
      emittedTurns.add(turnId);
      appendTurnEndRows(rows, thread, turnId, forks);
    }
  }
  if (thread.running !== null && !emittedTurns.has(thread.running)) {
    rows.push({ type: 'ticker', turnId: thread.running });
  }
  return rows;
};
