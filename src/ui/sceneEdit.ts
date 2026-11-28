import { emptyCells, newClip, newScene, newTrack } from '../model/defaults';
import { clipFor, clipLine, clipUses, mixStart, slotFor } from '../model/song';
import type { Cell, Clip, DeviceId, Project, Scene, SceneId, Slot, Track, TrackId } from '../model/types';
import { newId } from '../util/base64';
import { cloneScene, commentsAfterLineDelete, commentsAfterLineInsert, commentsAfterTrackDelete, dropAnnotationsPast } from './harmonyEdit';

/**
 * The tracker's view of a scene, and the edits it makes. The tracker shows a scene as one column
 * group per song track, each track's clip looped or cut to the scene length. Every edit lands in
 * a clip: a cell typed on a repeated line changes the clip line underneath, a clip linked into
 * other scenes changes there too, and a track without a clip gets one when it is first written.
 * All functions are pure: they return a new project and leave the old one untouched.
 */

/** One track as the scene grid shows it. */
export interface GridTrack {
  track: Track;
  slot: Slot | undefined;
  clip: Clip | null;
  /** Note columns shown: the clip's, or one for a track without a clip. */
  noteColumns: number;
  /** What the track starts the scene with: the slot's override, else the track's own value. */
  volume: number;
  pan: number;
  transpose: number;
  /** How many scenes play the clip (0 without one). More than one means linked. */
  uses: number;
  /** `cells[sceneLine][column]`, read-only rows shared with the clip. */
  cells: readonly (readonly (Cell | null)[])[];
}

export interface SceneGrid {
  scene: Scene;
  /** One entry per song track, by track index. */
  tracks: GridTrack[];
}

const gridCache = new WeakMap<Project, Map<SceneId, SceneGrid>>();
const EMPTY_ROW: readonly (Cell | null)[] = [null];

export function sceneGrid(project: Project, scene: Scene): SceneGrid {
  let byScene = gridCache.get(project);
  if (!byScene) gridCache.set(project, (byScene = new Map()));
  const cached = byScene.get(scene.id);
  if (cached && cached.scene === scene) return cached;
  const uses = clipUses(project);
  const tracks = project.tracks.map((track): GridTrack => {
    const slot = slotFor(scene, track.id);
    const clip = clipFor(project, scene, track.id);
    const mix = mixStart(track, slot);
    const cells: (readonly (Cell | null)[])[] = [];
    for (let l = 0; l < scene.lines; l++) cells.push(clip ? (clip.cells[clipLine(clip, l)] ?? []) : EMPTY_ROW);
    return { track, slot, clip, noteColumns: clip?.noteColumns ?? 1, ...mix, uses: clip ? (uses.get(clip.id) ?? 0) : 0, cells };
  });
  const grid = { scene, tracks };
  byScene.set(scene.id, grid);
  return grid;
}

/** True when the line plays a repeat of the track's clip (the clip is shorter than the scene). */
export function isRepeat(t: GridTrack, line: number): boolean {
  return !!t.clip && line >= t.clip.lines;
}

// ------------------------------------------------------------------ small helpers

export function updateScene(p: Project, sceneId: SceneId, fn: (s: Scene) => Scene): Project {
  let changed = false;
  const scenes = p.scenes.map((s) => {
    if (s.id !== sceneId) return s;
    const next = fn(s);
    changed ||= next !== s;
    return next;
  });
  return changed ? { ...p, scenes } : p;
}

function updateClip(p: Project, clipId: string, fn: (c: Clip) => Clip): Project {
  return { ...p, clips: p.clips.map((c) => (c.id === clipId ? fn(c) : c)) };
}

function sceneOf(p: Project, sceneId: SceneId): Scene | undefined {
  return p.scenes.find((s) => s.id === sceneId);
}

function withSlot(scene: Scene, trackId: TrackId, fn: (slot: Slot) => Slot | null): Scene {
  const old = slotFor(scene, trackId) ?? { trackId, clipId: null };
  const next = fn(old);
  const keep = next && (next.clipId !== null || next.volume !== undefined || next.pan !== undefined || next.transpose !== undefined);
  const rest = scene.slots.filter((s) => s.trackId !== trackId);
  return { ...scene, slots: keep ? [...rest, next!].sort(bySlotOrder(scene)) : rest };
}

/** Keeps slots in the order they had; a new slot goes last. */
function bySlotOrder(scene: Scene) {
  const at = new Map(scene.slots.map((s, i) => [s.trackId, i]));
  return (a: Slot, b: Slot) => (at.get(a.trackId) ?? Infinity) - (at.get(b.trackId) ?? Infinity);
}

