export type DiffTriageGroup = 'needs-review' | 'safe-to-skim';

export type DiffTriageBadge =
  | 'lockfile'
  | 'snapshot'
  | 'rename-only'
  | 'generated'
  | 'binary'
  | 'test';

export interface DiffTriageInput {
  readonly path: string;
  readonly status: 'added' | 'modified' | 'removed' | 'renamed';
  readonly additions: number;
  readonly deletions: number;
  readonly noPreviewReason?: string | undefined;
}

export interface DiffTriageResult {
  readonly group: DiffTriageGroup;
  readonly badge?: DiffTriageBadge;
}

export interface TriagedDiffFile<T extends DiffTriageInput = DiffTriageInput>
  extends DiffTriageResult {
  readonly file: T;
}

export interface TriagedDiffGroups<T extends DiffTriageInput = DiffTriageInput> {
  readonly needsReview: ReadonlyArray<TriagedDiffFile<T>>;
  readonly safeToSkim: ReadonlyArray<TriagedDiffFile<T>>;
}

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'Cargo.lock',
  'go.sum',
  'poetry.lock',
  'Gemfile.lock',
  'composer.lock',
]);

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/');
}

function basenameOf(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf('/');
  return idx === -1 ? normalizedPath : normalizedPath.slice(idx + 1);
}

function hasPathSegment(normalizedPath: string, segment: string): boolean {
  return normalizedPath.split('/').includes(segment);
}

export function classifyDiffFile(file: DiffTriageInput): DiffTriageResult {
  const normalized = normalizePath(file.path);
  const base = basenameOf(normalized);

  if (LOCKFILE_BASENAMES.has(base)) {
    return { group: 'safe-to-skim', badge: 'lockfile' };
  }

  if (
    base.endsWith('.snap') ||
    base.includes('.snapshot.') ||
    hasPathSegment(normalized, '__snapshots__')
  ) {
    return { group: 'safe-to-skim', badge: 'snapshot' };
  }

  if (file.status === 'renamed' && file.additions === 0 && file.deletions === 0) {
    return { group: 'safe-to-skim', badge: 'rename-only' };
  }

  if (file.noPreviewReason === 'binary') {
    return { group: 'safe-to-skim', badge: 'binary' };
  }

  if (
    base.includes('.min.') ||
    base.includes('.generated.') ||
    hasPathSegment(normalized, 'dist') ||
    (file.noPreviewReason !== undefined && file.noPreviewReason.length > 0)
  ) {
    return { group: 'safe-to-skim', badge: 'generated' };
  }

  if (
    base.includes('.spec.') ||
    base.includes('.test.') ||
    hasPathSegment(normalized, '__tests__')
  ) {
    return { group: 'needs-review', badge: 'test' };
  }

  return { group: 'needs-review' };
}

export function triageDiffFiles<T extends DiffTriageInput>(
  files: ReadonlyArray<T>,
): TriagedDiffGroups<T> {
  const needsReview: Array<TriagedDiffFile<T>> = [];
  const safeToSkim: Array<TriagedDiffFile<T>> = [];

  for (const file of files) {
    const classification = classifyDiffFile(file);
    const entry: TriagedDiffFile<T> = { ...classification, file };
    if (classification.group === 'safe-to-skim') {
      safeToSkim.push(entry);
    } else {
      needsReview.push(entry);
    }
  }

  return { needsReview, safeToSkim };
}
