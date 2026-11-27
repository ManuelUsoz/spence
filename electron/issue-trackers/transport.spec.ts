import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { MessageChannel } from 'node:worker_threads';
import type { TrackerAuthShape } from './tracker-auth';
import { attachTransport, requestTransport } from './transport';

describe('issue tracker transport', () => {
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
