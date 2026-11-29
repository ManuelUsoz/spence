import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';

describe('issue-worker', () => {
  it('bounds issue context in the worker', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'spence-issue-snapshot-'));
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
      const response = new Promise<{
        ok: boolean;
        value: {
          body: string;
          title: string;
          comments: ReadonlyArray<{ body: string }>;
          omittedComments: number;
        };
      }>((resolve) => worker.once('message', resolve));
      worker.postMessage({
        kind: 'formatIssueSnapshot',
        detail: {
          key: '123',
          title: 'T'.repeat(5000),
          type: 'Issue',
          state: 'open',
          isClosed: false,
          assignedToMe: false,
          labels: Array.from({ length: 30 }, () => '\u0000'.repeat(200)),
          assignees: Array.from({ length: 30 }, () => '\u0000'.repeat(200)),
          author: 'alice',
          updatedAt: '2026-01-01',
          commentCount: 16,
          url: 'https://example.com/123',
          body: '![secret](https://example.com/image.png)' + 'x'.repeat(9000),
          linked: [],
          comments: Array.from({ length: 16 }, (_, i) => ({
            author: 'bob',
            createdAt: String(i),
            body: `comment-${i} ${'y'.repeat(3000)}`,
          })),
        },
      });
      const result = await response;
      expect(result.ok).toBe(true);
      expect(result.value.omittedComments).toBe(1);
      expect(result.value.comments).toHaveLength(15);
      expect(JSON.stringify(result.value)).not.toContain('linked');
      expect(Buffer.byteLength(result.value.body, 'utf8')).toBe(8192);
      for (const comment of result.value.comments)
        expect(Buffer.byteLength(comment.body, 'utf8')).toBeLessThanOrEqual(2048);
      expect(result.value.body).toContain('[truncated]');
      expect(result.value.body).not.toContain('https://example.com/image.png');
      expect(result.value.comments.at(-1)?.body).toContain('comment-15');
      expect(result.value.title.length).toBeLessThanOrEqual(1024);
      expect(Buffer.byteLength(JSON.stringify(result.value), 'utf8')).toBeLessThanOrEqual(
        24 * 1024,
      );
    } finally {
      await worker.terminate();
      port1.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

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
      const scopeResponse = new Promise<unknown>((resolve) => worker.once('message', resolve));
      worker.postMessage({ kind: 'discoverScopes', tracker: 'github-issues', path: 'owner/repo' });
      for (let i = 0; i < 2; i++) {
        const scopeRequest = await new Promise<{ id: number }>((resolve) =>
          port1.once('message', resolve),
        );
        port1.postMessage({ id: scopeRequest.id, response: { status: 200, body: '[]' } });
      }
      expect(await scopeResponse).toEqual({
        ok: true,
        value: [{ opaque: 'all', label: 'Entire project' }],
      });
      const suggestion = new Promise<unknown>((resolve) => worker.once('message', resolve));
      worker.postMessage({
        kind: 'parseRemotes',
        remotes: ['https://dev.azure.com/org/project/_git/repo'],
      });
      expect(await suggestion).toEqual({
        ok: true,
        value: { kind: 'azure-boards', canonicalPath: 'org/project' },
      });
      const listResponse = new Promise<unknown>((resolve) => worker.once('message', resolve));
      worker.postMessage({
        kind: 'listIssues',
        tracker: 'github-issues',
        path: 'owner/repo',
        scope: 'all',
      });
      const listRequest = await new Promise<{ id: number }>((resolve) =>
        port1.once('message', resolve),
      );
      port1.postMessage({
        id: listRequest.id,
        response: {
          status: 200,
          body: '[{"number":1,"title":"Issue","state":"open"}]',
          headers: { etag: '"v1"' },
        },
      });
      const userRequest = await new Promise<{ id: number }>((resolve) =>
        port1.once('message', resolve),
      );
      port1.postMessage({ id: userRequest.id, response: { status: 200, body: '{"login":"me"}' } });
      expect(await listResponse).toMatchObject({ ok: true, value: [{ key: '1', title: 'Issue' }] });
      const pollResponse = new Promise<unknown>((resolve) => worker.once('message', resolve));
      worker.postMessage({
        kind: 'listIssues',
        tracker: 'github-issues',
        path: 'owner/repo',
        scope: 'all',
        background: true,
      });
      const pollRequest = await new Promise<{
        id: number;
        request: { headers: Record<string, string> };
      }>((resolve) => port1.once('message', resolve));
      expect(pollRequest.request.headers['if-none-match']).toBe('"v1"');
      port1.postMessage({ id: pollRequest.id, response: { status: 304, body: '' } });
      expect(await pollResponse).toMatchObject({ ok: true, value: [{ key: '1', title: 'Issue' }] });
    } finally {
      port1.close();
      await worker.terminate();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

it('correlates simultaneous worker tasks', async () => {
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
    const response = new Promise<unknown>((resolve) => worker.once('message', resolve));
    worker.postMessage({ id: 7, task: { kind: 'parseRemotes', remotes: [] } });
    expect(
      await Promise.race([
        response,
        new Promise((resolve) => setTimeout(() => resolve('timeout'), 1000)),
      ]),
    ).toEqual({ id: 7, result: { ok: true, value: null } });
  } finally {
    port1.close();
    await worker.terminate();
    await rm(dir, { recursive: true, force: true });
  }
});
