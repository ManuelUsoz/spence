import { Clock, Context, Effect, Layer, Option, Schema, Semaphore } from 'effect';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  CustomGroupId,
  ProjectId,
  ProjectSettings,
  ProjectsError,
  Timestamp,
  type CustomGroup,
  type Project,
  type ProjectMetaReviewOverride,
  type ProjectSettingsPatch,
} from '../../src/shared/projects/projects.rpc';
import { layerSessionStoreLive, SessionStore } from '../sessions/session-store';
import { bindingCacheDirectory } from '../issue-trackers/binding-cache';
import { layerStoreUserData, Store, type VersionedFile } from '../store/store';
import { folderKey } from './folder-key';
import { FolderPicker, Folders, layerFolderPicker, layerFolders } from './folders';
import { validateProjectFiles } from './project-files';

/** A Project as stored in `projects.json`; a removed one keeps its record with `removedAt`. */
const StoredProject = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  path: Schema.String,
  addedAt: Timestamp,
  lastUsedAt: Timestamp,
  removedAt: Schema.optionalKey(Timestamp),
  worktreeAnchor: Schema.optionalKey(Schema.String),
  settings: Schema.optionalKey(ProjectSettings),
});
type StoredProject = typeof StoredProject.Type;

type ProjectsFile = { readonly projects: ReadonlyArray<StoredProject> };

export const projectsFile: VersionedFile<ProjectsFile> = {
  file: 'projects.json',
  version: 1,
  migrations: [],
  schema: Schema.Struct({ projects: Schema.Array(StoredProject) }),
  initial: () => ({ projects: [] }),
};

export interface ProjectsShape {
  /** Active Projects, each folder checked now. */
  readonly list: Effect.Effect<ReadonlyArray<Project>>;
  /** Asks for a folder and adds it, or revives the removed Project it belonged to; `null` when cancelled. */
  readonly add: Effect.Effect<Project | null, ProjectsError>;
  /** Adds the folder at `folder` (e.g. picked in the in-app folder browser), or revives its removed Project. */
  readonly addFolder: (folder: string) => Effect.Effect<Project, ProjectsError>;
  /** A blank name falls back to the folder name. */
  readonly rename: (id: ProjectId, name: string) => Effect.Effect<Project, ProjectsError>;
  /** Tombstones the Project; its Sessions are kept. */
  readonly remove: (id: ProjectId) => Effect.Effect<void, ProjectsError>;
  /** Asks for the Project's moved folder and points the Project and its Sessions there; `null` when cancelled. */
  readonly locate: (id: ProjectId) => Effect.Effect<Project | null, ProjectsError>;
  /** Points the Project and its Sessions at its moved folder `folder`. */
  readonly locateFolder: (id: ProjectId, folder: string) => Effect.Effect<Project, ProjectsError>;
  /** The Project with its folder checked now. */
  readonly check: (id: ProjectId) => Effect.Effect<Project, ProjectsError>;
  readonly worktreeAnchor: (id: ProjectId) => Effect.Effect<string | undefined, ProjectsError>;
  readonly rememberWorktreeAnchor: (
    id: ProjectId,
    folder: string,
  ) => Effect.Effect<void, ProjectsError>;
  readonly setSettings: (
    id: ProjectId,
    patch: ProjectSettingsPatch,
  ) => Effect.Effect<Project, ProjectsError>;
  readonly createCustomGroup: (
    id: ProjectId,
    name: string,
  ) => Effect.Effect<{ readonly project: Project; readonly group: CustomGroup }, ProjectsError>;
  readonly renameCustomGroup: (
    id: ProjectId,
    groupId: CustomGroupId,
    name: string,
  ) => Effect.Effect<Project, ProjectsError>;
  readonly deleteCustomGroup: (
    id: ProjectId,
    groupId: CustomGroupId,
  ) => Effect.Effect<Project, ProjectsError>;
  readonly reorderCustomGroups: (
    id: ProjectId,
    groupIds: ReadonlyArray<CustomGroupId>,
  ) => Effect.Effect<Project, ProjectsError>;
  /** Marks the Project used now; Sessions call it when a Turn starts. An unknown id is ignored. */
  readonly touch: (id: ProjectId) => Effect.Effect<void>;
}

