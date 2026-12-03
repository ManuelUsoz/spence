import { describe, expect, it } from 'vitest';
import { condenseTerminalOutput } from './terminal-condenser';

describe('condenseTerminalOutput', () => {
  it('strips ANSI CSI and OSC escape codes', () => {
    const raw = '\x1b[32mPASS\x1b[0m \x1b]0;window title\x07src/app.spec.ts\n';
    expect(condenseTerminalOutput(raw)).toBe('PASS src/app.spec.ts\n');
  });

  it('resolves carriage-return progress bar overwrites to the final frame', () => {
    const raw = 'Downloading 10%\rDownloading 50%\rDownloading 100%\nDone\n';
    expect(condenseTerminalOutput(raw)).toBe('Downloading 100%\nDone\n');
  });

  it('collapses 3+ consecutive identical lines and excess blank lines', () => {
    const raw =
      'warn: deprecated\nwarn: deprecated\nwarn: deprecated\nwarn: deprecated\n\n\n\nok\n';
    expect(condenseTerminalOutput(raw)).toBe(
      'warn: deprecated\n... (repeated 3 more times)\n\nok\n',
    );
  });

  it('preserves pairs of identical lines and ordinary output verbatim', () => {
    const raw = 'line\nline\nerror: failed at line 42\n';
    expect(condenseTerminalOutput(raw)).toBe('line\nline\nerror: failed at line 42\n');
  });

  it('collapses 4+ consecutive progress lines keeping the final update', () => {
    const raw = [
      'Downloading 10%',
      'Downloading 25%',
      'Downloading 50%',
      'Downloading 75%',
      'Downloading 100%',
      'Done',
    ].join('\n');
    expect(condenseTerminalOutput(raw)).toBe(
      '... (4 progress updates omitted)\nDownloading 100%\nDone',
    );
  });

  it('middle-truncates long output when maxChars is exceeded, keeping head and tail', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `log line number ${i} with some content`);
    const condensed = condenseTerminalOutput(lines.join('\n'), { maxChars: 400 });
    expect(condensed).toContain('log line number 0');
    expect(condensed).toContain('log line number 99');
    expect(condensed).toMatch(/\.\.\. \(\d+ lines, ~\d+ tokens omitted\)/);
  });
});
