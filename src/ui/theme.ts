/** Colours and metrics shared by the canvas views (they cannot read CSS variables cheaply). */
export const theme = {
  font: '13px "JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace',
  lineHeight: 17,
  bg: '#14161b',
  bgBeat: '#1a1d24',
  bgBar: '#20242d',
  rowCursor: '#2b3242',
  rowCursorEdit: '#3a2630',
  rowPlay: '#1f3a2f',
  selection: 'rgba(110, 160, 255, 0.25)',
  cursorBox: '#ffd166',
  gutter: '#5b6272',
  gutterBeat: '#9aa3b5',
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
  comment: '#6cb6ff',
  separator: '#2a2f3a',
  warn: 'rgba(255, 170, 60, 0.35)',
  error: 'rgba(255, 80, 90, 0.45)',
  voiceBusy: '#1c2430',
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

/**
 * A colour per track position for the scene grid and the song view. Neighbours differ in hue and
 * lightness, so they stay apart for colour-blind eyes too. Derived, never stored in the project.
 */
const TRACK_COLORS = ['#ff8f6b', '#ffd166', '#7ee08a', '#6ec8ff', '#c39bff', '#ff8fa3', '#9fb0c8', '#5fe0d0', '#e0c08a', '#b8c4d6'];

export function trackColor(index: number): string {
  return TRACK_COLORS[((index % TRACK_COLORS.length) + TRACK_COLORS.length) % TRACK_COLORS.length];
}
