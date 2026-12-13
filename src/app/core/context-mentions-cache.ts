import { inject, Injectable } from '@angular/core';
import { Effect, Exit } from 'effect';
import type { ProjectId } from '../../shared/projects/projects.rpc';
import type { SessionId, SessionStatus, SessionSummary } from '../../shared/sessions/sessions.rpc';
import { DesktopApi } from './desktop-api';
import { EffectRuntime } from './effect-runtime';

export interface SessionMentionCandidate {
  readonly sessionId: SessionId;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly title: string;
  readonly status: SessionStatus;
  readonly updatedAt: number;
  readonly crossProject: boolean;
}

export type GitMentionCandidate =
  | {
      readonly kind: 'branchDiff';
      readonly branch: string;
      readonly baseRef?: string;
    }
  | {
      readonly kind: 'commit';
      readonly sha: string;
      readonly shortSha: string;
      readonly subject: string;
      readonly authorName: string;
    };

export interface TerminalMentionCandidate {
  readonly terminalId: string;
  readonly title: string;
  readonly cwd: string;
  readonly running: boolean;
}

interface RawProjectSessions {
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly sessions: ReadonlyArray<SessionSummary>;
}

const SESSIONS_TTL_MS = 30_000;
const GIT_TTL_MS = 15_000;
const TERMINALS_TTL_MS = 10_000;

/**
 * Stale-while-revalidate cache and parallel streaming fetcher for the Composer's unified `@` context picker.
 * Serves cached Sessions, Git commits/branch diffs, and Terminals synchronously on frame 0 while refreshing
 * expired scopes concurrently without waterfalls or duplicate in-flight requests.
 */
@Injectable({ providedIn: 'root' })
export class ContextMentionsCache {
  private readonly runtime = inject(EffectRuntime);

  private sessionsCache: {
    readonly projects: ReadonlyArray<RawProjectSessions>;
    readonly fetchedAt: number;
  } | null = null;
  private sessionsInFlight: Promise<ReadonlyArray<RawProjectSessions>> | null = null;

  private readonly gitCache = new Map<
    SessionId,
    { readonly git: ReadonlyArray<GitMentionCandidate>; readonly fetchedAt: number }
  >();
  private readonly gitInFlight = new Map<SessionId, Promise<ReadonlyArray<GitMentionCandidate>>>();

  private readonly terminalsCache = new Map<
    ProjectId,
    { readonly terminals: ReadonlyArray<TerminalMentionCandidate>; readonly fetchedAt: number }
  >();
  private readonly terminalsInFlight = new Map<
    ProjectId,
    Promise<ReadonlyArray<TerminalMentionCandidate>>
  >();

  /** Synchronously reads cached Sessions across all Projects, excluding archived and `currentSessionId`. */
  peekSessions(
    currentProjectId: ProjectId | null,
    currentSessionId: SessionId,
  ): ReadonlyArray<SessionMentionCandidate> {
    if (this.sessionsCache === null) return [];
    return this.mapSessions(this.sessionsCache.projects, currentProjectId, currentSessionId);
  }

  /** Synchronously reads cached Git candidates, or synthesizes a frame-0 `branchDiff` from `fallbackBranch`. */
  peekGit(sessionId: SessionId, fallbackBranch?: string): ReadonlyArray<GitMentionCandidate> {
    const cached = this.gitCache.get(sessionId);
    if (cached !== undefined) return cached.git;
    const branch = fallbackBranch?.trim() ?? '';
    return branch !== '' ? [{ kind: 'branchDiff', branch }] : [];
  }

  /** Synchronously reads cached Terminals for `projectId`. */
  peekTerminals(projectId: ProjectId | null): ReadonlyArray<TerminalMentionCandidate> {
    if (projectId === null) return [];
    return this.terminalsCache.get(projectId)?.terminals ?? [];
  }

  /** Background pre-warm so opening `@` is 0ms. Safe to call on Session mount. */
  warm(projectId: ProjectId, sessionId: SessionId): void {
    void this.fetchSessionsIfStale();
    void this.fetchTerminalsIfStale(projectId);
    void this.fetchGitIfStale(sessionId);
  }

  /**
   * Fires Sessions, Git (changes + commits in parallel), and Terminals concurrently, invoking each callback
   * independently as soon as its scope resolves.
   */
  refresh(input: {
    readonly projectId: ProjectId | null;
    readonly sessionId: SessionId;
    readonly signal?: AbortSignal;
    readonly onSessions: (items: ReadonlyArray<SessionMentionCandidate>) => void;
    readonly onGit: (items: ReadonlyArray<GitMentionCandidate>) => void;
    readonly onTerminals: (items: ReadonlyArray<TerminalMentionCandidate>) => void;
    readonly onAllDone?: () => void;
  }): void {
    const tasks: Array<Promise<void>> = [];

    if (input.projectId !== null) {
      const pid = input.projectId;
      tasks.push(
        this.fetchTerminalsIfStale(pid).then((items) => {
          if (input.signal?.aborted) return;
          input.onTerminals(items);
        }),
      );
    }

    tasks.push(
      this.fetchSessionsIfStale().then((raw) => {
        if (input.signal?.aborted) return;
        input.onSessions(this.mapSessions(raw, input.projectId, input.sessionId));
      }),
    );

    tasks.push(
      this.fetchGitIfStale(input.sessionId).then((items) => {
        if (input.signal?.aborted) return;
        input.onGit(items);
      }),
    );

    void Promise.all(tasks).finally(() => {
      if (!input.signal?.aborted) input.onAllDone?.();
    });
  }

