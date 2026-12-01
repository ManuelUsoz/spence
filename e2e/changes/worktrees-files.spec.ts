import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { _electron as electron } from '@playwright/test';
import { expect, sandboxArgs, test } from '../fixtures';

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

test('a missing Worktree keeps its Transcript readable before and after pruning', async ({
  spence,
}) => {
  const originalPage = spence.page;
  const repo = spence.pickFolder;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  git(repo, 'commit', '--allow-empty', '-m', 'Initial commit');

  await originalPage.getByTestId('add-project').click();
  await originalPage.getByTestId('new-session').click();
  await originalPage.getByTestId('composer-status-branch').click();
  await originalPage.getByTestId('mode-new').click();
  await originalPage.getByTestId('composer-status-worktree-name').fill('feature/missing');
  await originalPage.getByTestId('composer-input').fill('echo:Saved Transcript');
  await expect(originalPage.getByTestId('send')).toBeEnabled();
  await originalPage.getByTestId('composer-input').press('Enter');
  await expect(originalPage.getByTestId('message-agent')).toHaveText('Saved Transcript');
  await expect(originalPage.getByTestId('stop')).toBeHidden();

  await originalPage.getByTestId('rail-nav-worktrees').click();
  const linked = originalPage
    .getByTestId('project-worktree')
    .filter({ hasText: 'feature/missing' });
  const checkoutPath = (await linked.getByTestId('worktree-path').innerText()).trim();
  const executablePath = await spence.app.evaluate(() => process.execPath);
  // Close the first window so Windows can release handles held by the running Agent.
  await spence.app.close();
  rmSync(checkoutPath, { recursive: true, maxRetries: 8, retryDelay: 100 });

  const restarted = await electron.launch({
    executablePath,
    args: [process.cwd(), ...sandboxArgs],
    env: {
      ...process.env,
      SPENCE_E2E: '1',
      SPENCE_USER_DATA: spence.userData,
      SPENCE_LOCALE: spence.locale,
      SPENCE_E2E_PICK_FOLDER: spence.pickFolder,
      SPENCE_E2E_AGENT_BIN: path.join(spence.userData, 'bin'),
    },
  });
  try {
    const page = await restarted.firstWindow();
    await page.getByTestId('rail-nav-worktrees').click();
    const checkout = page.getByTestId('project-worktree').filter({ hasText: 'feature/missing' });
    await page
      .getByRole('button', { name: spence.t({ en: 'Refresh', es: 'Actualizar' }), exact: true })
      .click();
    await expect(checkout.getByTestId('worktree-missing')).toBeVisible();
    await checkout.getByTestId('worktree-see-session').click();
    await expect(page.getByTestId('message-agent')).toHaveText('Saved Transcript');
    const recovery = page.getByTestId('missing-worktree-recovery');
    await expect(recovery).toBeVisible();
    await page.getByTestId('composer-input').fill('echo:Should not send');
    await expect(page.getByTestId('send')).toBeDisabled();

    await page.getByTestId('rail-nav-worktrees').click();
    await page
      .getByRole('button', {
        name: spence.t({ en: 'Prune stale Worktrees', es: 'Purgar Worktrees obsoletos' }),
      })
      .click();
    const confirmation = page.getByTestId('session-confirm-dialog');
    await expect(confirmation).toContainText('demo-project');
    await confirmation.getByTestId('confirm-cancel').click();
    await expect(checkout.getByTestId('worktree-missing')).toBeVisible();
    await page
      .getByRole('button', {
        name: spence.t({ en: 'Prune stale Worktrees', es: 'Purgar Worktrees obsoletos' }),
      })
      .click();
    await confirmation.getByTestId('confirm-action').click();
    await expect(checkout).toHaveCount(0);
    await expect(page.getByTestId('worktree-primary')).toBeVisible();

    await page.getByTestId('rail-nav-sessions').click();
    await expect(page.getByTestId('message-agent')).toHaveText('Saved Transcript');
    await expect(recovery).toBeVisible();
    await recovery
      .getByRole('button', { name: spence.t({ en: 'New Session', es: 'Nueva Sesión' }) })
      .click();
    await page.getByTestId('composer-input').fill('echo:Recovered elsewhere');
    await expect(page.getByTestId('send')).toBeEnabled();
    await page.getByTestId('composer-input').press('Enter');
    await expect(page.getByTestId('message-agent')).toHaveText('Recovered elsewhere');
  } finally {
    await restarted.close();
  }
});
test('Worktree removal guards linked Turns, reviews dirty edits, and keeps the Transcript', async ({
  spence,
}) => {
  const { page, pickFolder: repo } = spence;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  git(repo, 'commit', '--allow-empty', '-m', 'Initial commit');
  const extra = path.join(path.dirname(repo), 'locked');
  git(repo, 'worktree', 'add', '-b', 'locked', extra);
  git(repo, 'worktree', 'lock', extra);

  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('composer-status-branch').click();
  await page.getByTestId('mode-new').click();
  await page.getByTestId('composer-status-worktree-name').fill('feature/remove');
  await page.getByTestId('permission-mode').click();
  await page.getByTestId('permission-mode-ask').click();
  await page.getByTestId('composer-input').fill('permit');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('dock')).toBeVisible();

  await page.getByTestId('rail-nav-worktrees').click();
  const rows = page.getByTestId('project-worktree');
  const primary = rows.filter({ has: page.getByTestId('worktree-primary') });
  const linked = rows.filter({ hasText: 'feature/remove' });
  await expect(primary.getByTestId('worktree-remove')).toHaveCount(0);
  await expect(rows.filter({ hasText: 'locked' }).getByTestId('worktree-remove')).toHaveCount(0);
  const checkout = (await linked.getByTestId('worktree-path').innerText()).trim();
  const review = linked.getByTestId('worktree-remove');
  await review.click();
  await page
    .getByRole('button', {
      name: spence.t({ en: 'Open Session', es: 'Abrir Sesión' }),
      exact: true,
    })
    .click();
  await expect(page.getByTestId('dock')).toBeVisible();
  await page.getByTestId('dock-option').first().click();
  await expect(page.getByTestId('stop')).toBeHidden();
  await page.getByTestId('composer-input').fill('echo:Saved before removal');
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('message-agent').last()).toHaveText('Saved before removal');
  await expect(page.getByTestId('stop')).toBeHidden();

  const untracked = path.join(checkout, 'untracked.txt');
  writeFileSync(untracked, 'before');
  await page.getByTestId('rail-nav-worktrees').click();
  await review.click();
  const dialog = page.getByTestId('session-confirm-dialog');
  await expect(dialog).toContainText('feature/remove');
  await expect(dialog).toContainText('untracked.txt');
  await expect(dialog).toContainText(/permit/i);
  await expect(dialog.getByRole('checkbox')).not.toBeChecked();
  await spence.shot('worktree-removal-review', {
    mask: [dialog.getByText(checkout, { exact: true })],
  });
  writeFileSync(untracked, 'edited');
  await dialog.getByTestId('confirm-action').click();
  const reviewAgain = page.getByRole('button', {
    name: spence.t({ en: 'Review again', es: 'Revisar de nuevo' }),
    exact: true,
  });
  await expect(reviewAgain).toBeVisible();
  await expect(linked).toBeVisible();
  await reviewAgain.click();
  await expect(dialog).toContainText('untracked.txt');
  await dialog.locator('label[for="confirm-option"]').click();
  await expect(dialog.getByRole('checkbox')).toBeChecked();
  await dialog.getByTestId('confirm-action').click();
  await expect(linked).toHaveCount(0);
  expect(() => git(repo, 'show-ref', '--verify', 'refs/heads/feature/remove')).toThrow();

  await page.getByTestId('rail-nav-sessions').click();
  await expect(page.getByTestId('message-agent').last()).toHaveText('Saved before removal');
  await expect(page.getByTestId('missing-worktree-recovery')).toBeVisible();
  await spence.shot('missing-worktree-recovery', { mask: [page.getByTestId('project-path')] });
});

