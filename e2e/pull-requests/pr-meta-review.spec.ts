import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test as base } from '../fixtures';

interface MockGitHubServer {
  readonly url: string;
  readonly advanceHeadSha: (nextSha: string) => void;
  readonly close: () => Promise<void>;
}

const startMockGitHubServer = async (): Promise<MockGitHubServer> => {
  let headSha = 'sha-v1';

  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '/';
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');

    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };

    if (url.endsWith('/user')) {
      return json(
        200,
        { login: 'octocat', name: 'Octo Cat', avatar_url: null },
        { 'x-oauth-scopes': 'repo, read:org' },
      );
    }

    if (url.includes('/pulls?state=all')) {
      return json(200, [{ number: 77, updated_at: '2026-11-20T12:00:00Z', draft: false }], {
        etag: `"e2e-meta-list-${headSha}"`,
      });
    }

    if (url.includes('/repos/acme/spence/pulls/77') && req.headers['accept']?.includes('diff')) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(
        [
          'diff --git a/src/app.ts b/src/app.ts',
          'index 1111111..2222222 100644',
          '--- a/src/app.ts',
          '+++ b/src/app.ts',
          '@@ -1,2 +1,2 @@',
          '-const retries = 0;',
          `+const retries = ${headSha === 'sha-v1' ? '3' : '5'};`,
          'diff --git a/package-lock.json b/package-lock.json',
          'index 3333333..4444444 100644',
          '--- a/package-lock.json',
          '+++ b/package-lock.json',
          '@@ -1 +1 @@',
          '-{"lockfileVersion":2}',
          '+{"lockfileVersion":3}',
        ].join('\n'),
      );
      return;
    }

    if (url.includes('/compare/')) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(
        [
          'diff --git a/src/app.ts b/src/app.ts',
          '--- a/src/app.ts',
          '+++ b/src/app.ts',
          '@@ -1 +1 @@',
          '-const retries = 3;',
          '+const retries = 5;',
        ].join('\n'),
      );
      return;
    }

    if (url.endsWith('/repos/acme/spence/pulls/77')) {
      return json(200, { number: 77, head: { sha: headSha } }, { etag: `"e2e-pr-77-${headSha}"` });
    }

    if (url.includes(`/commits/${headSha}/check-runs`)) {
      return json(200, { total_count: 0, check_runs: [] }, { etag: `"e2e-checks-${headSha}"` });
    }

    if (url.endsWith('/graphql')) {
      const parsed = rawBody ? (JSON.parse(rawBody) as { query?: string }) : {};
      const query = parsed.query ?? '';
      if (query.includes('pullRequest(number:')) {
        return json(200, {
          data: {
            repository: {
              mergeCommitAllowed: true,
              squashMergeAllowed: true,
              rebaseMergeAllowed: false,
              labels: { nodes: [] },
              milestones: { nodes: [] },
              assignableUsers: { nodes: [] },
              pullRequest: {
                number: 77,
                title: 'Harden retry backoff logic',
                url: 'https://github.com/acme/spence/pull/77',
                body: 'Adjusts retry count and updates lockfile.',
                state: 'OPEN',
                isDraft: false,
                headRefName: 'feat/retry-backoff',
                headRefOid: headSha,
                baseRefName: 'main',
                updatedAt: '2026-11-20T12:00:00Z',
                isCrossRepository: false,
                headRepository: { nameWithOwner: 'acme/spence' },
                mergeStateStatus: 'CLEAN',
                autoMergeRequest: null,
                reviewDecision: null,
                viewerCanUpdate: true,
                viewerDidAuthor: false,
                viewerPermission: 'WRITE',
                author: { login: 'octocat', name: 'Octo Cat', avatarUrl: null },
                labels: { nodes: [] },
                reviewRequests: { nodes: [] },
                assignees: { nodes: [] },
                milestone: null,
                comments: { totalCount: 0, nodes: [] },
                reviewThreads: { totalCount: 0, nodes: [] },
                reviews: { nodes: [] },
                commits: { nodes: [] },
              },
            },
          },
        });
      }

      return json(200, {
        data: {
          repository: {
            pullRequests: {
              nodes: [
                {
                  number: 77,
                  title: 'Harden retry backoff logic',
                  url: 'https://github.com/acme/spence/pull/77',
                  state: 'OPEN',
                  isDraft: false,
                  headRefName: 'feat/retry-backoff',
                  headRefOid: headSha,
                  baseRefName: 'main',
                  updatedAt: '2026-11-20T12:00:00Z',
                  isCrossRepository: false,
                  headRepository: { nameWithOwner: 'acme/spence' },
                  reviewDecision: null,
                  author: { login: 'octocat', name: 'Octo Cat', avatarUrl: null },
                  comments: { totalCount: 0 },
                  reviewThreads: { totalCount: 0 },
                  reviewRequests: { nodes: [] },
                  assignees: { nodes: [] },
                  commits: { nodes: [] },
                },
              ],
            },
          },
        },
      });
    }

    return json(404, { message: `Unhandled mock GitHub route: ${url}` });
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock GitHub server');
  }
  return {
    url: `http://127.0.0.1:${addr.port}`,
    advanceHeadSha: (nextSha: string) => {
      headSha = nextSha;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
};

const initDemoGitRepo = (dir: string) => {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, windowsHide: true });
  git('init', '-b', 'main');
  git('config', 'user.email', 'octocat@spence.local');
  git('config', 'user.name', 'Octo Cat');
  writeFileSync(path.join(dir, 'README.md'), '# demo-project\n');
  git('add', 'README.md');
  git('commit', '-m', 'init');
  git('remote', 'add', 'origin', 'https://github.com/acme/spence.git');
  git('checkout', '-b', 'feat/retry-backoff');
};

