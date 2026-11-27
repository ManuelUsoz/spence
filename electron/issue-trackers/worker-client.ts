import { net } from 'electron';
import { Effect } from 'effect';
import path from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { TrackerAuthShape } from './tracker-auth';
import { attachTransport } from './transport';
import type { IssueWorkerResult, IssueWorkerTask } from './issue-worker';

type WorkerValue = Extract<IssueWorkerResult, { ok: true }>['value'];

export const runIssueWorker = (
  auth: TrackerAuthShape,
  task: IssueWorkerTask,
): Effect.Effect<WorkerValue, IssueTrackerError> =>
  Effect.tryPromise({
    try: () =>
      new Promise<WorkerValue>((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        const worker = new Worker(path.join(__dirname, 'issue-worker.js'), {
          workerData: port2,
          transferList: [port2],
        });
        const detach = attachTransport(port1, auth, net.fetch);
        let settled = false;
        const timer = setTimeout(
          () =>
            fail(
              new IssueTrackerError({
                reason: 'TrackerUnavailable',
                detail: 'Issue tracker worker timed out.',
              }),
            ),
          30_000,
        );
        const finish = () => {
          if (settled) return false;
          settled = true;
          clearTimeout(timer);
          detach();
          port1.close();
          void worker.terminate();
          return true;
        };
        const fail = (error: Error) => {
          if (finish()) reject(error);
        };
        worker.once('message', (result: IssueWorkerResult) => {
          if (!finish()) return;
          if (result.ok) resolve(result.value);
          else reject(new IssueTrackerError({ reason: result.reason, detail: result.detail }));
        });
        worker.once('error', fail);
        worker.once('exit', () =>
          fail(
            new IssueTrackerError({
              reason: 'TrackerUnavailable',
              detail: 'Issue tracker worker exited before responding.',
            }),
          ),
        );
        worker.postMessage(task);
      }),
    catch: (error) =>
      error instanceof IssueTrackerError
        ? error
        : new IssueTrackerError({ reason: 'TrackerError', detail: 'Issue tracker worker failed.' }),
  });
