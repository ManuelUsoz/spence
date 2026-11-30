import { Effect } from 'effect';
import type { HostAccount } from '../../src/shared/pull-requests/pull-requests.rpc';

const AVATAR_ORIGIN = 'https://avatars.githubusercontent.com';
const MAX_AVATAR_BYTES = 256 * 1024;
const AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export const withGitHubAvatar = (account: HostAccount): Effect.Effect<HostAccount> => {
  if (account.avatarUrl === null) return Effect.succeed(account);

  const url = URL.parse(account.avatarUrl);
  if (
    url === null ||
    url.origin !== AVATAR_ORIGIN ||
    url.username !== '' ||
    url.password !== '' ||
    !/^\/u\/\d+$/.test(url.pathname)
  ) {
    return Effect.succeed({ ...account, avatarUrl: null });
  }

  url.searchParams.set('s', '64');
  return Effect.tryPromise(async (signal) => {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    });
    const mime = response.headers.get('content-type') ?? '';
    const body = response.body;
    if (body === null) return null;

    const reader = body.getReader();
    try {
      if (!response.ok || !AVATAR_TYPES.has(mime)) return null;

      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > MAX_AVATAR_BYTES) return null;
        chunks.push(chunk.value);
      }
      return bytes === 0 ? null : `data:${mime};base64,${Buffer.concat(chunks).toString('base64')}`;
    } finally {
      await reader.cancel();
    }
  }).pipe(
    Effect.catch(() => Effect.succeed(null)),
    Effect.map((avatarUrl) => ({ ...account, avatarUrl })),
  );
};