/** The clip a track plays in a scene; a track without one gets a new empty clip of the scene's length. */
function ensureClip(p: Project, sceneId: SceneId, track: number, columns = 1): { project: Project; clip: Clip } | null {
  const scene = sceneOf(p, sceneId);
  const t = p.tracks[track];
  if (!scene || !t) return null;
  const existing = clipFor(p, scene, t.id);
  if (existing) return { project: p, clip: existing };
  const clip = newClip(t.id, scene.name, scene.lines, columns);
  const project = updateScene({ ...p, clips: [...p.clips, clip] }, sceneId, (s) => withSlot(s, t.id, (slot) => ({ ...slot, clipId: clip.id })));
  return { project, clip };
}

function normalizeCell(cell: Cell | null): Cell | null {
  return cell && Object.values(cell).some((v) => v !== undefined) ? cell : null;
}

// ------------------------------------------------------------------ cells

/** One cell change at a scene position. */
export interface CellChange {
  track: number;
  line: number;
  column: number;
  cell: Cell | null;
}

/** Changes one cell. `fn` gets a copy of the cell as the scene line plays it (or null). */
export function setCell(p: Project, sceneId: SceneId, track: number, line: number, column: number, fn: (c: Cell | null) => Cell | null): Project {
  const scene = sceneOf(p, sceneId);
  const t = p.tracks[track];
  if (!scene || !t || line < 0 || line >= scene.lines) return p;
  const clip = clipFor(p, scene, t.id);
  if (column >= (clip?.noteColumns ?? 1)) return p;
  const old = clip ? (clip.cells[clipLine(clip, line)]?.[column] ?? null) : null;
  const next = normalizeCell(fn(old ? { ...old } : null));
  if (next === old || (!next && !old)) return p;
  return setCells(p, sceneId, [{ track, line, column, cell: next }]);
}

/**
 * Writes cells at scene positions. Several changes that land on the same clip line (a repeated
 * line, or a linked clip) apply in order, so the last one wins.
 */
export function setCells(p: Project, sceneId: SceneId, changes: CellChange[]): Project {
  let project = p;
  const scene = sceneOf(p, sceneId);
  if (!scene) return p;
  const byTrack = new Map<number, CellChange[]>();
  for (const ch of changes) {
    if (ch.line < 0 || ch.line >= scene.lines || !p.tracks[ch.track]) continue;
    const list = byTrack.get(ch.track) ?? [];
    list.push(ch);
    byTrack.set(ch.track, list);
  }
  for (const [track, list] of byTrack) {
    const t = p.tracks[track];
    let clip = clipFor(project, scene, t.id);
    if (!clip) {
      if (list.every((ch) => !normalizeCell(ch.cell))) continue;
      const made = ensureClip(project, sceneId, track);
      if (!made) continue;
      project = made.project;
      clip = made.clip;
    }
    const cells = clip.cells.slice();
    let changed = false;
    for (const ch of list) {
      if (ch.column >= clip.noteColumns) continue;
      const cl = clipLine(clip, ch.line);
      const row = (cells[cl] ?? Array.from({ length: clip.noteColumns }, () => null)).slice();
      const next = normalizeCell(ch.cell ? structuredClone(ch.cell) : null);
      if (row[ch.column] === next || (!row[ch.column] && !next)) continue;
      row[ch.column] = next;
      cells[cl] = row;
      changed = true;
    }
    if (changed) project = updateClip(project, clip.id, (c) => ({ ...c, cells }));
  }
  return project;
}

/** Inserts an empty line in a track's clip at the clip line under `line`, pushing the rest down. */
export function insertLine(p: Project, sceneId: SceneId, track: number, line: number): Project {
  const scene = sceneOf(p, sceneId);
  const t = p.tracks[track];
  const clip = scene && t ? clipFor(p, scene, t.id) : null;
  if (!clip) return p;
  const cells = clip.cells.slice();
  cells.splice(clipLine(clip, line), 0, Array.from({ length: clip.noteColumns }, () => null));
  cells.length = clip.lines;
  return updateScene(
    updateClip(p, clip.id, (c) => ({ ...c, cells })),
    sceneId,
    (s) => commentsAfterLineInsert(s, t.id, line),
  );
}