/** The Project list in `<userData>/spence/projects.json`. Main is the only writer; changes run one at a time. */
export class Projects extends Context.Service<Projects, ProjectsShape>()('projects/Projects') {}

const notFound = (id: ProjectId) => new ProjectsError({ reason: 'NotFound', detail: id });
const alreadyAdded = (project: StoredProject) =>
  new ProjectsError({ reason: 'AlreadyAdded', detail: project.name });
const removedProjectFolder = (project: StoredProject) =>
  new ProjectsError({ reason: 'RemovedProjectFolder', detail: project.name });

const folderMissing = (folder: string) =>
  new ProjectsError({ reason: 'FolderMissing', detail: folder });
const invalidCustomGroupName = (name: string) =>
  new ProjectsError({ reason: 'InvalidCustomGroupName', detail: name });

const isActive = (project: StoredProject): boolean => project.removedAt === undefined;

const applyPatch = (settings: ProjectSettings, patch: ProjectSettingsPatch): ProjectSettings => {
  let next: ProjectSettings = settings;
  if (patch.defaultPermissionMode !== undefined) {
    const { defaultPermissionMode: _cleared, ...rest } = next;
    next =
      patch.defaultPermissionMode === null
        ? rest
        : { ...rest, defaultPermissionMode: patch.defaultPermissionMode };
  }
  if (patch.worktreeSetupCommand !== undefined) {
    const { worktreeSetupCommand: _cleared, ...rest } = next;
    const trimmed = patch.worktreeSetupCommand === null ? '' : patch.worktreeSetupCommand.trim();
    next = trimmed.length === 0 ? rest : { ...rest, worktreeSetupCommand: trimmed };
  }
  if (patch.worktreeFiles !== undefined) {
    const { worktreeFiles: _cleared, ...rest } = next;
    next = patch.worktreeFiles === null ? rest : { ...rest, worktreeFiles: patch.worktreeFiles };
  }
  if (patch.targetRemote !== undefined) {
    const { targetRemote: _cleared, ...rest } = next;
    const trimmed = patch.targetRemote === null ? '' : patch.targetRemote.trim();
    next = trimmed.length === 0 ? rest : { ...rest, targetRemote: trimmed };
  }
  if (patch.issueTracker !== undefined) {
    const { issueTracker: _cleared, ...rest } = next;
    next = patch.issueTracker === null ? rest : { ...rest, issueTracker: patch.issueTracker };
  }
  if (patch.prMetaReview !== undefined) {
    const { prMetaReview: _cleared, ...rest } = next;
    if (patch.prMetaReview === null) {
      next = rest;
    } else {
      const cleaned = Object.fromEntries(
        Object.entries(patch.prMetaReview).filter(([, v]) => v !== undefined),
      ) as ProjectMetaReviewOverride;
      next = Object.keys(cleaned).length === 0 ? rest : { ...rest, prMetaReview: cleaned };
    }
  }
  if (patch.contextPolicy !== undefined) {
    const { contextPolicy: _cleared, ...rest } = next;
    next = patch.contextPolicy === null ? rest : { ...rest, contextPolicy: patch.contextPolicy };
  }
  if (patch.sidebarGrouping !== undefined) {
    const { sidebarGrouping: _cleared, ...rest } = next;
    next =
      patch.sidebarGrouping === null ? rest : { ...rest, sidebarGrouping: patch.sidebarGrouping };
  }
  return next;
};

