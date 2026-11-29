import { DEVICE_DEFAULTS, emptyProject, SCHEMA_VERSION, TRACK_DEFAULTS } from './defaults';
import type { Device, Project, Scene, Track } from './types';

/**
 * Loading and migrating project files. Every file carries `schemaVersion`; each migration lifts
 * a project by one version, so old files always load into the current model.
 */

type Raw = Record<string, unknown>;
type Migration = (raw: Raw) => Raw;

/** MIGRATIONS[n] lifts version n to n + 1. */
const MIGRATIONS: Record<number, Migration> = {
  // 1 -> 2: a cell's single effect becomes a list of effect columns; one main volume becomes
  // left/right. New device, track and song fields get their neutral defaults in `normalize`.
  1: (raw) => {
    const patterns = (raw.patterns as Raw[] | undefined)?.map((pat) => ({
      ...pat,
      tracks: (pat.tracks as Raw[]).map((t) => ({
        ...t,
        cells: (t.cells as (Raw | null)[][]).map((row) => row.map((cell) => (cell && cell.fx && !Array.isArray(cell.fx) ? { ...cell, fx: [cell.fx] } : cell))),
      })),
    }));
    const hw = (raw.hardware ?? {}) as Raw;
    const mv = typeof hw.mainVolume === 'number' ? hw.mainVolume : 100;
    const { mainVolume: _old, ...rest } = hw;
    return { ...raw, patterns, hardware: { ...rest, mainVolumeL: mv, mainVolumeR: mv }, schemaVersion: 2 };
  },
  // 2 -> 3: key, chord markers and comments are new and optional; `normalize` adds empty ones.
  2: (raw) => ({ ...raw, schemaVersion: 3 }),
  // 3 -> 4: patterns become scenes; their tracks become song tracks and clips.
  3: patternsToScenes,
  // 4 -> 5: samples may be synth waveforms (`Sample.synth`). Old samples are recorded audio and
  // need nothing; the version only makes older builds refuse files they would play silent.
  4: (raw) => ({ ...raw, schemaVersion: 5 }),
  // 5 -> 6: tracks get mute and solo; `normalize` adds them switched off.
  5: (raw) => ({ ...raw, schemaVersion: 6 }),
  // 6 -> 7: devices may play PWM on two voices; `normalize` switches it off for old devices. The
  // version makes older builds refuse files whose PWM leads they would play as plain saws.
  6: (raw) => ({ ...raw, schemaVersion: 7 }),
  // 7 -> 8: the arp's `random` direction is gone; such devices play `up`, the default.
  7: (raw) => ({
    ...raw,
    devices: (raw.devices as Raw[] | undefined)?.map((d) => {
      const arp = d.arp as Raw | undefined;
      return arp?.direction === 'random' ? { ...d, arp: { ...arp, direction: 'up' } } : d;
    }),
    schemaVersion: 8,
  }),
  // 8 -> 9: `driverReserve` stood in for the driver's size before there was a driver. The driver
  // now has a fixed place in ARAM, so the field goes; the reserve for sound effects that replaces
  // it starts at 0, its default, filled in by `normalize`.
  8: (raw) => {
    const hardware = raw.hardware as Raw | undefined;
    if (!hardware) return { ...raw, schemaVersion: 9 };
    const { driverReserve: _, ...rest } = hardware;
    return { ...raw, hardware: rest, schemaVersion: 9 };
  },
};

interface OldTrack {
  deviceId?: string | null;
  noteColumns?: number;
  volume?: number;
  pan?: number;
  transpose?: number;
  cells?: (Raw | null)[][];
}

interface OldPattern {
  id: string;
  name?: string;
  lines: number;
  tracks?: OldTrack[];
  key?: unknown;
  chords?: unknown[];
  comments?: { id: string; line: number; track: number | null; text: string }[];
}

