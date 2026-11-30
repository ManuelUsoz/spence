import { execFileSync } from 'node:child_process';
import { mkdirSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '../fixtures';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString();

test('a new Session can start in a new worktree, from a chosen branch, created when the first message is sent', async ({
  spence,
}) => {
  const page = spence.page;
  const repo = spence.pickFolder;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'Start');
  git(repo, 'checkout', '-b', 'develop');
  writeFileSync(path.join(repo, 'dev.txt'), 'dev\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'Develop work');
  git(repo, 'checkout', 'main');

  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('model-picker')).toBeVisible();

  // The current checkout is the default; its branch is named in the line under the composer.
  const chip = page.getByTestId('composer-status-branch');
  await expect(chip).toContainText('main');

  // Choose a new worktree: nothing is created yet.
  await chip.click();
  await page.getByTestId('mode-new').click();
  await expect(chip).toContainText(spence.t({ en: 'New worktree', es: 'Worktree nuevo' }));
  const from = page.getByTestId('composer-status-from').locator('input');
  await expect(from).toHaveValue('main');
  await from.fill('dev');
  await expect(page.getByTestId('composer-status-from-item')).toHaveCount(1);
  await spence.shot('composer-new-worktree', { mask: [page.getByTestId('project-path')] });
  await page.getByTestId('composer-status-from-item').click();
  await expect(from).toHaveValue('develop');
  await page.getByTestId('composer-status-worktree-name').fill('wt/e2e-side');
  expect(git(repo, 'worktree', 'list')).not.toContain('wt/e2e-side');

  // Sending the first message creates the worktree from develop and the Session works there.
  await page.getByTestId('composer-input').fill('echo:Hello');
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('composer-input').press('Enter');
  await expect(page.getByTestId('message-agent')).toHaveText('Hello');
  await expect(page.getByTestId('stop')).toBeHidden();

  await expect(chip).toContainText('wt/e2e-side');
  await expect(page.getByTestId('composer-status-new-worktree')).toHaveCount(0);
  expect(git(repo, 'worktree', 'list')).toContain('wt/e2e-side');
  expect(git(repo, 'log', 'wt/e2e-side', '--format=%s')).toContain('Develop work');
  // The original checkout is untouched.
  expect(git(repo, 'branch', '--show-current').trim()).toBe('main');
});

test('pauses the first Message after setup fails and retries the command in the same checkout', async ({
  spence,
}) => {
  const page = spence.page;
  const repo = spence.pickFolder;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  writeFileSync(
    path.join(repo, 'setup.cjs'),
    "const fs = require('node:fs'); if (!fs.existsSync('ready')) { console.error('setup needs ready'); process.exit(1); } console.log('setup completed');",
  );
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'Start');

  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('composer-status-branch').click();
  await page.getByTestId('mode-new').click();
  await page.getByTestId('composer-status-worktree-name').fill('setup-recovery');
  await page.getByTestId('composer-status-setup-command').fill('node setup.cjs');
  const composer = page.getByTestId('composer-input');
  await composer.fill('echo:Recovered');
  await composer.press('Enter');

  const retry = page.getByTestId('worktree-prep-retry');
  await expect(retry).toHaveText(spence.t({ en: 'Retry setup', es: 'Reintentar la preparación' }));
  await expect(composer).toHaveValue('echo:Recovered');
  await expect(page.getByTestId('message-user')).toHaveCount(0);
  await expect(page.getByTestId('message-agent')).toHaveCount(0);
  const originalTab = page.getByTestId('tab-item').first();
  await page.getByTestId('new-tab').click();
  await expect(retry).toHaveCount(0);
  await originalTab.click();
  await expect(retry).toBeVisible();
  await expect(composer).toHaveValue('echo:Recovered');

  const trace = page.getByTestId('worktree-prep-steps');
  await expect(trace.locator('[data-step-id="createWorktree"]')).toBeVisible();
  await expect(trace.locator('[data-step-id="startSession"]')).toContainText(
    spence.t({ en: 'Pending', es: 'Pendiente' }),
  );
  await page.getByTestId('worktree-prep-details').click();
  await expect(trace.getByText('setup needs ready')).toBeVisible();

  const checkout = path.join(repo + '.worktrees', 'setup-recovery');
  writeFileSync(path.join(checkout, 'ready'), '');
  await retry.dblclick();
  await expect(page.getByTestId('message-user')).toHaveText(['echo:Recovered']);
  await expect(page.getByTestId('message-agent')).toHaveText(['Recovered']);
  await trace.locator('[data-step-id="setupProject"] button').click();
  await expect(trace.getByText('setup completed')).toBeVisible();
});

test('retries a checkout failure without starting the Agent or offering a skip', async ({
  spence,
}) => {
  const page = spence.page;
  const repo = spence.pickFolder;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  git(repo, 'commit', '--allow-empty', '-m', 'Start');

  const destination = path.join(repo + '.worktrees', 'checkout-recovery');
  mkdirSync(destination, { recursive: true });
  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('composer-status-branch').click();
  await page.getByTestId('mode-new').click();
  await page.getByTestId('composer-status-worktree-name').fill('checkout-recovery');
  const composer = page.getByTestId('composer-input');
  await composer.fill('echo:Checkout ready');
  await composer.press('Enter');

  const retry = page.getByTestId('worktree-prep-retry');
  await expect(retry).toBeVisible();
  await expect(page.getByTestId('worktree-prep-skip')).toHaveCount(0);
  await expect(composer).toHaveValue('echo:Checkout ready');
  await expect(page.getByTestId('message-user')).toHaveCount(0);
  await expect(page.getByTestId('message-agent')).toHaveCount(0);
  await page.getByTestId('worktree-prep-details').click();
  await expect(page.getByTestId('worktree-prep-steps').locator('pre')).toContainText(
    'checkout-recovery already exists.',
  );

  rmdirSync(destination);
  await retry.dblclick();
  await expect(page.getByTestId('message-user')).toHaveText(['echo:Checkout ready']);
  await expect(page.getByTestId('message-agent')).toHaveText(['Checkout ready']);
});

test('explicitly skips failed setup and starts the first Message once', async ({ spence }) => {
  const page = spence.page;
  const repo = spence.pickFolder;
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@spence.local');
  git(repo, 'config', 'user.name', 'Spence E2E');
  git(repo, 'commit', '--allow-empty', '-m', 'Start');

  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('composer-status-branch').click();
  await page.getByTestId('mode-new').click();
  await page.getByTestId('composer-status-worktree-name').fill('setup-skip');
  await page.getByTestId('composer-status-setup-command').fill('node -e "process.exit(2)"');
  const composer = page.getByTestId('composer-input');
  await composer.fill('echo:Setup skipped');
  await composer.press('Enter');

  const skip = page.getByTestId('worktree-prep-skip');
  await expect(skip).toBeVisible();
  await expect(composer).toHaveValue('echo:Setup skipped');
  await expect(page.getByTestId('message-agent')).toHaveCount(0);
  await skip.dblclick();
  await expect(page.getByTestId('message-user')).toHaveText(['echo:Setup skipped']);
  await expect(page.getByTestId('message-agent')).toHaveText(['Setup skipped']);
  await expect(page.getByTestId('composer-status-branch')).toContainText('setup-skip');
});
