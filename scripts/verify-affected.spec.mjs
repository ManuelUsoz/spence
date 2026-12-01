import { describe, expect, it } from 'vitest';
import { planAffected, relatedCommand } from './verify-affected.mjs';

const modes = (plan) => Object.fromEntries(Object.entries(plan.steps).map(([k, v]) => [k, v.mode]));

describe('verify affected plan', () => {
  it('runs every planned step in full when tooling changes', () => {
    for (const file of [
      'package.json',
      'package-lock.json',
      'tsconfig.app.json',
      'electron/tsconfig.json',
      'angular.json',
      'vitest.config.ts',
      '.oxlintrc.json',
      'eslint.config.js',
      '.prettierrc',
      'scripts/verify.mjs',
      'scripts/verify-affected.mjs',
    ]) {
      const plan = planAffected(['README.md', file]);
      expect(plan.global).toBe(file);
      expect(modes(plan)).toEqual({
        'test-electron': 'full',
        'test-renderer': 'full',
        i18n: 'full',
      });
      expect(plan.steps.i18n.reason).toBe(`${file} changed`);
    }
  });

  it('skips everything for docs only', () => {
    expect(modes(planAffected(['README.md', 'docs/agents/domain.md']))).toEqual({
      'test-electron': 'skip',
      'test-renderer': 'skip',
      i18n: 'skip',
    });
  });

  it('ignores local tool state such as nested worktrees', () => {
    const plan = planAffected([
      '.worktrees/x/package.json',
      '.vitest/a.png',
      '.claude/settings.json',
    ]);
    expect(plan.files).toEqual([]);
    expect(plan.global).toBeUndefined();
    expect(modes(plan)['test-electron']).toBe('skip');
  });

  it('runs only the electron specs related to main, scripts and shared changes', () => {
    const plan = planAffected([
      'electron/i18n/quit-confirm.ts',
      'scripts/e2e/affected.mjs',
      'src/shared/settings/settings.rpc.ts',
      'src/app/features/changes/changes-page.ts',
    ]);
    expect(plan.steps['test-electron']).toEqual({
      mode: 'affected',
      reason: 'specs related to 3 changed file(s)',
      args: {
        related: [
          'electron/i18n/quit-confirm.ts',
          'scripts/e2e/affected.mjs',
          'src/shared/settings/settings.rpc.ts',
        ],
      },
    });
  });

  it('runs the whole electron suite when the related list is too long for a command line', () => {
    const many = Array.from({ length: 200 }, (_, i) => `electron/some/long/folder/file-${i}.ts`);
    expect(planAffected(many).steps['test-electron'].mode).toBe('full');
  });

  it('runs only the specs of touched features', () => {
    const plan = planAffected(
      [
        'src/app/features/changes/changes-page.ts',
        'src/app/features/shell/settings/settings-devices.html',
        'src/app/features/app-info/app-info.ts',
      ],
      { featuresWithSpecs: ['changes', 'shell', 'session'] },
    );
    expect(plan.steps['test-renderer']).toEqual({
      mode: 'affected',
      reason: 'features changes, shell',
      args: {
        include: ['src/app/features/changes/**/*.spec.ts', 'src/app/features/shell/**/*.spec.ts'],
      },
    });
    expect(modes(plan)['test-electron']).toBe('skip');
  });

  it('skips the renderer specs when touched features have none', () => {
    const plan = planAffected(['src/app/features/app-info/app-info.ts'], {
      featuresWithSpecs: ['changes'],
    });
    expect(plan.steps['test-renderer']).toEqual({
      mode: 'skip',
      reason: 'no unit specs in app-info',
    });
  });

  it('runs every renderer spec when code shared by features changes', () => {
    for (const file of [
      'src/app/core/desktop-api.ts',
      'src/app/ui/button/index.ts',
      'src/shared/rpc/desktop-rpcs.ts',
      'src/app/app.config.ts',
      'src/main.ts',
      'src/styles.css',
      'src/types/env.d.ts',
    ]) {
      const plan = planAffected(['src/app/features/changes/a.ts', file], {
        featuresWithSpecs: ['changes'],
      });
      expect(plan.steps['test-renderer']).toEqual({
        mode: 'full',
        reason: `${file} is shared by every feature`,
      });
    }
  });

  it('runs i18n only for locale files or diffs that touch i18n markers', () => {
    expect(planAffected(['src/app/features/changes/a.ts']).steps.i18n.mode).toBe('skip');
    expect(planAffected(['src/locale/messages.es.xlf']).steps.i18n).toEqual({
      mode: 'full',
      reason: 'src/locale/messages.es.xlf changed',
    });
    expect(planAffected(['src/locale/messages.es.xlf']).steps['test-renderer'].mode).toBe('skip');
    const plan = planAffected(['src/app/features/changes/a.html'], {
      i18nFiles: ['src/app/features/changes/a.html'],
    });
    expect(plan.steps.i18n).toEqual({
      mode: 'full',
      reason: 'src/app/features/changes/a.html touches i18n or $localize',
    });
    expect(planAffected(['electron/x.ts'], { i18nFiles: ['electron/x.ts'] }).steps.i18n.mode).toBe(
      'skip',
    );
  });
});

describe('related electron command', () => {
  it('keeps the flags and excludes of test:electron', () => {
    expect(
      relatedCommand('vitest run electron scripts --testTimeout=30000 --exclude "x/**"', [
        'electron/a.ts',
        'scripts/b.mjs',
      ]),
    ).toBe(
      'npx vitest related "electron/a.ts" "scripts/b.mjs" --run --testTimeout=30000 --exclude "x/**" --exclude "src/**" --exclude "e2e/**"',
    );
  });

  it('refuses a script of another shape', () => {
    expect(relatedCommand('vitest run electron --foo', ['electron/a.ts'])).toBeUndefined();
  });
});
