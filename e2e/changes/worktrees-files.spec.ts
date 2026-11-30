import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '../fixtures';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

test('a Session started in a new worktree shows that worktree in Changes and lets you browse its files', async ({
  spence,
}) => {
  const page = spence.page;
  const repo = spence.pickFolder;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  mkdirSync(path.join(repo, 'src'));
  writeFileSync(path.join(repo, 'README.md'), '# Demo\n');
  writeFileSync(path.join(repo, 'src', 'index.ts'), 'export const demo = 1;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'Initial files');

  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('model-picker')).toBeVisible();

  // Start the Session in a new worktree; it is created when the first message is sent.
  await page.getByTestId('composer-status-branch').click();
  await page.getByTestId('mode-new').click();
  await page.getByTestId('composer-status-worktree-name').fill('feature/e2e');
  await page.getByTestId('composer-input').fill('echo:Hello');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('message-agent')).toHaveText('Hello');
  await expect(page.getByTestId('stop')).toBeHidden();

  await page.getByTestId('composer-status-changes').click();
  await expect(page.getByTestId('worktree-current')).toContainText('feature/e2e');

  await page.getByTestId('files-tab-button').click();
  await expect(page.getByTestId('file-row')).toHaveCount(2);
  await page.getByTestId('file-row').filter({ hasText: 'README.md' }).click();
  await expect(page.getByTestId('file-content').locator('h1')).toHaveText('Demo');
  await spence.shot('changes-files-markdown-rendered', {
    mask: [page.getByTestId('project-path')],
  });
  await page.getByTestId('markdown-source').click();
  await expect(page.getByTestId('file-content')).toContainText('# Demo');
  await spence.shot('changes-files-markdown-source', { mask: [page.getByTestId('project-path')] });
  await page.getByTestId('file-row').filter({ hasText: 'src' }).click();
  await expect(page.getByTestId('file-row').filter({ hasText: 'index.ts' })).toBeVisible();
  // The tree has the same fixed width as the Changes and History lists: nothing to drag.
  await expect(page.getByTestId('changes-frame').getByRole('separator')).toHaveCount(0);
  const listBox = await page.getByTestId('changes-list-pane').boundingBox();
  expect(listBox?.width).toBe(340);
  const contentBox = await page.getByTestId('file-content').boundingBox();
  const panelBox = await page.getByTestId('changes-page').boundingBox();
  expect(contentBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  if (contentBox === null || panelBox === null) throw new Error('Files panel has no layout');
  expect(contentBox.height).toBeGreaterThan(400);
  expect(contentBox.width).toBeGreaterThan(400);
  await spence.shot('changes-files', { mask: [page.getByTestId('project-path')] });
  await page.getByTestId('file-row').filter({ hasText: 'index.ts' }).click();
  await expect(page.locator('.file-token').first()).toBeVisible();
  await spence.shot('changes-files-highlighted', { mask: [page.getByTestId('project-path')] });
  const token = page.locator('.file-token').filter({ hasText: 'export' }).first();
  await spence.updateSettings({ theme: 'light' });
  await expect
    .poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches))
    .toBe(false);
  const light = await token.evaluate((element) => getComputedStyle(element).color);
  await spence.updateSettings({ theme: 'dark' });
  await expect
    .poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches))
    .toBe(true);
  await expect
    .poll(() => token.evaluate((element) => getComputedStyle(element).color))
    .not.toBe(light);
  await expect(page.getByTestId('file-source')).toHaveText('export const demo = 1;\n');
});