/**
 * Every pattern becomes a scene with the same ID, so the order list and the loop point stay as
 * they are. Each old track index becomes a song track at the same position, playing the device
 * that index plays first; an index that plays a different device in some pattern gets one more
 * track per device, appended at the end. Each non-empty pattern track becomes its own clip:
 * nothing is linked, so editing behaves exactly as before. Track volume and pan become the most
 * common header values of that track, and a pattern whose header differs keeps its values as slot
 * overrides, so every scene starts exactly as its pattern did.
 *
 * Two cases sound different afterwards, both rare: a pattern with fewer tracks, or with no device
 * on a track, used to cut the notes still ringing on that track from the pattern before; now they
 * ring on. The same holds where a track index changes device between patterns.
 */
function patternsToScenes(raw: Raw): Raw {
  const { patterns: rawPatterns, ...rest } = raw;
  const patterns = (rawPatterns as OldPattern[] | undefined) ?? [];
  const devices = (raw.devices as Raw[] | undefined) ?? [];
  const deviceName = new Map(devices.map((d) => [d.id as string, d.name as string]));
  const hasCells = (t: OldTrack) => !!t.cells?.some((row) => row?.some((c) => c));
  const width = patterns.reduce((m, p) => Math.max(m, p.tracks?.length ?? 0), 0);

  // The device each index plays first: in a track with notes if there is one, else any device.
  const primary: (string | null)[] = [];
  for (let i = 0; i < width; i++) {
    const withCells = patterns.find((p) => p.tracks?.[i] && hasCells(p.tracks[i]));
    const withDevice = patterns.find((p) => p.tracks?.[i]?.deviceId);
    primary.push((withCells ?? withDevice)?.tracks?.[i]?.deviceId ?? null);
  }
  const tracks: Track[] = primary.map((dev, i) => ({ id: `trk_${i + 1}`, name: (dev && deviceName.get(dev)) || `Track ${i + 1}`, deviceId: dev, ...TRACK_DEFAULTS }));
  const extra = new Map<string, Track>();
  const trackFor = (i: number, dev: string | null): Track => {
    if (dev === primary[i]) return tracks[i];
    const key = `${i}:${dev ?? ''}`;
    let t = extra.get(key);
    if (!t) {
      t = { id: `trk_${i + 1}_${extra.size + 2}`, name: (dev && deviceName.get(dev)) || `Track ${i + 1}`, deviceId: dev, ...TRACK_DEFAULTS };
      extra.set(key, t);
    }
    return t;
  };
  // Register extra tracks in a fixed order (index, then pattern order) before reading the mix.
  for (let i = 0; i < width; i++) for (const p of patterns) if (p.tracks?.[i]) trackFor(i, p.tracks[i].deviceId ?? null);
  const all = [...tracks, ...extra.values()];

  // Track mix: the most common header (volume, pan) of the patterns that use the track.
  const headers = new Map<Track, { key: string; volume: number; pan: number; count: number }[]>();
  for (const p of patterns) {
    (p.tracks ?? []).forEach((t, i) => {
      const track = trackFor(i, t.deviceId ?? null);
      const volume = t.volume ?? TRACK_DEFAULTS.volume;
      const pan = t.pan ?? TRACK_DEFAULTS.pan;
      const list = headers.get(track) ?? [];
      const key = `${volume}:${pan}`;
      const found = list.find((h) => h.key === key);
      if (found) found.count++;
      else list.push({ key, volume, pan, count: 1 });
      headers.set(track, list);
    });
  }
  for (const track of all) {
    const list = headers.get(track);
    if (!list?.length) continue;
    const best = list.reduce((a, b) => (b.count > a.count ? b : a));
    track.volume = best.volume;
    track.pan = best.pan;
  }

  const clips: Raw[] = [];
  const scenes: Scene[] = patterns.map((p) => {
    const slots: Scene['slots'] = [];
    (p.tracks ?? []).forEach((t, i) => {
      const dev = t.deviceId ?? null;
      const cells = hasCells(t);
      if (!cells && dev === null) return;
      const track = trackFor(i, dev);
      let clipId: string | null = null;
      if (cells) {
        clipId = `clp_${p.id}_${i + 1}`;
        clips.push({ id: clipId, trackId: track.id, name: p.name ?? '', lines: p.lines, noteColumns: t.noteColumns ?? 1, cells: t.cells });
      }
      const slot: Scene['slots'][number] = { trackId: track.id, clipId };
      const volume = t.volume ?? TRACK_DEFAULTS.volume;
      const pan = t.pan ?? TRACK_DEFAULTS.pan;
      if (volume !== track.volume) slot.volume = volume;
      if (pan !== track.pan) slot.pan = pan;
      if (t.transpose) slot.transpose = t.transpose;
      if (clipId || slot.volume !== undefined || slot.pan !== undefined || slot.transpose !== undefined) slots.push(slot);
    });
    const comments = (p.comments ?? []).map(({ track, ...c }) => {
      const t = track === null || track === undefined ? undefined : p.tracks?.[track];
      return { ...c, trackId: t ? trackFor(track!, t.deviceId ?? null).id : null };
    });
    return { id: p.id, name: p.name ?? '', lines: p.lines, slots, key: (p.key as Scene['key']) ?? null, chords: (p.chords as Scene['chords']) ?? [], comments };
  });

  return { ...rest, tracks: all, clips, scenes, schemaVersion: 4 };
}

