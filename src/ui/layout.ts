/**
 * Workbench layout, modelled on VS Code: an activity bar with a left sidebar, a bottom panel and a
 * right sidebar, each of which can be shown or hidden and resized. The layout is a user preference,
 * not part of the project, so it lives in localStorage rather than in the project file.
 */

export type LeftView = 'devices' | 'samples' | 'song' | 'hardware';
/** Tabs of the bottom panel. The piano roll sits here, under the view it edits from, as in a DAW. */
export type BottomTab = 'roll' | 'voices' | 'aram' | 'diagnostics' | 'comments';
/** What the editor area shows: the song timeline, the scene grid or the tracker. */
export type MainView = 'song' | 'scenes' | 'tracker';
const MAIN_VIEWS: MainView[] = ['song', 'scenes', 'tracker'];
const BOTTOM_TABS: BottomTab[] = ['roll', 'voices', 'aram', 'diagnostics', 'comments'];

/** The piano roll needs room for its keyboard and lanes; opening it raises the panel to this height. */
export const ROLL_HEIGHT = 360;

export interface Layout {
  mainView: MainView;
  leftView: LeftView;
  leftOpen: boolean;
  rightOpen: boolean;
  bottomOpen: boolean;
  bottomTab: BottomTab;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
}

// A first visit opens on the whole song with every sidebar closed, so the arrangement gets the room.
export const DEFAULT_LAYOUT: Layout = {
  mainView: 'song',
  leftView: 'devices',
  leftOpen: false,
  rightOpen: false,
  bottomOpen: false,
  bottomTab: 'roll',
  leftWidth: 320,
  // Wide enough for all eight IR voice columns.
  rightWidth: 610,
  bottomHeight: ROLL_HEIGHT,
};

/** Size limits for the resizable areas, in CSS pixels. */
export const LIMITS = {
  leftWidth: [220, 600],
  rightWidth: [260, 900],
  bottomHeight: [100, 900],
} as const;

const KEY = 'krautrecker.layout';

export function loadLayout(): Layout {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_LAYOUT };
    const raw = localStorage.getItem(KEY);
    const layout: Layout = raw ? { ...DEFAULT_LAYOUT, ...(JSON.parse(raw) as Partial<Layout>) } : { ...DEFAULT_LAYOUT };
    // A layout saved before the piano roll moved into the panel may name it as the editor view.
    if (!MAIN_VIEWS.includes(layout.mainView)) layout.mainView = DEFAULT_LAYOUT.mainView;
    if (!BOTTOM_TABS.includes(layout.bottomTab)) layout.bottomTab = DEFAULT_LAYOUT.bottomTab;
    return layout;
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(layout: Layout): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // Storage full or disabled: the layout just is not remembered.
  }
}

export function clampSize(key: keyof typeof LIMITS, value: number): number {
  const [lo, hi] = LIMITS[key];
  return Math.round(Math.max(lo, Math.min(hi, value)));
}
