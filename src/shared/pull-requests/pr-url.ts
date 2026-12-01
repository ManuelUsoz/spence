import { PullRequestNumber, type GitHostKind } from './pull-requests.rpc';

/** Parsed components of a supported external Pull request URL. */
export interface ParsedPullRequestUrl {
  readonly host: GitHostKind;
  readonly canonicalPath: string;
  readonly displayRepo: string;
  readonly number: PullRequestNumber;
  readonly url: string;
}

const GITHUB_PR_PATH_RE =
  /^\/([^/]+)\/([^/]+)\/pull\/([1-9]\d*)(?:\/(?:commits|checks|files)(?:\/.*)?)?\/?$/i;

/**
 * Parses a GitHub Pull request URL (including `/files`, `/commits`, `/checks` sub-paths,
 * query params, and `#` fragments). Returns `null` for non-HTTPS URLs, URLs with credentials,
 * non-GitHub hosts, or non-PR paths.
 */
export const parsePullRequestUrl = (rawUrl: string): ParsedPullRequestUrl | null => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 'github.com' && hostname !== 'www.github.com') return null;

  const match = GITHUB_PR_PATH_RE.exec(parsed.pathname);
  if (match === null) return null;

  const owner = match[1];
  const repo = match[2];
  const numberRaw = match[3];
  if (owner === undefined || repo === undefined || numberRaw === undefined) return null;

  const num = Number(numberRaw);
  if (!Number.isSafeInteger(num) || num <= 0) return null;

  const displayRepo = `${owner}/${repo}`;
  return {
    host: 'github',
    canonicalPath: displayRepo.toLowerCase(),
    displayRepo,
    number: PullRequestNumber.make(num),
    url: rawUrl,
  };
};

/** Returns true when `rawUrl` is a recognized GitHub Pull request URL. */
export const isPullRequestUrl = (rawUrl: string): boolean => parsePullRequestUrl(rawUrl) !== null;