const INITIAL_META_REVIEW = {
  summary: {
    overview: 'Increases retry count in src/app.ts and bumps lockfile.',
    riskLevel: 'medium',
    verificationChecklist: ['Confirm retry backoff cap'],
  },
  files: [
    {
      path: 'src/app.ts',
      priority: 'needs-review',
      brief: 'Changes retry count from 0 to 3.',
      findings: [
        {
          id: 'f-1',
          severity: 'warning',
          category: 'correctness',
          status: 'new',
          title: 'Missing upper bound on retries',
          explanation: 'Retrying without exponential backoff can amplify outages.',
          suggestedAction: 'Add jittered backoff between attempts.',
          anchor: { side: 'RIGHT', startLine: 1, endLine: 1 },
        },
      ],
    },
  ],
};

const REREVIEW_META_REVIEW = {
  summary: {
    overview: 'Updated retry count to 5 with backoff.',
    riskLevel: 'low',
    verificationChecklist: ['Verify timeout budget'],
    sinceLastReview: 'Resolved retry cap concern and added a new note on timeout budget.',
  },
  files: [
    {
      path: 'src/app.ts',
      priority: 'needs-review',
      brief: 'Updates retry count to 5.',
      findings: [
        {
          id: 'f-1',
          severity: 'warning',
          category: 'correctness',
          status: 'resolved',
          title: 'Missing upper bound on retries',
          explanation: 'Resolved in latest commit.',
          anchor: { side: 'RIGHT', startLine: 1, endLine: 1 },
        },
        {
          id: 'f-2',
          severity: 'note',
          category: 'performance',
          status: 'new',
          title: 'Check total timeout budget',
          explanation: '5 retries may exceed default request timeout.',
          anchor: { side: 'RIGHT', startLine: 1, endLine: 1 },
        },
      ],
    },
  ],
};

const test = base.extend<{
  mockGitHub: MockGitHubServer;
  metaReviewPayloadFile: string;
}>({
  mockGitHub: async ({}, use) => {
    const srv = await startMockGitHubServer();
    try {
      await use(srv);
    } finally {
      await srv.close();
    }
  },
  metaReviewPayloadFile: async ({}, use) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'spence-e2e-meta-'));
    const filePath = path.join(dir, 'meta-review.json');
    writeFileSync(filePath, JSON.stringify(INITIAL_META_REVIEW), 'utf8');
    try {
      await use(filePath);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  spenceInstalledAgents: async ({}, use) => {
    await use(['claude-agent-acp']);
  },
  spenceEnv: async ({ mockGitHub, metaReviewPayloadFile }, use) => {
    await use({
      SPENCE_E2E_SECRET_STORAGE: 'fake',
      SPENCE_GITHUB_API_URL: mockGitHub.url,
      SPENCE_GITHUB_WEB_URL: mockGitHub.url,
      SPENCE_E2E_META_REVIEW_FILE: metaReviewPayloadFile,
    });
  },
});

