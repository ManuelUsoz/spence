import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import {
  AgentDefault,
  AgentId,
  Effort,
  EffortDefault,
  Model,
  ModelDefault,
} from '../agents/agents.rpc';
import { PermissionMode, ProjectId, Timestamp } from '../projects/projects.rpc';
import {
  ContextNudgeThreshold,
  ContextPolicy,
  ContextPolicyAction,
  DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  DEFAULT_CONTEXT_POLICY,
  resolveContextPolicy,
} from './context-policy';
import { DEFAULT_SIDEBAR_GROUPING, SidebarGroupingMode } from './sidebar-grouping';

export {
  AgentDefault,
  ContextNudgeThreshold,
  ContextPolicy,
  ContextPolicyAction,
  DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  DEFAULT_CONTEXT_POLICY,
  DEFAULT_SIDEBAR_GROUPING,
  EffortDefault,
  ModelDefault,
  SidebarGroupingMode,
  resolveContextPolicy,
};

/** The Language Setting: `system` follows the OS languages (see `pickLocale` in main). */
export const Language = Schema.Literals(['system', 'en', 'es']).annotate({
  identifier: 'Language',
});
export type Language = typeof Language.Type;

/** The Theme Setting: `system` follows the OS appearance live. */
export const Theme = Schema.Literals(['system', 'light', 'dark']).annotate({ identifier: 'Theme' });
export type Theme = typeof Theme.Type;

/** How a Session workspace is presented: `chat` (thread + composer) or `flow` (Flow canvas + composer). */
export const ViewMode = Schema.Literals(['chat', 'flow']).annotate({ identifier: 'ViewMode' });
export type ViewMode = typeof ViewMode.Type;
export const DEFAULT_VIEW_MODE: ViewMode = 'chat';

/** The Font preset Setting: one named pairing of Titles, Interface and Code fonts. soft-serif is the default. */
export const FontPreset = Schema.Literals([
  'goeist',
  'inter',
  'editorial',
  'plex',
  'literary',
  'soft-serif',
]).annotate({ identifier: 'FontPreset' });
export type FontPreset = typeof FontPreset.Type;

/** The shared image defaults to the first imported wallpaper when no ID is selected. */
export const DEFAULT_WALLPAPER_ID = '';

/** How Session chat backgrounds are chosen: per-Session gallery rotation, one shared image, or solid theme color. */
export const ChatBackgroundMode = Schema.Literals(['different', 'same', 'solid']).annotate({
  identifier: 'ChatBackgroundMode',
});
export type ChatBackgroundMode = typeof ChatBackgroundMode.Type;

/** A user-imported Session wallpaper stored as base64 image data in Settings. */
export const CustomWallpaper = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  data: Schema.String,
}).annotate({ identifier: 'CustomWallpaper' });
export type CustomWallpaper = typeof CustomWallpaper.Type;

/**
 * What the Composer's send does while a Turn runs: `queue` lines the Message up for when the Turn ends, `steer`
 * sends it now into the running Turn. The default of the Composer's send mode chip.
 */
export const SendMode = Schema.Literals(['queue', 'steer']).annotate({ identifier: 'SendMode' });
export type SendMode = typeof SendMode.Type;

/**
 * Which subagents an Agent launches from a Session: 'workers' are Spence Workers (the `delegate` tool of the Spence
 * MCP server: their own writable Sessions), 'native' leaves the Agent its own subagent tool.
 */
export const SubagentMode = Schema.Literals(['workers', 'native']).annotate({
  identifier: 'SubagentMode',
});
export type SubagentMode = typeof SubagentMode.Type;

export const ProjectOrder = Schema.Struct({
  by: Schema.Literals(['lastUsed', 'name']),
  direction: Schema.Literals(['asc', 'desc']),
}).annotate({ identifier: 'ProjectOrder' });
export type ProjectOrder = typeof ProjectOrder.Type;

/** Days a Session may stay idle before it is archived; `null` is off. */
export const AutoArchiveDays = Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
  identifier: 'AutoArchiveDays',
});
export type AutoArchiveDays = typeof AutoArchiveDays.Type;

