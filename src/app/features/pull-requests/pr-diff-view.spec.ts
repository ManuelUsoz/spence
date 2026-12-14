import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import {
  CommentId,
  PullRequestNumber,
  ReviewThreadId,
  type PullRequestDiff,
  type PullRequestDiffFile,
  type ReviewThread,
} from '../../../shared/pull-requests/pull-requests.rpc';
import { Timestamp } from '../../../shared/projects/projects.rpc';
import { PrDiffView } from './pr-diff-view';
import type { PrRenderClient } from './pr-render-client';
import type { RenderedDiffFile } from './pr-render';

interface DeferredRender {
  readonly file: PullRequestDiffFile;
  readonly resolve: (rendered: RenderedDiffFile) => void;
}

const makeFile = (path: string, lineText: string): PullRequestDiffFile => ({
  path,
  status: 'modified',
  additions: 1,
  deletions: 0,
  truncated: false,
  hunks: [
    {
      header: '@@ -1,1 +1,2 @@',
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 2,
      lines: [
        { kind: 'context', content: 'const a = 1;', oldLine: 1, newLine: 1 },
        { kind: 'added', content: lineText, oldLine: null, newLine: 2 },
      ],
    },
  ],
});

const makeDiff = (files: ReadonlyArray<PullRequestDiffFile>): PullRequestDiff => ({
  ref: {
    repo: { host: 'github', canonicalPath: 'acme/spence' },
    number: PullRequestNumber.make(42),
  },
  headSha: 'head-sha',
  baseSha: 'base-sha',
  files,
});

const makeThread = (id: string, path: string, line: number): ReviewThread => ({
  id: ReviewThreadId.make(id),
  path,
  line,
  startLine: null,
  side: 'RIGHT',
  isResolved: false,
  isOutdated: false,
  comments: [
    {
      id: CommentId.make(`c-${id}`),
      author: { login: 'octocat', displayName: 'Octo Cat', avatarUrl: null },
      body: 'Looks good',
      createdAt: Timestamp.make(1_000),
      updatedAt: Timestamp.make(1_000),
      url: 'https://github.com/acme/spence/pull/42#discussion_r1',
    },
  ],
});

@Component({
  imports: [PrDiffView],
  template: `
    <app-pr-diff-view [diff]="diff()" [threads]="threads()" [renderClient]="renderClient" />
  `,
})
class TestHost {
  readonly diff = signal<PullRequestDiff>(
    makeDiff([
      makeFile('src/one.ts', 'const one = 1;'),
      makeFile('src/two.ts', 'const two = 2;'),
      makeFile('src/three.ts', 'const three = 3;'),
      makeFile('src/four.ts', 'const four = 4;'),
    ]),
  );
  readonly threads = signal<ReadonlyArray<ReviewThread>>([]);
  readonly pending: Array<DeferredRender> = [];
  readonly renderClient = {
    renderDiffFile: (file: PullRequestDiffFile) =>
      new Promise<RenderedDiffFile>((resolve) => {
        this.pending.push({ file, resolve });
      }),
    dispose: () => {},
  } as unknown as PrRenderClient;
}

describe('PrDiffView layout stability', () => {
  it('renders diff lines synchronously before worker highlighting resolves and upgrades in place', async () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const firstFile = el.querySelector('[data-testid="pr-diff-file-src/one.ts"]');
    expect(firstFile).not.toBeNull();
    // Lines are rendered immediately before renderDiffFile resolves (no "Rendering diff…" jump)
    const linesBefore = firstFile?.querySelectorAll('[data-testid="pr-diff-line"]');
    expect(linesBefore?.length).toBe(2);
    expect(firstFile?.textContent).toContain('const one = 1;');
    expect(firstFile?.textContent).not.toContain('Rendering diff…');

    // Resolve worker highlighting for src/one.ts
    const req = fixture.componentInstance.pending.find((p) => p.file.path === 'src/one.ts');
    expect(req).toBeDefined();
    req?.resolve({
      path: 'src/one.ts',
      unanchoredThreads: [],
      hunks: [
        {
          header: '@@ -1,1 +1,2 @@',
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 2,
          lines: [
            {
              kind: 'context',
              content: 'const a = 1;',
              oldLine: 1,
              newLine: 1,
              tokens: [{ content: 'const a = 1;', light: '#111111', dark: '#eeeeee' }],
              wordDiff: null,
              threads: [],
            },
            {
              kind: 'added',
              content: 'const one = 1;',
              oldLine: null,
              newLine: 2,
              tokens: [{ content: 'const one = 1;', light: '#22863a', dark: '#85e89d' }],
              wordDiff: null,
              threads: [],
            },
          ],
        },
      ],
    });
    await Promise.resolve();
    fixture.detectChanges();

    const linesAfter = firstFile?.querySelectorAll('[data-testid="pr-diff-line"]');
    expect(linesAfter?.length).toBe(2);
    expect(firstFile?.textContent).toContain('const one = 1;');
  });

  it('expands a collapsed file synchronously and preserves expanded files when threads update', () => {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const fourthToggle = el.querySelector<HTMLButtonElement>(
      '[data-testid="pr-diff-file-toggle-src/four.ts"]',
    );
    expect(fourthToggle?.getAttribute('aria-expanded')).toBe('false');

    // Click to expand 4th file -> lines appear immediately without waiting for worker
    fourthToggle?.click();
    fixture.detectChanges();

    const fourthFile = el.querySelector('[data-testid="pr-diff-file-src/four.ts"]');
    expect(fourthToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(fourthFile?.querySelectorAll('[data-testid="pr-diff-line"]').length).toBe(2);
    expect(fourthFile?.textContent).toContain('const four = 4;');

    // Updating threads must NOT collapse the 4th file or reset expandedPaths
    fixture.componentInstance.threads.set([makeThread('t-1', 'src/four.ts', 2)]);
    fixture.detectChanges();

    expect(fourthToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(fourthFile?.querySelector('[data-testid="pr-diff-inline-thread-t-1"]')).not.toBeNull();
  });
});
