import type { ITheme } from '@xterm/xterm';

interface TerminalPalette {
  readonly background: string;
  readonly foreground: string;
  readonly black: string;
  readonly red: string;
  readonly green: string;
  readonly yellow: string;
  readonly blue: string;
  readonly magenta: string;
  readonly cyan: string;
  readonly white: string;
  readonly brightBlack: string;
  readonly brightRed: string;
  readonly brightGreen: string;
  readonly brightYellow: string;
  readonly brightBlue: string;
  readonly brightMagenta: string;
  readonly brightCyan: string;
  readonly brightWhite: string;
}

const LIGHT_FALLBACK: TerminalPalette = {
  background: 'rgb(255, 255, 255)',
  foreground: 'rgb(24, 24, 27)',
  black: 'rgb(39, 39, 42)',
  red: 'rgb(197, 48, 48)',
  green: 'rgb(29, 122, 68)',
  yellow: 'rgb(161, 98, 7)',
  blue: 'rgb(37, 99, 235)',
  magenta: 'rgb(147, 51, 234)',
  cyan: 'rgb(14, 116, 144)',
  white: 'rgb(113, 113, 122)',
  brightBlack: 'rgb(100, 100, 108)',
  brightRed: 'rgb(220, 38, 38)',
  brightGreen: 'rgb(22, 163, 74)',
  brightYellow: 'rgb(180, 108, 12)',
  brightBlue: 'rgb(59, 130, 246)',
  brightMagenta: 'rgb(168, 85, 247)',
  brightCyan: 'rgb(8, 145, 178)',
  brightWhite: 'rgb(52, 52, 58)',
};

const DARK_FALLBACK: TerminalPalette = {
  background: 'rgb(15, 15, 15)',
  foreground: 'rgb(250, 250, 250)',
  black: 'rgb(63, 63, 70)',
  red: 'rgb(248, 113, 113)',
  green: 'rgb(74, 222, 128)',
  yellow: 'rgb(250, 204, 21)',
  blue: 'rgb(96, 165, 250)',
  magenta: 'rgb(216, 121, 249)',
  cyan: 'rgb(34, 211, 238)',
  white: 'rgb(228, 228, 231)',
  brightBlack: 'rgb(138, 138, 148)',
  brightRed: 'rgb(252, 165, 165)',
  brightGreen: 'rgb(134, 239, 172)',
  brightYellow: 'rgb(253, 224, 71)',
  brightBlue: 'rgb(147, 197, 253)',
  brightMagenta: 'rgb(232, 155, 252)',
  brightCyan: 'rgb(103, 232, 249)',
  brightWhite: 'rgb(250, 250, 250)',
};

let probeContext: CanvasRenderingContext2D | null | undefined;

const getProbeContext = (): CanvasRenderingContext2D | null => {
  if (probeContext !== undefined) return probeContext;
  if (typeof document === 'undefined') {
    probeContext = null;
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  probeContext = canvas.getContext('2d', { willReadFrequently: true });
  return probeContext;
};

/**
 * Converts any valid CSS color (including `oklch(...)`) to an `rgb(...)` or `rgba(...)` string
 * that xterm.js can parse on its fast path without throwing on non-opaque oklch values.
 */
const toRgb = (cssColor: string, fallback: string, alpha?: number): string => {
  const trimmed = cssColor.trim();
  const source = trimmed === '' ? fallback : trimmed;
  const ctx = getProbeContext();
  if (ctx === null) {
    return alpha === undefined ? source : withAlphaFallback(source, alpha);
  }
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = source;
  ctx.fillRect(0, 0, 1, 1);
  const data = ctx.getImageData(0, 0, 1, 1).data;
  const r = data[0] ?? 0;
  const g = data[1] ?? 0;
  const b = data[2] ?? 0;
  const a = data[3] ?? 0;
  if (a === 0 && source !== fallback) {
    return toRgb(fallback, fallback, alpha);
  }
  if (alpha !== undefined) {
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgb(${r}, ${g}, ${b})`;
};

const withAlphaFallback = (rgb: string, alpha: number): string => {
  const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(rgb);
  if (match === null) return rgb;
  return `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${alpha})`;
};

/**
 * Reads the app's CSS custom properties from `root` and returns an xterm.js `ITheme`
 * that matches the active light or dark color scheme.
 */
export const readTerminalTheme = (root: Element, isDark: boolean): ITheme => {
  const fallback = isDark ? DARK_FALLBACK : LIGHT_FALLBACK;
  const styles = typeof getComputedStyle === 'function' ? getComputedStyle(root) : null;
  const read = (variable: string, key: keyof TerminalPalette, alpha?: number): string =>
    toRgb(styles?.getPropertyValue(variable) ?? '', fallback[key], alpha);

  const background = read('--background', 'background');
  const foreground = read('--foreground', 'foreground');

  return {
    background,
    foreground,
    cursor: foreground,
    cursorAccent: background,
    selectionBackground: read('--foreground', 'foreground', isDark ? 0.22 : 0.14),
    selectionInactiveBackground: read('--foreground', 'foreground', isDark ? 0.12 : 0.08),
    scrollbarSliderBackground: read('--foreground', 'foreground', 0.16),
    scrollbarSliderHoverBackground: read('--foreground', 'foreground', 0.28),
    scrollbarSliderActiveBackground: read('--foreground', 'foreground', 0.4),
    black: read('--terminal-black', 'black'),
    red: read('--terminal-red', 'red'),
    green: read('--terminal-green', 'green'),
    yellow: read('--terminal-yellow', 'yellow'),
    blue: read('--terminal-blue', 'blue'),
    magenta: read('--terminal-magenta', 'magenta'),
    cyan: read('--terminal-cyan', 'cyan'),
    white: read('--terminal-white', 'white'),
    brightBlack: read('--terminal-bright-black', 'brightBlack'),
    brightRed: read('--terminal-bright-red', 'brightRed'),
    brightGreen: read('--terminal-bright-green', 'brightGreen'),
    brightYellow: read('--terminal-bright-yellow', 'brightYellow'),
    brightBlue: read('--terminal-bright-blue', 'brightBlue'),
    brightMagenta: read('--terminal-bright-magenta', 'brightMagenta'),
    brightCyan: read('--terminal-bright-cyan', 'brightCyan'),
    brightWhite: read('--terminal-bright-white', 'brightWhite'),
  };
};
