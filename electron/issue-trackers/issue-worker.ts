import { Clock, Effect, Layer, ManagedRuntime } from 'effect';
import { isMainThread, parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { IssueDetail, IssueSummary } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { makeIssueTrackerRegistry } from './issue-tracker';
import { requestTransport } from './transport';

export type IssueWorkerTask =
  | {
      readonly kind: 'listIssues';
      readonly tracker: 'github-issues' | 'azure-boards';
      readonly path: string;
      readonly scope: string;
      readonly background?: boolean;
      readonly query?: string;
      readonly page?: number;
      readonly state?: 'open' | 'closed' | 'all';
      readonly assignedOnly?: boolean;
    }
  | {
      readonly kind: 'listAzureKeys';
      readonly path: string;
      readonly scope: string;
    }
  | {
      readonly kind: 'getIssue';
      readonly tracker: 'github-issues' | 'azure-boards';
      readonly path: string;
      readonly key: string;
    }
  | { readonly kind: 'formatIssueSnapshot'; readonly detail: IssueDetail }
  | { readonly kind: 'verifyAzure' }
  | { readonly kind: 'checkGitHubIssues'; readonly path: string }
  | { readonly kind: 'parseRemotes'; readonly remotes: ReadonlyArray<string> }
  | {
      readonly kind: 'discoverProjects';
      readonly tracker: 'github-issues' | 'azure-boards';
      readonly organization: string;
    }
  | {
      readonly kind: 'discoverScopes';
      readonly tracker: 'github-issues' | 'azure-boards';
      readonly path: string;
    };
export interface FormattedIssueSnapshot {
  readonly title: string;
  readonly type: string;
  readonly state: string;
  readonly url: string;
  readonly isClosed: boolean;
  readonly author: string;
  readonly assignees: ReadonlyArray<string>;
  readonly labels: ReadonlyArray<string>;
  readonly milestone: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly body: string;
  readonly comments: ReadonlyArray<{
    readonly author: string;
    readonly createdAt: string;
    readonly body: string;
  }>;
  readonly omittedComments: number;
}
export type IssueWorkerResult =
  | {
      readonly ok: true;
      readonly value?:
        | ReadonlyArray<{ readonly opaque: string; readonly label: string }>
        | ReadonlyArray<{
            readonly kind: 'github-issues' | 'azure-boards';
            readonly canonicalPath: string;
          }>
        | { readonly kind: 'github-issues' | 'azure-boards'; readonly canonicalPath: string }
        | ReadonlyArray<IssueSummary>
        | ReadonlyArray<string>
        | IssueDetail
        | FormattedIssueSnapshot
        | null;
    }
  | {
      readonly ok: false;
      readonly reason: IssueTrackerError['reason'];
      readonly detail: string;
      readonly resetAt?: number;
    };

const truncate = (text: string, max: number): string => {
  if (Buffer.byteLength(text, 'utf8') <= max) return text;
  const marker = '[truncated]';
  if (max < marker.length) return '';
  let result = '';
  for (const char of text) {
    if (Buffer.byteLength(result + char + marker, 'utf8') > max) break;
    result += char;
  }
  return result + marker;
};

const boundedMetadata = (text: string, max: number): string => {
  let value = truncate(text, max);
  while (Buffer.byteLength(JSON.stringify(value), 'utf8') > max && value.length > 16) {
    value = truncate(value, Math.floor(Buffer.byteLength(value, 'utf8') * 0.75));
  }
  return value;
};

const withoutImages = (text: string): string =>
  text.replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])?/g, '').replace(/<img\b[^>]*>/gi, '');

const formatIssueSnapshot = (detail: IssueDetail): FormattedIssueSnapshot => {
  const selected = detail.comments.slice(-15);
  let body = truncate(withoutImages(detail.body), 8192);
  let comments = selected.map((comment) => ({
    author: boundedMetadata(comment.author, 128),
    createdAt: boundedMetadata(comment.createdAt, 64),
    body: truncate(withoutImages(comment.body), 2048),
  }));
  const metadata = {
    title: boundedMetadata(detail.title, 1024),
    type: boundedMetadata(detail.type, 256),
    state: boundedMetadata(detail.state, 256),
    url: boundedMetadata(detail.url, 2048),
    isClosed: detail.isClosed,
    author: boundedMetadata(detail.author, 256),
    assignees: detail.assignees.slice(0, 30).map((name) => boundedMetadata(name, 128)),
    labels: detail.labels.slice(0, 30).map((name) => boundedMetadata(name, 128)),
    milestone:
      detail.milestone === undefined || detail.milestone === null
        ? null
        : boundedMetadata(detail.milestone, 512),
    createdAt: boundedMetadata(detail.createdAt ?? '', 64),
    updatedAt: boundedMetadata(detail.updatedAt, 64),
    omittedComments: Math.max(detail.commentCount - selected.length, 0),
  };
  // Leave room for the reference, binding and cache banner in the stored Message part.
  while (Buffer.byteLength(JSON.stringify({ ...metadata, body, comments }), 'utf8') > 22 * 1024) {
    const longest = comments.reduce(
      (index, comment, i) =>
        comment.body.length > (comments[index]?.body.length ?? 0) ? i : index,
      0,
    );
    const comment = comments[longest];
    if (comment !== undefined && comment.body.length > 32) {
      comments = comments.map((item, i) =>
        i === longest
          ? {
              ...item,
              body: truncate(item.body, Math.floor(Buffer.byteLength(item.body, 'utf8') * 0.75)),
            }
          : item,
      );
    } else if (body.length > 32) {
      body = truncate(body, Math.floor(Buffer.byteLength(body, 'utf8') * 0.75));
    } else break;
  }
  return { ...metadata, body, comments };
};

