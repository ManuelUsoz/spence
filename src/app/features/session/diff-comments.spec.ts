import { describe, expect, it } from 'vitest';
import {
  MAX_COMPOSER_DIFF_COMMENTS,
  StepId,
  TurnId,
  type ComposerDiffComment,
  type Step,
} from '../../../shared/sessions/sessions.rpc';
import {
  addDiffComment,
  buildPromptTextWithDiffComments,
  commentsForFile,
  formatDiffCommentsMessage,
  formatDiffLineBadge,
  formatDiffLineLocation,
  removeDiffComment,
  updateDiffComment,
} from './diff-comments';
import { emptyThread, sessionDiffTurns, sessionTotalFiles, type TurnWork } from './thread';

const makeComment = (overrides: Partial<ComposerDiffComment> = {}): ComposerDiffComment => ({
  id: 'c-1',
  path: 'src/a.ts',
  side: 'new',
  startLine: 10,
  endLine: 10,
  snippet: 'const a = 2;',
  body: 'Handle empty input',
  ...overrides,
});

const makeEditStep = (
  id: string,
  turnId: TurnId,
  path: string,
  before: string | undefined,
  after: string,
): Step => ({
  _tag: 'Step',
  id: StepId.make(id),
  turnId,
  title: `Edit ${path}`,
  kind: 'edit',
  status: 'done',
  files: [path],
  diffs: [{ path, ...(before === undefined ? {} : { before }), after }],
  output: '',
});

const makeWork = (steps: ReadonlyArray<Step>): TurnWork => ({
  startedAt: 1_000,
  endedAt: 2_000,
  lastActivityAt: 2_000,
  steps,
  thought: '',
  thoughtMs: 0,
  thinkingSince: null,
  activity: 'step',
  plan: null,
});

describe('diff-comments', () => {
  it('formats single-line, multi-line, and removed line locations', () => {
    expect(formatDiffLineBadge(12, 12)).toBe('L12');
    expect(formatDiffLineBadge(12, 15)).toBe('L12–L15');
    expect(formatDiffLineLocation('new', 12, 12)).toBe('L12');
    expect(formatDiffLineLocation('old', 12, 15)).toBe('L12–L15, removed');
  });

  it('adds, updates, removes, and caps diff comments', () => {
    const emptyRes = addDiffComment([], makeComment({ body: '   ' }));
    expect(emptyRes.status).toBe('empty');
    expect(emptyRes.comments).toHaveLength(0);

    const added = addDiffComment([], makeComment({ startLine: 15, endLine: 10, body: '  Fix  ' }));
    expect(added.status).toBe('added');
    expect(added.comments[0]?.startLine).toBe(10);
    expect(added.comments[0]?.endLine).toBe(15);
    expect(added.comments[0]?.body).toBe('Fix');

    const updated = updateDiffComment(added.comments, 'c-1', 'Updated note');
    expect(updated[0]?.body).toBe('Updated note');
    expect(updateDiffComment(updated, 'c-1', '   ')[0]?.body).toBe('Updated note');

    const removed = removeDiffComment(updated, 'c-1');
    expect(removed).toHaveLength(0);

    const full = Array.from({ length: MAX_COMPOSER_DIFF_COMMENTS }, (_, i) =>
      makeComment({ id: `c-${i}` }),
    );
    const capped = addDiffComment(full, makeComment({ id: 'c-over' }));
    expect(capped.status).toBe('limit');
    expect(capped.comments).toHaveLength(MAX_COMPOSER_DIFF_COMMENTS);
  });

  it('filters comments per file and Turn scope', () => {
    const t1 = TurnId.make('t1');
    const t2 = TurnId.make('t2');
    const list = [
      makeComment({ id: '1', path: 'src/a.ts', turnId: t1 }),
      makeComment({ id: '2', path: 'src/a.ts', turnId: t2 }),
      makeComment({ id: '3', path: 'src/a.ts' }),
      makeComment({ id: '4', path: 'src/b.ts', turnId: t1 }),
    ];
    expect(commentsForFile(list, 'src/a.ts', t1).map((c) => c.id)).toEqual(['1', '3']);
    expect(commentsForFile(list, 'src/a.ts').map((c) => c.id)).toEqual(['1', '2', '3']);
  });

  it('formats structured review message grouped by file and sorted by line, with safe fences', () => {
    const message = formatDiffCommentsMessage([
      makeComment({
        id: '1',
        path: 'src/a.ts',
        startLine: 20,
        endLine: 20,
        snippet: 'const fence = "```";',
        body: 'Escape this',
      }),
      makeComment({
        id: '2',
        path: 'src/b.ts',
        side: 'old',
        startLine: 5,
        endLine: 7,
        snippet: 'oldLine();',
        body: 'Why removed?',
      }),
      makeComment({
        id: '3',
        path: 'src/a.ts',
        startLine: 4,
        endLine: 6,
        snippet: 'const x = 1;',
        body: 'Rename x',
      }),
    ]);

    expect(message).toBe(
      [
        'Diff review comments:',
        '',
        '### `src/a.ts` (L4–L6)',
        '```',
        'const x = 1;',
        '```',
        'Rename x',
        '',
        '### `src/a.ts` (L20)',
        '~~~~',
        'const fence = "```";',
        '~~~~',
        'Escape this',
        '',
        '### `src/b.ts` (L5–L7, removed)',
        '```',
        'oldLine();',
        '```',
        'Why removed?',
      ].join('\n'),
    );

    expect(buildPromptTextWithDiffComments('Please address:', [makeComment()])).toContain(
      'Please address:\n\nDiff review comments:',
    );
    expect(buildPromptTextWithDiffComments('', [makeComment()])).toMatch(/^Diff review comments:/);
  });

  it('computes per-Turn diff list and cumulative Session-total files, excluding net-zero reverts', () => {
    const t1 = TurnId.make('t1');
    const t2 = TurnId.make('t2');
    const t3 = TurnId.make('t3');
    const work = new Map<TurnId, TurnWork>([
      [
        t1,
        makeWork([
          makeEditStep('s1', t1, 'src/a.ts', 'v1\n', 'v2\n'),
          makeEditStep('s2', t1, 'src/reverted.ts', 'orig\n', 'temp\n'),
        ]),
      ],
      [t2, makeWork([])],
      [
        t3,
        makeWork([
          makeEditStep('s3', t3, 'src/a.ts', 'v2\n', 'v3\n'),
          makeEditStep('s4', t3, 'src/reverted.ts', 'temp\n', 'orig\n'),
        ]),
      ],
    ]);
    const turns = sessionDiffTurns({ ...emptyThread, work, running: t3 });
    expect(
      turns.map((t) => ({ turnId: t.turnId, turnNumber: t.turnNumber, running: t.running })),
    ).toEqual([
      { turnId: t1, turnNumber: 1, running: false },
      { turnId: t3, turnNumber: 3, running: true },
    ]);

    const total = sessionTotalFiles(turns);
    expect(total.map((f) => f.path)).toEqual(['src/a.ts']);
    expect(total[0]?.diff).toEqual({ before: 'v1\n', after: 'v3\n' });
  });
});
