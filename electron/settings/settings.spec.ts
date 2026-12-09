import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer, Logger, Ref } from 'effect';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import {
  DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  DEFAULT_CONTEXT_POLICY,
  DEFAULT_PULL_REQUEST_SETTINGS,
  DEFAULT_WALLPAPER_ID,
  type Language,
  type Settings as SettingsValue,
  type Theme,
} from '../../src/shared/settings/settings.rpc';
import { layerStore } from '../store/store';
import { layerRemembered, Remembered } from './remembered';
import { layerSettings, Settings, WindowSettings } from './settings';

const claude = AgentId.make('claude');
const codex = AgentId.make('codex');
const antigravity = AgentId.make('antigravity');

const NEVER_RUN = { model: 'lastUsed', effort: 'lastUsed', models: [], ran: false } as const;

const DEFAULTS: SettingsValue = {
  coordinator: {},
  divideAndConquer: {},
  pullRequests: DEFAULT_PULL_REQUEST_SETTINGS,
  language: 'system',
  theme: 'system',
  fontPreset: 'soft-serif',
  chatBackgroundMode: 'solid',
  chatBackgroundId: DEFAULT_WALLPAPER_ID,
  customWallpapers: [],
  notifications: true,
  sendMode: 'queue',
  contextNudgeThreshold: DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  contextPolicy: DEFAULT_CONTEXT_POLICY,
  sidebarGrouping: 'time',
  projectOrder: { by: 'lastUsed', direction: 'desc' },
  defaultPermissionMode: 'auto',
  defaultAgent: 'claude',
  autoArchiveDays: null,
  autoCompactIdleMinutes: null,
  subagents: 'workers',
  crossProjectAccess: [],
  browserAllowedOrigins: [],
  agents: {
    [claude]: NEVER_RUN,
    [codex]: NEVER_RUN,
    [antigravity]: NEVER_RUN,
  },
};

type Applied = { readonly theme?: Theme; readonly language?: Language };

/** Runs `body` against a fresh store root, recording what was applied to the window and what was logged. */
const withSettings = <A, E>(
  body: (ctx: {
    readonly root: string;
    readonly applied: Ref.Ref<ReadonlyArray<Applied>>;
    readonly logs: ReadonlyArray<string>;
  }) => Effect.Effect<A, E, Settings | Remembered>,
) =>
  Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(path.join(tmpdir(), 'spence-settings-'))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    );
    const applied = yield* Ref.make<ReadonlyArray<Applied>>([]);
    const logs: Array<string> = [];
    const window = Layer.succeed(WindowSettings, {
      applyTheme: (theme) => Ref.update(applied, (all) => [...all, { theme }]),
      applyLanguage: (language) => Ref.update(applied, (all) => [...all, { language }]),
    });
    const logger = Logger.make(({ message }) => {
      logs.push(String(message));
    });
    const layer = layerSettings.pipe(
      Layer.provideMerge(layerRemembered),
      Layer.provide(window),
      Layer.provide(layerStore(root)),
    );
    return yield* body({ root, applied, logs }).pipe(
      Effect.provide(layer),
      Effect.provide(Logger.layer([logger])),
    );
  }).pipe(Effect.scoped);

const put = (root: string, file: string, json: unknown) =>
  Effect.promise(async () => {
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, file), JSON.stringify(json));
  });
const readJson = (root: string, file: string) =>
  Effect.promise(async (): Promise<unknown> =>
    JSON.parse(await readFile(path.join(root, file), 'utf8')),
  );