/** Deletes the clip line under `line` in a track, pulling the rest up. */
export function deleteLine(p: Project, sceneId: SceneId, track: number, line: number): Project {
  const scene = sceneOf(p, sceneId);
  const t = p.tracks[track];
  const clip = scene && t ? clipFor(p, scene, t.id) : null;
  if (!clip) return p;
  const cells = clip.cells.slice();
  cells.splice(clipLine(clip, line), 1);
  cells.push(Array.from({ length: clip.noteColumns }, () => null));
  return updateScene(
    updateClip(p, clip.id, (c) => ({ ...c, cells })),
    sceneId,
    (s) => commentsAfterLineDelete(s, t.id, line),
  );
}

/** Sets the note columns of a track's clip (1..8), creating an empty clip if the track has none. */
export function setClipColumns(p: Project, sceneId: SceneId, track: number, columns: number): Project {
  const n = Math.max(1, Math.min(8, Math.round(columns)));
  const made = ensureClip(p, sceneId, track, n);
  if (!made || made.clip.noteColumns === n) return made?.project ?? p;
  return updateClip(made.project, made.clip.id, (c) => ({
    ...c,
    noteColumns: n,
    cells: c.cells.map((row) => Array.from({ length: n }, (_, i) => row[i] ?? null)),
  }));
}

/** Gives this scene its own copy of a linked clip, so edits here no longer reach other scenes. */
export function makeClipUnique(p: Project, sceneId: SceneId, track: number): Project {
  const scene = sceneOf(p, sceneId);
  const t = p.tracks[track];
  const clip = scene && t ? clipFor(p, scene, t.id) : null;
  if (!clip) return p;
  const copy: Clip = { ...structuredClone(clip), id: newId('clp'), name: `${clip.name} (${scene!.name})` };
  return updateScene({ ...p, clips: [...p.clips, copy] }, sceneId, (s) => withSlot(s, t.id, (slot) => ({ ...slot, clipId: copy.id })));
}

// ------------------------------------------------------------------ clips in slots

/** Replaces one clip with what `fn` makes of it (the project stays the same object if nothing changed). */
export function editClip(p: Project, clipId: string, fn: (c: Clip) => Clip): Project {
  const clip = p.clips.find((c) => c.id === clipId);
  if (!clip) return p;
  const next = fn(clip);
  return next === clip ? p : updateClip(p, clipId, () => next);
}

/** The clips of a track, in project order: what a slot of that track can play. */
export function clipsOfTrack(p: Project, trackId: TrackId): Clip[] {
  return p.clips.filter((c) => c.trackId === trackId);
}

/**
 * Plays an existing clip of the track in this scene (linked: the same clip as everywhere else it
 * plays), or no clip for null. Slot mix values stay. A clip of another track is refused.
 */
export function assignClip(p: Project, sceneId: SceneId, track: number, clipId: string | null): Project {
  const t = p.tracks[track];
  if (!t) return p;
  if (clipId !== null && !p.clips.some((c) => c.id === clipId && c.trackId === t.id)) return p;
  const scene = sceneOf(p, sceneId);
  if (!scene || (slotFor(scene, t.id)?.clipId ?? null) === clipId) return p;
  return updateScene(p, sceneId, (s) => withSlot(s, t.id, (slot) => ({ ...slot, clipId })));
}

/** Plays a new empty clip in this scene, as long as the scene unless `lines` says otherwise. */
export function newClipInSlot(p: Project, sceneId: SceneId, track: number, lines?: number): Project {
  const scene = sceneOf(p, sceneId);
  const t = p.tracks[track];
  if (!scene || !t) return p;
  const clip = newClip(t.id, scene.name, lines ?? scene.lines);
  return assignClip({ ...p, clips: [...p.clips, clip] }, sceneId, track, clip.id);
}

/** Plays a copy of a clip in this scene; the copy belongs to the target track, which may differ from the original's. */
export function copyClipToSlot(p: Project, sceneId: SceneId, track: number, clipId: string): Project {
  const src = p.clips.find((c) => c.id === clipId);
  const t = p.tracks[track];
  if (!src || !t || !sceneOf(p, sceneId)) return p;
  const copy: Clip = { ...structuredClone(src), id: newId('clp'), trackId: t.id, name: `${src.name} copy` };
  return assignClip({ ...p, clips: [...p.clips, copy] }, sceneId, track, copy.id);
}

/**
 * Drag and drop of a clip onto a slot: on the clip's own track it links the clip, unless `copy`
 * asks for a copy; on another track it always copies, since a clip plays one track's device.
 */
export function dropClip(p: Project, clipId: string, sceneId: SceneId, track: number, copy: boolean): Project {
  const clip = p.clips.find((c) => c.id === clipId);
  if (!clip || !p.tracks[track]) return p;
  return !copy && clip.trackId === p.tracks[track].id ? assignClip(p, sceneId, track, clipId) : copyClipToSlot(p, sceneId, track, clipId);
}

