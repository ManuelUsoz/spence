import type { DiffHunk, DiffLine } from '@ui/diff';
import { capOutputTail } from '../../../shared/sessions/output-tail';
import type { PermissionMode } from '../../../shared/projects/projects.rpc';
import type { WorkflowKind } from '../../../shared/settings/settings.rpc';
import type {
  ContextCleared,
  ForkTarget,
  GitContextPart,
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
  SessionContextPart,
  SessionId,
  SessionStreamItem,
  Step,
  StepDelta,
  StepId,
  StepKind,
  TranscriptItem,
  PermissionOption,
  PermissionRequest,
  PermissionRequestId,
  PermissionState,
  PullRequestPart,
  QuotePart,
  TerminalContextPart,
  TurnContextUsage,
  TurnId,
  TurnOutcome,
  TurnUsage,
  WorkerInfo,
} from '../../../shared/sessions/sessions.rpc';

/**
 * Routine local Worker/Agent replies back into a Session stay hidden from the chat thread,
 * while prompts from a Session's own Parent, messages needing the user's answer,
 * person-sent messages, and cross-device messages remain visible.
 */
export const isHiddenWorkerMessage = (
  sender: MessageSender | undefined,
  parentSessionId?: SessionId,
): boolean =>
  sender !== undefined &&
  sender.device === undefined &&
  sender.needsUser !== true &&
  sender.by !== 'person' &&
  (parentSessionId === undefined || sender.sessionId !== parentSessionId);

/** What a Turn is doing right now, for the Ticker. */
export type TurnActivity = 'starting' | 'thinking' | 'step' | 'writing';

