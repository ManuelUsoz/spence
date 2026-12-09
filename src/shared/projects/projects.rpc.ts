import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { AgentDefault, EffortDefault, ModelDefault } from '../agents/agents.rpc';
import { ContextPolicy } from '../settings/context-policy';
import { SidebarGroupingMode } from '../settings/sidebar-grouping';

/** A point in time, as milliseconds since the epoch. Every domain that records time uses it. */
export const Timestamp = Schema.Number.annotate({ identifier: 'Timestamp' });
export type Timestamp = typeof Timestamp.Type;

/** Identifies a Project; stored on every Session. Stays the same when a removed Project is added again. */
export const ProjectId = Schema.String.pipe(Schema.brand('ProjectId')).annotate({
  identifier: 'ProjectId',
});
export type ProjectId = typeof ProjectId.Type;

/** Identifies a per-Project Custom group; stored on Sessions assigned to that group. */
export const CustomGroupId = Schema.String.pipe(Schema.brand('CustomGroupId')).annotate({
  identifier: 'CustomGroupId',
});
export type CustomGroupId = typeof CustomGroupId.Type;

/** A named, user-ordered Custom group owned by a Project. */
export const CustomGroup = Schema.Struct({
  id: CustomGroupId,
  name: Schema.String,
}).annotate({ identifier: 'CustomGroup' });
export type CustomGroup = typeof CustomGroup.Type;

/** How much a Session may do without asking. */
export const PermissionMode = Schema.Literals(['auto', 'ask']).annotate({
  identifier: 'PermissionMode',
});
export type PermissionMode = typeof PermissionMode.Type;

export const TrackerBinding = Schema.Struct({
  kind: Schema.Literals(['github-issues', 'azure-boards']),
  canonicalPath: Schema.String,
  scope: Schema.Struct({ opaque: Schema.String, label: Schema.String }),
});
export type TrackerBinding = typeof TrackerBinding.Type;

/** A Project's overrides of global Pull request Meta-review settings; omitted fields inherit from global Settings. */
export const ProjectMetaReviewOverride = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  autoRunOnOpen: Schema.optional(Schema.Boolean),
  agentId: Schema.optional(AgentDefault),
  model: Schema.optional(ModelDefault),
  effort: Schema.optional(EffortDefault),
  customInstructions: Schema.optional(Schema.String),
}).annotate({ identifier: 'ProjectMetaReviewOverride' });
export type ProjectMetaReviewOverride = typeof ProjectMetaReviewOverride.Type;

/** A Project's overrides of Spence's Settings; a key it does not set comes from Settings. */
export const ProjectSettings = Schema.Struct({
  defaultPermissionMode: Schema.optionalKey(PermissionMode),
  worktreeSetupCommand: Schema.optionalKey(Schema.String),
  worktreeFiles: Schema.optionalKey(Schema.Array(Schema.String)),
  targetRemote: Schema.optionalKey(Schema.String),
  issueTracker: Schema.optionalKey(TrackerBinding),
  prMetaReview: Schema.optional(ProjectMetaReviewOverride),
  contextPolicy: Schema.optionalKey(ContextPolicy),
  sidebarGrouping: Schema.optionalKey(SidebarGroupingMode),
  customGroups: Schema.optionalKey(Schema.Array(CustomGroup)),
}).annotate({ identifier: 'ProjectSettings' });
export type ProjectSettings = typeof ProjectSettings.Type;

/** A sparse change to Project settings: a missing key is kept, `null` clears it. */
export const ProjectSettingsPatch = Schema.Struct({
  defaultPermissionMode: Schema.optionalKey(Schema.NullOr(PermissionMode)),
  worktreeSetupCommand: Schema.optionalKey(Schema.NullOr(Schema.String)),
  worktreeFiles: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  targetRemote: Schema.optionalKey(Schema.NullOr(Schema.String)),
  issueTracker: Schema.optionalKey(Schema.NullOr(TrackerBinding)),
  prMetaReview: Schema.optional(Schema.NullOr(ProjectMetaReviewOverride)),
  contextPolicy: Schema.optionalKey(Schema.NullOr(ContextPolicy)),
  sidebarGrouping: Schema.optionalKey(Schema.NullOr(SidebarGroupingMode)),
}).annotate({ identifier: 'ProjectSettingsPatch' });
export type ProjectSettingsPatch = typeof ProjectSettingsPatch.Type;

