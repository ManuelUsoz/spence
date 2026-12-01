// Runs `ng test -c browser`; bare arguments select browser specs by name (ng treats them as a project).
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('-'));
const names = args.filter((a) => !a.startsWith('-'));
const include = names.flatMap((n) => ['--include', `src/**/*${n}*.browser.spec.ts`]);
const result = spawnSync(
  'npx',
  ['ng', 'test', '-c', 'browser', '--watch=false', ...include, ...flags],
  {
    stdio: 'inherit',
    shell: true,
  },
);
process.exit(result.status ?? 1);
