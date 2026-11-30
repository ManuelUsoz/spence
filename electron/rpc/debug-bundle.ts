import { BrowserWindow, app, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { Effect, Layer } from 'effect';
import { DebugBundleError, DebugBundleRpcs } from '../../src/shared/app-info/debug-bundle.rpc';
import { Agents } from '../agents/agents';
import { catalog } from '../agents/catalog';
import { normalizeVersion } from '../agents/version';
import { layerAgentsMain } from './agents';
import { debugLog } from './debug-log';

const saveFailed = () =>
  new DebugBundleError({ reason: 'SaveFailed', detail: 'Could not save the debug bundle.' });

export const layerDebugBundleHandlers = DebugBundleRpcs.toLayer({
  'DebugBundle.export': Effect.fnUntraced(function* () {
    const destination = yield* Effect.tryPromise({
      try: () => {
        const options: Electron.SaveDialogOptions = {
          defaultPath: 'spence-debug.json',
          filters: [{ name: 'JSON', extensions: ['json'] }],
        };
        const parent = BrowserWindow.getFocusedWindow();
        return parent === null
          ? dialog.showSaveDialog(options)
          : dialog.showSaveDialog(parent, options);
      },
      catch: saveFailed,
    });
    if (destination.canceled || destination.filePath === undefined) return 'cancelled' as const;

    const agents = yield* Agents;
    const listed = yield* agents.list;
    const versions = yield* Effect.forEach(
      catalog,
      Effect.fnUntraced(function* (entry) {
        const agent = listed.find((candidate) => candidate.id === entry.id);
        const version =
          agent?.installed === true && entry.installKind === 'native'
            ? yield* agents.checkNativeVersion(entry)
            : agent?.installedVersion;
        return {
          id: entry.id,
          installed: agent?.installed ?? false,
          version: normalizeVersion(version) ?? null,
        };
      }),
    );
    const bundle = {
      app: { version: app.getVersion(), electron: process.versions.electron },
      os: { platform: process.platform, release: release(), architecture: process.arch },
      agents: versions,
      logs: debugLog.snapshot(),
    };
    const path = destination.filePath;
    yield* Effect.tryPromise({
      try: () => writeFile(path, JSON.stringify(bundle, null, 2) + '\n', 'utf8'),
      catch: saveFailed,
    });
    return 'saved' as const;
  }),
}).pipe(Layer.provide(layerAgentsMain));
