import { render, screen, fireEvent } from '@testing-library/angular';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';
import { AppInfoRpcs } from '../../../../shared/app-info/app-info.rpc';
import { UpdateRpcs } from '../../../../shared/app-info/update.rpc';
import { makeDesktopTestLayer } from '../../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../../core/effect-runtime';
import { SettingsAbout } from './settings-about';

const layer = makeDesktopTestLayer(
  Layer.mergeAll(
    AppInfoRpcs.toLayer({
      'AppInfo.get': () =>
        Effect.succeed({
          name: 'Spence',
          version: '1.2.3',
          electron: '40.0.0',
          chrome: '140.0.0',
          node: '24.0.0',
          platform: 'win32',
          cwd: 'C:/spence',
        } as never),
    }),
    UpdateRpcs.toLayer({
      'Update.check': () => Effect.succeed({ status: 'available', detail: '0.1.1' }),
      'Update.install': () => Effect.succeed(true),
    }),
  ),
);

describe('SettingsAbout', () => {
  it('keeps settings usable', async () => {
    const view = await render(SettingsAbout, {
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });
    await screen.findByTestId('settings-about');
    expect(screen.getByText('Electron')).toBeTruthy();
    expect(screen.getByText('Platform')).toBeTruthy();
    expect(screen.getByText('Diagnostics')).toBeTruthy();
    // The closed confirmation must not render anything or cover the page.
    expect(document.body.textContent).not.toContain('Restart and update Spence?');
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    fireEvent.click(screen.getByTestId('update-check'));
    await screen.findByTestId('update-restart');
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(view.container.querySelectorAll('app-settings-row').length).toBe(4);
  });
});
