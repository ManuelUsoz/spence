import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '../fixtures';

test.use({
  spenceSettings: {
    theme: 'dark',
    divideAndConquer: {
      planner: { agentId: 'fake', model: 'large' },
      taskBreaker: { agentId: 'fake', model: 'small' },
      implementer: { agentId: 'fake', model: 'small' },
      verifier: { agentId: 'fake', model: 'large' },
    },
    coordinator: {
      coordinator: { agentId: 'fake', model: 'large' },
      worker: { agentId: 'fake', model: 'small' },
      verifier: { agentId: 'fake', model: 'small' },
    },
  },
});

test('coordinates the next Turn and shows the verification result', async ({ spence }) => {
  const { page, pickFolder } = spence;
  execFileSync('git', ['init', '-q'], { cwd: pickFolder });
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();

  const composer = page.getByTestId('composer-input');
  await expect(composer).toBeEditable();
  await composer.fill('/coordinate');
  await composer.press('Enter');
  await expect(composer).toHaveValue('/coordinate ');
  await expect(page.getByTestId('composer-status')).toBeVisible();
  await spence.shot('coordinate-next-turn', { mask: [page.getByTestId('project-path')] });

  await composer.press('End');
  await page.keyboard.insertText('coordinate-fixture');
  await composer.press('Enter');
  await expect(
    page.getByTestId('receipt-step-title').filter({ hasText: /^Verification passed$/ }),
  ).toHaveCount(1, {
    timeout: 20_000,
  });
  await expect(composer).toHaveValue('');
  await page.getByTestId('workers-line').click();
  const roles = page.getByTestId('workers-line-item');
  await expect(roles).toHaveCount(2);
  await expect(roles.filter({ hasText: 'Verifier' })).toBeVisible();
});

test('stops a workflow waiting for approval in the parent Session', async ({ spence }) => {
  const { page, pickFolder } = spence;
  execFileSync('git', ['init', '-q'], { cwd: pickFolder });
  await spence.updateSettings({ defaultPermissionMode: 'ask' });
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();

  const composer = page.getByTestId('composer-input');
  await expect(composer).toBeEditable();
  await composer.fill('/coordinate');
  await composer.press('Enter');
  await expect(composer).toHaveValue('/coordinate ');
  await composer.press('End');
  await page.keyboard.insertText('coordinate-fixture:approval');
  await composer.press('Enter');

  await expect(page.getByTestId('workflow-permission-source')).toContainText('Worker', {
    timeout: 20_000,
  });
  await expect(page.getByTestId('workflow-permission-source')).toContainText('Fake');
  await expect(page.getByTestId('dock-title')).toHaveText('Run checks');
  await spence.shot('coordinate-approval', { mask: [page.getByTestId('project-path')] });
  await page.getByTestId('stop').click();
  await expect(page.getByTestId('workflow-permission-source')).toBeHidden();
  await expect(page.getByTestId('stop')).toBeHidden();
  await page.getByTestId('workers-line').click();
  await expect(page.getByTestId('workers-line-item')).toHaveCount(1);
});

test('verifies again after the Worktree changes during review', async ({ spence }) => {
  const { page, pickFolder } = spence;
  execFileSync('git', ['init', '-q'], { cwd: pickFolder });
  await spence.updateSettings({ defaultPermissionMode: 'ask' });
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();

  const composer = page.getByTestId('composer-input');
  await expect(composer).toBeEditable();
  await composer.fill('/coordinate');
  await composer.press('Enter');
  await expect(composer).toHaveValue('/coordinate ');
  await composer.press('End');
  await page.keyboard.insertText('coordinate-fixture:verify-approval');
  await composer.press('Enter');

  const approval = page.getByTestId('dock-option');
  await expect(approval).toBeVisible({ timeout: 20_000 });
  writeFileSync(join(pickFolder, 'external.txt'), 'An external edit');
  await approval.click();
  const retry = page.getByTestId('verify-again');
  await expect(retry).toBeEnabled({ timeout: 20_000 });
  await spence.shot('coordinate-verify-again', { mask: [page.getByTestId('project-path')] });

  await retry.click();
  await expect(approval).toBeVisible({ timeout: 20_000 });
  await approval.click();
  await expect(
    page.getByTestId('receipt-step-title').filter({ hasText: /^Verification passed$/ }),
  ).toHaveCount(1, {
    timeout: 20_000,
  });
  await expect(retry).toHaveCount(0);
  await page.getByTestId('workers-line').last().click();
  const roles = page.getByTestId('workers-line-item');
  await expect(roles).toHaveCount(1);
  await expect(roles.filter({ hasText: 'Verifier' })).toBeVisible();
});

test('repairs once and shows the fresh Verifier findings in the parent Session', async ({
  spence,
}) => {
  const { page, pickFolder } = spence;
  execFileSync('git', ['init', '-q'], { cwd: pickFolder });
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();

  const composer = page.getByTestId('composer-input');
  await expect(composer).toBeEditable();
  await composer.fill('/coordinate');
  await composer.press('Enter');
  await expect(composer).toHaveValue('/coordinate ');
  await composer.press('End');
  await page.keyboard.insertText('coordinate-fixture:repair-findings');
  await composer.press('Enter');

  await expect(page.getByText('Verification findings', { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId('outcome')).toContainText('A follow-up issue remains', {
    timeout: 25_000,
  });
  await expect(page.getByTestId('verify-again')).toBeEnabled();
  await spence.shot('coordinate-repair-findings', { mask: [page.getByTestId('project-path')] });
  await page.getByTestId('workers-line').click();
  const roles = page.getByTestId('workers-line-item');
  await expect(roles).toHaveCount(3);
  await expect(roles.filter({ hasText: 'Verifier' })).toHaveCount(2);
});

test('runs Divide and Conquer from the Session action', async ({ spence }) => {
  const { page, pickFolder } = spence;
  execFileSync('git', ['init', '-q'], { cwd: pickFolder });
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('current-project')).toContainText('demo-project');
  await page.getByTestId('new-session').click();
  const composer = page.getByTestId('composer-input');
  await expect(composer).toBeEditable();
  await expect(page.getByTestId('model-picker')).toBeVisible();
  await page.getByTestId('session-actions-trigger').click();
  await page.getByTestId('session-action-divide-and-conquer').click();
  await expect(composer).toHaveValue('/divide-and-conquer ');
  await expect(composer).toBeFocused();
  await composer.press('End');
  await page.keyboard.insertText('divide-fixture');
  await composer.press('Enter');
  await expect(
    page.getByTestId('receipt-step-title').filter({ hasText: /^Verification passed$/ }),
  ).toHaveCount(1, {
    timeout: 25_000,
  });
  await page.getByTestId('workers-line').click();
  const roles = page.getByTestId('workers-line-item');
  await expect(roles).toHaveCount(4);
  await expect(roles.filter({ hasText: 'Task Breaker' })).toBeVisible();
  await spence.shot('divide-and-conquer-verified', { mask: [page.getByTestId('project-path')] });
});
