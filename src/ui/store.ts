import { useSyncExternalStore } from 'react';
import { compileSong } from '../compiler/compile';
import type { IR } from '../compiler/ir';
import type { Project, Scene } from '../model/types';
import { loadLayout, type Layout } from './layout';
import { sceneGrid, type SceneGrid } from './sceneEdit';

/**
 * App state: the project (with undo/redo), UI state and the compiled IR. The IR is derived:
 * it is recompiled whenever the project object changes and never stored.
 */

/** Sub-positions inside a note column: note, vol (2 digits), pan (2), delay, then per effect column a type letter and 2 digits. */
export const FIELD_COUNT = 12;
export const Field = {
  Note: 0,
  VolHi: 1,
  VolLo: 2,
  PanHi: 3,
  PanLo: 4,
  Delay: 5,
  FxType: 6,
  FxHi: 7,
  FxLo: 8,
  Fx2Type: 9,
  Fx2Hi: 10,
  Fx2Lo: 11,
} as const;

/** For a cursor field in an effect column: which effect column, and which part of it. */
export function fxField(field: number): { index: number; part: 'type' | 'hi' | 'lo' } | null {
  if (field < Field.FxType) return null;
  const rel = field - Field.FxType;
  return { index: Math.floor(rel / 3), part: (['type', 'hi', 'lo'] as const)[rel % 3] };
}

export interface Cursor {
  track: number;
  column: number;
  field: number;
  line: number;
}

/** A rectangular selection: lines x (track, column) positions. */
export interface Selection {
  anchor: { track: number; column: number; line: number };
  head: { track: number; column: number; line: number };
}

export interface UiState {
  currentSceneId: string;
  /** Selected entry in the order list (-1 when editing a scene that is not in the song). */
  orderIndex: number;
  cursor: Cursor;
  selection: Selection | null;
  octave: number;
  editMode: boolean;
  editStep: number;
  selectedDeviceId: string | null;
  selectedSampleId: string | null;
  loop: boolean;
  follow: boolean;
  playing: boolean;
  playMode: 'song' | 'scene';
  playTick: number;
  levels: number[];
  midiStatus: string;
  layout: Layout;
  message: string | null;
}

export interface AppState {
  project: Project;
  ui: UiState;
  past: Project[];
  future: Project[];
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 800;

type Listener = () => void;

class Store {
  private state: AppState;
  private listeners = new Set<Listener>();
  private lastCoalesce: { key: string; time: number } | null = null;
  private irCache: { project: Project; ir: IR } | null = null;
  private sceneIrCache: { project: Project; sceneId: string; ir: IR } | null = null;

  constructor(project: Project) {
    this.state = { project, ui: initialUi(project), past: [], future: [] };
  }

  getState = (): AppState => this.state;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** The song IR for the current project (compiled on demand, cached by project identity). */
  songIR(): IR {
    const p = this.state.project;
    if (!this.irCache || this.irCache.project !== p) this.irCache = { project: p, ir: compileSong(p) };
    return this.irCache.ir;
  }

  /** IR of a single scene, for "play scene". */
  sceneIR(sceneId: string): IR {
    const p = this.state.project;
    const c = this.sceneIrCache;
    if (!c || c.project !== p || c.sceneId !== sceneId) {
      this.sceneIrCache = { project: p, sceneId, ir: compileSong(p, { order: [sceneId] }) };
    }
    return this.sceneIrCache!.ir;
  }

  /**
   * Changes the project and records undo history. Changes with the same `coalesce` key in quick
   * succession (dragging a slider) become one undo step.
   */
  update(fn: (p: Project) => Project, coalesce?: string): void {
    const prev = this.state.project;
    const next = fn(prev);
    if (next === prev) return;
    const now = Date.now();
    const merge = coalesce && this.lastCoalesce && this.lastCoalesce.key === coalesce && now - this.lastCoalesce.time < COALESCE_MS;
    this.lastCoalesce = coalesce ? { key: coalesce, time: now } : null;
    const past = merge ? this.state.past : [...this.state.past, prev].slice(-HISTORY_LIMIT);
    this.state = { ...this.state, project: next, past, future: [] };
    this.state.ui = fixUi(this.state.ui, next);
    this.emit();
  }

  /** Replaces the whole project (load/new); clears history. */
  load(project: Project): void {
    this.state = { project, ui: { ...initialUi(project), octave: this.state.ui.octave, midiStatus: this.state.ui.midiStatus, layout: this.state.ui.layout }, past: [], future: [] };
    this.emit();
  }

  undo(): void {
    const { past, project, future } = this.state;
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    this.state = { ...this.state, project: prev, past: past.slice(0, -1), future: [project, ...future] };
    this.state.ui = fixUi(this.state.ui, prev);
    this.lastCoalesce = null;
    this.emit();
  }