/** A Turn's work beside its Messages: what the Ticker shows while it runs and the Receipt folds when it ends. */
export interface TurnWork {
  readonly startedAt: number;
  readonly endedAt: number | null;
  /** Timestamp of the most recent progress event in this Turn (Thought, Step, Message, or Plan). */
  readonly lastActivityAt: number;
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
  /** Comparable Context usage readings before and during the finished Turn, when available. */
  readonly contextUsage?: TurnContextUsage;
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
  readonly sessionContexts: ReadonlyArray<SessionContextPart>;
  readonly gitContexts: ReadonlyArray<GitContextPart>;
  readonly terminalContexts: ReadonlyArray<TerminalContextPart>;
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
  lastActivityAt: at,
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

const patchStepDelta = (steps: ReadonlyArray<Step>, delta: StepDelta): ReadonlyArray<Step> => {
  const lastIndex = steps.length - 1;
  const last = steps[lastIndex];
  if (last !== undefined && last.id === delta.id) {
    const next = steps.slice();
    next[lastIndex] = applyStepDelta(last, delta);
    return next;
  }
  const index = steps.findIndex((known) => known.id === delta.id);
  if (index === -1) return steps;
  const target = steps[index];
  if (target === undefined) return steps;
  const next = steps.slice();
  next[index] = applyStepDelta(target, delta);
  return next;
};

/** The Turn's work after one Transcript item that happened at `at`. */
const foldWork = (work: TurnWork, item: TranscriptItem, at: number): TurnWork => {
  switch (item._tag) {
    case 'Thought':
      return { ...think(work, at, item.text, '\n\n'), lastActivityAt: at };
    case 'ThoughtDelta':
      return { ...think(work, at, item.text, ''), lastActivityAt: at };
    case 'Step':
      return {
        ...stopThinking(work, at),
        steps: putStep(work.steps, item),
        activity: 'step',
        lastActivityAt: at,
      };
    case 'StepDelta': {
      const steps = patchStepDelta(work.steps, item);
      return steps === work.steps
        ? { ...work, lastActivityAt: at }
        : { ...work, steps, lastActivityAt: at };
    }
    case 'Message':
    case 'MessageDelta':
      if (work.activity === 'writing' && work.thinkingSince === null) {
        return work.lastActivityAt === at ? work : { ...work, lastActivityAt: at };
      }
      return { ...stopThinking(work, at), activity: 'writing', lastActivityAt: at };
    case 'Plan':
      return { ...work, plan: item, lastActivityAt: at };
    case 'TurnEnded':
      return {
        ...stopThinking(work, at),
        endedAt: at,
        ...(item.usage === undefined ? {} : { usage: item.usage }),
        ...(item.contextUsage === undefined ? {} : { contextUsage: item.contextUsage }),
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
    case 'MessageDelta': {
      const last = thread.messages.at(-1);
      if (last !== undefined && last.id === item.id) {
        return last.role === 'agent' ? thread.running : null;
      }
      return thread.messages.some((message) => message.id === item.id && message.role === 'agent')
        ? thread.running
        : null;
    }
    case 'StepDelta': {
      const last = thread.steps.at(-1);
      if (last !== undefined && last.id === item.id) return last.turnId;
      return thread.steps.find((step) => step.id === item.id)?.turnId ?? thread.running;
    }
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
  const updated = foldWork(work, item, at);
  if (updated === work) return thread;
  return { ...thread, work: new Map(thread.work).set(turnId, updated) };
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

const patchMessageDelta = (
  messages: ReadonlyArray<ThreadMessage>,
  id: MessageId,
  text: string,
): ReadonlyArray<ThreadMessage> => {
  const lastIndex = messages.length - 1;
  const last = messages[lastIndex];
  if (last !== undefined && last.id === id) {
    const next = messages.slice();
    next[lastIndex] = { ...last, text: last.text + text };
    return next;
  }
  const index = messages.findIndex((message) => message.id === id);
  if (index === -1) return messages;
  const target = messages[index];
  if (target === undefined) return messages;
  const next = messages.slice();
  next[index] = { ...target, text: target.text + text };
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
    return foldThreadBatch(
      base,
      streamed.events.map((event) => ({ _tag: 'Transcript', event }) as const),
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
            sessionContexts: item.parts.filter(
              (part): part is SessionContextPart => part._tag === 'sessionContext',
            ),
            gitContexts: item.parts.filter(
              (part): part is GitContextPart => part._tag === 'gitContext',
            ),
            terminalContexts: item.parts.filter(
              (part): part is TerminalContextPart => part._tag === 'terminalContext',
            ),
            quotes: item.parts.filter((part): part is QuotePart => part._tag === 'quote'),
            steer: item.steer === true,
            ...(item.from === undefined ? {} : { from: item.from }),
          },
        ],
      };
    case 'MessageDelta':
      return {
        ...withWork(next, item, at),
        messages: patchMessageDelta(thread.messages, item.id, item.text),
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

/**
 * Folds a batch of stream items into `thread` in O(items) with at most one copy of each modified collection,
 * producing an immutable `Thread` identical to reducing `foldThread` over `items`.
 */
export const foldThreadBatch = (
  thread: Thread,
  items: ReadonlyArray<SessionStreamItem>,
): Thread => {
  if (items.length === 0) return thread;
  if (items.length === 1) {
    const only = items[0];
    return only === undefined ? thread : foldThread(thread, only);
  }

  let live = thread.live;
  let permissionMode = thread.permissionMode;
  let running = thread.running;
  let lastSeq = thread.lastSeq;
  let generation = thread.generation;

  let messages: Array<ThreadMessage> | null = null;
  let outcomes: Map<TurnId, TurnOutcome> | null = null;
  let dividers: Array<ThreadDivider> | null = null;
  let steps: Array<ThreadStep> | null = null;
  let permissions: Array<ThreadPermission> | null = null;
  let work: Map<TurnId, TurnWork> | null = null;
  let asides: Array<ThreadAside> | null = null;

  let msgIndexById: Map<MessageId, number> | null = null;
  let stepIndexById: Map<StepId, number> | null = null;
  let permIndexById: Map<PermissionRequestId, number> | null = null;
  let asideIndexByKey: Map<string, number> | null = null;
  let mutated = false;

  const ensureMessages = (): Array<ThreadMessage> => {
    if (messages === null) messages = thread.messages.slice();
    return messages;
  };
  const currentMessages = (): ReadonlyArray<ThreadMessage> => messages ?? thread.messages;

  const ensureSteps = (): Array<ThreadStep> => {
    if (steps === null) steps = thread.steps.slice();
    return steps;
  };
  const currentSteps = (): ReadonlyArray<ThreadStep> => steps ?? thread.steps;

  const ensureWork = (): Map<TurnId, TurnWork> => {
    if (work === null) work = new Map(thread.work);
    return work;
  };
  const currentWork = (): ReadonlyMap<TurnId, TurnWork> => work ?? thread.work;

  const ensureOutcomes = (): Map<TurnId, TurnOutcome> => {
    if (outcomes === null) outcomes = new Map(thread.outcomes);
    return outcomes;
  };

  const ensureDividers = (): Array<ThreadDivider> => {
    if (dividers === null) dividers = thread.dividers.slice();
    return dividers;
  };

  const ensurePermissions = (): Array<ThreadPermission> => {
    if (permissions === null) permissions = thread.permissions.slice();
    return permissions;
  };

  const ensureAsides = (): Array<ThreadAside> => {
    if (asides === null) asides = thread.asides.slice();
    return asides;
  };

  const findMessageIndex = (id: MessageId): number => {
    const list = currentMessages();
    const lastIdx = list.length - 1;
    if (lastIdx >= 0 && list[lastIdx]?.id === id) return lastIdx;
    if (msgIndexById === null) {
      msgIndexById = new Map();
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m !== undefined) msgIndexById.set(m.id, i);
      }
    }
    return msgIndexById.get(id) ?? -1;
  };

  const findStepIndex = (id: StepId): number => {
    const list = currentSteps();
    const lastIdx = list.length - 1;
    if (lastIdx >= 0 && list[lastIdx]?.id === id) return lastIdx;
    if (stepIndexById === null) {
      stepIndexById = new Map();
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s !== undefined) stepIndexById.set(s.id, i);
      }
    }
    return stepIndexById.get(id) ?? -1;
  };