/** Sets a clip's length; lines added at the end are empty, lines past the new end are dropped. */
export function setClipLines(p: Project, clipId: string, lines: number): Project {
  const n = Math.max(1, Math.min(256, Math.round(lines)));
  const clip = p.clips.find((c) => c.id === clipId);
  if (!clip || clip.lines === n) return p;
  return updateClip(p, clipId, (c) => ({ ...c, lines: n, cells: Array.from({ length: n }, (_, l) => c.cells[l] ?? Array.from({ length: c.noteColumns }, () => null)) }));
}

export function renameClip(p: Project, clipId: string, name: string): Project {
  return p.clips.some((c) => c.id === clipId && c.name !== name) ? updateClip(p, clipId, (c) => ({ ...c, name })) : p;
}

export function renameTrack(p: Project, track: number, name: string): Project {
  const t = p.tracks[track];
  if (!t || t.name === name) return p;
  const tracks = p.tracks.slice();
  tracks[track] = { ...t, name };
  return { ...p, tracks };
}

// ------------------------------------------------------------------ mute and solo

/** Mute and solo hold for the whole song, so they live on the track, not on a scene's slot. */
export function toggleMute(p: Project, track: number): Project {
  const t = p.tracks[track];
  if (!t) return p;
  const tracks = p.tracks.slice();
  tracks[track] = { ...t, mute: !t.mute };
  return { ...p, tracks };
}

/**
 * Solos are additive: soloing a second track lets both play. `exclusive` solos this track alone,
 * clearing every other solo; on a track that already is the only solo, it clears that too.
 */
export function toggleSolo(p: Project, track: number, exclusive = false): Project {
  const t = p.tracks[track];
  if (!t) return p;
  const only = exclusive && t.solo && p.tracks.every((x, i) => i === track || !x.solo);
  return { ...p, tracks: p.tracks.map((x, i) => (i === track ? { ...x, solo: exclusive ? !only : !x.solo } : exclusive && x.solo ? { ...x, solo: false } : x)) };
}

export function unmuteAll(p: Project): Project {
  return p.tracks.some((t) => t.mute) ? { ...p, tracks: p.tracks.map((t) => (t.mute ? { ...t, mute: false } : t)) } : p;
}

export function unsoloAll(p: Project): Project {
  return p.tracks.some((t) => t.solo) ? { ...p, tracks: p.tracks.map((t) => (t.solo ? { ...t, solo: false } : t)) } : p;
}

/** Clips no scene plays. */
export function unusedClips(p: Project): Clip[] {
  const uses = clipUses(p);
  return p.clips.filter((c) => (uses.get(c.id) ?? 0) === 0);
}

/** Deletes a clip that no scene plays (a clip in use is kept). */
export function deleteUnusedClip(p: Project, clipId: string): Project {
  return (clipUses(p).get(clipId) ?? 0) === 0 ? { ...p, clips: p.clips.filter((c) => c.id !== clipId) } : p;
}

// ------------------------------------------------------------------ mix and devices

/**
 * Sets what a track starts this scene with. A value equal to the track's own (or a transpose of 0)
 * removes the override, so slots only hold what really differs.
 */
export function setSlotMix(p: Project, sceneId: SceneId, track: number, patch: Partial<Pick<Slot, 'volume' | 'pan' | 'transpose'>>): Project {
  const t = p.tracks[track];
  if (!t) return p;
  return updateScene(p, sceneId, (s) =>
    withSlot(s, t.id, (slot) => {
      const next: Slot = { ...slot };
      if (patch.volume !== undefined) next.volume = patch.volume === t.volume ? undefined : patch.volume;
      if (patch.pan !== undefined) next.pan = patch.pan === t.pan ? undefined : patch.pan;
      if (patch.transpose !== undefined) next.transpose = patch.transpose === 0 ? undefined : patch.transpose;
      for (const k of ['volume', 'pan', 'transpose'] as const) if (next[k] === undefined) delete next[k];
      return next;
    }),
  );
}

/** Sets the device a track plays in the whole song. A track named after its device follows the new name. */
export function setTrackDevice(p: Project, track: number, deviceId: DeviceId | null): Project {
  const t = p.tracks[track];
  if (!t || t.deviceId === deviceId) return p;
  const oldName = p.devices.find((d) => d.id === t.deviceId)?.name;
  const newName = p.devices.find((d) => d.id === deviceId)?.name;
  const name = (t.name === oldName || /^Track \d+$/.test(t.name)) && newName ? newName : t.name;
  const tracks = p.tracks.slice();
  tracks[track] = { ...t, deviceId, name };
  return { ...p, tracks };
}

