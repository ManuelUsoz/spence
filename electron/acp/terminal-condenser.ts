const ANSI_ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

const REPEAT_COLLAPSE_THRESHOLD = 3;
const PROGRESS_COLLAPSE_THRESHOLD = 4;
const CHARS_PER_TOKEN = 4;

/** Normalizes volatile progress counters (percentages, byte counts, timers) to detect progress-line runs. */
const progressSignature = (line: string): string | null => {
  if (
    !/(?:\b\d{1,3}(?:\.\d+)?%|\b\d+(?:\.\d+)?\s*(?:[KMGT]?B(?:\/s)?|ms|s)\b|\[\s*[#=>.\- ]+\s*\])/i.test(
      line,
    )
  ) {
    return null;
  }
  return line
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/\[[#=>.\- ]+\]/g, '[#]')
    .trim();
};

export interface CondenseTerminalOptions {
  /** Optional character cap: when exceeded, keeps head (~35%) and tail (~65%) with an omission marker. */
  readonly maxChars?: number;
}

const truncateMiddle = (text: string, maxChars: number): string => {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const lines = text.split('\n');
  if (lines.length <= 4) return text.slice(-maxChars);

  const headBudget = Math.floor(maxChars * 0.35);
  const tailBudget = Math.max(0, maxChars - headBudget - 64);

  const head: Array<string> = [];
  let headChars = 0;
  let headIndex = 0;
  while (headIndex < lines.length) {
    const line = lines[headIndex] ?? '';
    if (headChars + line.length + 1 > headBudget && head.length > 0) break;
    head.push(line);
    headChars += line.length + 1;
    headIndex += 1;
  }

  const tail: Array<string> = [];
  let tailChars = 0;
  let tailIndex = lines.length - 1;
  while (tailIndex >= headIndex) {
    const line = lines[tailIndex] ?? '';
    if (tailChars + line.length + 1 > tailBudget && tail.length > 0) break;
    tail.push(line);
    tailChars += line.length + 1;
    tailIndex -= 1;
  }
  tail.reverse();

  const omittedLines = tailIndex - headIndex + 1;
  if (omittedLines <= 0) return text;
  let omittedChars = 0;
  for (let k = headIndex; k <= tailIndex; k += 1) {
    omittedChars += (lines[k]?.length ?? 0) + 1;
  }
  const approxTokens = Math.max(1, Math.ceil(omittedChars / CHARS_PER_TOKEN));
  return `${head.join('\n')}\n... (${omittedLines} lines, ~${approxTokens} tokens omitted)\n${tail.join('\n')}`;
};

/**
 * Strips ANSI escape codes, resolves carriage-return progress overwrites, collapses excess blank
 * lines, folds consecutive identical lines and progress runs, and optionally middle-truncates to
 * reduce token consumption for ACP terminal output.
 */
export const condenseTerminalOutput = (raw: string, options?: CondenseTerminalOptions): string => {
  if (raw.length === 0) return raw;

  const stripped = raw.replace(ANSI_ESCAPE, '').replace(/\r\n/g, '\n');
  const lines = stripped.split('\n').map((line) => {
    const crIndex = line.lastIndexOf('\r');
    const resolved = crIndex === -1 ? line : line.slice(crIndex + 1);
    return resolved.replace(/[ \t]+$/g, '');
  });

  const result: Array<string> = [];
  let i = 0;
  let consecutiveBlanks = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line === '') {
      consecutiveBlanks += 1;
      if (consecutiveBlanks <= 1) result.push('');
      i += 1;
      continue;
    }
    consecutiveBlanks = 0;

    let runEnd = i + 1;
    while (runEnd < lines.length && lines[runEnd] === line) {
      runEnd += 1;
    }
    const count = runEnd - i;
    if (count >= REPEAT_COLLAPSE_THRESHOLD) {
      result.push(line, `... (repeated ${count - 1} more times)`);
      i = runEnd;
      continue;
    }

    const sig = progressSignature(line);
    if (sig !== null) {
      let progEnd = i + 1;
      while (progEnd < lines.length) {
        const nextLine = lines[progEnd] ?? '';
        if (nextLine === '' || progressSignature(nextLine) !== sig) break;
        progEnd += 1;
      }
      const progCount = progEnd - i;
      if (progCount >= PROGRESS_COLLAPSE_THRESHOLD) {
        const lastLine = lines[progEnd - 1] ?? line;
        result.push(`... (${progCount - 1} progress updates omitted)`, lastLine);
        i = progEnd;
        continue;
      }
    }

    for (let k = 0; k < count; k += 1) {
      result.push(line);
    }
    i = runEnd;
  }

  const condensed = result.join('\n');
  return options?.maxChars !== undefined ? truncateMiddle(condensed, options.maxChars) : condensed;
};
