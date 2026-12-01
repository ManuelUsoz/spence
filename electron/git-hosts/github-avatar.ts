import { Effect } from 'effect';
import type {
  HostAccount,
  HostActor,
  PullRequestDetail,
} from '../../src/shared/pull-requests/pull-requests.rpc';

const AVATAR_ORIGIN = 'https://avatars.githubusercontent.com';
const MAX_AVATAR_BYTES = 256 * 1024;
const AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const AVATAR_PATH = /^\/(?:u|in)\/\d+$/;
const AVATAR_CACHE_LIMIT = 256;

const avatarCache = new Map<string, string | null>();

const cacheAvatar = (key: string, value: string | null): string | null => {
  avatarCache.set(key, value);
  if (avatarCache.size > AVATAR_CACHE_LIMIT) {
    const oldest = avatarCache.keys().next().value;
    if (oldest !== undefined) avatarCache.delete(oldest);
  }
  return value;
};

/**
 * Fetches a GitHub avatar from `avatars.githubusercontent.com` and converts it to a CSP-safe `data:` URL.
 * Already-resolved `data:image/` URLs pass through unchanged; invalid/unreachable URLs resolve to `null`.
 */
export const fetchGitHubAvatarDataUrl = (rawUrl: string | null): Effect.Effect<string | null> => {
  if (rawUrl === null) return Effect.succeed(null);
  if (rawUrl.startsWith('data:image/')) return Effect.succeed(rawUrl);

  const url = URL.parse(rawUrl);
  if (
    url === null ||
    url.origin !== AVATAR_ORIGIN ||
    url.username !== '' ||
    url.password !== '' ||
    !AVATAR_PATH.test(url.pathname)
  ) {
    return Effect.succeed(null);
  }

  url.searchParams.set('s', '64');
  const cacheKey = url.toString();
  if (avatarCache.has(cacheKey)) {
    return Effect.succeed(avatarCache.get(cacheKey) ?? null);
  }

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
    Effect.map((dataUrl) => cacheAvatar(cacheKey, dataUrl)),
  );
};

export const withGitHubAvatar = (account: HostAccount): Effect.Effect<HostAccount> =>
  fetchGitHubAvatarDataUrl(account.avatarUrl).pipe(
    Effect.map((avatarUrl) => ({ ...account, avatarUrl })),
  );

const collectActorAvatarUrl = (actor: HostActor, urls: Set<string>): void => {
  if (actor.avatarUrl !== null && !actor.avatarUrl.startsWith('data:image/')) {
    urls.add(actor.avatarUrl);
  }
};

const replaceActorAvatar = (
  actor: HostActor,
  resolved: ReadonlyMap<string, string | null>,
): HostActor => {
  if (actor.avatarUrl === null || actor.avatarUrl.startsWith('data:image/')) return actor;
  const next = resolved.get(actor.avatarUrl) ?? null;
  return next === actor.avatarUrl ? actor : { ...actor, avatarUrl: next };
};

/**
 * Resolves all unique GitHub avatar URLs on a `PullRequestDetail` into CSP-safe `data:` URLs.
 * Never fails; unreachable or disallowed URLs become `null`.
 */
export const resolvePullRequestDetailAvatars = Effect.fnUntraced(function* (
  detail: PullRequestDetail,
) {
  const uniqueUrls = new Set<string>();
  collectActorAvatarUrl(detail.author, uniqueUrls);
  for (const actor of detail.reviewers) collectActorAvatarUrl(actor, uniqueUrls);
  for (const actor of detail.assignees) collectActorAvatarUrl(actor, uniqueUrls);
  for (const review of detail.reviews) collectActorAvatarUrl(review.author, uniqueUrls);
  for (const comment of detail.comments) collectActorAvatarUrl(comment.author, uniqueUrls);
  for (const thread of detail.reviewThreads) {
    for (const comment of thread.comments) collectActorAvatarUrl(comment.author, uniqueUrls);
  }

  if (uniqueUrls.size === 0) return detail;

  const entries = yield* Effect.forEach(
    [...uniqueUrls],
    (url) => fetchGitHubAvatarDataUrl(url).pipe(Effect.map((dataUrl) => [url, dataUrl] as const)),
    { concurrency: 6 },
  );
  const resolved = new Map<string, string | null>(entries);

  return {
    ...detail,
    author: replaceActorAvatar(detail.author, resolved),
    reviewers: detail.reviewers.map((actor) => replaceActorAvatar(actor, resolved)),
    assignees: detail.assignees.map((actor) => replaceActorAvatar(actor, resolved)),
    reviews: detail.reviews.map((review) => ({
      ...review,
      author: replaceActorAvatar(review.author, resolved),
    })),
    comments: detail.comments.map((comment) => ({
      ...comment,
      author: replaceActorAvatar(comment.author, resolved),
    })),
    reviewThreads: detail.reviewThreads.map((thread) => ({
      ...thread,
      comments: thread.comments.map((comment) => ({
        ...comment,
        author: replaceActorAvatar(comment.author, resolved),
      })),
    })),
  };
});
