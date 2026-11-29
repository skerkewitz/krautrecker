import { palette, TRACK_COLORS } from './palette';

/**
 * Colours and metrics of the canvas views, which cannot read CSS variables cheaply. Shared colours
 * come from the palette; the rest are data colours of the tracker (one per field) and its rows.
 */
export const theme = {
  font: '13px "JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace',
  lineHeight: 17,
  bg: palette.sunken,
  bgBeat: '#1a1d24',
  bgBar: '#20242d',
  rowCursor: '#2b3242',
  rowCursorEdit: '#3a2630',
  rowPlay: '#1f3a2f',
  selection: 'rgba(110, 160, 255, 0.25)',
  cursorBox: palette.primary,
  // Line numbers keep 4.5:1 contrast on the row colours above.
  gutter: '#858d9e',
  gutterBeat: '#c3c9d4',
  empty: '#3a404c',
  note: '#e8ecf3',
  noteOff: '#ff8fa3',
  vol: '#7ee08a',
  pan: '#c39bff',
  delay: '#8fb8ff',
  fx: '#ffb86b',
  chord: '#7fd4c1',
  chordHold: 'rgba(127, 212, 193, 0.35)',
  chordInvalid: '#ff6b6b',
  comment: palette.secondary,
  separator: palette.border,
  warn: 'rgba(255, 170, 60, 0.35)',
  error: 'rgba(255, 80, 90, 0.45)',
  voiceBusy: '#1c2430',
  // Parts of the ARAM bar that have no colour of their own elsewhere.
  aramDriver: '#6c7a96',
  aramDirectory: '#a0a8b8',
  aramEffects: '#5f8f8a',
  reserved: '#24181c',
};

let charWidth = 0;
export function measureChar(ctx: CanvasRenderingContext2D): number {
  if (!charWidth) {
    ctx.font = theme.font;
    charWidth = Math.ceil(ctx.measureText('0').width * 100) / 100;
  }
  return charWidth;
}

/** Sizes a canvas for the device pixel ratio and returns a context scaled to CSS pixels. */
export function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = theme.font;
  ctx.textBaseline = 'middle';
  return ctx;
}

/** The colour of the track at this position (see `TRACK_COLORS`). */
export function trackColor(index: number): string {
  return TRACK_COLORS[((index % TRACK_COLORS.length) + TRACK_COLORS.length) % TRACK_COLORS.length];
}