/** An active Project as the renderer sees it. */
export const Project = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  /** The folder's real path. */
  path: Schema.String,
  addedAt: Timestamp,
  /** Set on add and when a Turn starts in any of its Sessions. */
  lastUsedAt: Timestamp,
  settings: ProjectSettings,
  /** The folder was not found the last time it was checked. */
  folderMissing: Schema.Boolean,
}).annotate({ identifier: 'Project' });
export type Project = typeof Project.Type;

export class ProjectsError extends Schema.TaggedError<ProjectsError>()('ProjectsError', {
  /**
   * `AlreadyAdded`: the folder is an active Project, named in `detail`. `RemovedProjectFolder`: the folder belongs to a
   * removed Project, named in `detail`; adding the folder brings that Project back. `NotFound`: no active Project has
   * the id. `FolderMissing`: no folder at the path given, named in `detail`.
   */
  reason: Schema.Literals([
    'AlreadyAdded',
    'RemovedProjectFolder',
    'NotFound',
    'FolderMissing',
    'InvalidWorktreeFile',
    'InvalidCustomGroupName',
    'InvalidCustomGroupOrder',
  ]),
  detail: Schema.String,
}) {}

const ById = { id: ProjectId };
const Folder = { path: Schema.String };

/**
 * The calls that act on one Device's Projects: Device-scoped (`DeviceScopedRpcs`), so a Remote device's Projects are
 * added and located by a folder path picked in the in-app folder browser (`Folders.browse`).
 */
export const ProjectsOnDeviceRpcs = RpcGroup.make(
  /** Active Projects, each folder checked now. */
  Rpc.make('Projects.list', { success: Schema.Array(Project) }),
  /** Adds the folder at `path`, or brings back the removed Project it belonged to. */
  Rpc.make('Projects.addFolder', { payload: Folder, success: Project, error: ProjectsError }),
  /** A blank name falls back to the folder name. */
  Rpc.make('Projects.rename', {
    payload: { ...ById, name: Schema.String },
    success: Project,
    error: ProjectsError,
  }),
  /** Forgets the Project; its Sessions are kept and come back if the folder is added again. */
  Rpc.make('Projects.remove', { payload: ById, error: ProjectsError }),
  /** Points the Project, and its Sessions, at its moved folder `path`. */
  Rpc.make('Projects.locateFolder', {
    payload: { ...ById, ...Folder },
    success: Project,
    error: ProjectsError,
  }),
  /** Checks the folder now; call on Tab activation and before a new Session. */
  Rpc.make('Projects.check', { payload: ById, success: Project, error: ProjectsError }),
  Rpc.make('Projects.setSettings', {
    payload: { ...ById, patch: ProjectSettingsPatch },
    success: Project,
    error: ProjectsError,
  }),
  /** Creates a named Custom group at the end of the Project's list. */
  Rpc.make('Projects.createCustomGroup', {
    payload: { ...ById, name: Schema.String },
    success: Schema.Struct({ project: Project, group: CustomGroup }),
    error: ProjectsError,
  }),
  /** Renames an existing Custom group on the Project. */
  Rpc.make('Projects.renameCustomGroup', {
    payload: { ...ById, groupId: CustomGroupId, name: Schema.String },
    success: Project,
    error: ProjectsError,
  }),
  /** Deletes a Custom group and atomically unassigns its Sessions to Ungrouped. */
  Rpc.make('Projects.deleteCustomGroup', {
    payload: { ...ById, groupId: CustomGroupId },
    success: Project,
    error: ProjectsError,
  }),
  /** Reorders the Project's Custom groups to match `groupIds`. */
  Rpc.make('Projects.reorderCustomGroups', {
    payload: { ...ById, groupIds: Schema.Array(CustomGroupId) },
    success: Project,
    error: ProjectsError,
  }),
);

/** The calls that open the native folder picker: Local only, so a Paired device never opens a dialog here. */
export const ProjectPickerRpcs = RpcGroup.make(
  /** Opens the folder picker; `null` when the user cancels. */
  Rpc.make('Projects.add', { success: Schema.NullOr(Project), error: ProjectsError }),
  /** Opens the folder picker to point the Project at its moved folder; `null` when the user cancels. */
  Rpc.make('Projects.locate', {
    payload: ById,
    success: Schema.NullOr(Project),
    error: ProjectsError,
  }),
);

/** Every Projects call the window makes. */
export const ProjectsRpcs = ProjectsOnDeviceRpcs.merge(ProjectPickerRpcs);
