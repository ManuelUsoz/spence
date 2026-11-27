import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';

describe('issue-worker', () => {
  it('constructs verification in a worker and uses a MessagePort for transport', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'spence-issue-worker-'));
    const bundle = path.join(dir, 'worker.cjs');
    await build({
      entryPoints: ['electron/issue-trackers/issue-worker.ts'],
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'cjs',
    });
    const { port1, port2 } = new MessageChannel();
    const worker = new Worker(bundle, { workerData: port2, transferList: [port2] });
    try {
      const request = new Promise<{ id: number; request: { url: string } }>((resolve) =>
        port1.once('message', resolve),
      );
      const response = new Promise<unknown>((resolve) => worker.once('message', resolve));
      worker.postMessage({ kind: 'verifyAzure' });
      const outbound = await request;
      expect(outbound.request.url).toContain('vssps.visualstudio.com');
      expect(JSON.stringify(outbound)).not.toContain('authorization');
      port1.postMessage({ id: outbound.id, response: { status: 200, body: '{"id":"user-1"}' } });
      expect(await response).toEqual({ ok: true });
      const nextRequest = new Promise<{ id: number }>((resolve) => port1.once('message', resolve));
      const nextResponse = new Promise<unknown>((resolve) => worker.once('message', resolve));
      worker.postMessage({ kind: 'checkGitHubIssues', path: 'owner/repo' });
      const next = await nextRequest;
      port1.postMessage({ id: next.id, response: { status: 403, body: '{}' } });
      expect(await nextResponse).toMatchObject({
        ok: false,
        reason: 'Forbidden',
        detail: expect.stringContaining('Issues: read'),
      });
    } finally {
      port1.close();
      await worker.terminate();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