describe('Settings', () => {
  it.effect(
    'defaults sidebarGrouping to time, persists updates, and falls back on invalid value',
    () =>
      withSettings(({ root }) =>
        Effect.gen(function* () {
          const settings = yield* Settings;
          expect((yield* settings.get).sidebarGrouping).toBe('time');
          yield* settings.update({ sidebarGrouping: 'flat' });
          expect((yield* settings.get).sidebarGrouping).toBe('flat');
          yield* put(root, 'settings.json', { version: 1, sidebarGrouping: 'invalid-mode' });
          expect((yield* settings.get).sidebarGrouping).toBe('time');
        }),
      ),
  );

  it.effect('defaults subagents to Spence Workers and keeps a stored choice', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        expect((yield* settings.get).subagents).toBe('workers');
        yield* settings.update({ subagents: 'native' });
        expect((yield* settings.get).subagents).toBe('native');
        yield* put(root, 'settings.json', { version: 1, subagents: 'both' });
        expect((yield* settings.get).subagents).toBe('workers');
      }),
    ),
  );

  it.effect('stores the send mode and falls back to queue when the stored one is invalid', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        expect((yield* settings.get).sendMode).toBe('queue');
        yield* settings.update({ sendMode: 'steer' });
        expect((yield* settings.get).sendMode).toBe('steer');
        yield* put(root, 'settings.json', { version: 1, sendMode: 'later' });
        expect((yield* settings.get).sendMode).toBe('queue');
      }),
    ),
  );

  it.effect('ignores and drops a legacy filesTreeWidth key from an old settings file', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        yield* put(root, 'settings.json', {
          version: 1,
          filesTreeWidth: 360,
          notifications: false,
        });
        const settings = yield* Settings;
        const loaded = yield* settings.get;
        expect(loaded).toStrictEqual({ ...DEFAULTS, notifications: false });
        expect(loaded).not.toHaveProperty('filesTreeWidth');
        yield* settings.update({ theme: 'dark' });
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({
          version: 1,
          theme: 'dark',
          notifications: false,
        });
      }),
    ),
  );
  it.effect('resolves every Setting to its default when nothing is stored', () =>
    withSettings(() =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        expect(yield* settings.get).toStrictEqual(DEFAULTS);
      }),
    ),
  );

  it.effect('writes only the keys that differ from the defaults', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        const updated = yield* settings.update({ notifications: false, autoArchiveDays: 30 });
        expect(updated).toStrictEqual({ ...DEFAULTS, notifications: false, autoArchiveDays: 30 });
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({
          version: 1,
          notifications: false,
          autoArchiveDays: 30,
        });

        yield* settings.update({ notifications: true, agents: { [claude]: { effort: 'high' } } });
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({
          version: 1,
          autoArchiveDays: 30,
          agents: { claude: { model: 'lastUsed', effort: 'high' } },
        });
        expect((yield* settings.get).agents[claude]).toStrictEqual({
          model: 'lastUsed',
          effort: 'high',
          models: [],
          ran: false,
        });
      }),
    ),
  );

  it.effect(
    'falls back to the default for an invalid key, with a log line, and keeps the rest',
    () =>
      withSettings(({ root, logs }) =>
        Effect.gen(function* () {
          yield* put(root, 'settings.json', { version: 1, theme: 'purple', notifications: false });
          const settings = yield* Settings;
          expect(yield* settings.get).toStrictEqual({ ...DEFAULTS, notifications: false });
          expect(logs).toContainEqual(expect.stringContaining('"theme"'));
        }),
      ),
  );

  it.effect('applies a changed Theme or Language to the window, and nothing else', () =>
    withSettings(({ applied }) =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        yield* settings.update({ theme: 'dark' });
        yield* settings.update({ theme: 'dark', notifications: false });
        yield* settings.update({ language: 'es' });
        expect(yield* Ref.get(applied)).toStrictEqual([{ theme: 'dark' }, { language: 'es' }]);
      }),
    ),
  );

  it.effect('refuses to overwrite a settings file from a newer Spence', () =>
    withSettings(({ root, applied }) =>
      Effect.gen(function* () {
        yield* put(root, 'settings.json', { version: 99, theme: 'dark' });
        const settings = yield* Settings;
        const error = yield* Effect.flip(settings.update({ theme: 'light' }));
        expect(error.reason).toBe('NewerVersion');
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({
          version: 99,
          theme: 'dark',
        });
        expect(yield* Ref.get(applied)).toStrictEqual([]);
      }),
    ),
  );

  it.effect('tells an Agent that ran and offered no Models from one never run', () =>
    withSettings(() =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        expect((yield* settings.get).agents[claude]?.ran).toBe(false);
        yield* Remembered.use((remembered) => remembered.rememberModels(claude, []));
        expect((yield* settings.get).agents[claude]).toMatchObject({ models: [], ran: true });
      }),
    ),
  );

  it.effect('includes the Models an Agent offered last time, remembered in state.json', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        const remembered = yield* Remembered;
        const models = [{ id: 'opus', name: 'Opus' }];
        yield* remembered.rememberModels(claude, models);
        yield* remembered.rememberLast(claude, { model: 'opus', effort: 'high' });

        const settings = yield* Settings;
        expect((yield* settings.get).agents[claude]?.models).toStrictEqual(models);
        expect(yield* remembered.get(claude)).toStrictEqual({
          lastModel: 'opus',
          lastEffort: 'high',
          models,
        });
        expect(yield* readJson(root, 'state.json')).toStrictEqual({
          version: 3,
          agents: { claude: { lastModel: 'opus', lastEffort: 'high', models } },
        });
      }),
    ),
  );

  it.effect('updates defaultAgent and remembers lastAgent in state.json', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        const remembered = yield* Remembered;
        expect((yield* settings.get).defaultAgent).toBe('claude');
        expect(yield* remembered.lastAgent).toBeUndefined();

        const pinned = yield* settings.update({ defaultAgent: codex });
        expect(pinned.defaultAgent).toBe(codex);
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({
          version: 1,
          defaultAgent: codex,
        });

        const lastUsed = yield* settings.update({ defaultAgent: 'lastUsed' });
        expect(lastUsed.defaultAgent).toBe('lastUsed');

        yield* remembered.rememberLastAgent(antigravity);
        expect(yield* remembered.lastAgent).toBe(antigravity);
        expect(yield* readJson(root, 'state.json')).toStrictEqual({
          version: 3,
          agents: {},
          lastAgent: antigravity,
        });
      }),
    ),
  );

  it.effect('stores chatBackgroundMode, chatBackgroundId, and customWallpapers sparsely', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        const custom = { id: 'custom-1', name: 'Sunset', mimeType: 'image/png', data: 'AQID' };
        const updated = yield* settings.update({
          chatBackgroundMode: 'same',
          chatBackgroundId: 'custom-1',
          customWallpapers: [custom],
        });
        expect(updated.chatBackgroundMode).toBe('same');
        expect(updated.chatBackgroundId).toBe('custom-1');
        expect(updated.customWallpapers).toStrictEqual([custom]);
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({
          version: 1,
          chatBackgroundMode: 'same',
          chatBackgroundId: 'custom-1',
          customWallpapers: [custom],
        });
      }),
    ),
  );

  it.effect('defaults browserAllowedOrigins to [] and persists updates sparsely', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        expect((yield* settings.get).browserAllowedOrigins).toStrictEqual([]);

        const updated = yield* settings.update({
          browserAllowedOrigins: ['https://example.com', 'https://docs.angular.dev'],
        });
        expect(updated.browserAllowedOrigins).toStrictEqual([
          'https://example.com',
          'https://docs.angular.dev',
        ]);
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({
          version: 1,
          browserAllowedOrigins: ['https://example.com', 'https://docs.angular.dev'],
        });

        const cleared = yield* settings.update({ browserAllowedOrigins: [] });
        expect(cleared.browserAllowedOrigins).toStrictEqual([]);
        expect(yield* readJson(root, 'settings.json')).toStrictEqual({ version: 1 });
      }),
    ),
  );

  it.effect(
    'persists trimmed per-Agent binaryPath overrides and clears them on null or empty string',
    () =>
      withSettings(({ root }) =>
        Effect.gen(function* () {
          const settings = yield* Settings;
          const customPath =
            process.platform === 'win32' ? 'C:\\Tools\\agy.exe' : '/opt/antigravity/bin/agy';

          const saved = yield* settings.update({
            agents: { [antigravity]: { binaryPath: `  ${customPath}  ` } },
          });
          expect(saved.agents[antigravity]).toStrictEqual({
            model: 'lastUsed',
            effort: 'lastUsed',
            models: [],
            ran: false,
            binaryPath: customPath,
          });
          expect(yield* readJson(root, 'settings.json')).toStrictEqual({
            version: 1,
            agents: {
              antigravity: { model: 'lastUsed', effort: 'lastUsed', binaryPath: customPath },
            },
          });

          // Updating model/effort preserves an existing binaryPath override.
          const updatedModel = yield* settings.update({
            agents: { [antigravity]: { model: 'fast' } },
          });
          expect(updatedModel.agents[antigravity]?.binaryPath).toBe(customPath);

          // Clearing via null removes binaryPath.
          const clearedNull = yield* settings.update({
            agents: { [antigravity]: { binaryPath: null } },
          });
          expect(clearedNull.agents[antigravity]?.binaryPath).toBeUndefined();
          expect('binaryPath' in (clearedNull.agents[antigravity] ?? {})).toBe(false);

          // Re-set then clear via empty/whitespace string, returning settings.json to sparse when model/effort are defaults.
          yield* settings.update({
            agents: { [antigravity]: { model: 'lastUsed', binaryPath: customPath } },
          });
          const clearedEmpty = yield* settings.update({
            agents: { [antigravity]: { binaryPath: '   ' } },
          });
          expect(clearedEmpty.agents[antigravity]?.binaryPath).toBeUndefined();
          expect(yield* readJson(root, 'settings.json')).toStrictEqual({ version: 1 });
        }),
      ),
  );

  it.effect('decodes older settings.json without binaryPath cleanly', () =>
    withSettings(({ root }) =>
      Effect.gen(function* () {
        yield* put(root, 'settings.json', {
          version: 1,
          agents: { antigravity: { model: 'fast', effort: 'low' } },
        });
        const settings = yield* Settings;
        const loaded = yield* settings.get;
        expect(loaded.agents[antigravity]).toStrictEqual({
          model: 'fast',
          effort: 'low',
          models: [],
          ran: false,
        });
      }),
    ),
  );

  it.effect('persists pullRequests.metaReview and preserves it across unrelated PR updates', () =>
    withSettings(() =>
      Effect.gen(function* () {
        const settings = yield* Settings;
        const initial = yield* settings.get;
        expect(initial.pullRequests?.metaReview).toStrictEqual({
          enabled: true,
          autoRunOnOpen: false,
          agentId: 'claude',
          model: 'lastUsed',
        });

        const updated = yield* settings.update({
          pullRequests: {
            draftingEnabled: true,
            draftingAgent: 'claude',
            draftingModel: 'lastUsed',
            autoUpdateBaseBranchAfterMerge: true,
            worktreeBranchPattern: 'pr/{number}',
            metaReview: {
              enabled: true,
              autoRunOnOpen: true,
              agentId: 'codex',
              model: 'gpt-5',
              effort: 'high',
              customInstructions: 'Focus on security',
            },
          },
        });
        expect(updated.pullRequests?.metaReview).toStrictEqual({
          enabled: true,
          autoRunOnOpen: true,
          agentId: 'codex',
          model: 'gpt-5',
          effort: 'high',
          customInstructions: 'Focus on security',
        });

        const afterDraftingChange = yield* settings.update({
          pullRequests: {
            draftingEnabled: false,
            draftingAgent: 'claude',
            draftingModel: 'lastUsed',
            autoUpdateBaseBranchAfterMerge: true,
            worktreeBranchPattern: 'pr/{number}',
          },
        });
        expect(afterDraftingChange.pullRequests?.draftingEnabled).toBe(false);
        expect(afterDraftingChange.pullRequests?.metaReview).toStrictEqual({
          enabled: true,
          autoRunOnOpen: true,
          agentId: 'codex',
          model: 'gpt-5',
          effort: 'high',
          customInstructions: 'Focus on security',
        });
      }),
    ),
  );
});