  const applyWorkItem = (item: TranscriptItem, at: number): void => {
    if (item._tag === 'TurnStarted') {
      ensureWork().set(item.turnId, startWork(at, item.workflow));
      return;
    }
    let turnId: TurnId | null = null;
    switch (item._tag) {
      case 'TurnEnded':
      case 'Thought':
      case 'Step':
        turnId = item.turnId;
        break;
      case 'Message':
        turnId = item.role === 'agent' ? item.turnId : null;
        break;
      case 'MessageDelta': {
        const idx = findMessageIndex(item.id);
        const msg = idx === -1 ? undefined : currentMessages()[idx];
        turnId = msg !== undefined && msg.role === 'agent' ? running : null;
        break;
      }
      case 'StepDelta': {
        const idx = findStepIndex(item.id);
        const step = idx === -1 ? undefined : currentSteps()[idx];
        turnId = step?.turnId ?? running;
        break;
      }
      case 'ThoughtDelta':
      case 'Plan':
        turnId = running;
        break;
      case 'PermissionRequest':
      case 'Compaction':
      case 'Notice':
      case 'ContextCleared':
      case 'HandoffBoundary':
        turnId = null;
        break;
    }
    if (turnId === null) return;
    const existing = currentWork().get(turnId);
    if (existing === undefined) return;
    const updated = foldWork(existing, item, at);
    if (updated !== existing) {
      ensureWork().set(turnId, updated);
    }
  };

