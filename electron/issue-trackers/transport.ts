import { Effect, Layer, ManagedRuntime } from 'effect';
import type { MessagePort } from 'node:worker_threads';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { TrackerAuthShape } from './tracker-auth';
import { observeGitHubBudget, shouldSkipGitHubPoll } from '../git-hosts/github-budget';

export interface TransportRequest {
  readonly kind: 'github' | 'azure-devops';
  readonly url: string;
  readonly method: 'GET' | 'POST';
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly background?: boolean;
}
export interface TransportResponse {
  readonly status: number;
  readonly body: string;
  readonly headers?: Readonly<Record<string, string>>;
}
type Outbound = { readonly id: number; readonly request: TransportRequest };
type Inbound = {
  readonly id: number;
  readonly response?: TransportResponse;
  readonly error?: { readonly reason: IssueTrackerError['reason']; readonly detail: string };
};
let nextId = 0;

const testDestination = (request: TransportRequest, original: URL): string => {
  if (process.env['SPENCE_E2E'] !== '1') return request.url;
  const configured =
    process.env[
      request.kind === 'github' ? 'SPENCE_E2E_TRACKER_GITHUB_URL' : 'SPENCE_E2E_TRACKER_AZURE_URL'
    ];
  if (configured === undefined) return request.url;
  try {
    const mock = new URL(configured);
    if (
      mock.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(mock.hostname) ||
      mock.username ||
      mock.password
    )
      return request.url;
    return new URL(original.pathname + original.search, mock).toString();
  } catch {
    return request.url;
  }
};

/** Execute only known HTTPS tracker endpoints; redirects must never receive credentials. */
export const attachTransport = (
  port: MessagePort,
  auth: Pick<TrackerAuthShape, 'withToken'>,
  fetcher: (url: string, init: RequestInit) => Promise<Response>,
) => {
  const runtime = ManagedRuntime.make(Layer.empty);
  const listener = (message: Outbound) => {
    const { id, request } = message;
    const execute = Effect.gen(function* () {
      const url = new URL(request.url);
      const allowed =
        request.kind === 'github'
          ? url.hostname === 'api.github.com'
          : url.hostname === 'dev.azure.com' || url.hostname === 'app.vssps.visualstudio.com';
      if (url.protocol !== 'https:' || !allowed || url.username || url.password || url.port)
        return yield* new IssueTrackerError({
          reason: 'Forbidden',
          detail: 'Tracker transport rejected the destination.',
        });
      if (
        request.kind === 'github' &&
        request.background === true &&
        shouldSkipGitHubPoll(Date.now())
      )
        return { status: 304, body: '' };
      return yield* auth.withToken(request.kind, (token) =>
        Effect.tryPromise({
          try: async () => {
            const authorization =
              request.kind === 'github'
                ? `Bearer ${token}`
                : `Basic ${Buffer.from(`:${token}`).toString('base64')}`;
            const headers = new Headers({
              authorization,
              accept: 'application/json',
              'content-type': 'application/json',
            });
            const etag = request.headers?.['if-none-match'];
            if (etag !== undefined) headers.set('if-none-match', etag);
            const response = await fetcher(testDestination(request, url), {
              method: request.method,
              redirect: 'manual',
              headers,
              ...(request.body === undefined ? {} : { body: request.body }),
            });
            const responseHeaders: Record<string, string> = {};
            for (const name of [
              'etag',
              'retry-after',
              'x-ratelimit-remaining',
              'x-ratelimit-reset',
              'x-ms-continuationtoken',
            ]) {
              const value = response.headers.get(name);
              if (value !== null) responseHeaders[name] = value;
            }
            if (request.kind === 'github') observeGitHubBudget(responseHeaders, Date.now());
            return {
              status: response.status,
              body: await response.text(),
              headers: responseHeaders,
            };
          },
          catch: () =>
            new IssueTrackerError({
              reason: 'NetworkUnavailable',
              detail: 'Could not reach the issue tracker.',
            }),
        }),
      );
    });
    void runtime
      .runPromise(
        execute.pipe(
          Effect.match({
            onFailure: (error): Inbound => ({
              id,
              error: { reason: error.reason, detail: error.detail },
            }),
            onSuccess: (response): Inbound => ({ id, response }),
          }),
        ),
      )
      .then((response) => port.postMessage(response));
  };
  port.on('message', listener);
  return () => {
    port.off('message', listener);
    void runtime.dispose();
  };
};

export const requestTransport = (
  port: MessagePort,
  request: TransportRequest,
): Promise<TransportResponse> => {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const listener = (message: Inbound) => {
      if (message.id !== id) return;
      port.off('message', listener);
      if (message.response !== undefined) resolve(message.response);
      else
        reject(
          new IssueTrackerError(
            message.error ?? { reason: 'TrackerError', detail: 'Invalid transport response.' },
          ),
        );
    };
    port.on('message', listener);
    port.postMessage({ id, request } satisfies Outbound);
  });
};