test('recovers on the primary checkout when the removed Worktree contained the Project', async ({
  spence,
}) => {
  const { page, pickFolder: checkout } = spence;
  const repo = path.join(path.dirname(checkout), 'primary-checkout');
  mkdirSync(repo);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  git(repo, 'commit', '--allow-empty', '-m', 'Initial commit');
  git(repo, 'worktree', 'add', '-b', 'project-checkout', checkout);

  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('composer-input').fill('echo:Original Transcript');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('message-agent')).toHaveText('Original Transcript');
  await expect(page.getByTestId('stop')).toBeHidden();

  await page.getByTestId('rail-nav-worktrees').click();
  const removed = page.getByTestId('project-worktree').filter({ hasText: 'project-checkout' });
  await removed.getByTestId('worktree-remove').click();
  await page.getByTestId('confirm-action').click();
  await expect(removed).toHaveCount(0);
  await expect(page.getByTestId('worktree-primary')).toBeVisible();

  await page.getByTestId('rail-nav-sessions').click();
  await expect(page.getByTestId('message-agent')).toHaveText('Original Transcript');
  await page.getByTestId('missing-worktree-recovery').getByRole('button').click();
  await page.getByTestId('composer-input').fill('echo:Replacement Transcript');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('message-agent')).toHaveText('Replacement Transcript');
  await page.getByTestId('rail-nav-worktrees').click();
  const primary = page
    .getByTestId('project-worktree')
    .filter({ has: page.getByTestId('worktree-primary') });
  await expect(primary.getByTestId('worktree-see-session')).toBeVisible();
});