/** The value Auto-archive takes when the user turns it on. */
export const AUTO_ARCHIVE_DAYS_ON = 30;

/** Minutes a Session may stay idle before Spence compacts it automatically; `null` is off. */
export const AutoCompactIdleMinutes = Schema.NullOr(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(5)),
).annotate({ identifier: 'AutoCompactIdleMinutes' });
export type AutoCompactIdleMinutes = typeof AutoCompactIdleMinutes.Type;

/** The value Auto-compact idle takes when the user turns it on. */
export const AUTO_COMPACT_IDLE_MINUTES_ON = 30;

/** Minutes a Worker may stay idle before Spence closes it automatically to free resources; `null` is off. */
export const AutoCloseIdleWorkerMinutes = Schema.NullOr(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(5)),
).annotate({ identifier: 'AutoCloseIdleWorkerMinutes' });
export type AutoCloseIdleWorkerMinutes = typeof AutoCloseIdleWorkerMinutes.Type;

/** The value Auto-close idle Workers takes by default and when the user turns it on. */
export const AUTO_CLOSE_IDLE_WORKER_MINUTES_ON = 30;

/** One Agent's defaults as stored in `settings.json`. */
export const AgentDefaults = Schema.Struct({
  model: ModelDefault,
  effort: EffortDefault,
  /** Optional explicit executable path override (used for native Agents outside Merged PATH). */
  binaryPath: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'AgentDefaults' });
export type AgentDefaults = typeof AgentDefaults.Type;

/** One Catalog Agent's Settings, resolved: its defaults plus the Models it offered last time it ran. */
export const AgentSettings = Schema.Struct({
  model: ModelDefault,
  effort: EffortDefault,
  /** The Models it offered last time it ran; empty when it never ran (or offered none). */
  models: Schema.Array(Model),
  /** Whether the Agent has run in Spence. One never run can only use Last used (spec §8). */
  ran: Schema.Boolean,
  /** Optional explicit executable path override (used for native Agents outside Merged PATH). */
  binaryPath: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'AgentSettings' });
export type AgentSettings = typeof AgentSettings.Type;

export const WorkflowTarget = Schema.Struct({
  agentId: AgentId,
  model: Schema.String,
  effort: Schema.optional(Effort),
}).annotate({
  identifier: 'WorkflowTarget',
});
export type WorkflowTarget = typeof WorkflowTarget.Type;

export const CoordinatorSettings = Schema.Struct({
  coordinator: Schema.optional(WorkflowTarget),
  worker: Schema.optional(WorkflowTarget),
  verifier: Schema.optional(WorkflowTarget),
}).annotate({ identifier: 'CoordinatorSettings' });
export type CoordinatorSettings = typeof CoordinatorSettings.Type;
export const WorkflowKind = Schema.Literals(['coordinate', 'divide-and-conquer']).annotate({
  identifier: 'WorkflowKind',
});
export type WorkflowKind = typeof WorkflowKind.Type;
export const DivideAndConquerSettings = Schema.Struct({
  planner: Schema.optional(WorkflowTarget),
  taskBreaker: Schema.optional(WorkflowTarget),
  implementer: Schema.optional(WorkflowTarget),
  verifier: Schema.optional(WorkflowTarget),
}).annotate({ identifier: 'DivideAndConquerSettings' });
export type DivideAndConquerSettings = typeof DivideAndConquerSettings.Type;

/** One stored "Always allow": Sessions of `from` may message Sessions of `to`. Directional, per Project pair. */
export const CrossProjectAccess = Schema.Struct({
  from: ProjectId,
  to: ProjectId,
  addedAt: Timestamp,
}).annotate({ identifier: 'CrossProjectAccess' });
export type CrossProjectAccess = typeof CrossProjectAccess.Type;

/**
 * The Settings that belong to the Device a Session runs on (spec: execution defaults): what its new Sessions start
 * with and when its idle ones are archived. A Device edits a Paired device's through `ExecutionSettingsRpcs`.
 */
