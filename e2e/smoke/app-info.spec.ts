import { expect, test } from '../fixtures';

test('Settings About shows app info from main through DesktopApi', async ({ spence }) => {
  const { app, page } = spence;
  const info = await app.evaluate(({ app }) => ({
    nameAndVersion: app.getName() + ' ' + app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
  }));

  await page.getByTestId('open-settings').click();
  await page.getByTestId('settings-nav-about').click();
  const about = page.getByTestId('settings-about-section');
  const version = about.getByText(info.nameAndVersion, { exact: true });
  const electron = about.getByText(info.electron, { exact: true });
  const platform = about.getByText(info.platform, { exact: true });
  await expect(version).toBeVisible();
  await expect(electron).toBeVisible();
  await expect(platform).toBeVisible();
  await spence.shot('app-info-loaded', { mask: [version, electron, platform] });
});
