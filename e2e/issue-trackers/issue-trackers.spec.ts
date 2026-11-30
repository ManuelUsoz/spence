import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { expect, test as base } from '../fixtures';

const startMock = async () => {
  let offline = false;
  let missing = false;
  let scopeMissing = false;
  let outsideScope = false;
  let slowList: (() => void) | undefined;
  const server = createServer((request, response) => {
    if (offline) {
      request.socket.destroy();
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    const item = (number: number) => ({
      number,
      title: number === 42 ? 'Fix composer workflow' : `Issue ${number}`,
      state: 'open',
      updated_at: '2026-11-20T12:00:00Z',
      created_at: '2026-11-01T12:00:00Z',
      html_url: `https://github.com/acme/spence/issues/${number}`,
      user: { login: 'octocat' },
      labels: outsideScope ? [] : [{ name: 'work' }],
      assignees: [{ login: 'octocat' }],
      comments: 0,
      body: 'Issue context body\n\n- [x] Reproduce the issue\n- [ ] Confirm the fix',
    });
    const send = (body: unknown) => {
      response.writeHead(200, {
        'content-type': 'application/json',
        'x-oauth-scopes': 'repo, read:org',
      });
      response.end(JSON.stringify(body));
    };
    const fields = {
      'System.Id': 4521,
      'System.Title': 'Azure bug',
      'System.WorkItemType': 'Bug',
      'System.State': 'Active',
      'System.CreatedBy': { displayName: 'Ada' },
      'System.AssignedTo': { displayName: 'Ada', id: 'user-1' },
      'System.ChangedDate': '2026-11-20T12:00:00Z',
      'System.CreatedDate': '2026-11-01T12:00:00Z',
      'System.CommentCount': 0,
      'System.Description': '<p>Azure body</p>',
    };
    if (url.pathname.endsWith('/_apis/profile/profiles/me'))
      return send({ id: 'user-1', displayName: 'Ada' });
    if (url.pathname.includes('/classificationnodes/areas')) return send({});
    if (url.pathname.endsWith('/wit/queries') || url.pathname.endsWith('/wit/tags'))
      return send({ value: [] });
    if (url.pathname.endsWith('/wit/wiql')) return send({ workItems: [{ id: 4521 }] });
    if (url.pathname.endsWith('/wit/workitemsbatch'))
      return send({ value: [{ id: 4521, fields }] });
    if (url.pathname.endsWith('/wit/workitemtypes')) return send({ value: [{ name: 'Bug' }] });
    if (url.pathname.endsWith('/wit/workitemtypes/Bug/states'))
      return send({ value: [{ name: 'Active', category: 'InProgress' }] });
    if (url.pathname.endsWith('/wit/workitems/4521')) return send({ id: 4521, fields });
    if (url.pathname.endsWith('/wit/workItems/4521/comments')) return send({ comments: [] });
    if (url.pathname.endsWith('/user'))
      return send({ login: 'octocat', name: 'Octo Cat', avatar_url: null });
    if (url.pathname.endsWith('/labels')) return send(scopeMissing ? [] : [{ name: 'work' }]);
    if (url.pathname.endsWith('/milestones') || url.pathname.endsWith('/comments')) return send([]);
    if (url.pathname.endsWith('/issues/42')) {
      if (missing) {
        response.writeHead(404);
        response.end('{}');
        return;
      }
      return send(item(42));
    }
    if (url.pathname.endsWith('/search/issues')) return send({ items: [item(42)] });
    if (url.pathname.endsWith('/issues')) {
      const issues = Array.from({ length: 100 }, (_, index) => item(index + 1));
      const slow = slowList;
      if (slow !== undefined && url.searchParams.get('per_page') !== '1') {
        slowList = undefined;
        slow();
      }
      setTimeout(
        () => send(url.searchParams.get('per_page') === '1' ? [item(42)] : issues),
        slow === undefined ? 300 : 2000,
      );
      return;
    }
    if (url.pathname.endsWith('/graphql')) return send({ data: { repository: null } });
    response.writeHead(404);
    response.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No mock server address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    setOffline: () => {
      offline = true;
    },
    setOnline: () => {
      offline = false;
    },
    setOutsideScope: (value: boolean) => {
      outsideScope = value;
    },
    setScopeMissing: (value: boolean) => {
      scopeMissing = value;
    },
    setMissing: () => {
      missing = true;
    },
    waitForSlowList: () =>
      new Promise<void>((resolve) => {
        slowList = resolve;
      }),
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
};

const test = base.extend<{ mockTracker: Awaited<ReturnType<typeof startMock>> }>({
  mockTracker: async ({}, use) => {
    const mock = await startMock();
    try {
      await use(mock);
    } finally {
      await mock.close();
    }
  },
  spenceEnv: async ({ mockTracker }, use) => {
    await use({
      SPENCE_E2E_SECRET_STORAGE: 'fake',
      SPENCE_GITHUB_API_URL: mockTracker.url,
      SPENCE_GITHUB_WEB_URL: mockTracker.url,
      SPENCE_E2E_TRACKER_GITHUB_URL: mockTracker.url,
      SPENCE_E2E_TRACKER_AZURE_URL: mockTracker.url,
    });
  },
});

test('connects, binds, browses and sends an Issue reference', async ({ spence, mockTracker }) => {
  const { page } = spence;
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: spence.pickFolder, windowsHide: true });
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  writeFileSync(path.join(spence.pickFolder, 'README.md'), '# Demo\n');
  git('add', 'README.md');
  git('commit', '-m', 'init');
  git('remote', 'add', 'origin', 'https://github.com/acme/spence.git');
  await page.getByTestId('open-settings').click();
  const settings = page.getByTestId('settings-page');
  await settings.getByTestId('settings-nav-git-hosts').click();
  await settings.getByTestId('git-hosts-pat-input').fill('ghp_test');
  await settings.getByTestId('git-hosts-pat-submit').click();
  await expect(settings.getByTestId('git-hosts-account')).toContainText('@octocat');
  await page.keyboard.press('Escape');
  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('rail-nav-issues').click();
  await page.getByTestId('issues-guidance').getByRole('button').click();
  const tracker = settings.locator('app-project-issue-tracker');
  await tracker.locator('input').first().fill('acme/spence');
  await tracker.getByTestId('tracker-scope').getByRole('combobox').click();
  await page.getByTestId('tracker-scope-option').filter({ hasText: 'Label: work' }).click();
  await tracker.getByTestId('bind-tracker').click();
  await expect(tracker).toContainText('acme/spence');
  await expect(tracker).toContainText('Label: work');
  const largeList = mockTracker.waitForSlowList();
  await page.keyboard.press('Escape');
  const composer = page.getByTestId('composer-input');
  await largeList;
  await page.getByTestId('rail-nav-sessions').click();
  const started = Date.now();
  await composer.fill('echo:First !42');
  expect(Date.now() - started).toBeLessThan(1000);
  await expect(composer).toHaveValue('echo:First !42');
  await expect(page.getByTestId('composer-issue-popover')).toContainText('Fix composer workflow');
  await composer.press('Enter');
  await expect(page.getByTestId('composer-issue-pill')).toContainText('Fix composer workflow');
  await composer.press('Enter');
  await expect(page.getByTestId('message-issue-pill')).toContainText(
    'Issue #42 · Fix composer workflow',
  );
  await spence.app.evaluate(({ shell }) => {
    shell.openExternal = async (url: string) => {
      process.env['SPENCE_E2E_OPENED_URL'] = url;
    };
  });
  mockTracker.setOutsideScope(true);
  await page.getByTestId('message-issue-pill').click();
  await expect
    .poll(() => spence.app.evaluate(() => process.env['SPENCE_E2E_OPENED_URL']))
    .toBe('https://github.com/acme/spence/issues/42');
  mockTracker.setOutsideScope(false);
  await page.getByTestId('rail-nav-sessions').click();
  await page.getByTestId('message-issue-pill').click();
  const filter = page.getByTestId('issue-filter-trigger');
  await filter.click();
  const search = page.getByTestId('issue-search');
  await expect(search).toBeVisible();
  await search.fill('Fix composer');
  await filter.click();
  await expect(page.getByText('Issue context body', { exact: true })).toBeVisible();
  await expect(page.getByTestId('issue-viewer-pane').getByRole('checkbox').first()).toBeChecked();
  await expect(
    page.getByTestId('issue-list-pane').getByRole('button', { name: /Fix composer workflow/ }),
  ).toBeVisible();
  await spence.shot('issues-detail', { mask: [page.getByTestId('project-path')] });
  await page.getByTestId('reference-issue').click();
  await expect(page.getByTestId('composer-issue-pill')).toContainText('Fix composer workflow');
  await composer.fill('echo:Cached ');
  await expect(page.getByTestId('send')).toBeEnabled();
  mockTracker.setOffline();
  await composer.press('Enter');
  await expect(page.getByTestId('message-agent').last()).toContainText(
    '[cached snapshot · fetched at',
  );
  await expect(page.getByTestId('message-agent').last()).toContainText('offline/unreachable');
  mockTracker.setOnline();
  await page.getByTestId('message-issue-pill').last().click();
  await expect(page.getByTestId('reference-issue')).toBeVisible();
  await page.getByTestId('reference-issue').click();
  await expect(page.getByTestId('composer-issue-pill')).toBeVisible();
  await composer.fill('echo:Missing scope');
  await expect(page.getByTestId('send')).toBeEnabled();
  mockTracker.setScopeMissing(true);
  await composer.press('Enter');
  await expect(page.getByTestId('message-agent').last()).toContainText(
    '[cached snapshot · fetched at',
  );
  mockTracker.setScopeMissing(false);
  await page.getByTestId('message-issue-pill').last().click();
  await expect(page.getByTestId('reference-issue')).toBeVisible();
  await page.getByTestId('reference-issue').click();
  await expect(page.getByTestId('composer-issue-pill')).toBeVisible();
  await composer.fill('Preserve this draft');
  await expect(page.getByTestId('send')).toBeEnabled();
  mockTracker.setMissing();
  await composer.press('Enter');
  await expect(page.getByText(/HTTP 404/i)).toBeVisible();
  await expect(composer).toHaveValue('Preserve this draft');
  await expect(page.getByTestId('composer-issue-pill')).toBeVisible();
});

test('connects Azure Boards, binds a Project and sends a native Bug', async ({ spence }) => {
  const { page } = spence;
  await page.getByTestId('open-settings').click();
  const settings = page.getByTestId('settings-page');
  await settings.getByTestId('settings-nav-issue-trackers').click();
  await settings
    .getByLabel(
      spence.t({
        en: 'Azure DevOps personal access token',
        es: 'Token de acceso personal de Azure DevOps',
      }),
    )
    .fill('azure-pat');
  await settings.getByTestId('azure-connect').click();
  await expect(
    settings.getByRole('button', {
      name: spence.t({ en: 'Verify', es: 'Verificar' }),
      exact: true,
    }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('current-project').click({ button: 'right' });
  await page.getByTestId('project-menu-settings').click();
  const tracker = settings.locator('app-project-issue-tracker');
  await tracker.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Azure Boards' }).click();
  await tracker.locator('input').first().fill('org/project');
  await tracker.getByTestId('tracker-scope').getByRole('combobox').click();
  await page
    .getByTestId('tracker-scope-option')
    .filter({ hasText: spence.t({ en: 'Entire project', es: 'Proyecto completo' }) })
    .click();
  await tracker.getByTestId('bind-tracker').click();
  await expect(tracker).toContainText('org/project');
  await expect(tracker).toContainText(spence.t({ en: 'Entire project', es: 'Proyecto completo' }));
  await page.keyboard.press('Escape');
  await page.getByTestId('rail-nav-issues').click();
  await expect(page.getByRole('button', { name: /Azure bug/ })).toBeVisible();
  await spence.shot('issues-list', { mask: [page.getByTestId('project-path')] });
  const filter = page.getByTestId('issue-filter-trigger');
  await filter.click();
  const filterPanel = page.getByTestId('issue-filter-popover');
  await filterPanel.locator('#issue-state-filter').click();
  await page.getByRole('option', { name: spence.t({ en: 'Closed', es: 'Cerrado' }) }).click();
  await expect(page.getByRole('button', { name: /Azure bug/ })).toBeHidden();
  await filterPanel.getByTestId('issue-filter-reset').click();
  await filter.click();
  await expect(page.getByRole('button', { name: /Azure bug/ })).toBeVisible();
  await page.getByRole('button', { name: /Azure bug/ }).click();
  await page.getByTestId('reference-issue').click();
  const composer = page.getByTestId('composer-input');
  await expect(page.getByTestId('composer-issue-pill')).toBeVisible();
  await composer.fill('echo:Azure');
  await expect(page.getByTestId('send')).toBeEnabled();
  await composer.press('Enter');
  await expect(page.getByTestId('message-issue-pill')).toContainText('Bug 4521 · Azure bug');
  await expect(page.getByTestId('message-agent').last()).toContainText('Azure body');
});
