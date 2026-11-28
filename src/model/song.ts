import type { Cell, Clip, ClipId, Project, Scene, SceneId, Slot, Track, TrackId } from './types';

/**
 * Lookups and rules shared by the compiler, the editor and the tools: how scenes, slots and clips
 * fit together. Pure, so it runs in tests and in the AudioWorklet.
 */

export interface SongIndex {
  tracks: Map<TrackId, Track>;
  /** Position of each track in `project.tracks`: the track index the compiler and the editor use. */
  trackIndex: Map<TrackId, number>;
  clips: Map<ClipId, Clip>;
  scenes: Map<SceneId, Scene>;
}

const indexCache = new WeakMap<Project, SongIndex>();

/** ID lookups for a project, built once per project object. */
export function songIndex(project: Project): SongIndex {
  let index = indexCache.get(project);
  if (!index) {
    index = {
      tracks: new Map(project.tracks.map((t) => [t.id, t])),
      trackIndex: new Map(project.tracks.map((t, i) => [t.id, i])),
      clips: new Map(project.clips.map((c) => [c.id, c])),
      scenes: new Map(project.scenes.map((s) => [s.id, s])),
    };
    indexCache.set(project, index);
  }
  return index;
}

export function slotFor(scene: Scene, trackId: TrackId): Slot | undefined {
  return scene.slots.find((s) => s.trackId === trackId);
}

/** The clip a track plays in a scene, or null. */
export function clipFor(project: Project, scene: Scene, trackId: TrackId): Clip | null {
  const id = slotFor(scene, trackId)?.clipId;
  return id ? (songIndex(project).clips.get(id) ?? null) : null;
}

/** The clip line that plays at a scene line: a clip shorter than its scene loops. */
export function clipLine(clip: Clip, sceneLine: number): number {
  return clip.lines > 0 ? sceneLine % clip.lines : 0;
}

/** True when the scene line plays a repeat of the clip rather than the clip as written. */
export function isRepeatLine(clip: Clip, sceneLine: number): boolean {
  return sceneLine >= clip.lines;
}

/** The cell a scene line plays in one column of a clip. */
export function cellAt(clip: Clip | null, sceneLine: number, column: number): Cell | null {
  if (!clip || column >= clip.noteColumns) return null;
  return clip.cells[clipLine(clip, sceneLine)]?.[column] ?? null;
}

/** What a track starts each scene with: the slot's values where set, else the track's own. */
export interface TrackMixStart {
  volume: number;
  pan: number;
  transpose: number;
}

export function mixStart(track: Track, slot: Slot | undefined): TrackMixStart {
  return { volume: slot?.volume ?? track.volume, pan: slot?.pan ?? track.pan, transpose: slot?.transpose ?? 0 };
}

/** How many scenes use each clip, in project clip order. A clip used more than once is linked. */
/**
 * Tracks the player silences, by index: muted tracks, and while any track is soloed, every track
 * that is not. Mute wins over solo, so a soloed track that is also muted stays silent.
 */
export function silentTracks(p: Project): number[] {
  const soloing = p.tracks.some((t) => t.solo);
  const out: number[] = [];
  p.tracks.forEach((t, i) => {
    if (t.mute || (soloing && !t.solo)) out.push(i);
  });
  return out;
}

export function clipUses(project: Project): Map<ClipId, number> {
  const uses = new Map<ClipId, number>(project.clips.map((c) => [c.id, 0]));
  for (const scene of project.scenes) {
    for (const slot of scene.slots) if (slot.clipId && uses.has(slot.clipId)) uses.set(slot.clipId, uses.get(slot.clipId)! + 1);
  }
  return uses;
}
