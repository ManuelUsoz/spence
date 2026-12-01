// Deterministic verification loop: `npm run verify`.
//
// Runs every gate concurrently and prints one line per step plus the tail of any failure,
// so a human or an agent can loop "change -> verify -> fix" without reading full logs.
//
// Locally the default is affected mode: the slow steps (test-electron, test-renderer, i18n) run only
// on what changed against origin/main (merge-base, plus staged, unstaged and untracked files) and
// are skipped when nothing they check changed; the rules are in scripts/verify-affected.mjs.
// With CI set (GitHub Actions) or --full every step runs in full.
//
//   node scripts/verify.mjs              all steps concurrently, kills the rest on the first failure
//   node scripts/verify.mjs --full       every step in full, whatever changed
//   node scripts/verify.mjs --all        run every step even after a failure
//   node scripts/verify.mjs lint test    only the named steps (still affected mode unless --full)
//   node scripts/verify.mjs --jobs=3     limit concurrency (default: one per 3 cores, at least 2)
//   node scripts/verify.mjs --json       also write .verify/last.json (machine-readable result)
//   node scripts/verify.mjs --list       print the step names
//   VERIFY_BASE=<ref>                    compare against <ref> instead of origin/main
//                                        (VERIFY_BASE=HEAD: only uncommitted work counts)
//
// Steps share no output, so order only matters for fail-fast: the slow ones start first so the
// wall time is the slowest step, not the sum. Exit code: 0 when every selected step passed.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { changedFiles } from './e2e/affected.mjs';
import { planAffected, relatedCommand } from './verify-affected.mjs';

/** Slowest first: with a concurrency cap the long steps must not start last. */
const STEPS = [
  { name: 'test-electron', cmd: 'npm run --silent test:electron' },
  { name: 'test-renderer', cmd: 'npm run --silent test' },
  { name: 'lint', cmd: 'npm run --silent lint:eslint' },
  { name: 'oxlint', cmd: 'npm run --silent lint:oxlint' },
  { name: 'i18n', cmd: 'npm run --silent i18n:check' },
  { name: 'typecheck-spec', cmd: 'npm run --silent typecheck:spec' },
  { name: 'typecheck-electron', cmd: 'npm run --silent typecheck:electron' },
  { name: 'typecheck-app', cmd: 'npm run --silent typecheck:app' },
  { name: 'format', cmd: 'npm run --silent format:check' },
];

const TAIL_LINES = 40;

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--') && !a.includes('=')));
const names = args.filter((a) => !a.startsWith('--'));
const jobsArg = args.find((a) => a.startsWith('--jobs='));

if (flags.has('--list')) {
  console.log(STEPS.map((s) => s.name).join('\n'));
  process.exit(0);
}

const unknown = names.filter((n) => !STEPS.some((s) => s.name === n));
if (unknown.length > 0) {
  console.error(
    `Unknown step(s): ${unknown.join(', ')}. Known: ${STEPS.map((s) => s.name).join(', ')}`,
  );
  process.exit(2);
}

