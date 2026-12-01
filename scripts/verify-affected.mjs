// Decides, for `npm run verify` in affected mode (the local default), which steps a change can reach.
// Pure: the I/O (git, fs) lives in verify.mjs, so the rules are tested in verify-affected.spec.mjs.
//
// Each planned step is `{ mode, reason, args? }`:
//   mode  'full'      run the step as configured
//         'skip'      nothing the step checks changed
//         'affected'  run it on a subset: `args.related` (test-electron) or `args.include` (test-renderer)
// Steps the plan does not name (format, lint, oxlint, typecheck-*) always run in full: they are fast and cached.
//
// Rule of thumb: when in doubt, run the step in full.

/** Tooling every step depends on: a change here runs everything. */
const GLOBAL = [
  /^package(-lock)?\.json$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /^angular\.json$/,
  /(^|\/)(vitest|vite)\.config\.[^/]+$/,
  /^\.oxlintrc\.json$/,
  /^eslint\.config\.[^/]+$/,
  /^\.prettierrc[^/]*$/,
  /^scripts\/verify[^/]*\.mjs$/,
];

/** Local tool state (worktrees, caches, agent settings) that no step checks. */
const IGNORED = [/^\.(worktrees|claude|nxy|vitest|verify)\//];

/** What the Electron suite (`vitest run electron scripts`) can import. */
const ELECTRON = /^(electron|scripts|src\/shared)\//;

/** Above this many characters of paths the related run risks the Windows command-line limit. */
const MAX_RELATED_CHARS = 6000;

const FEATURE = /^src\/app\/features\/([^/]+)\//;

/** `ng test` never loads these, so changing them alone does not rerun the renderer specs. */
const RENDERER_IGNORED = [/^src\/locale\//, /\.md$/];

/**
 * @param {string[]} changed repo-relative paths with forward slashes
 * @param {{ i18nFiles?: string[], featuresWithSpecs?: Iterable<string> }} [options]
 *   i18nFiles: changed files whose diff (or content, when untracked) mentions `i18n` or `$localize`;
 *   featuresWithSpecs: features under src/app/features that have at least one unit spec
 */
export function planAffected(changed, { i18nFiles = [], featuresWithSpecs = [] } = {}) {
  const files = changed.filter((f) => !IGNORED.some((re) => re.test(f)));
  const global = files.find((f) => GLOBAL.some((re) => re.test(f)));
  if (global) {
    const full = { mode: 'full', reason: `${global} changed` };
    return {
      files,
      global,
      steps: { 'test-electron': full, 'test-renderer': full, i18n: full },
    };
  }
  return {
    files,
    global: undefined,
    steps: {
      'test-electron': planElectron(files),
      'test-renderer': planRenderer(files, new Set(featuresWithSpecs)),
      i18n: planI18n(files, i18nFiles),
    },
  };
}

function planElectron(files) {
  const related = files.filter((f) => ELECTRON.test(f));
  if (related.length === 0) {
    return { mode: 'skip', reason: 'no changes under electron/, scripts/ or src/shared/' };
  }
  if (related.join(' ').length > MAX_RELATED_CHARS) {
    return { mode: 'full', reason: `${related.length} related files, too many to list` };
  }
  return {
    mode: 'affected',
    reason: `specs related to ${related.length} changed file(s)`,
    args: { related },
  };
}

function planRenderer(files, featuresWithSpecs) {
  const src = files.filter(
    (f) => f.startsWith('src/') && !RENDERER_IGNORED.some((re) => re.test(f)),
  );
  if (src.length === 0) return { mode: 'skip', reason: 'no renderer changes under src/' };
  const shared = src.find((f) => !FEATURE.test(f));
  if (shared) return { mode: 'full', reason: `${shared} is shared by every feature` };
  const features = [...new Set(src.map((f) => f.match(FEATURE)[1]))].sort();
  const tested = features.filter((f) => featuresWithSpecs.has(f));
  if (tested.length === 0) {
    return { mode: 'skip', reason: `no unit specs in ${features.join(', ')}` };
  }
  return {
    mode: 'affected',
    reason: `features ${tested.join(', ')}`,
    args: { include: tested.map((f) => `src/app/features/${f}/**/*.spec.ts`) },
  };
}

function planI18n(files, i18nFiles) {
  const locale = files.find((f) => f.startsWith('src/locale/'));
  if (locale) return { mode: 'full', reason: `${locale} changed` };
  const marked = i18nFiles.find((f) => f.startsWith('src/'));
  if (marked) return { mode: 'full', reason: `${marked} touches i18n or $localize` };
  return { mode: 'skip', reason: 'no i18n changes' };
}

/**
 * Turns the `test:electron` script (`vitest run electron scripts <flags>`) into a run of only the specs
 * that import the given files, keeping its flags and excludes. `vitest related` takes no folder filters,
 * so the renderer and e2e specs are excluded explicitly. Returns undefined when the script has another shape.
 *
 * Not `vitest --changed <base>`: it already covers staged, unstaged and untracked files, but any untracked
 * package.json (a nested worktree under .worktrees/) is a force-rerun trigger that runs the whole suite.
 */
export function relatedCommand(script, related) {
  const prefix = /^vitest run electron scripts(?= |$)/;
  if (!prefix.test(script)) return undefined;
  const files = related.map((f) => `"${f}"`).join(' ');
  return `npx ${script.replace(prefix, `vitest related ${files} --run`)} --exclude "src/**" --exclude "e2e/**"`;
}
