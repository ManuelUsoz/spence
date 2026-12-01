import { describe, expect, it } from 'vitest';
import { isPullRequestUrl, parsePullRequestUrl } from './pr-url';

describe('parsePullRequestUrl', () => {
  it('parses a standard GitHub PR URL and normalizes canonicalPath', () => {
    const url = 'https://github.com/AcmeOrg/SpenceApp/pull/42';
    expect(parsePullRequestUrl(url)).toEqual({
      host: 'github',
      canonicalPath: 'acmeorg/spenceapp',
      displayRepo: 'AcmeOrg/SpenceApp',
      number: 42,
      url,
    });
    expect(isPullRequestUrl(url)).toBe(true);
  });

  it('accepts trailing slash, www host, sub-paths, query params, and fragments', () => {
    const cases = [
      'https://github.com/org/repo/pull/7/',
      'https://www.github.com/org/repo/pull/7',
      'https://github.com/org/repo/pull/7/files',
      'https://github.com/org/repo/pull/7/files#diff-1234',
      'https://github.com/org/repo/pull/7/commits',
      'https://github.com/org/repo/pull/7/commits/abcdef123456',
      'https://github.com/org/repo/pull/7/checks?check_run_id=99',
      'https://github.com/org/repo/pull/7#discussion_r12345',
    ];
    for (const url of cases) {
      const parsed = parsePullRequestUrl(url);
      expect(parsed?.canonicalPath).toBe('org/repo');
      expect(parsed?.number).toBe(7);
      expect(parsed?.url).toBe(url);
    }
  });

  it('rejects non-HTTPS, credentials, other hosts, and non-PR GitHub paths', () => {
    const invalid = [
      'not-a-url',
      'http://github.com/org/repo/pull/42',
      'https://user:pass@github.com/org/repo/pull/42',
      'https://gitlab.com/org/repo/pull/42',
      'https://github.com/org/repo/issues/42',
      'https://github.com/org/repo/pulls',
      'https://github.com/org/repo/pull/0',
      'https://github.com/org/repo/pull/abc',
      'https://github.com/org/repo/pull/new/main',
      'https://github.com/org/repo/pull/9999999999999999999999',
    ];
    for (const url of invalid) {
      expect(parsePullRequestUrl(url)).toBeNull();
      expect(isPullRequestUrl(url)).toBe(false);
    }
  });
});
