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

export type DiffLineSide = 'old' | 'new';

export interface DiffCommentAnchor {
  readonly side: DiffLineSide;
  readonly startLine: number;
  readonly endLine: number;
  readonly snippet: string;
}

export interface DiffPatchComment {
  readonly id: string;
  readonly side: DiffLineSide;
  readonly startLine: number;
  readonly endLine: number;
  readonly body: string;
}

export interface DiffPatchCommentSubmit {
  readonly anchor: DiffCommentAnchor;
  readonly body: string;
}

export interface DiffPatchCommentEdit {
  readonly id: string;
  readonly body: string;
}
