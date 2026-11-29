import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { HttpClient, HttpClientResponse } from 'effect/http';
import { MessageChannel } from 'node:worker_threads';
import type { TrackerAuthShape } from './tracker-auth';
import { attachTransport, requestTransport } from './transport';
import { GitHubHttp, layerGitHubHttp } from '../git-hosts/github-http';

describe('issue tracker transport', () => {
  it('routes tracker requests to a loopback mock only in E2E mode', async () => {
    const oldMode = process.env['SPENCE_E2E'];
    const oldUrl = process.env['SPENCE_E2E_TRACKER_GITHUB_URL'];
    process.env['SPENCE_E2E'] = '1';
    process.env['SPENCE_E2E_TRACKER_GITHUB_URL'] = 'http://127.0.0.1:4567';
    const { port1, port2 } = new MessageChannel();
    let fetched = '';
    const dispose = attachTransport(
      port1,
      { withToken: (_kind, use) => use('secret') },
      async (url) => {
        fetched = url;
        return new Response('{}');
      },
    );
    try {
      await requestTransport(port2, {
        kind: 'github',
        url: 'https://api.github.com/repos/o/r/issues?state=open',
        method: 'GET',
      });
      expect(fetched).toBe('http://127.0.0.1:4567/repos/o/r/issues?state=open');
      process.env['SPENCE_E2E'] = '0';
      await requestTransport(port2, {
        kind: 'github',
        url: 'https://api.github.com/user',
        method: 'GET',
      });
      expect(fetched).toBe('https://api.github.com/user');
      process.env['SPENCE_E2E'] = '1';
      process.env['SPENCE_E2E_TRACKER_GITHUB_URL'] = 'http://example.com';
      await requestTransport(port2, {
        kind: 'github',
        url: 'https://api.github.com/user',
        method: 'GET',
      });
      expect(fetched).toBe('https://api.github.com/user');
    } finally {
      if (oldMode === undefined) delete process.env['SPENCE_E2E'];
      else process.env['SPENCE_E2E'] = oldMode;
      if (oldUrl === undefined) delete process.env['SPENCE_E2E_TRACKER_GITHUB_URL'];
      else process.env['SPENCE_E2E_TRACKER_GITHUB_URL'] = oldUrl;
      dispose();
      port1.close();
      port2.close();
    }
  });
  it.effect('shares the GitHub budget with pull request reads', () =>
    Effect.gen(function* () {
      const client = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response('{}', {
                status: 200,
                headers: { 'x-ratelimit-remaining': '199', 'x-ratelimit-reset': '2000000000' },
              }),
            ),
          ),
        ),
      );
      yield* GitHubHttp.use((http) => http.getJson('https://api.github.com/user')).pipe(
        Effect.provide(layerGitHubHttp.pipe(Layer.provide(client))),
      );
      const { port1, port2 } = new MessageChannel();
      let calls = 0;
      const dispose = attachTransport(
        port1,
        { withToken: (_kind, use) => use('secret') },
        async () => {
          calls++;
          return new Response('[]');
        },
      );
      const result = yield* Effect.promise(() =>
        requestTransport(port2, {
          kind: 'github',
          url: 'https://api.github.com/repos/o/r/issues',
          method: 'GET',
          headers: { 'if-none-match': 'v1' },
          background: true,
        }),
      );
      expect(result.status).toBe(304);
      expect(calls).toBe(0);
      dispose();
      port1.close();
      port2.close();
    }),
  );
  it.effect('round trips over a MessagePort and attaches authorization only in main', () =>
    Effect.gen(function* () {
      const { port1, port2 } = new MessageChannel();
      const seen: string[] = [];
      const auth: Pick<TrackerAuthShape, 'withToken'> = {
        withToken: (_kind, use) => use('secret'),
      };
      const dispose = attachTransport(port1, auth, async (_url, init) => {
        seen.push(new Headers(init.headers).get('authorization') ?? '');
        expect(new Headers(init.headers).get('if-none-match')).toBe('etag-1');
        return new Response('{"name":"Ada"}', {
          status: 200,
          headers: { etag: 'etag-2', 'x-ms-continuationtoken': 'next' },
        });
      });
      const result = yield* Effect.promise(() =>
        requestTransport(port2, {
          kind: 'azure-devops',
          url: 'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1',
          method: 'GET',
          headers: { 'if-none-match': 'etag-1' },
        }),
      );
      expect(result.status).toBe(200);
      expect(result.headers?.['etag']).toBe('etag-2');
      expect(result.headers?.['x-ms-continuationtoken']).toBe('next');
      expect(result.body).toContain('Ada');
      expect(JSON.stringify(result)).not.toContain('secret');
      expect(seen).toEqual([`Basic ${Buffer.from(':secret').toString('base64')}`]);
      dispose();
      port1.close();
      port2.close();
    }),
  );
});