const executionFields = {
  defaultPermissionMode: PermissionMode,
  defaultAgent: AgentDefault,
  autoArchiveDays: AutoArchiveDays,
  autoCompactIdleMinutes: Schema.optional(AutoCompactIdleMinutes),
  autoCloseIdleWorkerMinutes: Schema.optional(AutoCloseIdleWorkerMinutes),
  subagents: SubagentMode,
  agents: Schema.Record(AgentId, AgentSettings),
};

/** One Device's execution Settings, resolved: defaults filled in, one entry per Catalog Agent. */
export const ExecutionSettings = Schema.Struct(executionFields).annotate({
  identifier: 'ExecutionSettings',
});
export type ExecutionSettings = typeof ExecutionSettings.Type;

/** Global Pull request Meta-review defaults stored under PullRequestSettings. */
export const MetaReviewSettings = Schema.Struct({
  enabled: Schema.Boolean,
  autoRunOnOpen: Schema.Boolean,
  agentId: AgentDefault,
  model: ModelDefault,
  effort: Schema.optional(EffortDefault),
  customInstructions: Schema.optional(Schema.String),
}).annotate({ identifier: 'MetaReviewSettings' });
export type MetaReviewSettings = typeof MetaReviewSettings.Type;

export const DEFAULT_META_REVIEW_SETTINGS: MetaReviewSettings = {
  enabled: true,
  autoRunOnOpen: false,
  agentId: 'claude',
  model: 'lastUsed',
};

/** Global Pull request defaults stored under Settings. */
export const PullRequestSettings = Schema.Struct({
  draftingEnabled: Schema.Boolean,
  draftingAgent: Schema.String,
  draftingModel: Schema.String,
  autoUpdateBaseBranchAfterMerge: Schema.Boolean,
  worktreeBranchPattern: Schema.String,
  metaReview: Schema.optional(MetaReviewSettings),
}).annotate({ identifier: 'PullRequestSettings' });
export type PullRequestSettings = typeof PullRequestSettings.Type;

export const DEFAULT_PULL_REQUEST_SETTINGS: PullRequestSettings = {
  draftingEnabled: true,
  draftingAgent: 'claude',
  draftingModel: 'lastUsed',
  autoUpdateBaseBranchAfterMerge: true,
  worktreeBranchPattern: 'pr/{number}',
  metaReview: DEFAULT_META_REVIEW_SETTINGS,
};

/**
 * Every Setting, fully resolved: defaults filled in, one entry per Catalog Agent. Language, Theme, notifications,
 * Project order and the cross-Project allow-list are the viewing Device's own and never reach a Paired device.
 */
export const Settings = Schema.Struct({
  coordinator: Schema.optional(CoordinatorSettings),
  divideAndConquer: Schema.optional(DivideAndConquerSettings),
  pullRequests: Schema.optional(PullRequestSettings),
  language: Language,
  theme: Theme,
  /** Absent in Settings from a Device that predates View mode; read as `chat`. */
  viewMode: Schema.optional(ViewMode),
  /** Absent in Settings from a Device that predates Font presets; read as soft-serif. */
  fontPreset: Schema.optional(FontPreset),
  chatBackgroundMode: Schema.optional(ChatBackgroundMode),
  chatBackgroundId: Schema.optional(Schema.String),
  customWallpapers: Schema.optional(Schema.Array(CustomWallpaper)),
  notifications: Schema.Boolean,
  sendMode: SendMode,
  /** Context usage percentage threshold (50–95) for nudging Compact/Handoff, or `null` when off. */
  contextNudgeThreshold: Schema.optional(ContextNudgeThreshold),
  /** Global Context usage policy (off, nudge, autoCompact, promptHandoff) and threshold. */
  contextPolicy: Schema.optional(ContextPolicy),
  /** Global default Sidebar grouping mode (`time` by default). */
  sidebarGrouping: Schema.optional(SidebarGroupingMode),
  projectOrder: ProjectOrder,
  /** The Project pairs the user allowed to message each other; empty by default (cross-Project is off). */
  crossProjectAccess: Schema.Array(CrossProjectAccess),
  /** External Browser origins the user always allowed Agents to access; empty by default. */
  browserAllowedOrigins: Schema.Array(Schema.String),
  ...executionFields,
}).annotate({ identifier: 'Settings' });
export type Settings = typeof Settings.Type;

