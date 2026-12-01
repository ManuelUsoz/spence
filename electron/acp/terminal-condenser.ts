const ANSI_ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

const REPEAT_COLLAPSE_THRESHOLD = 3;

/**
 * Strips ANSI escape codes, resolves carriage-return progress overwrites, collapses excess blank
 * lines, and folds consecutive identical lines to reduce token consumption for ACP terminal output.
 */
export const condenseTerminalOutput = (raw: string): string => {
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
    } else {
      for (let k = 0; k < count; k += 1) {
        result.push(line);
      }
    }
    i = runEnd;
  }

  return result.join('\n');
};
