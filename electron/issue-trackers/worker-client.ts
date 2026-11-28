import { net } from 'electron';
import { Effect } from 'effect';
import path from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { TrackerAuthShape } from './tracker-auth';
import { attachTransport } from './transport';
import type { IssueWorkerResult, IssueWorkerTask } from './issue-worker';

type WorkerValue = Extract<IssueWorkerResult, { ok: true }>['value'];
type Pending = {
  resolve: (value: WorkerValue) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const workers = new WeakMap<TrackerAuthShape, (task: IssueWorkerTask) => Promise<WorkerValue>>();
const workerClosers = new Set<() => void>();
export const invalidateIssueWorkers = (): void => {
  for (const close of workerClosers) close();
};

const makeWorker = (auth: TrackerAuthShape) => {
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(path.join(__dirname, 'issue-worker.js'), {
    workerData: port2,
    transferList: [port2],
  });
  const detach = attachTransport(port1, auth, net.fetch);
  const pending = new Map<number, Pending>();
  let nextId = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const invalidate = () =>
    close(
      new IssueTrackerError({
        reason: 'NotAuthenticated',
        detail: 'Issue tracker account changed.',
      }),
    );
  const close = (error: Error) => {
    if (closed) return;
    closed = true;
    workerClosers.delete(invalidate);
    if (idle !== undefined) clearTimeout(idle);
    workers.delete(auth);
    detach();
    port1.close();
    void worker.terminate();
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  };
  workerClosers.add(invalidate);
  worker.on('message', ({ id, result }: { id: number; result: IssueWorkerResult }) => {
    const entry = pending.get(id);
    if (entry === undefined) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (result.ok) entry.resolve(result.value);
    else
      entry.reject(
        new IssueTrackerError({
          reason: result.reason,
          detail: result.detail,
          ...(result.resetAt === undefined ? {} : { resetAt: result.resetAt }),
        }),
      );
    if (pending.size === 0)
      idle = setTimeout(
        () =>
          close(new IssueTrackerError({ reason: 'TrackerUnavailable', detail: 'Worker idle.' })),
        300_000,
      );
  });
  worker.on('error', close);
  worker.on('exit', () =>
    close(
      new IssueTrackerError({
        reason: 'TrackerUnavailable',
        detail: 'Issue tracker worker exited.',
      }),
    ),
  );
  return (task: IssueWorkerTask) =>
    new Promise<WorkerValue>((resolve, reject) => {
      if (idle !== undefined) clearTimeout(idle);
      const id = ++nextId;
      const timer = setTimeout(
        () =>
          close(
            new IssueTrackerError({
              reason: 'TrackerUnavailable',
              detail: 'Issue tracker worker timed out.',
            }),
          ),
        30_000,
      );
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ id, task });
    });
};

export const runIssueWorker = (
  auth: TrackerAuthShape,
  task: IssueWorkerTask,
): Effect.Effect<WorkerValue, IssueTrackerError> =>
  Effect.tryPromise({
    try: () => {
      let run = workers.get(auth);
      if (run === undefined) {
        run = makeWorker(auth);
        workers.set(auth, run);
      }
      return run(task);
    },
    catch: (error) =>
      error instanceof IssueTrackerError
        ? error
        : new IssueTrackerError({ reason: 'TrackerError', detail: 'Issue tracker worker failed.' }),
  });
