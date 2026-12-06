import { Effect, FileSystem, Option, Path, Schema } from 'effect';
import type { AgentId, Effort } from '../../src/shared/agents/agents.rpc';
import type { Timestamp } from '../../src/shared/projects/projects.rpc';
import { triageDiffFiles } from '../../src/shared/pull-requests/diff-triage';
import {
  MetaReviewFilePriority,
  MetaReviewFindingAnchor,
  MetaReviewFindingCategory,
  MetaReviewFindingSeverity,
  MetaReviewFindingStatus,
  MetaReviewRiskLevel,
  type MetaReviewFile,
  type MetaReviewFinding,
  type MetaReviewRecord,
} from '../../src/shared/pull-requests/meta-review';
import type {
  PullRequestComment,
  PullRequestDetail,
  PullRequestDiff,
  PullRequestDiffFile,
  ReviewThread,
} from '../../src/shared/pull-requests/pull-requests.rpc';

/** Maximum UTF-8 byte budget for `Needs review` diff patches in a single-pass Meta-review prompt. */
export const MAX_META_REVIEW_DIFF_BYTES = 100 * 1024;

/** Maximum UTF-8 byte excerpt per repository standards file (`CODING_STANDARDS.md`, `AGENTS.md`). */
export const MAX_REPO_RULE_BYTES = 8 * 1024;

/** Maximum UTF-8 byte budget for incremental commit delta (`prevHeadSha..newHeadSha`). */
export const MAX_COMMIT_DELTA_BYTES = 32 * 1024;

const REPO_RULE_FILES = ['CODING_STANDARDS.md', 'AGENTS.md'] as const;

export interface RepoRuleExcerpt {
  readonly fileName: string;
  readonly excerpt: string;
}

export interface MetaReviewPromptInput {
  readonly detail: Pick<
    PullRequestDetail,
    'title' | 'body' | 'baseRef' | 'headRef' | 'headSha'
  > & {
    readonly reviewThreads?: ReadonlyArray<ReviewThread>;
    readonly comments?: ReadonlyArray<PullRequestComment>;
  };
  readonly diff: PullRequestDiff;
  readonly repoRules?: ReadonlyArray<RepoRuleExcerpt>;
  readonly customInstructions?: string;
  readonly previousReview?: MetaReviewRecord;
  readonly commitDelta?: string;
}

export interface BuiltMetaReviewPrompt {
  readonly promptText: string;
  readonly includedPaths: ReadonlyArray<string>;
  readonly overflowPaths: ReadonlyArray<string>;
  readonly skippedSafePaths: ReadonlyArray<string>;
}

export interface MetaReviewDecodeMetadata {
  readonly headSha: string;
  readonly previousHeadSha?: string;
  readonly generatedAt: Timestamp;
  readonly agentId: AgentId;
  readonly model: string;
  readonly effort?: Effort;
  readonly overflowPaths: ReadonlyArray<string>;
}

const truncateUtf8 = (text: string, maxBytes: number): { text: string; truncated: boolean } => {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) return { text, truncated: false };
  return { text: buf.subarray(0, maxBytes).toString('utf8'), truncated: true };
};

/** Reads bounded excerpts of `CODING_STANDARDS.md` and/or `AGENTS.md` from a Project root if present. */
export const readRepoRulesExcerpts = Effect.fnUntraced(function* (
  projectPath: string,
): Effect.fn.Return<ReadonlyArray<RepoRuleExcerpt>, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const excerpts: RepoRuleExcerpt[] = [];
  for (const fileName of REPO_RULE_FILES) {
    const content = yield* fs
      .readFileString(path.join(projectPath, fileName))
      .pipe(Effect.catch(() => Effect.succeed(null)));
    if (content === null) continue;
    const trimmed = content.trim();
    if (trimmed.length === 0) continue;
    const { text, truncated } = truncateUtf8(trimmed, MAX_REPO_RULE_BYTES);
    excerpts.push({
      fileName,
      excerpt: truncated ? `${text}\n…(truncated)` : text,
    });
  }
  return excerpts;
});

const serializeDiffFilePatch = (file: PullRequestDiffFile): string => {
  const header = file.previousPath
    ? `### ${file.previousPath} -> ${file.path} (${file.status}, +${file.additions} -${file.deletions})`
    : `### ${file.path} (${file.status}, +${file.additions} -${file.deletions})`;
  const lines: string[] = [header];
  for (const hunk of file.hunks) {
    lines.push(hunk.header);
    for (const line of hunk.lines) {
      const prefix = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ';
      lines.push(`${prefix}${line.content}`);
    }
  }
  return lines.join('\n');
};