test('Project Worktrees show Git registrations and open linked Sessions', async ({ spence }) => {
  const page = spence.page;
  const repo = spence.pickFolder;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  git(repo, 'commit', '--allow-empty', '-m', 'Initial commit');

  const external = path.join(path.dirname(repo), 'external-checkout');
  const missing = path.join(path.dirname(repo), 'missing-checkout');
  git(repo, 'worktree', 'add', '--detach', external);
  git(repo, 'worktree', 'add', '-b', 'external/missing', missing);
  rmSync(missing, { recursive: true });

  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();
  await page.getByTestId('composer-status-branch').click();
  await page.getByTestId('mode-new').click();
  await page.getByTestId('composer-status-worktree-name').fill('feature/e2e');
  await page.getByTestId('composer-input').fill('echo:Feature checkout');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('message-agent')).toHaveText('Feature checkout');
  await expect(page.getByTestId('stop')).toBeHidden();

  await page.getByTestId('rail-nav-worktrees').click();
  const checkout = page.getByTestId('project-worktree');
  await expect(checkout).toHaveCount(4);
  await expect(
    checkout.filter({ hasText: 'external-checkout' }).getByTestId('worktree-detached'),
  ).toBeVisible();
  await expect(
    checkout.filter({ hasText: 'external/missing' }).getByTestId('worktree-missing'),
  ).toBeVisible();
  const sessionCheckout = checkout.filter({ hasText: 'feature/e2e' });
  await expect(sessionCheckout.getByTestId('worktree-origin')).toContainText('main');
  await sessionCheckout.getByTestId('worktree-see-session').click();
  await expect(page.getByTestId('message-agent')).toHaveText('Feature checkout');

  // Two Sessions on the primary checkout share a picker, including a Turn waiting for Permission.
  await page.getByTestId('new-session').click();
  await page.getByTestId('composer-input').fill('echo:Primary checkout');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('message-agent')).toHaveText('Primary checkout');
  await expect(page.getByTestId('stop')).toBeHidden();

  await page.getByTestId('new-session').click();
  await page.getByTestId('permission-mode').click();
  await page.getByTestId('permission-mode-ask').click();
  await page.getByTestId('composer-input').fill('permit');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('dock')).toBeVisible();

  await page.getByTestId('rail-nav-worktrees').click();
  const primary = checkout.filter({ has: page.getByTestId('worktree-primary') });
  await expect(primary.getByTestId('worktree-running')).toBeVisible();
  await spence.shot('project-worktrees', {
    mask: [page.getByTestId('project-path'), page.getByTestId('worktree-path')],
  });
  await primary.getByTestId('worktree-see-session').click();
  await expect(page.getByRole('menuitem', { name: /Primary checkout/ })).toBeVisible();
  await page.getByRole('menuitem', { name: /permit/i }).click();
  await expect(page.getByTestId('dock')).toBeVisible();
  await page.getByTestId('dock-option').first().click();
  await expect(page.getByTestId('stop')).toBeHidden();
});

test('Project Worktrees show Git status and open an available checkout folder', async ({
  spence,
}) => {
  const { page, app, pickFolder: repo } = spence;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  git(repo, 'commit', '--allow-empty', '-m', 'Initial commit');
  const tracking = path.join(path.dirname(repo), 'tracking');
  const detached = path.join(path.dirname(repo), 'detached');
  const missing = path.join(path.dirname(repo), 'missing');
  git(repo, 'worktree', 'add', '--track', '-b', 'tracking', tracking, 'main');
  git(repo, 'worktree', 'add', '--detach', detached);
  git(repo, 'worktree', 'add', '-b', 'gone', missing);
  rmSync(missing, { recursive: true });
  git(repo, 'commit', '--allow-empty', '-m', 'Advance upstream');
  writeFileSync(path.join(tracking, 'untracked.txt'), 'Uncommitted work');

  await app.evaluate(({ shell }) => {
    let failed = false;
    shell.openPath = (folder) => {
      if (!failed) {
        failed = true;
        return Promise.resolve('File manager temporarily unavailable.');
      }
      process.env['SPENCE_E2E_OPENED_CHECKOUT'] = folder;
      return Promise.resolve('');
    };
  });

  await page.getByTestId('add-project').click();
  await page.getByTestId('rail-nav-worktrees').click();
  const checkouts = page.getByTestId('project-worktree');
  const primaryRow = checkouts.filter({ has: page.getByTestId('worktree-primary') });
  const trackingRow = checkouts.filter({ hasText: 'tracking' });
  const detachedRow = checkouts.filter({ has: page.getByTestId('worktree-detached') });
  const missingRow = checkouts.filter({ has: page.getByTestId('worktree-missing') });
  await expect(checkouts).toHaveCount(4);
  await expect(primaryRow.getByTestId('worktree-clean')).toBeVisible();
  await expect(trackingRow.getByTestId('worktree-dirty')).toBeVisible();
  await expect(trackingRow.getByTestId('worktree-upstream')).toHaveText(/0 .* 1 /);
  await expect(detachedRow.getByTestId('worktree-clean')).toBeVisible();
  await expect(detachedRow.getByTestId('worktree-upstream')).toBeHidden();
  await expect(primaryRow.getByTestId('worktree-upstream')).toBeHidden();
  await expect(missingRow.getByTestId('worktree-open-folder')).toBeHidden();
  await expect(missingRow.getByTestId('worktree-clean')).toBeHidden();

  await trackingRow.getByTestId('worktree-open-folder').click();
  const error = page.getByTestId('worktree-open-folder-error');
  await expect(error).toContainText('File manager temporarily unavailable.');
  await error.getByRole('button', { name: /Try again|Intentar de nuevo/ }).click();
  await expect
    .poll(() => app.evaluate(() => process.env['SPENCE_E2E_OPENED_CHECKOUT']))
    .toBe(tracking);
});