  redo(): void {
    const { past, project, future } = this.state;
    if (future.length === 0) return;
    const next = future[0];
    this.state = { ...this.state, project: next, past: [...past, project], future: future.slice(1) };
    this.state.ui = fixUi(this.state.ui, next);
    this.lastCoalesce = null;
    this.emit();
  }

  setUi(patch: Partial<UiState> | ((ui: UiState) => Partial<UiState>)): void {
    const p = typeof patch === 'function' ? patch(this.state.ui) : patch;
    const ui = { ...this.state.ui, ...p };
    // Moving the cursor to another track selects that track's device, so the device highlighted
    // in the list is always the one live notes play. Playback following does not move the cursor,
    // so it never overrides a device the user picked.
    if (p.cursor && p.selectedDeviceId === undefined) {
      const old = this.state.ui;
      if (p.cursor.track !== old.cursor.track || ui.currentSceneId !== old.currentSceneId) {
        const deviceId = this.state.project.tracks[ui.cursor.track]?.deviceId;
        if (deviceId) ui.selectedDeviceId = deviceId;
      }
    }
    this.state = { ...this.state, ui };
    this.emit();
  }
}

/** Changes part of the workbench layout (sidebars, panel, sizes). */
export function setLayout(patch: Partial<Layout> | ((l: Layout) => Partial<Layout>)): void {
  store.setUi((ui) => ({ layout: { ...ui.layout, ...(typeof patch === 'function' ? patch(ui.layout) : patch) } }));
}

/** The device live notes (MIDI, keyboard in play mode) play: the selected one, else the cursor track's. */
export function liveDeviceId(s: AppState): string | null {
  if (s.ui.selectedDeviceId && s.project.devices.some((d) => d.id === s.ui.selectedDeviceId)) return s.ui.selectedDeviceId;
  return s.project.tracks[s.ui.cursor.track]?.deviceId ?? null;
}

function initialUi(project: Project): UiState {
  const first = project.order[0] ?? project.scenes[0]?.id ?? '';
  return {
    currentSceneId: first,
    orderIndex: project.order.length > 0 ? 0 : -1,
    cursor: { track: 0, column: 0, field: 0, line: 0 },
    selection: null,
    octave: 4,
    editMode: true,
    editStep: 1,
    selectedDeviceId: project.devices[0]?.id ?? null,
    selectedSampleId: project.samples[0]?.id ?? null,
    loop: true,
    follow: true,
    playing: false,
    playMode: 'song',
    playTick: 0,
    levels: [0, 0, 0, 0, 0, 0, 0, 0],
    midiStatus: '',
    layout: loadLayout(),
    message: null,
  };
}

/** Keeps UI references valid after the project changed (deleted scene, fewer tracks...). */
function fixUi(ui: UiState, p: Project): UiState {
  let { currentSceneId, orderIndex, cursor, selectedDeviceId, selectedSampleId } = ui;
  if (!p.scenes.some((x) => x.id === currentSceneId)) currentSceneId = p.scenes[0]?.id ?? '';
  if (orderIndex >= p.order.length) orderIndex = p.order.length - 1;
  if (orderIndex >= 0 && p.order[orderIndex] !== currentSceneId) {
    const i = p.order.indexOf(currentSceneId);
    orderIndex = i;
  }
  const scene = p.scenes.find((x) => x.id === currentSceneId);
  if (scene) {
    const grid = sceneGrid(p, scene);
    const track = Math.min(cursor.track, Math.max(0, grid.tracks.length - 1));
    const column = Math.min(cursor.column, Math.max(0, (grid.tracks[track]?.noteColumns ?? 1) - 1));
    const line = Math.min(cursor.line, scene.lines - 1);
    if (track !== cursor.track || column !== cursor.column || line !== cursor.line) cursor = { ...cursor, track, column, line };
  }
  if (selectedDeviceId && !p.devices.some((d) => d.id === selectedDeviceId)) selectedDeviceId = p.devices[0]?.id ?? null;
  if (selectedSampleId && !p.samples.some((s) => s.id === selectedSampleId)) selectedSampleId = p.samples[0]?.id ?? null;
  return { ...ui, currentSceneId, orderIndex, cursor, selectedDeviceId, selectedSampleId };
}

export let store: Store;

export function initStore(project: Project): Store {
  store = new Store(project);
  return store;
}

/** Subscribes a component to a slice of the state; re-renders only when the slice changes. */
export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

// ------------------------------------------------------------ the current scene

export function currentScene(s: AppState): Scene | undefined {
  return s.project.scenes.find((x) => x.id === s.ui.currentSceneId);
}

/** The current scene as the tracker shows it (cached per project and scene). */
export function currentGrid(s: AppState): SceneGrid | undefined {
  const scene = currentScene(s);
  return scene ? sceneGrid(s.project, scene) : undefined;
}
