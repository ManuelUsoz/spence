import { describe, expect, it } from 'vitest';
import {
  classifyDiffFile,
  computePatchHash,
  triageDiffFiles,
  type DiffTriageInput,
} from './diff-triage';
import type { PullRequestDiffFile } from './pull-requests.rpc';

function makeFile(overrides: Partial<DiffTriageInput> = {}): DiffTriageInput {
  return {
    path: 'src/app/example.ts',
    status: 'modified',
    additions: 10,
    deletions: 2,
    ...overrides,
  };
}

describe('classifyDiffFile', () => {
  it.each([
    'package-lock.json',
    'apps/web/package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'Cargo.lock',
    'go.sum',
    'poetry.lock',
    'Gemfile.lock',
    'composer.lock',
  ])('classifies lockfile %s as safe-to-skim with lockfile badge', (path) => {
    expect(classifyDiffFile(makeFile({ path }))).toEqual({
      group: 'safe-to-skim',
      badge: 'lockfile',
    });
  });

  it.each([
    'src/foo.snap',
    'src/foo.snapshot.ts',
    'src/__snapshots__/foo.test.ts.snap',
    '__snapshots__/bar.txt',
  ])('classifies snapshot %s as safe-to-skim with snapshot badge', (path) => {
    expect(classifyDiffFile(makeFile({ path }))).toEqual({
      group: 'safe-to-skim',
      badge: 'snapshot',
    });
  });

  it('classifies pure 0-change renames as safe-to-skim with rename-only badge', () => {
    expect(
      classifyDiffFile(
        makeFile({
          path: 'src/renamed.ts',
          status: 'renamed',
          additions: 0,
          deletions: 0,
        }),
      ),
    ).toEqual({
      group: 'safe-to-skim',
      badge: 'rename-only',
    });
  });

  it('keeps renamed files with edits in needs-review', () => {
    expect(
      classifyDiffFile(
        makeFile({
          path: 'src/renamed-and-edited.ts',
          status: 'renamed',
          additions: 3,
          deletions: 1,
        }),
      ),
    ).toEqual({
      group: 'needs-review',
    });
  });

  it('classifies binary files via noPreviewReason as safe-to-skim with binary badge', () => {
    expect(
      classifyDiffFile(
        makeFile({
          path: 'assets/logo.png',
          noPreviewReason: 'binary',
        }),
      ),
    ).toEqual({
      group: 'safe-to-skim',
      badge: 'binary',
    });
  });

  it.each([
    'public/bundle.min.js',
    'styles/app.min.css',
    'src/api/schema.generated.ts',
    'dist/index.js',
    'packages/core/dist/bundle.mjs',
  ])('classifies generated/minified %s as safe-to-skim with generated badge', (path) => {
    expect(classifyDiffFile(makeFile({ path }))).toEqual({
      group: 'safe-to-skim',
      badge: 'generated',
    });
  });

  it('classifies other noPreviewReason files as safe-to-skim with generated badge', () => {
    expect(
      classifyDiffFile(
        makeFile({
          path: 'src/huge-file.ts',
          noPreviewReason: 'File too large to display',
        }),
      ),
    ).toEqual({
      group: 'safe-to-skim',
      badge: 'generated',
    });
  });

  it.each([
    'src/app/foo.spec.ts',
    'src/app/foo.test.tsx',
    'src/__tests__/foo.ts',
    '__tests__/bar.js',
  ])('keeps test file %s in needs-review with test badge', (path) => {
    expect(classifyDiffFile(makeFile({ path }))).toEqual({
      group: 'needs-review',
      badge: 'test',
    });
  });

  it('classifies regular source files as needs-review without badge', () => {
    expect(classifyDiffFile(makeFile({ path: 'src/app/service.ts' }))).toEqual({
      group: 'needs-review',
    });
  });
});

describe('triageDiffFiles', () => {
  it('partitions files into needsReview and safeToSkim preserving order', () => {
    const files: ReadonlyArray<DiffTriageInput> = [
      makeFile({ path: 'package-lock.json' }),
      makeFile({ path: 'src/service.ts' }),
      makeFile({ path: 'src/service.spec.ts' }),
      makeFile({ path: 'src/old.ts', status: 'renamed', additions: 0, deletions: 0 }),
    ];

    const result = triageDiffFiles(files);
    expect(
      result.needsReview.map((entry) => ({ path: entry.file.path, badge: entry.badge })),
    ).toEqual([
      { path: 'src/service.ts', badge: undefined },
      { path: 'src/service.spec.ts', badge: 'test' },
    ]);
    expect(
      result.safeToSkim.map((entry) => ({ path: entry.file.path, badge: entry.badge })),
    ).toEqual([
      { path: 'package-lock.json', badge: 'lockfile' },
      { path: 'src/old.ts', badge: 'rename-only' },
    ]);
  });
});

function makeDiffFile(overrides: Partial<PullRequestDiffFile> = {}): PullRequestDiffFile {
  return {
    path: 'src/app/example.ts',
    status: 'modified',
    additions: 1,
    deletions: 1,
    truncated: false,
    hunks: [
      {
        header: '@@ -1,2 +1,2 @@',
        oldStart: 1,
        oldLines: 2,
        newStart: 1,
        newLines: 2,
        lines: [
          { kind: 'removed', content: 'const a = 1;', oldLine: 1, newLine: null },
          { kind: 'added', content: 'const a = 2;', oldLine: null, newLine: 1 },
        ],
      },
    ],
    ...overrides,
  };
}

describe('computePatchHash', () => {
  it('returns a stable 16-char lowercase hex string for identical inputs', () => {
    const a = makeDiffFile();
    const b = makeDiffFile();
    const hashA = computePatchHash(a);
    const hashB = computePatchHash(b);
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[0-9a-f]{16}$/);
  });

  it('changes when any hunk line content changes', () => {
    const base = makeDiffFile();
    const edited = makeDiffFile({
      hunks: [
        {
          header: '@@ -1,2 +1,2 @@',
          oldStart: 1,
          oldLines: 2,
          newStart: 1,
          newLines: 2,
          lines: [
            { kind: 'removed', content: 'const a = 1;', oldLine: 1, newLine: null },
            { kind: 'added', content: 'const a = 3;', oldLine: null, newLine: 1 },
          ],
        },
      ],
    });
    expect(computePatchHash(base)).not.toBe(computePatchHash(edited));
  });

  it('changes when status, path, previousPath, or line counts change', () => {
    const base = makeDiffFile();
    expect(computePatchHash(base)).not.toBe(computePatchHash(makeDiffFile({ status: 'added' })));
    expect(computePatchHash(base)).not.toBe(
      computePatchHash(makeDiffFile({ path: 'src/app/other.ts' })),
    );
    expect(computePatchHash(base)).not.toBe(
      computePatchHash(makeDiffFile({ previousPath: 'src/app/old.ts' })),
    );
    expect(computePatchHash(base)).not.toBe(computePatchHash(makeDiffFile({ additions: 2 })));
  });
});