/** Clears a device from every track that plays it (when the device is deleted). */
export function clearDevice(p: Project, deviceId: DeviceId): Project {
  if (!p.tracks.some((t) => t.deviceId === deviceId)) return p;
  return { ...p, tracks: p.tracks.map((t) => (t.deviceId === deviceId ? { ...t, deviceId: null } : t)) };
}

// ------------------------------------------------------------------ tracks

/** Adds a song track at the end. */
export function addTrack(p: Project, deviceId: DeviceId | null): Project {
  const name = p.devices.find((d) => d.id === deviceId)?.name ?? `Track ${p.tracks.length + 1}`;
  return { ...p, tracks: [...p.tracks, newTrack(name, deviceId)] };
}

/** Removes a song track from the whole song: its clips, its slots and the comments on it. */
export function removeTrack(p: Project, track: number): Project {
  const t = p.tracks[track];
  if (!t || p.tracks.length <= 1) return p;
  return {
    ...p,
    tracks: p.tracks.filter((x) => x.id !== t.id),
    clips: p.clips.filter((c) => c.trackId !== t.id),
    scenes: p.scenes.map((s) => {
      const without = s.slots.some((x) => x.trackId === t.id) ? { ...s, slots: s.slots.filter((x) => x.trackId !== t.id) } : s;
      return commentsAfterTrackDelete(without, t.id);
    }),
  };
}

// ------------------------------------------------------------------ scenes

/**
 * Sets a scene's length. Clips that filled the scene exactly and play nowhere else grow or
 * shrink with it; linked and shorter clips keep their length and loop or are cut instead.
 */
export function setSceneLines(p: Project, sceneId: SceneId, lines: number): Project {
  const scene = sceneOf(p, sceneId);
  const n = Math.max(1, Math.min(256, Math.round(lines)));
  if (!scene || scene.lines === n) return p;
  const uses = clipUses(p);
  const own = new Set(scene.slots.map((s) => s.clipId).filter((id): id is string => !!id && uses.get(id) === 1));
  const clips = p.clips.map((c) =>
    own.has(c.id) && c.lines === scene.lines
      ? { ...c, lines: n, cells: Array.from({ length: n }, (_, l) => c.cells[l] ?? Array.from({ length: c.noteColumns }, () => null)) }
      : c,
  );
  return updateScene({ ...p, clips }, sceneId, (s) => dropAnnotationsPast({ ...s, lines: n }, n));
}

/** A new empty scene (no clips). */
export function createScene(p: Project, name: string, lines: number): { project: Project; scene: Scene } {
  const scene = newScene(name, lines);
  return { project: { ...p, scenes: [...p.scenes, scene] }, scene };
}

/**
 * A copy of a scene. `linked` keeps the same clips, so edits reach both scenes; otherwise every
 * clip is copied and the new scene can be changed on its own.
 */
export function duplicateScene(p: Project, sceneId: SceneId, name: string, linked: boolean): { project: Project; scene: Scene } | null {
  const scene = sceneOf(p, sceneId);
  if (!scene) return null;
  let copy = cloneScene(scene, newId('scn'), name, () => newId('cmt'));
  const clips = [...p.clips];
  if (!linked) {
    const byId = new Map(p.clips.map((c) => [c.id, c]));
    copy = {
      ...copy,
      slots: copy.slots.map((slot) => {
        const clip = slot.clipId ? byId.get(slot.clipId) : undefined;
        if (!clip) return slot;
        const c: Clip = { ...structuredClone(clip), id: newId('clp'), name };
        clips.push(c);
        return { ...slot, clipId: c.id };
      }),
    };
  }
  return { project: { ...p, clips, scenes: [...p.scenes, copy] }, scene: copy };
}

/** Deletes a scene, its order entries, and the clips that no other scene plays. */
export function deleteScene(p: Project, sceneId: SceneId): Project {
  const scene = sceneOf(p, sceneId);
  if (!scene || p.scenes.length <= 1) return p;
  const scenes = p.scenes.filter((s) => s.id !== sceneId);
  const used = new Set(scenes.flatMap((s) => s.slots.map((x) => x.clipId)));
  const mine = new Set(scene.slots.map((x) => x.clipId));
  return { ...p, scenes, clips: p.clips.filter((c) => !mine.has(c.id) || used.has(c.id)), order: p.order.filter((id) => id !== sceneId) };
}

/** An empty grid row of `columns` cells, for callers that build rows. */
export function emptyRow(columns: number): (Cell | null)[] {
  return emptyCells(1, columns)[0];
}