export const layerProjects = Layer.effect(
  Projects,
  Effect.gen(function* () {
    const store = yield* Store;
    const folders = yield* Folders;
    const picker = yield* FolderPicker;
    const sessions = yield* SessionStore;
    const lock = yield* Semaphore.make(1);

    const key = (folder: string) => folderKey(folder, folders.platform);
    const folderName = (folder: string) => {
      const base = (folders.platform === 'win32' ? path.win32 : path.posix).basename(folder);
      return base === '' ? folder : base;
    };

    // A projects.json Spence cannot read is not something the renderer can act on.
    const read = store.readVersioned(projectsFile).pipe(
      Effect.map((file) => file.projects),
      Effect.orDie,
    );
    const write = (projects: ReadonlyArray<StoredProject>) =>
      store.writeVersioned(projectsFile, { projects });

    const toProject = (stored: StoredProject): Effect.Effect<Project> =>
      folders.exists(stored.path).pipe(
        Effect.map((exists): Project => ({
          id: stored.id,
          name: stored.name,
          path: stored.path,
          addedAt: stored.addedAt,
          lastUsedAt: stored.lastUsedAt,
          settings: stored.settings ?? {},
          folderMissing: !exists,
        })),
      );

    const findActive = (projects: ReadonlyArray<StoredProject>, id: ProjectId) =>
      Option.fromUndefinedOr(projects.find((p) => p.id === id && isActive(p))).pipe(
        Option.match({
          onNone: () => Effect.fail(notFound(id)),
          onSome: Effect.succeed,
        }),
      );

    const replace = (projects: ReadonlyArray<StoredProject>, next: StoredProject) =>
      projects.map((p) => (p.id === next.id ? next : p));

    /** Applies `change` to one active Project and stores it. */
    const update = (
      id: ProjectId,
      change: (project: StoredProject, now: number) => Effect.Effect<StoredProject, ProjectsError>,
    ) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const projects = yield* read;
          const project = yield* findActive(projects, id);
          const next = yield* change(project, yield* Clock.currentTimeMillis);
          const updated = replace(projects, next);
          yield* write(updated);
          const previousBinding = project.settings?.issueTracker;
          if (previousBinding !== undefined) {
            const directory = bindingCacheDirectory(previousBinding);
            const referenced = updated.some(
              (candidate) =>
                isActive(candidate) &&
                candidate.settings?.issueTracker !== undefined &&
                bindingCacheDirectory(candidate.settings.issueTracker) === directory,
            );
            if (!referenced) yield* store.removeDir(directory);
          }
          return next;
        }),
      );

    /** The real path of a picked folder; none when cancelled or already gone. */
    const pickFolder = picker.pick.pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeed(Option.none<string>()),
          onSome: folders.realPath,
        }),
      ),
    );

    const list = read.pipe(
      Effect.flatMap((projects) => Effect.forEach(projects.filter(isActive), toProject)),
    );

    /** The real path of a folder given by path; `FolderMissing` when it is not there. */
    const existingFolder = (folder: string) =>
      folders.realPath(folder).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(folderMissing(folder)),
            onSome: Effect.succeed,
          }),
        ),
      );

    const addRealFolder = (folder: string) =>
      lock
        .withPermits(1)(
          Effect.gen(function* () {
            const projects = yield* read;
            const now = yield* Clock.currentTimeMillis;
            const same = projects.find((p) => key(p.path) === key(folder));
            if (same !== undefined && isActive(same)) return yield* alreadyAdded(same);

            const { removedAt: _removedAt, ...revived } = same ?? {
              id: ProjectId.make(randomUUID()),
              name: folderName(folder),
              addedAt: now,
            };
            const next: StoredProject = { ...revived, path: folder, lastUsedAt: now };
            yield* write(same === undefined ? [...projects, next] : replace(projects, next));
            return next;
          }),
        )
        .pipe(Effect.flatMap(toProject));

    const add = Effect.fn('Projects.add')(function* () {
      const folder = yield* pickFolder;
      if (Option.isNone(folder)) return null;
      return yield* addRealFolder(folder.value);
    });

    const addFolder = Effect.fn('Projects.addFolder')(function* (folder: string) {
      return yield* addRealFolder(yield* existingFolder(folder));
    });

    const rename = Effect.fn('Projects.rename')(function* (id: ProjectId, name: string) {
      const next = yield* update(id, (project) =>
        Effect.succeed({
          ...project,
          name: name.trim() === '' ? folderName(project.path) : name.trim(),
        }),
      );
      return yield* toProject(next);
    });

    const remove = Effect.fn('Projects.remove')(function* (id: ProjectId) {
      yield* update(id, (project, now) => {
        const { issueTracker: _cleared, ...settings } = project.settings ?? {};
        return Effect.succeed({ ...project, settings, removedAt: now });
      });
    });

    /** Points an active Project, and the Sessions in its old folder, at `folder` (a real path). */
    const moveTo = (id: ProjectId, folder: string) =>
      lock
        .withPermits(1)(
          Effect.gen(function* () {
            const projects = yield* read;
            const project = yield* findActive(projects, id);
            // A folder never maps to two Project records: a removed Project still owns its folder (adding it revives it).
            const taken = projects.find((p) => p.id !== id && key(p.path) === key(folder));
            if (taken !== undefined) {
              return yield* isActive(taken) ? alreadyAdded(taken) : removedProjectFolder(taken);
            }
            const { worktreeAnchor: _oldAnchor, ...moved } = project;
            yield* write(replace(projects, { ...moved, path: folder }));
            const oldKey = key(project.path);
            yield* sessions.relocate((cwd) => key(cwd) === oldKey, folder);
            return { ...project, path: folder };
          }),
        )
        .pipe(Effect.flatMap(toProject));

    const locate = Effect.fn('Projects.locate')(function* (id: ProjectId) {
      yield* findActive(yield* read, id);
      const folder = yield* pickFolder;
      if (Option.isNone(folder)) return null;
      return yield* moveTo(id, folder.value);
    });

    const locateFolder = Effect.fn('Projects.locateFolder')(function* (
      id: ProjectId,
      folder: string,
    ) {
      yield* findActive(yield* read, id);
      return yield* moveTo(id, yield* existingFolder(folder));
    });

    const check = Effect.fn('Projects.check')(function* (id: ProjectId) {
      return yield* toProject(yield* findActive(yield* read, id));
    });

    const worktreeAnchor: ProjectsShape['worktreeAnchor'] = Effect.fnUntraced(function* (id) {
      return (yield* findActive(yield* read, id)).worktreeAnchor;
    });

    const rememberWorktreeAnchor: ProjectsShape['rememberWorktreeAnchor'] = (id, folder) =>
      update(id, (project) => Effect.succeed({ ...project, worktreeAnchor: folder })).pipe(
        Effect.asVoid,
      );

    const setSettings = Effect.fn('Projects.setSettings')(function* (
      id: ProjectId,
      patch: ProjectSettingsPatch,
    ) {
      const next = yield* update(
        id,
        Effect.fnUntraced(function* (project) {
          const { settings: _settings, ...rest } = project;
          const files = patch.worktreeFiles;
          const validated =
            files === undefined || files === null || files.length === 0
              ? patch
              : {
                  ...patch,
                  worktreeFiles: yield* validateProjectFiles(project.path, files),
                };
          const settings = applyPatch(project.settings ?? {}, validated);
          return Object.keys(settings).length === 0 ? rest : { ...rest, settings };
        }),
      );
      return yield* toProject(next);
    });

    const createCustomGroup = Effect.fn('Projects.createCustomGroup')(function* (
      id: ProjectId,
      name: string,
    ) {
      const trimmed = name.trim();
      if (trimmed.length === 0) return yield* invalidCustomGroupName(name);
      const group: CustomGroup = { id: CustomGroupId.make(randomUUID()), name: trimmed };
      const next = yield* update(id, (project) => {
        const existing = project.settings?.customGroups ?? [];
        const settings: ProjectSettings = {
          ...(project.settings ?? {}),
          customGroups: [...existing, group],
        };
        return Effect.succeed({ ...project, settings });
      });
      return { project: yield* toProject(next), group };
    });

    const renameCustomGroup = Effect.fn('Projects.renameCustomGroup')(function* (
      id: ProjectId,
      groupId: CustomGroupId,
      name: string,
    ) {
      const trimmed = name.trim();
      if (trimmed.length === 0) return yield* invalidCustomGroupName(name);
      const next = yield* update(id, (project) => {
        const existing = project.settings?.customGroups ?? [];
        if (!existing.some((g) => g.id === groupId)) return Effect.fail(notFound(id));
        const customGroups = existing.map((g) => (g.id === groupId ? { ...g, name: trimmed } : g));
        const settings: ProjectSettings = { ...(project.settings ?? {}), customGroups };
        return Effect.succeed({ ...project, settings });
      });
      return yield* toProject(next);
    });

    const deleteCustomGroup = Effect.fn('Projects.deleteCustomGroup')(function* (
      id: ProjectId,
      groupId: CustomGroupId,
    ) {
      const next = yield* update(
        id,
        Effect.fnUntraced(function* (project) {
          const existing = project.settings?.customGroups ?? [];
          if (!existing.some((g) => g.id === groupId)) return yield* notFound(id);
          const remaining = existing.filter((g) => g.id !== groupId);
          const { customGroups: _cleared, ...restSettings } = project.settings ?? {};
          const settings: ProjectSettings =
            remaining.length === 0 ? restSettings : { ...restSettings, customGroups: remaining };
          const { settings: _oldSettings, ...restProject } = project;
          yield* sessions.clearCustomGroup(id, groupId);
          return Object.keys(settings).length === 0 ? restProject : { ...restProject, settings };
        }),
      );
      return yield* toProject(next);
    });

    const reorderCustomGroups = Effect.fn('Projects.reorderCustomGroups')(function* (
      id: ProjectId,
      groupIds: ReadonlyArray<CustomGroupId>,
    ) {
      const next = yield* update(id, (project) => {
        const existing = project.settings?.customGroups ?? [];
        if (groupIds.length !== existing.length) {
          return Effect.fail(
            new ProjectsError({
              reason: 'InvalidCustomGroupOrder',
              detail: 'Custom group order must include every group exactly once.',
            }),
          );
        }
        const byId = new Map(existing.map((g) => [g.id, g] as const));
        const seen = new Set<CustomGroupId>();
        const reordered: Array<CustomGroup> = [];
        for (const groupId of groupIds) {
          if (seen.has(groupId)) {
            return Effect.fail(
              new ProjectsError({
                reason: 'InvalidCustomGroupOrder',
                detail: 'Custom group order contains duplicate group IDs.',
              }),
            );
          }
          const group = byId.get(groupId);
          if (group === undefined) {
            return Effect.fail(
              new ProjectsError({
                reason: 'InvalidCustomGroupOrder',
                detail: 'Custom group order contains an unknown group ID.',
              }),
            );
          }
          seen.add(groupId);
          reordered.push(group);
        }
        if (reordered.length === 0) return Effect.succeed(project);
        const settings: ProjectSettings = {
          ...(project.settings ?? {}),
          customGroups: reordered,
        };
        return Effect.succeed({ ...project, settings });
      });
      return yield* toProject(next);
    });

    const touch = (id: ProjectId) =>
      update(id, (project, now) => Effect.succeed({ ...project, lastUsedAt: now })).pipe(
        Effect.asVoid,
        Effect.catchTag('ProjectsError', () => Effect.void),
      );

    return {
      list,
      add: add(),
      addFolder,
      rename,
      remove,
      locate,
      locateFolder,
      check,
      worktreeAnchor,
      rememberWorktreeAnchor,
      setSettings,
      createCustomGroup,
      renameCustomGroup,
      deleteCustomGroup,
      reorderCustomGroups,
      touch,
    };
  }),
);

/**
 * Projects over `<userData>/spence/` and the real disk and folder picker. Provide this one layer wherever main needs
 * `Projects` (handlers, Sessions calling `touch`) so they share one instance.
 */
export const layerProjectsLive = layerProjects.pipe(
  Layer.provide(
    Layer.mergeAll(layerSessionStoreLive, layerStoreUserData, layerFolders, layerFolderPicker),
  ),
);
