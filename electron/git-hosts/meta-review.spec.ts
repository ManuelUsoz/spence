import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer, Path } from 'effect';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerNodeReadFileSystem } from '../store/fs';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import { Timestamp } from '../../src/shared/projects/projects.rpc';
import {
  CommentId,
  PullRequestNumber,
  ReviewThreadId,
  type PullRequestDiff,
  type PullRequestDiffFile,
} from '../../src/shared/pull-requests/pull-requests.rpc';
import type { MetaReviewRecord } from '../../src/shared/pull-requests/meta-review';
import {
  buildMetaReviewPrompt,
  buildSingleFileMetaReviewPrompt,
  decodeMetaReviewReply,
  decodeSingleFileMetaReviewReply,
  MAX_META_REVIEW_DIFF_BYTES,
  MAX_REPO_RULE_BYTES,
  mergeMetaReviewFile,
  readRepoRulesExcerpts,
} from './meta-review';

const makeFile = (
  path: string,
  content: string,
  overrides: Partial<PullRequestDiffFile> = {},
): PullRequestDiffFile => ({
  path,
  status: 'modified',
  additions: 1,
  deletions: 0,
  hunks: [
    {
      header: '@@ -1,1 +1,2 @@',
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 2,
      lines: [
        { kind: 'context', content: 'const a = 1;', oldLine: 1, newLine: 1 },
        { kind: 'added', content, oldLine: null, newLine: 2 },
      ],
    },
  ],
  truncated: false,
  ...overrides,
});

const makeDiff = (files: ReadonlyArray<PullRequestDiffFile>): PullRequestDiff => ({
  ref: {
    repo: { host: 'github', canonicalPath: 'acme/spence' },
    number: PullRequestNumber.make(42),
  },
  headSha: 'abc1234',
  baseSha: 'def5678',
  files,
});

const detail = {
  title: 'Add Meta-review engine',
  body: 'Implements local Meta-review prompt builder and decoder.',
  baseRef: 'main',
  headRef: 'feat/meta-review',
  headSha: 'abc1234',
};

