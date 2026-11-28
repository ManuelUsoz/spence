/** Shared quota observed by GitHub host and issue tracker transports in the main process. */
let remaining = Infinity;
let resetAt = 0;

export const observeGitHubBudget = (
  headers: Readonly<Record<string, string>>,
  now: number,
): void => {
  const value = headers['x-ratelimit-remaining'];
  const reset = headers['x-ratelimit-reset'];
  if (value === undefined || !Number.isFinite(Number(value))) return;
  remaining = Number(value);
  resetAt =
    reset !== undefined && Number.isFinite(Number(reset)) ? Number(reset) * 1_000 : now + 3_600_000;
};
export const shouldSkipGitHubPoll = (now: number): boolean => remaining < 200 && now < resetAt;
export const resetGitHubBudget = (): void => {
  remaining = Infinity;
  resetAt = 0;
};