/** Affected mode: what changed against the base and which steps it reaches. Undefined: run in full. */
function planVerify() {
  const base = process.env['VERIFY_BASE'] || 'origin/main';
  const git = (...gitArgs) =>
    execFileSync('git', gitArgs, {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  const lines = (text) => text.split('\n').filter(Boolean);
  let from;
  try {
    from = git('merge-base', base, 'HEAD');
  } catch {
    console.log(`verify: full mode (cannot resolve ${base} to find what changed)`);
    return undefined;
  }
  // Committed since the merge-base plus staged and unstaged edits, and untracked files by content.
  const marker = /i18n|\$localize/;
  const i18nFiles = [
    ...lines(git('diff', '--name-only', '-G', marker.source, from, '--', 'src')),
    ...lines(git('ls-files', '--others', '--exclude-standard', '--', 'src')).filter((f) => {
      try {
        return marker.test(readFileSync(f, 'utf8'));
      } catch {
        return false;
      }
    }),
  ];
  const featuresWithSpecs = readdirSync('src/app/features', { recursive: true })
    .map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.spec.ts') && !f.endsWith('.browser.spec.ts'))
    .map((f) => f.split('/')[0]);
  const plan = planAffected(changedFiles(base, { workingTree: true }), {
    i18nFiles,
    featuresWithSpecs,
  });
  const scope = `${plan.files.length} changed files vs ${base}`;
  console.log(
    plan.global
      ? `verify: affected mode (${scope}; ${plan.global} changed, so every step runs in full)`
      : `verify: affected mode (${scope}; --full runs everything)`,
  );
  return plan;
}

/** The command of a step narrowed to the affected files; undefined runs the step as configured. */
function affectedCommand(name, stepArgs) {
  if (name === 'test-electron') {
    const script = JSON.parse(readFileSync('package.json', 'utf8')).scripts['test:electron'];
    return relatedCommand(script, stepArgs.related);
  }
  if (name === 'test-renderer') {
    const includes = stepArgs.include.map((glob) => `--include="${glob}"`).join(' ');
    return `npm run --silent test -- ${includes}`;
  }
  return undefined;
}

const ci = Boolean(process.env['CI']) && !['0', 'false'].includes(process.env['CI']);
const affected = !ci && !flags.has('--full') ? planVerify() : undefined;
if (!affected && (ci || flags.has('--full'))) {
  console.log(`verify: full mode (${ci ? 'CI' : '--full'})`);
}

const requested = names.length > 0 ? names.map((n) => STEPS.find((s) => s.name === n)) : STEPS;
const skippedSteps = [];
const selected = [];
for (const step of requested) {
  const planned = affected?.steps[step.name];
  if (planned?.mode === 'skip') {
    skippedSteps.push({ name: step.name, reason: planned.reason });
    console.log(`SKIP  ${step.name}  (${planned.reason})`);
  } else if (planned?.mode === 'affected') {
    const cmd = affectedCommand(step.name, planned.args);
    selected.push(cmd ? { ...step, cmd, affected: true } : step);
  } else {
    selected.push(step);
  }
}

const failFast = !flags.has('--all');
// About one step per 3 cores: the git-heavy electron specs time out when every step fights for the CPU.
const jobs = Math.max(
  1,
  jobsArg
    ? Number(jobsArg.slice('--jobs='.length))
    : Math.min(selected.length, Math.max(2, Math.floor(availableParallelism() / 3))),
);

/** Kills a step and its children: `shell: true` makes the pid a wrapper, not the real worker. */
function killTree(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

const results = new Map();
const running = new Set();
let aborted = false;

function runStep(step) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(step.cmd, {
      shell: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, FORCE_COLOR: '0', CI: '1' },
    });
    const entry = { child, cancelled: false };
    running.add(entry);
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('close', (code) => {
      running.delete(entry);
      const ms = Date.now() - started;
      if (entry.cancelled) return resolve();
      const ok = code === 0;
      const result = {
        name: step.name,
        ok,
        ms,
        ...(step.affected ? { affected: true } : {}),
        ...(ok ? {} : { tail: output.trimEnd().split('\n').slice(-TAIL_LINES).join('\n') }),
      };
      results.set(step.name, result);
      const note = step.affected ? ', affected' : '';
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${step.name}  (${(ms / 1000).toFixed(1)}s${note})`);
      if (!ok) {
        console.log(result.tail.replace(/^/gm, '      '));
        if (failFast && !aborted) {
          aborted = true;
          for (const other of running) {
            other.cancelled = true;
            killTree(other.child);
          }
        }
      }
      resolve();
    });
  });
}

const started = Date.now();
const queue = [...selected];
await Promise.all(
  Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (!aborted && queue.length > 0) await runStep(queue.shift());
  }),
);
const wall = Date.now() - started;

// Report in step order, whatever order they finished in.
const ordered = selected.map((s) => results.get(s.name)).filter(Boolean);
const failed = ordered.filter((r) => !r.ok);
const skipped = selected.length - ordered.length;
const sum = ordered.reduce((total, r) => total + r.ms, 0);
const modeNote = affected ? `, affected: ${skippedSteps.length} skipped, --full runs all` : '';
console.log(
  failed.length === 0
    ? `\nverify: OK (${ordered.length} steps, ${(wall / 1000).toFixed(1)}s wall, ${(sum / 1000).toFixed(1)}s serial-equivalent${modeNote})`
    : `\nverify: FAILED at ${failed.map((r) => r.name).join(', ')}${skipped > 0 ? ` (${skipped} not finished; use --all)` : ''}${affected ? ' (affected mode)' : ''}`,
);

if (flags.has('--json')) {
  mkdirSync('.verify', { recursive: true });
  const report = {
    ok: failed.length === 0,
    mode: affected ? 'affected' : 'full',
    wallMs: wall,
    results: ordered,
    skipped: skippedSteps,
  };
  writeFileSync('.verify/last.json', `${JSON.stringify(report, null, 2)}\n`);
}

process.exit(failed.length === 0 ? 0 : 1);