  const applyEvent = (seq: number, at: number, item: TranscriptItem): void => {
    if (seq <= lastSeq) return;
    lastSeq = seq;
    mutated = true;
    switch (item._tag) {
      case 'TurnStarted':
        applyWorkItem(item, at);
        running = item.turnId;
        return;
      case 'TurnEnded': {
        applyWorkItem(item, at);
        const duplicateDetail =
          item.outcome._tag === 'failed' && item.outcome.reason === 'agentError'
            ? item.outcome.detail.trim()
            : null;
        const list = currentMessages();
        const last = list.at(-1);
        if (
          duplicateDetail !== null &&
          duplicateDetail.length > 0 &&
          last !== undefined &&
          last.turnId === item.turnId &&
          last.role === 'agent' &&
          last.images.length === 0 &&
          last.text.trim() === duplicateDetail
        ) {
          const popped = ensureMessages().pop();
          if (popped !== undefined && msgIndexById !== null) msgIndexById.delete(popped.id);
        }
        if (running === item.turnId) running = null;
        ensureOutcomes().set(item.turnId, item.outcome);
        return;
      }
      case 'Message': {
        applyWorkItem(item, at);
        const nextMsg: ThreadMessage = {
          id: item.id,
          turnId: item.turnId,
          role: item.role,
          text: textOf(item.parts),
          images: imagesOf(item.parts),
          pullRequests: item.parts.filter(
            (part): part is PullRequestPart => part._tag === 'pullRequest',
          ),
          issues: item.parts.filter((part): part is IssuePart => part._tag === 'issue'),
          sessionContexts: item.parts.filter(
            (part): part is SessionContextPart => part._tag === 'sessionContext',
          ),
          gitContexts: item.parts.filter(
            (part): part is GitContextPart => part._tag === 'gitContext',
          ),
          terminalContexts: item.parts.filter(
            (part): part is TerminalContextPart => part._tag === 'terminalContext',
          ),
          quotes: item.parts.filter((part): part is QuotePart => part._tag === 'quote'),
          steer: item.steer === true,
          ...(item.from === undefined ? {} : { from: item.from }),
        };
        const arr = ensureMessages();
        const idx = arr.length;
        arr.push(nextMsg);
        if (msgIndexById !== null) msgIndexById.set(nextMsg.id, idx);
        return;
      }
      case 'MessageDelta': {
        applyWorkItem(item, at);
        const idx = findMessageIndex(item.id);
        if (idx !== -1) {
          const arr = ensureMessages();
          const target = arr[idx];
          if (target !== undefined) {
            arr[idx] = { ...target, text: target.text + item.text };
          }
        }
        return;
      }
      case 'ContextCleared':
        ensureDividers().push({ beforeIndex: currentMessages().length, reason: item.reason });
        return;
      case 'Step': {
        applyWorkItem(item, at);
        const idx = findStepIndex(item.id);
        const arr = ensureSteps();
        if (idx === -1) {
          const newIdx = arr.length;
          arr.push(item);
          if (stepIndexById !== null) stepIndexById.set(item.id, newIdx);
        } else {
          arr[idx] = mergeIncomingStep(arr[idx], item);
        }
        return;
      }
      case 'StepDelta': {
        applyWorkItem(item, at);
        const idx = findStepIndex(item.id);
        if (idx !== -1) {
          const arr = ensureSteps();
          const target = arr[idx];
          if (target !== undefined) arr[idx] = applyStepDelta(target, item);
        }
        return;
      }
      case 'PermissionRequest': {
        const req: ThreadPermission = {
          turnId: item.turnId,
          stepId: item.stepId,
          id: item.id,
          options: item.options,
          state: item.state,
          ...(item.workflowSource === undefined ? {} : { workflowSource: item.workflowSource }),
        };
        const arr = ensurePermissions();
        if (permIndexById === null) {
          permIndexById = new Map();
          for (let i = 0; i < arr.length; i++) {
            const p = arr[i];
            if (p !== undefined) permIndexById.set(p.id, i);
          }
        }
        const idx = permIndexById.get(req.id);
        if (idx === undefined) {
          permIndexById.set(req.id, arr.length);
          arr.push(req);
        } else {
          arr[idx] = req;
        }
        return;
      }
      case 'Thought':
      case 'ThoughtDelta':
      case 'Plan':
        applyWorkItem(item, at);
        return;
      case 'Notice':
      case 'Compaction':
      case 'HandoffBoundary': {
        const key =
          item._tag === 'Compaction'
            ? item.id
            : item._tag === 'HandoffBoundary'
              ? `handoff-${seq}`
              : `notice-${seq}`;
        const arr = ensureAsides();
        if (asideIndexByKey === null) {
          asideIndexByKey = new Map();
          for (let i = 0; i < arr.length; i++) {
            const a = arr[i];
            if (a !== undefined) asideIndexByKey.set(a.key, i);
          }
        }
        const idx = asideIndexByKey.get(key);
        if (idx !== undefined) {
          const existing = arr[idx];
          if (existing !== undefined) arr[idx] = { ...existing, item };
        } else {
          asideIndexByKey.set(key, arr.length);
          arr.push({ key, afterMessage: currentMessages().at(-1)?.id ?? null, item });
        }
        return;
      }
    }
  };

