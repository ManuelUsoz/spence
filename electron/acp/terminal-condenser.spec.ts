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
});
