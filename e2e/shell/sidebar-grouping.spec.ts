import { _electron as electron } from '@playwright/test';
import path from 'node:path';
import { ensureSidebarOpen, expect, sandboxArgs, test } from '../fixtures';

const createSession = async (page: import('@playwright/test').Page, prompt: string) => {
  await page.getByTestId('new-session').click();
  const input = page.getByTestId('composer-input');
  await expect(input).toBeVisible();
  await input.fill(prompt);
  await expect(page.getByTestId('send')).toBeEnabled();
  await input.press('Enter');
  await expect(page.getByTestId('session-row').filter({ hasText: prompt })).toBeVisible();
};

test('switches grouping modes, pins a Session, manages/reorders Custom groups, moves Sessions, searches across groups, and persists across reload', async ({
  spence,
}) => {
  const page = spence.page;
  const mask = [page.getByTestId('project-path'), page.getByTestId('session-age')];

  await page.getByTestId('add-project').click();
  await createSession(page, 'echo:Alpha task');
  await createSession(page, 'echo:Beta task');
  await createSession(page, 'echo:Gamma task');

  // 1. Switch grouping modes via the sidebar popover.
  await page.getByTestId('sidebar-grouping-trigger').click();
  await page.getByTestId('grouping-option-flat').click();
  await expect(page.getByTestId('session-group')).toHaveCount(0);
  await expect(page.getByTestId('session-row')).toHaveCount(3);

  await page.getByTestId('sidebar-grouping-trigger').click();
  await page.getByTestId('grouping-option-status').click();
  await expect(page.getByTestId('session-group')).toHaveText([
    spence.t({ en: 'Idle', es: 'Inactiva' }),
  ]);

  await page.getByTestId('sidebar-grouping-trigger').click();
  await page.getByTestId('grouping-option-time').click();
  await expect(page.getByTestId('session-group')).toHaveText([
    spence.t({ en: 'Today', es: 'Hoy' }),
  ]);

  // 2. Pin a Session from the context menu.
  await page
    .getByTestId('session-row')
    .filter({ hasText: 'echo:Alpha task' })
    .click({ button: 'right' });
  await page.getByTestId('menu-pin').click();
  await expect(page.getByTestId('session-group')).toHaveText([
    spence.t({ en: 'Pinned', es: 'Fijadas' }),
    spence.t({ en: 'Today', es: 'Hoy' }),
  ]);

  // 3. Switch to Custom mode and create two Custom groups.
  await page.getByTestId('sidebar-grouping-trigger').click();
  await page.getByTestId('grouping-option-custom').click();

  await page.getByTestId('new-custom-group').click();
  await page.getByTestId('create-custom-group-input').fill('Frontend');
  await page.getByTestId('create-custom-group-submit').click();

  await page.getByTestId('new-custom-group').click();
  await page.getByTestId('create-custom-group-input').fill('Backend');
  await page.getByTestId('create-custom-group-submit').click();

  const pinnedLabel = spence.t({ en: 'Pinned', es: 'Fijadas' });
  const ungroupedLabel = spence.t({ en: 'Ungrouped', es: 'Sin grupo' });
  await expect(page.getByTestId('session-group')).toHaveText([
    pinnedLabel,
    'Frontend',
    'Backend',
    ungroupedLabel,
  ]);

  // 4. Rename Frontend inline via double-click.
  await page.getByTestId('session-group').filter({ hasText: 'Frontend' }).dblclick();
  const groupRename = page.getByTestId('custom-group-rename');
  await groupRename.fill('UI Work');
  await groupRename.press('Enter');
  await expect(page.getByTestId('session-group')).toHaveText([
    pinnedLabel,
    'UI Work',
    'Backend',
    ungroupedLabel,
  ]);

  // 5. Reorder Backend before UI Work via drag-and-drop on Custom group headers.
  const backendHeader = page.getByTestId('session-group').filter({ hasText: 'Backend' });
  const uiWorkHeader = page.getByTestId('session-group').filter({ hasText: 'UI Work' });
  const uiWorkBox = await uiWorkHeader.boundingBox();
  expect(uiWorkBox).not.toBeNull();
  await backendHeader.dragTo(uiWorkHeader, {
    targetPosition: { x: uiWorkBox!.width / 2, y: 2 },
  });
  await expect(page.getByTestId('session-group')).toHaveText([
    pinnedLabel,
    'Backend',
    'UI Work',
    ungroupedLabel,
  ]);

  // 6. Move echo:Beta task into Backend via context menu submenu.
  await page
    .getByTestId('session-row')
    .filter({ hasText: 'echo:Beta task' })
    .click({ button: 'right' });
  await page.getByTestId('menu-move-to-group').hover();
  await page
    .getByTestId('move-to-group-submenu')
    .locator('button', { hasText: 'Backend' })
    .click();
  const backendSection = page
    .getByTestId('session-group-section')
    .filter({ has: page.getByTestId('session-group').filter({ hasText: 'Backend' }) });
  await expect(backendSection.getByTestId('session-row')).toContainText(['echo:Beta task']);

  await spence.shot('sidebar-grouping-custom', { mask });

  // 7. Group-aware Search: collapse Backend, search by group name, verify temp expand + hiding empty groups, then clear.
  await backendHeader.click();
  await expect(backendHeader).toHaveAttribute('aria-expanded', 'false');
  await expect(backendSection.getByTestId('session-row')).toHaveCount(0);

  const searchInput = page.getByTestId('session-search');
  await searchInput.fill('Backend');
  await expect(page.getByTestId('session-group')).toHaveText(['Backend']);
  await expect(backendHeader).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('session-row')).toContainText(['echo:Beta task']);

  await spence.shot('sidebar-grouping-search', { mask });

  await searchInput.fill('');
  await expect(page.getByTestId('session-group')).toHaveText([
    pinnedLabel,
    'Backend',
    'UI Work',
    ungroupedLabel,
  ]);
  await expect(backendHeader).toHaveAttribute('aria-expanded', 'false');

  // 8. Delete the empty UI Work group via its context menu.
  await uiWorkHeader.click({ button: 'right' });
  await page.getByTestId('custom-group-menu-delete').click();
  await expect(page.getByTestId('session-group')).toHaveText([
    pinnedLabel,
    'Backend',
    ungroupedLabel,
  ]);

  // 9. Relaunch with the same data directory and verify persistence of mode, pin, Custom group, membership, and collapsed state.
  const executablePath = await spence.app.evaluate(() => process.execPath);
  await spence.app.close();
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
    const restartedPage = await restarted.firstWindow();
    await restartedPage.waitForLoadState('domcontentloaded');
    await ensureSidebarOpen(restartedPage);

    await expect(restartedPage.getByTestId('session-group')).toHaveText([
      pinnedLabel,
      'Backend',
      ungroupedLabel,
    ]);
    const reloadedBackend = restartedPage.getByTestId('session-group').filter({ hasText: 'Backend' });
    await expect(reloadedBackend).toHaveAttribute('aria-expanded', 'false');
    await reloadedBackend.click();
    await expect(reloadedBackend).toHaveAttribute('aria-expanded', 'true');
    const reloadedBackendSection = restartedPage
      .getByTestId('session-group-section')
      .filter({ has: reloadedBackend });
    await expect(reloadedBackendSection.getByTestId('session-row')).toContainText([
      'echo:Beta task',
    ]);
  } finally {
    await restarted.close();
  }
});
