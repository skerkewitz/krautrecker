import { emptyProject, newClip, newDevice, newScene, newTrack, newZone } from '../model/defaults';
import type { Cell, Clip, Device, DeviceMode, Project, Scene, Slot } from '../model/types';
import { int16ToBase64 } from '../util/base64';

/**
 * Small, fully deterministic projects for compiler tests. One looping test sample plays at
 * exactly pitch 0x1000 on note 60, so expected pitch values are easy to reason about. It is a
 * 1 kHz sine, so no note the pitch register can reach makes it alias.
 *
 * A fixture has one scene (`scn_1`); track n (from 0) is `trk_{n+1}` and plays clip `clp_{n+1}`.
 */

export const TEST_SAMPLE_ID = 'smp_test';

function testPcm(): string {
  return int16ToBase64(Int16Array.from({ length: 64 }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * i) / 32))));
}

/** [line, column, cell] */
export type CellSpec = [number, number, Cell];

export interface TrackSpec {
  device: Device;
  columns?: number;
  cells: CellSpec[];
}

export function device(id: string, mode: DeviceMode, patch: Partial<Device> = {}): Device {
  return { ...newDevice(id, mode, [newZone(TEST_SAMPLE_ID)], id), ...patch };
}

export function fixture(tracks: TrackSpec[], patch: (p: Project) => void = () => {}, lines = 16): Project {
  const p = emptyProject();
  p.samples = [
    {
      id: TEST_SAMPLE_ID,
      name: 'test',
      pcm: testPcm(),
      sampleRate: 32000,
      targetRate: 32000,
      rootNote: 60,
      fineTune: 0,
      loop: { enabled: true, start: 0 },
    },
  ];
  const devices = new Map<string, Device>();
  for (const t of tracks) devices.set(t.device.id, t.device);
  p.devices = [...devices.values()];
  p.tracks = tracks.map((t, i) => newTrack(t.device.id, t.device.id, `trk_${i + 1}`));
  p.clips = tracks.map((t, i) => clipWith(`trk_${i + 1}`, `clp_${i + 1}`, lines, t.columns ?? 1, t.cells));
  const scene = newScene('P', lines, p.tracks.map((t, i) => ({ trackId: t.id, clipId: `clp_${i + 1}` })), 'scn_1');
  p.scenes = [scene];
  p.order = [scene.id];
  patch(p);
  return p;
}

export function clipWith(trackId: string, id: string, lines: number, columns: number, cells: CellSpec[]): Clip {
  const clip = newClip(trackId, id, lines, columns, id);
  for (const [line, col, cell] of cells) clip.cells[line][col] = cell;
  return clip;
}

/** The slot of a track (by index) in a scene (by index, the first by default). */
export function slotOf(p: Project, track = 0, scene = 0): Slot {
  const trackId = p.tracks[track].id;
  const slot = p.scenes[scene].slots.find((s) => s.trackId === trackId);
  if (!slot) throw new Error(`no slot for track ${track} in scene ${scene}`);
  return slot;
}

/** The clip a track (by index) plays in a scene (by index, the first by default). */
export function clipOf(p: Project, track = 0, scene = 0): Clip {
  const id = slotOf(p, track, scene).clipId;
  const clip = p.clips.find((c) => c.id === id);
  if (!clip) throw new Error(`no clip for track ${track} in scene ${scene}`);
  return clip;
}

export interface SceneTrackSpec {
  track: number;
  cells: CellSpec[];
  columns?: number;
  /** Clip length; the scene length by default. */
  lines?: number;
  /** Slot overrides (volume, pan, transpose). */
  mix?: Partial<Omit<Slot, 'trackId' | 'clipId'>>;
}

/** Adds a scene in which each listed track plays a new clip. It is not added to the order list. */
export function addScene(p: Project, id: string, lines: number, tracks: SceneTrackSpec[]): Scene {
  const scene = newScene(id, lines, [], id);
  for (const t of tracks) {
    const trackId = p.tracks[t.track].id;
    const clip = clipWith(trackId, `${id}_${t.track + 1}`, t.lines ?? lines, t.columns ?? 1, t.cells);
    p.clips.push(clip);
    scene.slots.push({ trackId, clipId: clip.id, ...t.mix });
  }
  p.scenes.push(scene);
  return scene;
}

/** Adds a song track that plays a new clip in the first scene; returns its index. */
export function addTrack(p: Project, deviceId: string | null, cells: CellSpec[], columns = 1): number {
  const index = p.tracks.length;
  const track = newTrack(deviceId ?? `Track ${index + 1}`, deviceId, `trk_${index + 1}`);
  p.tracks.push(track);
  const scene = p.scenes[0];
  const clip = clipWith(track.id, `clp_${index + 1}`, scene.lines, columns, cells);
  p.clips.push(clip);
  scene.slots.push({ trackId: track.id, clipId: clip.id });
  return index;
}