/**
 * Deterministically builds the Meta-review prompt:
 * - Always includes the full file manifest with `+a -d` stats.
 * - Strips `Safe to skim` file patches.
 * - Includes `Needs review` diffs up to `MAX_META_REVIEW_DIFF_BYTES` (~100 KB) and records overflow paths.
 * - Includes bounded excerpts of repository standards and optional `customInstructions`.
 */
export function buildMetaReviewPrompt(input: MetaReviewPromptInput): BuiltMetaReviewPrompt {
  const { needsReview, safeToSkim } = triageDiffFiles(input.diff.files);

  const manifestLines = input.diff.files.map((file) => {
    const name = file.previousPath ? `${file.previousPath} -> ${file.path}` : file.path;
    return `- ${name} (${file.status}, +${file.additions} -${file.deletions})`;
  });

  const includedPatches: string[] = [];
  const includedPaths: string[] = [];
  const overflowPaths: string[] = [];
  let usedBytes = 0;

  for (const entry of needsReview) {
    const patch = serializeDiffFilePatch(entry.file);
    const patchBytes = Buffer.byteLength(patch, 'utf8');
    if (usedBytes + patchBytes <= MAX_META_REVIEW_DIFF_BYTES) {
      usedBytes += patchBytes;
      includedPatches.push(patch);
      includedPaths.push(entry.file.path);
    } else {
      overflowPaths.push(entry.file.path);
    }
  }

  const skippedSafePaths = safeToSkim.map((entry) => entry.file.path);

  const sections: string[] = [
    'You are performing a local, private code Meta-review for a Pull Request.',
    'Do NOT run tools, commands, or read files. Rely strictly on the provided Pull Request metadata and diff.',
    '',
    '## Pull Request',
    `Title: ${input.detail.title}`,
    `Branches: ${input.detail.headRef} -> ${input.detail.baseRef}`,
    `Head SHA: ${input.detail.headSha}`,
  ];

  const trimmedBody = input.detail.body.trim();
  if (trimmedBody.length > 0) {
    const { text } = truncateUtf8(trimmedBody, 4096);
    sections.push('', '### Description', text);
  }

  if (input.repoRules !== undefined && input.repoRules.length > 0) {
    sections.push('', '## Repository Standards');
    for (const rule of input.repoRules) {
      sections.push(`### ${rule.fileName}`, rule.excerpt);
    }
  }

  const trimmedCustom = input.customInstructions?.trim();
  if (trimmedCustom !== undefined && trimmedCustom.length > 0) {
    sections.push('', '## Custom Review Instructions', trimmedCustom);
  }

  if (input.previousReview !== undefined) {
    const prev = input.previousReview;
    const sinceMs = prev.generatedAt;
    sections.push(
      '',
      '## Previous Meta-review (Incremental Re-review)',
      `Previous Head SHA: ${prev.headSha}`,
      `Previous Risk Level: ${prev.summary.riskLevel}`,
      `Previous Summary: ${prev.summary.overview}`,
    );

    const priorFindingLines: string[] = [];
    for (const file of prev.files) {
      for (const finding of file.findings) {
        const loc =
          finding.anchor !== undefined
            ? `${file.path}:L${finding.anchor.startLine}-${finding.anchor.endLine}`
            : file.path;
        priorFindingLines.push(
          `- [${finding.id}] (${finding.severity}, ${finding.category}, status=${finding.status}) ${loc} — ${finding.title}: ${finding.explanation}`,
        );
      }
    }
    sections.push(
      '',
      '### Prior Findings',
      ...(priorFindingLines.length > 0 ? priorFindingLines : ['(none)']),
    );

    const activityLines: string[] = [];
    for (const thread of input.detail.reviewThreads ?? []) {
      const recentComments = thread.comments.filter(
        (c) => c.createdAt > sinceMs || c.updatedAt > sinceMs,
      );
      if (recentComments.length === 0 && !thread.isResolved) continue;
      const loc = thread.line !== null ? `${thread.path}:L${thread.line}` : thread.path;
      const stateTag = thread.isResolved ? 'resolved' : 'open';
      const commentsToShow =
        recentComments.length > 0 ? recentComments : thread.comments.slice(-1);
      const summary = commentsToShow
        .map((c) => `${c.author.login}: ${c.body.trim().replace(/\s+/g, ' ')}`)
        .join(' | ');
      activityLines.push(`- Thread (${stateTag}) ${loc}: ${summary}`);
    }
    for (const comment of input.detail.comments ?? []) {
      if (comment.createdAt <= sinceMs && comment.updatedAt <= sinceMs) continue;
      const body = comment.body.trim().replace(/\s+/g, ' ');
      activityLines.push(`- PR comment by ${comment.author.login}: ${body}`);
    }
    if (activityLines.length > 0) {
      sections.push('', '## Human Review Activity Since Last Review', ...activityLines);
    }

    const trimmedDelta = input.commitDelta?.trim();
    if (trimmedDelta !== undefined && trimmedDelta.length > 0) {
      const { text, truncated } = truncateUtf8(trimmedDelta, MAX_COMMIT_DELTA_BYTES);
      sections.push(
        '',
        `## Commit Delta (${prev.headSha.slice(0, 7)}..${input.detail.headSha.slice(0, 7)})`,
        truncated ? `${text}\n…(truncated)` : text,
      );
    }
  }

  sections.push(
    '',
    '## Changed Files Manifest',
    ...(manifestLines.length > 0 ? manifestLines : ['(no files)']),
  );

  if (skippedSafePaths.length > 0) {
    sections.push(
      '',
      'Note: Patches for safe-to-skim files (lockfiles, snapshots, generated, binary, pure renames) were omitted.',
    );
  }

  if (overflowPaths.length > 0) {
    sections.push(
      '',
      'Note: The following files exceeded the diff byte budget and were omitted from this pass:',
      ...overflowPaths.map((p) => `- ${p}`),
    );
  }

  sections.push(
    '',
    '## Diff Patches (Needs Review)',
    ...(includedPatches.length > 0 ? includedPatches : ['(no patches included)']),
  );

  const isIncremental = input.previousReview !== undefined;
  sections.push(
    '',
    '## Output Format',
    ...(isIncremental
      ? [
          'This is an incremental re-review. Populate `summary.sinceLastReview` with what was fixed, what regressed, and what is new since the previous review.',
          'Classify every prior finding as `"resolved"` (fixed or addressed), `"still-open"` (still present), or `"new"` (newly introduced), preserving prior finding `id`s when updating them.',
        ]
      : []),
    'Respond ONLY with a single valid JSON object matching this exact structure (no prose outside the JSON):',
    '```json',
    '{',
    '  "summary": {',
    '    "overview": "Concise executive summary of what this PR does",',
    '    "riskLevel": "low | medium | high",',
    '    "verificationChecklist": ["Top 3-5 things to verify manually"]' +
      (isIncremental ? ',' : ''),
    ...(isIncremental
      ? ['    "sinceLastReview": "What was fixed, what regressed, and what is new since last review"']
      : []),
    '  },',
    '  "files": [',
    '    {',
    '      "path": "path/to/file.ts",',
    '      "priority": "needs-review | safe-to-skim",',
    '      "brief": "1-2 sentences on why this file matters",',
    '      "findings": [',
    '        {',
    '          "id": "finding-1",',
    '          "severity": "critical | warning | suggestion | note",',
    '          "category": "correctness | performance | security | maintainability | testing",',
    `          "status": "${isIncremental ? 'new | still-open | resolved' : 'new'}",`,
    '          "title": "Short finding title",',
    '          "explanation": "What could go wrong or why it matters",',
    '          "suggestedAction": "Optional concrete fix",',
    '          "anchor": { "side": "RIGHT", "startLine": 10, "endLine": 14 }',
    '        }',
    '      ]',
    '    }',
    '  ]',
    '}',
    '```',
  );

  return {
    promptText: sections.join('\n'),
    includedPaths,
    overflowPaths,
    skippedSafePaths,
  };
}

const AgentFindingSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  severity: MetaReviewFindingSeverity,
  category: MetaReviewFindingCategory,
  status: Schema.optionalKey(MetaReviewFindingStatus),
  title: Schema.String,
  explanation: Schema.String,
  suggestedAction: Schema.optionalKey(Schema.String),
  anchor: Schema.optionalKey(MetaReviewFindingAnchor),
});

const AgentFileSchema = Schema.Struct({
  path: Schema.String,
  priority: Schema.optionalKey(MetaReviewFilePriority),
  brief: Schema.String,
  skippedReason: Schema.optionalKey(Schema.Literals(['too-large'])),
  findings: Schema.optionalKey(Schema.Array(AgentFindingSchema)),
});

const AgentOutputSchema = Schema.Struct({
  summary: Schema.Struct({
    overview: Schema.String,
    riskLevel: MetaReviewRiskLevel,
    verificationChecklist: Schema.optionalKey(Schema.Array(Schema.String)),
    sinceLastReview: Schema.optionalKey(Schema.String),
  }),
  files: Schema.optionalKey(Schema.Array(AgentFileSchema)),
});

const extractJsonCandidate = (rawText: string): string | null => {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) return null;

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1] !== undefined) {
    return fenced[1].trim();
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return null;
};

const makeOverflowFile = (path: string): MetaReviewFile => ({
  path,
  priority: 'needs-review',
  brief: 'Skipped from initial pass due to diff size.',
  skippedReason: 'too-large',
  findings: [],
});