  for (const streamed of items) {
    if (streamed._tag === 'Live') {
      live = streamed.state;
      permissionMode = streamed.state.options.permissionMode;
      mutated = true;
    } else if (streamed._tag === 'TranscriptReset') {
      messages = [];
      outcomes = new Map();
      dividers = [];
      steps = [];
      permissions = [];
      work = new Map();
      asides = [];
      msgIndexById = new Map();
      stepIndexById = new Map();
      permIndexById = new Map();
      asideIndexByKey = new Map();
      running = null;
      lastSeq = 0;
      generation = streamed.generation;
      mutated = true;
      for (const event of streamed.events) {
        applyEvent(event.seq, event.at, event.item);
      }
    } else {
      applyEvent(streamed.event.seq, streamed.event.at, streamed.event.item);
    }
  }

  if (!mutated) return thread;
  return {
    live,
    permissionMode,
    messages: messages ?? thread.messages,
    running,
    outcomes: outcomes ?? thread.outcomes,
    dividers: dividers ?? thread.dividers,
    steps: steps ?? thread.steps,
    permissions: permissions ?? thread.permissions,
    lastSeq,
    generation,
    work: work ?? thread.work,
    asides: asides ?? thread.asides,
  };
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

const MAX_LCS_CELLS = 250_000;

/** Lines in a diff, preserving repeated lines and their order. */
export const diffLines = (
  before: string | undefined,
  after: string,
): ReadonlyArray<{ mark: '-' | '+' | ' '; text: string }> => {
  const oldLines = before === undefined ? [] : before.split('\n');
  const newLines = after.split('\n');

  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const result: { mark: '-' | '+' | ' '; text: string }[] = [];
  for (let p = 0; p < prefix; p++) {
    const text = oldLines[p];
    if (text !== undefined) result.push({ mark: ' ', text });
  }

  const midOldLen = oldEnd - prefix;
  const midNewLen = newEnd - prefix;

  if (midOldLen === 0) {
    for (let j = prefix; j < newEnd; j++) {
      const text = newLines[j];
      if (text !== undefined) result.push({ mark: '+', text });
    }
  } else if (midNewLen === 0) {
    for (let i = prefix; i < oldEnd; i++) {
      const text = oldLines[i];
      if (text !== undefined) result.push({ mark: '-', text });
    }
  } else if (midOldLen * midNewLen > MAX_LCS_CELLS) {
    for (let i = prefix; i < oldEnd; i++) {
      const text = oldLines[i];
      if (text !== undefined) result.push({ mark: '-', text });
    }
    for (let j = prefix; j < newEnd; j++) {
      const text = newLines[j];
      if (text !== undefined) result.push({ mark: '+', text });
    }
  } else {
    const stride = midNewLen + 1;
    const lengths = new Int32Array((midOldLen + 1) * stride);
    for (let i = midOldLen - 1; i >= 0; i--) {
      const oldLine = oldLines[prefix + i];
      const rowOffset = i * stride;
      const nextRowOffset = (i + 1) * stride;
      for (let j = midNewLen - 1; j >= 0; j--) {
        lengths[rowOffset + j] =
          oldLine === newLines[prefix + j]
            ? 1 + (lengths[nextRowOffset + j + 1] ?? 0)
            : Math.max(lengths[nextRowOffset + j] ?? 0, lengths[rowOffset + j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midOldLen || j < midNewLen) {
      const oldLine = i < midOldLen ? oldLines[prefix + i] : undefined;
      const newLine = j < midNewLen ? newLines[prefix + j] : undefined;
      if (oldLine !== undefined && oldLine === newLine) {
        result.push({ mark: ' ', text: oldLine });
        i++;
        j++;
      } else if (
        oldLine !== undefined &&
        (newLine === undefined ||
          (lengths[(i + 1) * stride + j] ?? 0) >= (lengths[i * stride + j + 1] ?? 0))
      ) {
        result.push({ mark: '-', text: oldLine });
        i++;
      } else if (newLine !== undefined) {
        result.push({ mark: '+', text: newLine });
        j++;
      }
    }
  }

  for (let s = oldEnd; s < oldLines.length; s++) {
    const text = oldLines[s];
    if (text !== undefined) result.push({ mark: ' ', text });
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

/** The path of the most recently edited file (with a diff) in a Turn, or `null` if none. */
export const latestEditedFilePath = (work: TurnWork): string | null => {
  let latest: string | null = null;
  for (const step of work.steps) {
    for (const diff of step.diffs) {
      latest = diff.path;
    }
  }
  return latest;
};

/** One Turn that produced file diffs, numbered by its position in the Session's work map. */
export interface SessionDiffTurn {
  readonly turnId: TurnId;
  readonly turnNumber: number;
  readonly work: TurnWork;
  readonly running: boolean;
}

/** Ordered list of Turns in the Session that have at least one file diff. */
export const sessionDiffTurns = (thread: Thread): ReadonlyArray<SessionDiffTurn> => {
  const result: Array<SessionDiffTurn> = [];
  let turnNumber = 0;
  for (const [turnId, work] of thread.work) {
    turnNumber++;
    if (work.steps.some((step) => step.diffs.length > 0)) {
      result.push({
        turnId,
        turnNumber,
        work,
        running: thread.running === turnId,
      });
    }
  }
  return result;
};

/**
 * Cumulative net diff across all Turns in `turns`: keeps the earliest `before` and latest `after`
 * per file path, excluding files whose net diff returned to the original content.
 */
export const sessionTotalFiles = (
  turns: ReadonlyArray<SessionDiffTurn>,
): ReadonlyArray<TouchedFile> => {
  const files = new Map<string, { before?: string; after: string }>();
  for (const turn of turns) {
    for (const step of turn.work.steps) {
      for (const diff of step.diffs) {
        const previous = files.get(diff.path);
        files.set(
          diff.path,
          previous === undefined
            ? { ...(diff.before === undefined ? {} : { before: diff.before }), after: diff.after }
            : { ...previous, after: diff.after },
        );
      }
    }
  }
  const result: Array<TouchedFile> = [];
  for (const [path, diff] of files) {
    if (diff.before !== undefined && diff.before === diff.after) continue;
    result.push({
      path,
      name: path.split(/[\\/]/).at(-1) ?? path,
      diff,
      stats: diffStats(diff.before, diff.after),
    });
  }
  return result;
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

const appendTurnEndRows = (
  rows: ThreadRow[],
  thread: Thread,
  turnId: TurnId,
  retryByTurn: ReadonlyMap<TurnId, { readonly turnId: TurnId; readonly originalTurnId: TurnId }>,
  workersByTurn: ReadonlyMap<TurnId, ReadonlyArray<WorkerInfo>>,
  forksByTurn: ReadonlyMap<TurnId, ReadonlyArray<ForkTarget>>,
): void => {
  const outcome = thread.outcomes.get(turnId);
  if (outcome !== undefined && outcome._tag !== 'done') {
    rows.push({ type: 'outcome', turnId, outcome });
  }
  const retry = retryByTurn.get(turnId);
  if (retry !== undefined) rows.push({ type: 'verifyAgain', ...retry });
  const work = thread.work.get(turnId);
  if (work !== undefined && work.endedAt !== null) {
    rows.push({ type: 'receipt', turnId });
  }
  const workers = workersByTurn.get(turnId);
  if (workers !== undefined && workers.length > 0) rows.push({ type: 'workers', turnId, workers });
  const turnForks = forksByTurn.get(turnId);
  if (turnForks !== undefined) {
    for (const fork of turnForks) {
      rows.push({ type: 'fork', turnId, fork });
    }
  }
};

/** The thread flattened into rows, in the order they appear on screen. */
export const threadRows = (
  thread: Thread,
  forks: ReadonlyArray<ForkTarget> = [],
): ReadonlyArray<ThreadRow> => {
  const agentCountByTurn = new Map<TurnId, number>();
  const lastUserIndexByTurn = new Map<TurnId, number>();
  for (let i = 0; i < thread.messages.length; i++) {
    const msg = thread.messages[i];
    if (msg === undefined) continue;
    if (msg.role === 'agent') {
      agentCountByTurn.set(msg.turnId, (agentCountByTurn.get(msg.turnId) ?? 0) + 1);
    } else {
      lastUserIndexByTurn.set(msg.turnId, i);
    }
  }

  const hiddenTurnIds = new Set<TurnId>();
  const asidesByAfterMessage = new Map<MessageId | null, ThreadAside[]>();
  for (const aside of thread.asides) {
    if (
      aside.item._tag === 'HandoffBoundary' &&
      aside.item.kind === 'fork' &&
      aside.item.ackTurnId !== undefined
    ) {
      hiddenTurnIds.add(aside.item.ackTurnId);
    }
    const list = asidesByAfterMessage.get(aside.afterMessage);
    if (list === undefined) {
      asidesByAfterMessage.set(aside.afterMessage, [aside]);
    } else {
      list.push(aside);
    }
  }

  const retryByTurn = new Map<
    TurnId,
    { readonly turnId: TurnId; readonly originalTurnId: TurnId }
  >();
  for (const retry of thread.live?.verificationRetries ?? []) {
    if (!retryByTurn.has(retry.turnId)) retryByTurn.set(retry.turnId, retry);
  }

  const workersByTurn = new Map<TurnId, WorkerInfo[]>();
  for (const worker of thread.live?.workers ?? []) {
    if (worker.turnId === undefined) continue;
    const list = workersByTurn.get(worker.turnId);
    if (list === undefined) {
      workersByTurn.set(worker.turnId, [worker]);
    } else {
      list.push(worker);
    }
  }

  const forksByTurn = new Map<TurnId, ForkTarget[]>();
  for (const fork of forks) {
    const list = forksByTurn.get(fork.sourceTurnId);
    if (list === undefined) {
      forksByTurn.set(fork.sourceTurnId, [fork]);
    } else {
      list.push(fork);
    }
  }

  const rows: ThreadRow[] = [];
  const emittedTurns = new Set<TurnId>();
  const endedTurns = new Set<TurnId>();
  const lastIndexByTurn = new Map<TurnId, number>();
  for (let i = 0; i < thread.messages.length; i++) {
    const msg = thread.messages[i];
    if (msg !== undefined && !hiddenTurnIds.has(msg.turnId)) {
      lastIndexByTurn.set(msg.turnId, i);
    }
  }
  const leadingAsides = asidesByAfterMessage.get(null);
  if (leadingAsides !== undefined) {
    for (const aside of leadingAsides) {
      rows.push({ type: 'aside', aside });
    }
  }

  for (let i = 0; i < thread.messages.length; i++) {
    let message = thread.messages[i];
    if (message === undefined) continue;
    if (hiddenTurnIds.has(message.turnId)) {
      emittedTurns.add(message.turnId);
      continue;
    }
    const turnOfMessage = message.turnId;
    // Long Turns fold their older updates one by one instead, so they stay separate rows.
    if (message.role === 'agent' && (agentCountByTurn.get(turnOfMessage) ?? 0) <= 5) {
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
        !asidesByAfterMessage.has(thread.messages[i]?.id ?? null)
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
      lastUserIndexByTurn.get(message.turnId) === i
    ) {
      rows.push({ type: 'ticker', turnId: message.turnId });
    }
    const afterMessageAsides = asidesByAfterMessage.get(thread.messages[i]?.id ?? null);
    if (afterMessageAsides !== undefined) {
      for (const aside of afterMessageAsides) {
        if (aside.item._tag === 'Notice') rows.push({ type: 'aside', aside });
      }
    }
    if (lastIndexByTurn.get(message.turnId) === i && !endedTurns.has(message.turnId)) {
      endedTurns.add(message.turnId);
      appendTurnEndRows(rows, thread, message.turnId, retryByTurn, workersByTurn, forksByTurn);
    }
    if (afterMessageAsides !== undefined) {
      for (const aside of afterMessageAsides) {
        if (aside.item._tag !== 'Notice') rows.push({ type: 'aside', aside });
      }
    }
  }
  for (const turnId of thread.outcomes.keys()) {
    if (!emittedTurns.has(turnId) && !hiddenTurnIds.has(turnId) && !endedTurns.has(turnId)) {
      emittedTurns.add(turnId);
      endedTurns.add(turnId);
      appendTurnEndRows(rows, thread, turnId, retryByTurn, workersByTurn, forksByTurn);
    }
  }
  if (thread.running !== null && !emittedTurns.has(thread.running)) {
    rows.push({ type: 'ticker', turnId: thread.running });
  }
  return rows;
};