if (!isMainThread && parentPort !== null) {
  const parent = parentPort;
  const port: MessagePort = workerData;
  const runtime = ManagedRuntime.make(Layer.empty);
  const registry = makeIssueTrackerRegistry((request) => requestTransport(port, request));
  const githubLists = new Map<string, { etag: string; issues: ReadonlyArray<IssueSummary> }>();
  const azureLists = new Map<string, { syncedAt: number; issues: ReadonlyArray<IssueSummary> }>();
  parent.on('message', (message: IssueWorkerTask | { id: number; task: IssueWorkerTask }) => {
    const task = 'task' in message ? message.task : message;
    const send = (result: IssueWorkerResult) =>
      parent.postMessage('task' in message ? { id: message.id, result } : result);
    const operation =
      task.kind === 'formatIssueSnapshot'
        ? Effect.succeed(formatIssueSnapshot(task.detail))
        : task.kind === 'listIssues'
          ? task.query !== undefined && task.query.length >= 2
            ? task.tracker === 'github-issues'
              ? registry.github.searchIssues(
                  task.path,
                  task.scope,
                  task.query,
                  task.page ?? 1,
                  task.state,
                  task.assignedOnly,
                )
              : registry.azure.listIssues(
                  task.path,
                  task.scope,
                  undefined,
                  task.query,
                  task.page ?? 1,
                  false,
                  task.state,
                  task.assignedOnly,
                )
            : task.tracker === 'github-issues'
              ? Effect.gen(function* () {
                  const cacheKey = JSON.stringify([
                    task.path,
                    task.scope,
                    task.page ?? 1,
                    task.state,
                    task.assignedOnly,
                  ]);
                  const cached = githubLists.get(cacheKey);
                  const result = yield* registry.github.pollIssues(
                    task.path,
                    task.scope,
                    task.background ? cached?.etag : undefined,
                    task.page ?? 1,
                    task.background,
                    task.state,
                    task.assignedOnly,
                  );
                  if (result.unchanged) return cached?.issues ?? [];
                  githubLists.set(cacheKey, { etag: result.etag, issues: result.issues });
                  return result.issues;
                })
              : Effect.gen(function* () {
                  const cacheKey = JSON.stringify([
                    task.path,
                    task.scope,
                    task.page ?? 1,
                    task.state,
                    task.assignedOnly,
                  ]);
                  const cached = azureLists.get(cacheKey);
                  const delta = task.background === true && cached !== undefined;
                  const syncedAt = yield* Clock.currentTimeMillis;
                  const issues = yield* registry.azure.listIssues(
                    task.path,
                    task.scope,
                    delta ? new Date(cached.syncedAt - 120_000).toISOString() : undefined,
                    undefined,
                    task.page ?? 1,
                    task.background,
                    delta ? undefined : task.state,
                    delta ? false : task.assignedOnly,
                  );
                  const merged = delta
                    ? [
                        ...issues,
                        ...cached.issues.filter(
                          (old) => !issues.some((issue) => issue.key === old.key),
                        ),
                      ]
                    : issues;
                  const filtered = merged.filter(
                    (issue) =>
                      (task.state === undefined ||
                        task.state === 'all' ||
                        issue.isClosed === (task.state === 'closed')) &&
                      (task.assignedOnly !== true || issue.assignedToMe),
                  );
                  azureLists.set(cacheKey, { syncedAt, issues: filtered });
                  return filtered;
                })
          : task.kind === 'listAzureKeys'
            ? registry.azure.listKeys(task.path, task.scope)
            : task.kind === 'getIssue'
              ? (task.tracker === 'github-issues' ? registry.github : registry.azure).getIssue(
                  task.path,
                  task.key,
                )
              : task.kind === 'parseRemotes'
                ? Effect.succeed(
                    task.remotes.map(registry.parseRemoteUrl).find((value) => value !== null) ??
                      null,
                  )
                : task.kind === 'discoverProjects'
                  ? task.tracker === 'github-issues'
                    ? registry.github.discoverProjects()
                    : registry.azure.discoverProjects(task.organization)
                  : task.kind === 'verifyAzure'
                    ? registry.azure.verify()
                    : task.kind === 'checkGitHubIssues'
                      ? registry.github.checkIssues(task.path)
                      : task.tracker === 'github-issues'
                        ? registry.github.discoverScopes(task.path)
                        : registry.azure.discoverScopes(task.path);
    void runtime.runPromise(operation).then(
      (value) =>
        send(
          value === undefined ? { ok: true } : ({ ok: true, value } satisfies IssueWorkerResult),
        ),
      (error: unknown) =>
        send({
          ok: false,
          reason: error instanceof IssueTrackerError ? error.reason : 'TrackerError',
          detail:
            error instanceof IssueTrackerError ? error.detail : 'Issue tracker worker failed.',
          ...(error instanceof IssueTrackerError && error.resetAt !== undefined
            ? { resetAt: error.resetAt }
            : {}),
        } satisfies IssueWorkerResult),
    );
  });
}