/**
 * Decodes an Agent's Meta-review reply into a `MetaReviewRecord` via Effect `Schema`,
 * falling back gracefully to plain-text `summary.overview` if the reply is not valid JSON.
 */
export function decodeMetaReviewReply(
  rawText: string,
  metadata: MetaReviewDecodeMetadata,
): MetaReviewRecord {
  const baseMeta = {
    headSha: metadata.headSha,
    ...(metadata.previousHeadSha !== undefined
      ? { previousHeadSha: metadata.previousHeadSha }
      : {}),
    generatedAt: metadata.generatedAt,
    agentId: metadata.agentId,
    model: metadata.model,
    ...(metadata.effort !== undefined ? { effort: metadata.effort } : {}),
  };

  const overflowSet = new Set(metadata.overflowPaths);
  const candidate = extractJsonCandidate(rawText);

  if (candidate !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      parsed = undefined;
    }

    if (parsed !== undefined) {
      const decoded = Schema.decodeUnknownOption(AgentOutputSchema)(parsed);
      if (Option.isSome(decoded)) {
        const value = decoded.value;
        let findingCounter = 0;
        const filesByPath = new Map<string, MetaReviewFile>();

        for (const f of value.files ?? []) {
          const findings: MetaReviewFinding[] = (f.findings ?? []).map((item) => {
            findingCounter += 1;
            return {
              id: item.id ?? `finding-${findingCounter}`,
              severity: item.severity,
              category: item.category,
              status: item.status ?? 'new',
              title: item.title,
              explanation: item.explanation,
              ...(item.suggestedAction !== undefined
                ? { suggestedAction: item.suggestedAction }
                : {}),
              ...(item.anchor !== undefined ? { anchor: item.anchor } : {}),
            };
          });
          const isOverflow = overflowSet.has(f.path) || f.skippedReason === 'too-large';
          filesByPath.set(f.path, {
            path: f.path,
            priority: f.priority ?? 'needs-review',
            brief: f.brief,
            ...(isOverflow ? { skippedReason: 'too-large' as const } : {}),
            findings,
          });
        }

        for (const overflowPath of metadata.overflowPaths) {
          if (!filesByPath.has(overflowPath)) {
            filesByPath.set(overflowPath, makeOverflowFile(overflowPath));
          }
        }

        return {
          ...baseMeta,
          summary: {
            overview: value.summary.overview,
            riskLevel: value.summary.riskLevel,
            verificationChecklist: value.summary.verificationChecklist ?? [],
            ...(value.summary.sinceLastReview !== undefined
              ? { sinceLastReview: value.summary.sinceLastReview }
              : {}),
          },
          files: [...filesByPath.values()],
        };
      }
    }
  }

  return {
    ...baseMeta,
    summary: {
      overview: rawText.trim(),
      riskLevel: 'medium',
      verificationChecklist: [],
    },
    files: metadata.overflowPaths.map(makeOverflowFile),
  };
}

export interface SingleFileMetaReviewPromptInput {
  readonly detail: Pick<PullRequestDetail, 'title' | 'body' | 'baseRef' | 'headRef' | 'headSha'>;
  readonly file: PullRequestDiffFile;
  readonly summaryOverview?: string;
  readonly repoRules?: ReadonlyArray<RepoRuleExcerpt>;
  readonly customInstructions?: string;
}

/**
 * Builds a focused tool-free prompt to Meta-review a single file (e.g. an overflow file
 * that was skipped during the initial pass).
 */
