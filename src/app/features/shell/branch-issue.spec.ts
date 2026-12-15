import { describe, expect, it } from 'vitest';
import { extractIssueNumberFromBranch } from './branch-issue';

describe('extractIssueNumberFromBranch', () => {
  it('extracts explicit hash issue numbers', () => {
    expect(extractIssueNumberFromBranch('wt/#99-worktree-selector')).toBe('99');
    expect(extractIssueNumberFromBranch('fix/#123')).toBe('123');
    expect(extractIssueNumberFromBranch('#7')).toBe('7');
  });

  it('extracts standalone numeric segments from common branch conventions', () => {
    expect(extractIssueNumberFromBranch('feat/99-worktree-selector')).toBe('99');
    expect(extractIssueNumberFromBranch('issue-42/login')).toBe('42');
    expect(extractIssueNumberFromBranch('123-fix-bug')).toBe('123');
    expect(extractIssueNumberFromBranch('wt/gh-231-status-island')).toBe('231');
    expect(extractIssueNumberFromBranch('bugfix/456')).toBe('456');
    expect(extractIssueNumberFromBranch('feat_88_dark_mode')).toBe('88');
  });

  it('ignores semver strings, plain branches, zero, and overly long numbers', () => {
    expect(extractIssueNumberFromBranch('main')).toBeNull();
    expect(extractIssueNumberFromBranch('wt/composer-selector')).toBeNull();
    expect(extractIssueNumberFromBranch('release/v1.2.3')).toBeNull();
    expect(extractIssueNumberFromBranch('release/2.0')).toBeNull();
    expect(extractIssueNumberFromBranch('feat/0-nothing')).toBeNull();
    expect(extractIssueNumberFromBranch('feat/12345678-too-long')).toBeNull();
    expect(extractIssueNumberFromBranch('   ')).toBeNull();
  });
});
