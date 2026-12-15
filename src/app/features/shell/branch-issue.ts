/**
 * Extracts a positive numeric issue key from a Git branch name, or `null` when none is present.
 *
 * Recognizes explicit `#123` tokens as well as standalone integer segments delimited by `/`, `-`,
 * or `_` (e.g. `feat/99-worktree-selector`, `issue-42/login`, `123-fix`, `wt/gh-231-island`),
 * while ignoring semver-like version numbers such as `release/v1.2.3`.
 */
export const extractIssueNumberFromBranch = (branch: string): string | null => {
  const trimmed = branch.trim();
  if (trimmed.length === 0) return null;

  // Strip semver-like patterns (v1.2.3, 1.2, 2.0.1) so version branches do not false-match.
  const withoutVersions = trimmed.replace(/\bv?\d+\.\d+(?:\.\d+)?\b/gi, '');

  const hashMatch = /#(\d+)/.exec(withoutVersions);
  if (hashMatch !== null) {
    const num = hashMatch[1];
    if (num !== undefined && isValidIssueDigits(num)) return String(Number(num));
  }

  const segmentMatch = /(?:^|[/\-_])(\d+)(?:$|[/\-_])/.exec(withoutVersions);
  if (segmentMatch !== null) {
    const num = segmentMatch[1];
    if (num !== undefined && isValidIssueDigits(num)) return String(Number(num));
  }

  return null;
};

const isValidIssueDigits = (digits: string): boolean => {
  if (digits.length === 0 || digits.length > 7) return false;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value >= 1;
};