describe('meta-review prompt builder & decoder', () => {
  it('strips Safe to skim patches while keeping full manifest and stats', () => {
    const diff = makeDiff([
      makeFile('src/service.ts', 'export const realCode = true;'),
      makeFile('package-lock.json', '"lockfile-noise-marker": true', {
        additions: 500,
        deletions: 200,
      }),
      makeFile('src/__snapshots__/app.snap', 'snapshot-noise-marker'),
    ]);

    const built = buildMetaReviewPrompt({ detail, diff });

    expect(built.includedPaths).toEqual(['src/service.ts']);
    expect(built.skippedSafePaths).toEqual(['package-lock.json', 'src/__snapshots__/app.snap']);
    expect(built.overflowPaths).toEqual([]);
    expect(built.promptText).toContain('package-lock.json (modified, +500 -200)');
    expect(built.promptText).toContain('export const realCode = true;');
    expect(built.promptText).not.toContain('lockfile-noise-marker');
    expect(built.promptText).not.toContain('snapshot-noise-marker');
  });

  it('caps Needs review diffs at ~100 KB and marks overflow files as too-large', () => {
    const largeChunk = 'x'.repeat(60 * 1024);
    const diff = makeDiff([
      makeFile('src/first.ts', largeChunk),
      makeFile('src/second.ts', largeChunk),
    ]);

    expect(MAX_META_REVIEW_DIFF_BYTES).toBe(100 * 1024);

    const built = buildMetaReviewPrompt({ detail, diff });

    expect(built.includedPaths).toEqual(['src/first.ts']);
    expect(built.overflowPaths).toEqual(['src/second.ts']);
    expect(built.promptText).toContain('src/second.ts');
    expect(built.promptText).toContain('exceeded the diff byte budget');
  });

  it.effect('reads bounded excerpts of CODING_STANDARDS.md and AGENTS.md from Project root', () =>
    Effect.gen(function* () {
      const dir = mkdtempSync(join(tmpdir(), 'spence-meta-rules-'));
      try {
        writeFileSync(join(dir, 'CODING_STANDARDS.md'), 'A'.repeat(MAX_REPO_RULE_BYTES + 500));
        writeFileSync(join(dir, 'AGENTS.md'), '# Project rules\nUse Effect 4.');

        const excerpts = yield* readRepoRulesExcerpts(dir).pipe(
          Effect.provide(Layer.merge(layerNodeReadFileSystem, Path.layer)),
        );

        expect(excerpts).toHaveLength(2);
        expect(excerpts[0]?.fileName).toBe('CODING_STANDARDS.md');
        expect(excerpts[0]?.excerpt).toContain('…(truncated)');
        expect(excerpts[1]?.fileName).toBe('AGENTS.md');
        expect(excerpts[1]?.excerpt).toBe('# Project rules\nUse Effect 4.');

        const built = buildMetaReviewPrompt({
          detail,
          diff: makeDiff([makeFile('src/app.ts', 'const x = 1;')]),
          repoRules: excerpts,
          customInstructions: 'Focus on security regressions.',
        });

        expect(built.promptText).toContain('CODING_STANDARDS.md');
        expect(built.promptText).toContain('AGENTS.md');
        expect(built.promptText).toContain('Focus on security regressions.');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }),
  );

  it('decodes fenced JSON replies and marks overflow files as skippedReason too-large', () => {
    const rawReply = [
      'Here is the structured review:',
      '```json',
      JSON.stringify({
        summary: {
          overview: 'Adds the meta-review prompt builder.',
          riskLevel: 'low',
          verificationChecklist: ['Verify diff byte cap'],
        },
        files: [
          {
            path: 'src/first.ts',
            priority: 'needs-review',
            brief: 'Implements the core prompt builder.',
            findings: [
              {
                severity: 'warning',
                category: 'performance',
                title: 'Avoid quadratic string concatenation',
                explanation: 'Use array join instead of repeated +=.',
                suggestedAction: 'Collect lines in an array.',
                anchor: { side: 'RIGHT', startLine: 2, endLine: 2 },
              },
            ],
          },
        ],
      }),
      '```',
    ].join('\n');

    const record = decodeMetaReviewReply(rawReply, {
      headSha: 'abc1234',
      generatedAt: Timestamp.make(1700000000000),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4',
      effort: 'medium',
      overflowPaths: ['src/second.ts'],
    });

    expect(record.summary.overview).toBe('Adds the meta-review prompt builder.');
    expect(record.summary.riskLevel).toBe('low');
    expect(record.summary.verificationChecklist).toEqual(['Verify diff byte cap']);
    expect(record.files).toHaveLength(2);
    expect(record.files[0]?.findings[0]?.id).toBe('finding-1');
    expect(record.files[0]?.findings[0]?.status).toBe('new');
    expect(record.files[0]?.findings[0]?.anchor).toEqual({
      side: 'RIGHT',
      startLine: 2,
      endLine: 2,
    });
    expect(record.files[1]).toEqual({
      path: 'src/second.ts',
      priority: 'needs-review',
      brief: 'Skipped from initial pass due to diff size.',
      skippedReason: 'too-large',
      findings: [],
    });
  });

  it('falls back gracefully to plain text when the Agent returns malformed JSON', () => {
    const record = decodeMetaReviewReply('This PR looks solid overall, no major issues.', {
      headSha: 'abc1234',
      generatedAt: Timestamp.make(1700000000000),
      agentId: AgentId.make('claude'),
      model: 'lastUsed',
      overflowPaths: [],
    });

    expect(record.summary).toEqual({
      overview: 'This PR looks solid overall, no major issues.',
      riskLevel: 'medium',
      verificationChecklist: [],
    });
    expect(record.files).toEqual([]);
  });

  it('builds a focused single-file prompt, decodes the reply, and merges it while clearing skippedReason', () => {
    const targetFile = makeFile('src/overflow.ts', 'export const big = true;');
    const prompt = buildSingleFileMetaReviewPrompt({
      detail: {
        title: 'Large refactor',
        body: 'Refactors core.',
        baseRef: 'main',
        headRef: 'feat/refactor',
        headSha: 'abc1234',
      },
      file: targetFile,
      summaryOverview: 'Refactors core modules.',
    });

    expect(prompt).toContain('Target File: src/overflow.ts');
    expect(prompt).toContain('Refactors core modules.');
    expect(prompt).toContain('+export const big = true;');

    const decodedFile = decodeSingleFileMetaReviewReply(
      JSON.stringify({
        path: 'src/overflow.ts',
        priority: 'needs-review',
        brief: 'Introduces feature flag.',
        skippedReason: 'too-large',
        findings: [
          {
            severity: 'suggestion',
            category: 'maintainability',
            title: 'Document flag',
            explanation: 'Explain what big controls.',
          },
        ],
      }),
      'src/overflow.ts',
    );

    expect(decodedFile.path).toBe('src/overflow.ts');
    expect(decodedFile.skippedReason).toBeUndefined();
    expect(decodedFile.findings).toHaveLength(1);
    expect(decodedFile.findings[0]?.id).toBe('src/overflow.ts-finding-1');

    const baseRecord = decodeMetaReviewReply(
      JSON.stringify({
        summary: { overview: 'Initial', riskLevel: 'low', verificationChecklist: [] },
        files: [],
      }),
      {
        headSha: 'abc1234',
        generatedAt: Timestamp.make(1700000000000),
        agentId: AgentId.make('claude'),
        model: 'claude-sonnet-4',
        overflowPaths: ['src/overflow.ts'],
      },
    );
    expect(baseRecord.files[0]?.skippedReason).toBe('too-large');

    const merged = mergeMetaReviewFile(baseRecord, decodedFile);
    expect(merged.files).toHaveLength(1);
    expect(merged.files[0]?.skippedReason).toBeUndefined();
    expect(merged.files[0]?.brief).toBe('Introduces feature flag.');
    expect(merged.files[0]?.findings[0]?.title).toBe('Document flag');
  });

  it('includes prior findings, human review activity since generatedAt, and commit delta on re-review', () => {
    const previousReview: MetaReviewRecord = {
      headSha: 'old1111',
      generatedAt: Timestamp.make(1_700_000_000_000),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4',
      summary: {
        overview: 'Initial pass found a missing null guard.',
        riskLevel: 'medium',
        verificationChecklist: ['Check null guard'],
      },
      files: [
        {
          path: 'src/service.ts',
          priority: 'needs-review',
          brief: 'Core service logic.',
          findings: [
            {
              id: 'finding-1',
              severity: 'warning',
              category: 'correctness',
              status: 'new',
              title: 'Missing null guard',
              explanation: 'Value may be undefined when cache misses.',
              anchor: { side: 'RIGHT', startLine: 10, endLine: 12 },
            },
          ],
        },
      ],
    };

    const built = buildMetaReviewPrompt({
      detail: {
        ...detail,
        headSha: 'new2222',
        reviewThreads: [
          {
            id: ReviewThreadId.make('t-recent'),
            path: 'src/service.ts',
            line: 10,
            startLine: null,
            side: 'RIGHT',
            isResolved: true,
            isOutdated: false,
            comments: [
              {
                id: CommentId.make('c-1'),
                author: { login: 'alice', displayName: 'Alice', avatarUrl: null },
                body: 'Fixed the null guard in the latest commit.',
                createdAt: Timestamp.make(1_700_000_050_000),
                updatedAt: Timestamp.make(1_700_000_050_000),
                url: 'https://github.com/acme/spence/pull/42#discussion_r1',
              },
            ],
          },
          {
            id: ReviewThreadId.make('t-old'),
            path: 'src/other.ts',
            line: 4,
            startLine: null,
            side: 'RIGHT',
            isResolved: false,
            isOutdated: false,
            comments: [
              {
                id: CommentId.make('c-old'),
                author: { login: 'bob', displayName: 'Bob', avatarUrl: null },
                body: 'Old unresolved comment before previous review.',
                createdAt: Timestamp.make(1_699_999_000_000),
                updatedAt: Timestamp.make(1_699_999_000_000),
                url: 'https://github.com/acme/spence/pull/42#discussion_r2',
              },
            ],
          },
        ],
        comments: [
          {
            id: CommentId.make('pr-c-new'),
            author: { login: 'carol', displayName: 'Carol', avatarUrl: null },
            body: 'Please also check retry backoff.',
            createdAt: Timestamp.make(1_700_000_060_000),
            updatedAt: Timestamp.make(1_700_000_060_000),
            url: 'https://github.com/acme/spence/pull/42#issuecomment-1',
          },
        ],
      },
      diff: makeDiff([makeFile('src/service.ts', 'if (!val) return null;')]),
      previousReview,
      commitDelta: 'diff --git a/src/service.ts b/src/service.ts\n+if (!val) return null;',
    });

    expect(built.promptText).toContain('## Previous Meta-review (Incremental Re-review)');
    expect(built.promptText).toContain('Previous Head SHA: old1111');
    expect(built.promptText).toContain('[finding-1]');
    expect(built.promptText).toContain('Missing null guard');
    expect(built.promptText).toContain('## Human Review Activity Since Last Review');
    expect(built.promptText).toContain('Thread (resolved) src/service.ts:L10');
    expect(built.promptText).toContain('Fixed the null guard in the latest commit.');
    expect(built.promptText).toContain('PR comment by carol: Please also check retry backoff.');
    expect(built.promptText).not.toContain('Old unresolved comment before previous review.');
    expect(built.promptText).toContain('## Commit Delta (old1111..new2222)');
    expect(built.promptText).toContain('sinceLastReview');
    expect(built.promptText).toContain('"resolved"');
    expect(built.promptText).toContain('"still-open"');
  });

  it('decodes incremental re-review reply with previousHeadSha, sinceLastReview, and finding statuses', () => {
    const reply = JSON.stringify({
      summary: {
        overview: 'Updated review after null guard fix.',
        riskLevel: 'low',
        verificationChecklist: ['Run unit tests'],
        sinceLastReview: 'Resolved the null guard warning; added one new suggestion.',
      },
      files: [
        {
          path: 'src/service.ts',
          priority: 'needs-review',
          brief: 'Null guard added.',
          findings: [
            {
              id: 'finding-1',
              severity: 'warning',
              category: 'correctness',
              status: 'resolved',
              title: 'Missing null guard',
              explanation: 'Now guarded before dereference.',
            },
            {
              id: 'finding-2',
              severity: 'suggestion',
              category: 'maintainability',
              status: 'still-open',
              title: 'Extract helper',
              explanation: 'Still duplicated across handlers.',
            },
            {
              id: 'finding-3',
              severity: 'note',
              category: 'testing',
              status: 'new',
              title: 'Add edge-case test',
              explanation: 'Cover empty cache branch.',
            },
          ],
        },
      ],
    });

    const record = decodeMetaReviewReply(reply, {
      headSha: 'new2222',
      previousHeadSha: 'old1111',
      generatedAt: Timestamp.make(1_700_000_100_000),
      agentId: AgentId.make('claude'),
      model: 'claude-sonnet-4',
      overflowPaths: [],
    });

    expect(record.previousHeadSha).toBe('old1111');
    expect(record.summary.sinceLastReview).toBe(
      'Resolved the null guard warning; added one new suggestion.',
    );
    expect(record.files[0]?.findings.map((f) => f.status)).toEqual([
      'resolved',
      'still-open',
      'new',
    ]);
  });
});