test('configures Meta-review, triages Changes view, runs Meta-review, drafts inline comment, and re-reviews after commit', async ({
  spence,
  mockGitHub,
  metaReviewPayloadFile,
}) => {
  const { page } = spence;
  initDemoGitRepo(spence.pickFolder);

  // 1. Connect GitHub and configure Meta-review in Settings
  await page.getByTestId('open-settings').click();
  const settings = page.getByTestId('settings-page');
  await expect(settings).toBeVisible();

  await settings.getByTestId('settings-nav-git-hosts').click();
  await settings.getByTestId('git-hosts-pat-input').fill('ghp_e2e_meta_token');
  await settings.getByTestId('git-hosts-pat-submit').click();
  await expect(settings.getByTestId('git-hosts-account')).toContainText('@octocat');

  await settings.getByTestId('settings-nav-pull-requests').click();
  await expect(settings.getByTestId('pr-settings-meta-review-enabled')).toBeVisible();
  await settings.getByTestId('pr-settings-meta-review-instructions').fill('Focus on retry safety.');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  // 2. Add project and open PR #77 Changes view
  await page.getByTestId('add-project').click();
  await page.getByTestId('rail-nav-pull-requests').click();
  await page.getByTestId('pr-list-item-77').click();
  await expect(page.getByTestId('pr-detail-pane')).toBeVisible();

  await page.getByTestId('pr-tab-files').click();
  await expect(page.getByTestId('pr-changes-workspace')).toBeVisible();
  await expect(page.getByTestId('pr-changes-shortcut-strip')).toBeVisible();

  // PR list auto-collapses in Changes view and `< Pull requests` toggle restores it
  await expect(page.getByTestId('pr-list-pane')).toBeHidden();
  await page.getByTestId('pr-list-toggle').click();
  await expect(page.getByTestId('pr-list-pane')).toBeVisible();
  await page.getByTestId('pr-list-toggle').click();
  await expect(page.getByTestId('pr-list-pane')).toBeHidden();

  // 3. Deterministic triage grouping (`Needs review` vs `Safe to skim`)
  await expect(page.getByTestId('pr-triage-section-needs-review')).toContainText('app.ts');
  await expect(page.getByTestId('pr-triage-section-safe-to-skim')).toContainText(
    'package-lock.json',
  );

  // 4. Viewed toggling and progress counter (`X of Y lines reviewed`)
  await expect(page.getByTestId('pr-triage-progress-label')).toContainText('0 of 4 lines reviewed');
  await page.keyboard.press('v');
  await expect(page.getByTestId('pr-triage-progress-label')).toContainText('2 of 4 lines reviewed');
  await page.keyboard.press('v');
  await expect(page.getByTestId('pr-triage-progress-label')).toContainText('0 of 4 lines reviewed');

  // 5. Run Meta-review and verify Guided | Raw toggle, PR Summary, file brief, and inline finding
  await page.getByTestId('pr-meta-review-run').click();
  await expect(page.getByTestId('pr-meta-review-summary')).toContainText(
    'Increases retry count in src/app.ts',
  );
  await expect(page.getByTestId('pr-diff-file-brief')).toContainText(
    'Changes retry count from 0 to 3.',
  );
  await expect(page.getByTestId('pr-finding-card')).toContainText('Missing upper bound on retries');
  await spence.shot('pr-meta-review-changes');

  // Toggle Guided -> Raw -> Guided via R shortcut
  await page.keyboard.press('r');
  await expect(page.getByTestId('pr-meta-review-summary')).toBeHidden();
  await page.keyboard.press('r');
  await expect(page.getByTestId('pr-meta-review-summary')).toBeVisible();

  // 6. Draft inline PR comment from a Finding
  await page.getByTestId('pr-finding-draft-comment').click();
  await expect(page.getByTestId('pr-diff-inline-composer')).toBeVisible();
  await expect(page.getByTestId('pr-diff-inline-input')).toHaveValue(
    /Missing upper bound on retries/,
  );
  await page.getByTestId('pr-diff-inline-cancel').click();

  // 7. Re-review after headSha advances
  mockGitHub.advanceHeadSha('sha-v2');
  writeFileSync(metaReviewPayloadFile, JSON.stringify(REREVIEW_META_REVIEW), 'utf8');
  await page.getByTestId('pull-requests-refresh').click();
  await expect(page.getByTestId('pr-meta-review-stale-banner')).toBeVisible();
  await page.getByTestId('pr-meta-review-rerun').click();

  await expect(page.getByTestId('pr-meta-review-since-last')).toContainText(
    'Resolved retry cap concern',
  );
  await expect(page.locator('[data-finding-status="resolved"]')).toBeVisible();
  await expect(page.locator('[data-finding-status="new"]')).toBeVisible();
  await spence.shot('pr-meta-review-rereview');
});