export class ProjectFormatError extends Error {}

export function migrate(input: unknown): Project {
  if (!input || typeof input !== 'object') throw new ProjectFormatError('Not a project file.');
  let raw = input as Raw;
  let version = raw.schemaVersion;
  if (typeof version !== 'number') throw new ProjectFormatError('Missing schemaVersion.');
  if (version > SCHEMA_VERSION) {
    throw new ProjectFormatError(`This project was saved by a newer version (schema ${version}); this build reads up to ${SCHEMA_VERSION}.`);
  }
  while (version < SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) throw new ProjectFormatError(`No migration from schema ${version}.`);
    raw = step(raw);
    version++;
  }
  return normalize(raw);
}

/** Fills missing optional fields with defaults and checks the required structure. */
function normalize(raw: Raw): Project {
  const base = emptyProject();
  const p = raw as unknown as Project;
  for (const key of ['samples', 'devices', 'tracks', 'clips', 'scenes', 'order'] as const) {
    if (!Array.isArray(p[key])) throw new ProjectFormatError(`Field "${key}" must be a list.`);
  }
  return {
    ...base,
    ...p,
    schemaVersion: SCHEMA_VERSION,
    timing: { ...base.timing, ...p.timing },
    hardware: { ...base.hardware, ...p.hardware, echo: { ...base.hardware.echo, ...p.hardware?.echo } },
    loopOrderIndex: typeof p.loopOrderIndex === 'number' ? p.loopOrderIndex : 0,
    key: p.key ?? null,
    devices: p.devices.map(normalizeDevice),
    tracks: p.tracks.map((t: Track) => ({ ...TRACK_DEFAULTS, ...t })),
    scenes: p.scenes.map(normalizeScene),
  };
}

function normalizeDevice(d: Device): Device {
  return {
    ...DEVICE_DEFAULTS,
    ...d,
    release: { ...DEVICE_DEFAULTS.release, ...d.release },
    vibrato: d.vibrato ? { ...d.vibrato, fadeIn: d.vibrato.fadeIn ?? 0 } : null,
  };
}

function normalizeScene(scene: Scene): Scene {
  return {
    ...scene,
    slots: Array.isArray(scene.slots) ? scene.slots : [],
    key: scene.key ?? null,
    chords: Array.isArray(scene.chords) ? scene.chords : [],
    comments: Array.isArray(scene.comments) ? scene.comments : [],
  };
}