export function buildSingleFileMetaReviewPrompt(input: SingleFileMetaReviewPromptInput): string {
  const patch = serializeDiffFilePatch(input.file);
  const { text: boundedPatch, truncated } = truncateUtf8(patch, MAX_META_REVIEW_DIFF_BYTES);

  const sections: string[] = [
    'You are performing a focused, local, private code Meta-review for a single file in a Pull Request.',
    'Do NOT run tools, commands, or read files. Rely strictly on the provided Pull Request metadata and file diff.',
    '',
    '## Pull Request',
    `Title: ${input.detail.title}`,
    `Branches: ${input.detail.headRef} -> ${input.detail.baseRef}`,
    `Head SHA: ${input.detail.headSha}`,
    `Target File: ${input.file.path}`,
  ];

  const trimmedOverview = input.summaryOverview?.trim();
  if (trimmedOverview !== undefined && trimmedOverview.length > 0) {
    const { text } = truncateUtf8(trimmedOverview, 2048);
    sections.push('', '### Pull Request Summary', text);
  }

  if (input.repoRules !== undefined && input.repoRules.length > 0) {
    sections.push('', '## Repository Standards');
    for (const rule of input.repoRules) {
      sections.push(`### ${rule.fileName}`, rule.excerpt);
    }
  }

  const trimmedCustom = input.customInstructions?.trim();
  if (trimmedCustom !== undefined && trimmedCustom.length > 0) {
    sections.push('', '## Custom Review Instructions', trimmedCustom);
  }

  sections.push(
    '',
    '## File Diff',
    truncated ? `${boundedPatch}\n…(truncated)` : boundedPatch,
    '',
    '## Output Format',
    'Respond ONLY with a single valid JSON object matching this exact structure (no prose outside the JSON):',
    '```json',
    '{',
    `  "path": ${JSON.stringify(input.file.path)},`,
    '  "priority": "needs-review | safe-to-skim",',
    '  "brief": "1-2 sentences on why this file matters",',
    '  "findings": [',
    '    {',
    '      "id": "finding-1",',
    '      "severity": "critical | warning | suggestion | note",',
    '      "category": "correctness | performance | security | maintainability | testing",',
    '      "status": "new",',
    '      "title": "Short finding title",',
    '      "explanation": "What could go wrong or why it matters",',
    '      "suggestedAction": "Optional concrete fix",',
    '      "anchor": { "side": "RIGHT", "startLine": 10, "endLine": 14 }',
    '    }',
    '  ]',
    '}',
    '```',
  );

  return sections.join('\n');
}

const normalizeAgentFile = (
  f: typeof AgentFileSchema.Type,
  targetPath: string,
): MetaReviewFile => {
  let findingCounter = 0;
  const findings: MetaReviewFinding[] = (f.findings ?? []).map((item) => {
    findingCounter += 1;
    return {
      id: item.id ?? `${targetPath}-finding-${findingCounter}`,
      severity: item.severity,
      category: item.category,
      status: item.status ?? 'new',
      title: item.title,
      explanation: item.explanation,
      ...(item.suggestedAction !== undefined ? { suggestedAction: item.suggestedAction } : {}),
      ...(item.anchor !== undefined ? { anchor: item.anchor } : {}),
    };
  });
  return {
    path: targetPath,
    priority: f.priority ?? 'needs-review',
    brief: f.brief,
    findings,
  };
};

/**
 * Decodes an Agent's single-file Meta-review reply into a `MetaReviewFile`,
 * clearing any `skippedReason` and falling back gracefully to plain-text `brief` on malformed JSON.
 */
export function decodeSingleFileMetaReviewReply(rawText: string, path: string): MetaReviewFile {
  const candidate = extractJsonCandidate(rawText);
  if (candidate !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      parsed = undefined;
    }

    if (parsed !== undefined) {
      const direct = Schema.decodeUnknownOption(AgentFileSchema)(parsed);
      if (Option.isSome(direct)) {
        return normalizeAgentFile(direct.value, path);
      }

      const wrapped = Schema.decodeUnknownOption(
        Schema.Struct({ files: Schema.Array(AgentFileSchema) }),
      )(parsed);
      if (Option.isSome(wrapped)) {
        const match = wrapped.value.files.find((f) => f.path === path) ?? wrapped.value.files[0];
        if (match !== undefined) {
          return normalizeAgentFile(match, path);
        }
      }
    }
  }

  return {
    path,
    priority: 'needs-review',
    brief: rawText.trim(),
    findings: [],
  };
}

/** Merges a single-file Meta-review result into an existing `MetaReviewRecord`, clearing its `skippedReason`. */
export function mergeMetaReviewFile(
  record: MetaReviewRecord,
  file: MetaReviewFile,
): MetaReviewRecord {
  const { skippedReason: _ignored, ...cleanFile } = file;
  let replaced = false;
  const nextFiles = record.files.map((existing) => {
    if (existing.path === cleanFile.path) {
      replaced = true;
      return cleanFile;
    }
    return existing;
  });
  if (!replaced) {
    nextFiles.push(cleanFile);
  }
  return {
    ...record,
    files: nextFiles,
  };
}
