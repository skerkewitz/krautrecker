/**
 * The colour scheme: every UI colour by name, in one place. CSS reads these as custom properties
 * (`palette.primary` becomes `var(--primary)`), the canvas views read them from here through
 * `theme.ts`, so a colour changes everywhere at once. What each name is for is in
 * docs/style-guide.md; a new colour gets a name here, never a raw hex value in a component.
 */
export const palette = {
  // Surfaces, darkest first. The ground shows between the islands; everything else sits on them.
  ground: '#0b0d11',
  sunken: '#14161b',
  inset: '#0f1216',
  surface: '#181b22',
  raised: '#1f232b',
  control: '#262b35',
  hover: '#2b313c',
  selected: '#2e3542',

  // Lines.
  border: '#2c313c',
  divider: '#3b4250',
  dividerStrong: '#566075',

  // Text. Muted text keeps 4.5:1 contrast on every surface; faint text is only for placeholders.
  text: '#e6e9ef',
  textMuted: '#9098a9',
  textFaint: '#5b6272',
  onAccent: '#14161b',

  // Accents. Primary marks what is current or selected, secondary what is linked or informative.
  primary: '#ffd166',
  primarySoft: '#2c2a22',
  secondary: '#6ec8ff',
  secondarySoft: '#1d3a57',
  success: '#4fa36b',
  successBright: '#7ee08a',
  successSoft: '#23402f',
  warning: '#ffb86b',
  warningSoft: '#5a3b16',
  danger: '#e5484d',
  dangerText: '#ff8f94',
  dangerSoft: '#4a1f25',

  shadow: 'rgba(0, 0, 0, 0.5)',
} as const;

export type PaletteName = keyof typeof palette;

/**
 * Colour per track position, for the scene grid, the song view and the piano roll. Neighbours differ
 * in hue and lightness, so they stay apart for colour-blind eyes too. Derived, never stored.
 */
export const TRACK_COLORS = ['#ff8f6b', '#ffd166', '#7ee08a', '#6ec8ff', '#c39bff', '#ff8fa3', '#9fb0c8', '#5fe0d0', '#e0c08a', '#b8c4d6'] as const;

/** `textMuted` becomes `--text-muted`. */
export function cssVarName(name: string): string {
  return `--${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** Writes the palette as CSS custom properties; called once before the app renders. */
export function applyPalette(root: HTMLElement): void {
  for (const [name, value] of Object.entries(palette)) root.style.setProperty(cssVarName(name), value);
  TRACK_COLORS.forEach((c, i) => root.style.setProperty(`--track-${i + 1}`, c));
}
