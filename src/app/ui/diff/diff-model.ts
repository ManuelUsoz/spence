export interface DiffLine {
  readonly kind: 'context' | 'add' | 'delete';
  readonly oldLine?: number;
  readonly newLine?: number;
  readonly text: string;
}
export interface DiffHunk {
  readonly header: string;
  readonly lines: ReadonlyArray<DiffLine>;
}
export interface DiffLineAnchor {
  readonly side: 'old' | 'new';
  readonly line: number;
  readonly kind: DiffLine['kind'];
  readonly text: string;
}
export interface DiffLineComment {
  readonly id: string;
  readonly side: 'old' | 'new';
  readonly line: number;
  readonly body: string;
}
