import { build, context } from 'esbuild';

const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const shared = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'node-pty'],
  sourcemap: true,
  logLevel: 'info',
};

const entryPoints = [
  { entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.js' },
  { entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.js' },
  {
    entryPoints: ['electron/sessions/notification-worker.ts'],
    outfile: 'dist-electron/notification-worker.js',
  },
  {
    entryPoints: ['electron/issue-trackers/issue-worker.ts'],
    outfile: 'dist-electron/issue-worker.js',
  },
  {
    entryPoints: ['electron/git-hosts/pr-worker.ts'],
    outfile: 'dist-electron/pr-worker.js',
  },
];

if (watch) {
  const contexts = await Promise.all(
    entryPoints.map((options) => context({ ...shared, ...options })),
  );
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('[electron] watching main + preload...');
} else {
  await Promise.all(entryPoints.map((options) => build({ ...shared, ...options })));
}
