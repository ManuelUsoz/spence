import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '../fixtures';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString();

for (const choice of ['copy', 'opt-out', 'recover'] as const) {
  test(`prepares a new Worktree with the Project file copy choice (${choice})`, async ({
    spence,
  }) => {
    test.setTimeout(120_000);
    const { page, pickFolder: repo } = spence;
    git(repo, 'init', '-b', 'main');
    git(repo, 'config', 'user.email', 'e2e@spence.local');
    git(repo, 'config', 'user.name', 'Spence E2E');
    writeFileSync(path.join(repo, '.gitignore'), '.env.local\n');
    writeFileSync(
      path.join(repo, 'setup.cjs'),
      "const fs = require('node:fs'); fs.writeFileSync('setup-output', fs.existsSync('.env.local') ? fs.readFileSync('.env.local') : 'no local settings');",
    );
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Start');
    const source = path.join(repo, '.env.local');
    writeFileSync(source, 'local settings');
    writeFileSync(path.join(repo, 'unselected.txt'), 'left in the Project');

    await page.getByTestId('add-project').click();
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-nav-projects').click();
    const files = page.getByTestId('project-worktree-files');
    await files.fill('.env.local');
    await files.press('Tab');
    await expect(files).toBeEnabled();
    await page.getByTestId('settings-back').click();

    await page.getByTestId('new-session').click();
    await page.getByTestId('composer-status-branch').click();
    await page.getByTestId('mode-new').click();
    await page.getByTestId('composer-status-worktree-name').fill('project-files');
    await page.getByTestId('composer-status-setup-command').fill('node setup.cjs');
    const toggle = page.getByRole('switch', {
      name: spence.t({ en: 'Copy Project files', es: 'Copiar archivos del Proyecto' }),
    });
    await expect(toggle).toBeChecked();
    if (choice === 'opt-out') await toggle.click();
    if (choice === 'recover') {
      rmSync(source);
      mkdirSync(source);
    }
    const composer = page.getByTestId('composer-input');
    await composer.fill('echo:Ready');
    await composer.press('Enter');

    const checkout = path.join(repo + '.worktrees', 'project-files');
    if (choice === 'recover') {
      const retry = page.getByTestId('worktree-prep-retry');
      const copyStep = page.locator('[data-step-id="copyProjectFiles"]');
      await expect(retry).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('worktree-prep-skip')).toHaveCount(0);
      await expect(composer).toHaveValue('echo:Ready');
      await expect(page.getByTestId('message-agent')).toHaveCount(0);
      expect(existsSync(path.join(checkout, 'setup-output'))).toBe(false);
      await copyStep.getByTestId('worktree-prep-details').click();
      await expect(copyStep.locator('pre')).toContainText('.env.local');
      rmdirSync(source);
      writeFileSync(source, 'local settings');
      await retry.dblclick();
    }

    await expect(page.getByTestId('message-agent')).toHaveText(['Ready'], { timeout: 30_000 });
    await expect(page.getByTestId('message-user')).toHaveText(['echo:Ready']);
    expect(existsSync(path.join(checkout, 'unselected.txt'))).toBe(false);
    expect(readFileSync(path.join(checkout, 'setup-output'), 'utf8')).toBe(
      choice === 'opt-out' ? 'no local settings' : 'local settings',
    );
  });
}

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
  await page
    .getByRole('button', {
      name: spence.t({ en: 'View details', es: 'Ver detalles' }),
      exact: true,
    })
    .click();
  await expect(
    page.getByTestId('worktree-prep-steps').getByText('setup needs ready'),
  ).toBeVisible();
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
  await spence.shot('worktree-setup-recovery', {
    mask: [page.getByTestId('project-path'), page.getByTestId('greeting').locator('h2')],
  });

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
  await spence.shot('worktree-checkout-recovery', {
    mask: [page.getByTestId('project-path'), page.getByTestId('greeting').locator('h2')],
  });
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
