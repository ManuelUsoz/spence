import { Layer, ManagedRuntime } from 'effect';
import { isMainThread, parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { makeIssueTrackerRegistry } from './issue-tracker';
import { requestTransport } from './transport';

export type IssueWorkerTask =
  { readonly kind: 'verifyAzure' } | { readonly kind: 'checkGitHubIssues'; readonly path: string };
export type IssueWorkerResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: IssueTrackerError['reason']; readonly detail: string };

if (!isMainThread && parentPort !== null) {
  const parent = parentPort;
  const port: MessagePort = workerData;
  const runtime = ManagedRuntime.make(Layer.empty);
  const registry = makeIssueTrackerRegistry((request) => requestTransport(port, request));
  parent.on('message', (task: IssueWorkerTask) => {
    const operation =
      task.kind === 'verifyAzure'
        ? registry.azure.verify()
        : registry.github.checkIssues(task.path);
    void runtime.runPromise(operation).then(
      () => parent.postMessage({ ok: true } satisfies IssueWorkerResult),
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
