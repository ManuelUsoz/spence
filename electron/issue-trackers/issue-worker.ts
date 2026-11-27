import { Effect, Layer, ManagedRuntime } from 'effect';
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
    }
  | {
      readonly kind: 'getIssue';
      readonly tracker: 'github-issues' | 'azure-boards';
      readonly path: string;
      readonly key: string;
    }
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
        | IssueDetail
        | null;
    }
  | { readonly ok: false; readonly reason: IssueTrackerError['reason']; readonly detail: string };

if (!isMainThread && parentPort !== null) {
  const parent = parentPort;
  const port: MessagePort = workerData;
  const runtime = ManagedRuntime.make(Layer.empty);
  const registry = makeIssueTrackerRegistry((request) => requestTransport(port, request));
  parent.on('message', (task: IssueWorkerTask) => {
    const operation =
      task.kind === 'listIssues'
        ? (task.tracker === 'github-issues' ? registry.github : registry.azure).listIssues(
            task.path,
            task.scope,
          )
        : task.kind === 'getIssue'
          ? (task.tracker === 'github-issues' ? registry.github : registry.azure).getIssue(
              task.path,
              task.key,
            )
          : task.kind === 'parseRemotes'
            ? Effect.succeed(
                task.remotes.map(registry.parseRemoteUrl).find((value) => value !== null) ?? null,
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
        parent.postMessage(
          value === undefined ? { ok: true } : ({ ok: true, value } satisfies IssueWorkerResult),
        ),
      (error: unknown) =>
        parent.postMessage({
          ok: false,
          reason: error instanceof IssueTrackerError ? error.reason : 'TrackerError',
          detail:
            error instanceof IssueTrackerError ? error.detail : 'Issue tracker worker failed.',
        } satisfies IssueWorkerResult),
    );
  });
}