const executionPatchFields = {
  defaultPermissionMode: Schema.optional(PermissionMode),
  defaultAgent: Schema.optional(AgentDefault),
  autoArchiveDays: Schema.optional(AutoArchiveDays),
  autoCompactIdleMinutes: Schema.optional(AutoCompactIdleMinutes),
  autoCloseIdleWorkerMinutes: Schema.optional(AutoCloseIdleWorkerMinutes),
  subagents: Schema.optional(SubagentMode),
  agents: Schema.optional(
    Schema.Record(
      AgentId,
      Schema.Struct({
        model: Schema.optional(ModelDefault),
        effort: Schema.optional(EffortDefault),
        binaryPath: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
};

/** A change to execution Settings: only the keys given change; `agents` changes per Agent and per key. */
export const ExecutionSettingsPatch = Schema.Struct(executionPatchFields).annotate({
  identifier: 'ExecutionSettingsPatch',
});
export type ExecutionSettingsPatch = typeof ExecutionSettingsPatch.Type;

/** A change to Settings: only the keys given change; `agents` changes per Agent and per key. */
export const SettingsPatch = Schema.Struct({
  coordinator: Schema.optional(CoordinatorSettings),
  divideAndConquer: Schema.optional(DivideAndConquerSettings),
  pullRequests: Schema.optional(PullRequestSettings),
  language: Schema.optional(Language),
  theme: Schema.optional(Theme),
  viewMode: Schema.optional(ViewMode),
  fontPreset: Schema.optional(FontPreset),
  chatBackgroundMode: Schema.optional(ChatBackgroundMode),
  chatBackgroundId: Schema.optional(Schema.String),
  customWallpapers: Schema.optional(Schema.Array(CustomWallpaper)),
  notifications: Schema.optional(Schema.Boolean),
  sendMode: Schema.optional(SendMode),
  contextNudgeThreshold: Schema.optional(ContextNudgeThreshold),
  contextPolicy: Schema.optional(ContextPolicy),
  sidebarGrouping: Schema.optional(SidebarGroupingMode),
  projectOrder: Schema.optional(ProjectOrder),
  /** Replaces the whole allow-list. */
  crossProjectAccess: Schema.optional(Schema.Array(CrossProjectAccess)),
  /** Replaces the whole Browser origin allow-list. */
  browserAllowedOrigins: Schema.optional(Schema.Array(Schema.String)),
  ...executionPatchFields,
}).annotate({ identifier: 'SettingsPatch' });
export type SettingsPatch = typeof SettingsPatch.Type;

/** `NewerVersion`: `settings.json` was written by a newer Spence; it is never overwritten. */
export class SettingsError extends Schema.TaggedError<SettingsError>()('SettingsError', {
  reason: Schema.Literals(['NewerVersion']),
  detail: Schema.String,
}) {}

export const SettingsRpcs = RpcGroup.make(
  Rpc.make('Settings.get', { success: Settings }),
  Rpc.make('Settings.update', {
    payload: { patch: SettingsPatch },
    success: Settings,
    error: SettingsError,
  }),
);

/**
 * The execution Settings of a Device, Device-scoped: the window edits a Paired device's by naming it, and the
 * Device serves them to its Paired devices. `SettingsRpcs` (with the UI preferences) stays Local.
 */
export const ExecutionSettingsRpcs = RpcGroup.make(
  Rpc.make('ExecutionSettings.get', { success: ExecutionSettings }),
  Rpc.make('ExecutionSettings.update', {
    payload: { patch: ExecutionSettingsPatch },
    success: ExecutionSettings,
    error: SettingsError,
  }),
);