  private mapSessions(
    projects: ReadonlyArray<RawProjectSessions>,
    currentProjectId: ProjectId | null,
    currentSessionId: SessionId,
  ): ReadonlyArray<SessionMentionCandidate> {
    const out: SessionMentionCandidate[] = [];
    for (const { projectId, projectName, sessions } of projects) {
      for (const s of sessions) {
        if (s.archivedAt !== undefined || s.id === currentSessionId) continue;
        const rawTitle = (s.title.user ?? s.title.auto ?? '').trim();
        out.push({
          sessionId: s.id,
          projectId,
          projectName,
          title: rawTitle !== '' ? rawTitle : 'Untitled Session',
          status: s.status,
          updatedAt: Number(s.lastActivityAt),
          crossProject: currentProjectId !== null && projectId !== currentProjectId,
        });
      }
    }
    return out;
  }

  private fetchSessionsIfStale(): Promise<ReadonlyArray<RawProjectSessions>> {
    const now = Date.now();
    if (this.sessionsCache !== null && now - this.sessionsCache.fetchedAt < SESSIONS_TTL_MS) {
      return Promise.resolve(this.sessionsCache.projects);
    }
    if (this.sessionsInFlight !== null) return this.sessionsInFlight;

    const load = Effect.gen(function* () {
      const api = yield* DesktopApi;
      const projects = yield* api['Projects.list']().pipe(Effect.catch(() => Effect.succeed([])));
      return yield* Effect.forEach(
        projects,
        (project) =>
          api['Session.list']({ projectId: project.id }).pipe(
            Effect.map((sessions): RawProjectSessions => ({
              projectId: project.id,
              projectName: project.name,
              sessions,
            })),
            Effect.catch(() =>
              Effect.succeed<RawProjectSessions>({
                projectId: project.id,
                projectName: project.name,
                sessions: [],
              }),
            ),
          ),
        { concurrency: 'unbounded' },
      );
    });

    const promise = this.runtime
      .run(load)
      .then((exit) => {
        const projects = Exit.isSuccess(exit) ? exit.value : (this.sessionsCache?.projects ?? []);
        if (Exit.isSuccess(exit)) {
          this.sessionsCache = { projects, fetchedAt: Date.now() };
        }
        return projects;
      })
      .finally(() => {
        this.sessionsInFlight = null;
      });

    this.sessionsInFlight = promise;
    return promise;
  }

  private fetchGitIfStale(sessionId: SessionId): Promise<ReadonlyArray<GitMentionCandidate>> {
    const now = Date.now();
    const cached = this.gitCache.get(sessionId);
    if (cached !== undefined && now - cached.fetchedAt < GIT_TTL_MS) {
      return Promise.resolve(cached.git);
    }
    const existing = this.gitInFlight.get(sessionId);
    if (existing !== undefined) return existing;

    const load = Effect.gen(function* () {
      const api = yield* DesktopApi;
      const [changes, commitsRes] = yield* Effect.all(
        [
          api['SourceControl.changes']({ sessionId }).pipe(
            Effect.catch(() => Effect.succeed(undefined)),
          ),
          api['SourceControl.commits']({ sessionId, limit: 15, offset: 0 }).pipe(
            Effect.catch(() => Effect.succeed(undefined)),
          ),
        ],
        { concurrency: 'unbounded' },
      );

      const git: GitMentionCandidate[] = [];
      if (changes?._tag === 'Available') {
        const branch =
          changes.head._tag === 'Branch' || changes.head._tag === 'Unborn'
            ? changes.head.branch
            : changes.head.commit.slice(0, 7);
        git.push({
          kind: 'branchDiff',
          branch,
          ...(changes.upstream?.name === undefined ? {} : { baseRef: changes.upstream.name }),
        });
      }
      if (commitsRes?._tag === 'History') {
        for (const c of commitsRes.commits) {
          git.push({
            kind: 'commit',
            sha: c.sha,
            shortSha: c.shortSha,
            subject: c.subject,
            authorName: c.authorName,
          });
        }
      }
      return git;
    });

    const promise = this.runtime
      .run(load)
      .then((exit) => {
        const git = Exit.isSuccess(exit) ? exit.value : (this.gitCache.get(sessionId)?.git ?? []);
        if (Exit.isSuccess(exit)) {
          this.gitCache.set(sessionId, { git, fetchedAt: Date.now() });
        }
        return git;
      })
      .finally(() => {
        this.gitInFlight.delete(sessionId);
      });

    this.gitInFlight.set(sessionId, promise);
    return promise;
  }

  private fetchTerminalsIfStale(
    projectId: ProjectId,
  ): Promise<ReadonlyArray<TerminalMentionCandidate>> {
    const now = Date.now();
    const cached = this.terminalsCache.get(projectId);
    if (cached !== undefined && now - cached.fetchedAt < TERMINALS_TTL_MS) {
      return Promise.resolve(cached.terminals);
    }
    const existing = this.terminalsInFlight.get(projectId);
    if (existing !== undefined) return existing;

    const load = Effect.gen(function* () {
      const api = yield* DesktopApi;
      const list = yield* api['Terminals.list']({ projectId }).pipe(
        Effect.catch(() => Effect.succeed([])),
      );
      return list.map((t): TerminalMentionCandidate => ({
        terminalId: t.id,
        title: t.title,
        cwd: t.cwd,
        running: t.running,
      }));
    });

    const promise = this.runtime
      .run(load)
      .then((exit) => {
        const terminals = Exit.isSuccess(exit)
          ? exit.value
          : (this.terminalsCache.get(projectId)?.terminals ?? []);
        if (Exit.isSuccess(exit)) {
          this.terminalsCache.set(projectId, { terminals, fetchedAt: Date.now() });
        }
        return terminals;
      })
      .finally(() => {
        this.terminalsInFlight.delete(projectId);
      });

    this.terminalsInFlight.set(projectId, promise);
    return promise;
  }
}
