import { describe, expect, it } from 'vitest';
import { compileSong } from '../compiler/compile';
import type { IR } from '../compiler/ir';
import { emptyCells, SCHEMA_VERSION } from '../model/defaults';
import { grooveProject } from '../model/demo';
import { demoProject } from '../model/demoSong';
import { clipLine } from '../model/song';
import type { Clip, Project, Scene, Slot, Track } from '../model/types';
import { base64ToInt16, int16ToBase64 } from '../util/base64';
import { parseProject, serializeProject } from './projectFile';
import { createSynthDevice, SYNTH_PRESETS, SYNTH_ROOTS } from '../ui/synthEdit';
import { parseWav } from './wav';

/**
 * What a schema-3 file of this project looked like: one pattern per scene, one pattern track per
 * song track, holding the clip as the scene plays it (looped or cut) and the slot's mix as header.
 */
function asSchema3(project: Project): Record<string, any> {
  const raw = JSON.parse(serializeProject(project));
  const tracks: Track[] = raw.tracks;
  const clips = new Map<string, Clip>(raw.clips.map((c: Clip) => [c.id, c]));
  raw.schemaVersion = 3;
  raw.patterns = raw.scenes.map((s: Scene) => ({
    id: s.id,
    name: s.name,
    lines: s.lines,
    key: s.key,
    chords: s.chords,
    comments: s.comments.map(({ trackId, ...c }) => ({ ...c, track: trackId === null ? null : tracks.findIndex((t) => t.id === trackId) })),
    tracks: tracks.map((t) => {
      const slot: Slot | undefined = s.slots.find((x) => x.trackId === t.id);
      const clip = slot?.clipId ? clips.get(slot.clipId) : undefined;
      return {
        deviceId: t.deviceId,
        noteColumns: clip?.noteColumns ?? 1,
        volume: slot?.volume ?? t.volume,
        pan: slot?.pan ?? t.pan,
        transpose: slot?.transpose ?? 0,
        cells: clip ? Array.from({ length: s.lines }, (_, l) => structuredClone(clip.cells[clipLine(clip, l)])) : emptyCells(s.lines, 1),
      };
    }),
  }));
  delete raw.tracks;
  delete raw.clips;
  delete raw.scenes;
  return raw;
}

/** The IR without source references (their clip fields name clips, which a migration renames). */
function events(ir: IR): string {
  return JSON.stringify({ ...ir, diagnostics: ir.diagnostics.map((d) => d.message) }, (k, v) => (k === 'source' ? undefined : v));
}

describe('project file', () => {
  it('save and reload gives an identical project and identical IR', () => {
    const project = grooveProject();
    const reloaded = parseProject(serializeProject(project));
    expect(reloaded).toEqual(project);
    expect(JSON.stringify(compileSong(reloaded))).toBe(JSON.stringify(compileSong(project)));
  });

  it('saves a synth device as its oscillator settings only, and plays it the same after loading', () => {
    const { project, deviceId } = createSynthDevice(grooveProject(), 'Pad', SYNTH_PRESETS[6].wave, { device: 'dev_pad', samples: SYNTH_ROOTS.map((r) => `smp_pad_${r}`) });
    project.tracks[0] = { ...project.tracks[0], deviceId };
    const json = serializeProject(project);
    const reloaded = parseProject(json);
    expect(reloaded).toEqual(project);
    expect(reloaded.samples.filter((s) => s.synth).every((s) => s.pcm === '')).toBe(true);
    expect(JSON.stringify(compileSong(reloaded))).toBe(JSON.stringify(compileSong(project)));
  });

  it('loads a schema 4 file unchanged apart from its version', () => {
    const project = grooveProject();
    const reloaded = parseProject(JSON.stringify({ ...JSON.parse(serializeProject(project)), schemaVersion: 4 }));
    expect(reloaded).toEqual(project);
  });

  it('migrates a schema 7 arp with the random direction to up', () => {
    const project = grooveProject();
    const raw = JSON.parse(serializeProject(project));
    raw.schemaVersion = 7;
    raw.devices[0].arp.direction = 'random';
    const migrated = parseProject(JSON.stringify(raw));
    expect(migrated.devices[0].arp.direction).toBe('up');
    expect(migrated.devices.slice(1)).toEqual(project.devices.slice(1));
  });

  it('rejects files from a newer schema and files without a version', () => {
    expect(() => parseProject(JSON.stringify({ ...grooveProject(), schemaVersion: SCHEMA_VERSION + 1 }))).toThrow(/newer/);
    expect(() => parseProject('{"title":"x"}')).toThrow(/schemaVersion/);
  });

  it('fills missing optional settings with defaults', () => {
    const raw = JSON.parse(serializeProject(grooveProject()));
    delete raw.hardware.effectsReserve;
    expect(parseProject(JSON.stringify(raw)).hardware.effectsReserve).toBe(0);
  });

  it('migrates schema 8: the driver reserve goes, the effects reserve starts at 0', () => {
    const raw = JSON.parse(serializeProject(grooveProject()));
    raw.schemaVersion = 8;
    delete raw.hardware.effectsReserve;
    raw.hardware.driverReserve = 12288;
    const migrated = parseProject(JSON.stringify(raw));
    expect(migrated.hardware.effectsReserve).toBe(0);
    expect('driverReserve' in migrated.hardware).toBe(false);
  });

  it('migrates a schema 1 project: effect lists, main volume L/R, neutral new fields, same IR', () => {
    // Build what a version-1 file looked like from the current demo.
    const v2 = grooveProject();
    const v1 = asSchema3(v2);
    v1.schemaVersion = 1;
    v1.hardware.mainVolume = v1.hardware.mainVolumeL;
    delete v1.hardware.mainVolumeL;
    delete v1.hardware.mainVolumeR;
    delete v1.hardware.echo.writeEnabled;
    delete v1.loopOrderIndex;
    for (const d of v1.devices) {
      for (const k of ['gain', 'release', 'tremolo', 'fineTune', 'surround', 'pitchModSource']) delete d[k];
      if (d.vibrato) delete d.vibrato.fadeIn;
    }
    for (const pat of v1.patterns) {
      delete pat.key;
      delete pat.chords;
      delete pat.comments;
      for (const t of pat.tracks) {
        delete t.volume;
        delete t.pan;
        delete t.transpose;
        for (const row of t.cells) for (const cell of row) if (cell?.fx) cell.fx = cell.fx[0];
      }
    }
    const migrated = parseProject(JSON.stringify(v1));
    expect(migrated).toEqual(v2);
    expect(JSON.stringify(compileSong(migrated))).toBe(JSON.stringify(compileSong(v2)));
  });

  it('migrates a schema 3 project to tracks, clips and scenes that play the same', () => {
    const demo = demoProject();
    const migrated = parseProject(JSON.stringify(asSchema3(demo)));
    // Every pattern becomes a scene of the same ID, and every non-empty pattern track its own clip.
    expect(migrated.scenes.map((s) => s.id)).toEqual(demo.scenes.map((s) => s.id));
    expect(migrated.order).toEqual(demo.order);
    expect(migrated.tracks.map((t) => [t.name, t.deviceId])).toEqual(demo.tracks.map((t, i) => [t.deviceId ? t.name : `Track ${i + 1}`, t.deviceId]));
    expect(migrated.clips.length).toBe(demo.scenes.reduce((n, s) => n + s.slots.filter((x) => x.clipId).length, 0));
    // The most common header becomes the track's mix; the rest stays as slot overrides.
    expect(migrated.tracks[1].volume).toBe(100);
    const lane = migrated.scenes.find((s) => s.id === 'scn_lane')!;
    expect(lane.slots.find((x) => x.trackId === migrated.tracks[3].id)).toMatchObject({ volume: 88 });
    const valley = migrated.scenes.find((s) => s.id === 'scn_valley')!;
    expect(valley.slots.find((x) => x.trackId === migrated.tracks[2].id)).toMatchObject({ transpose: 5 });
    expect(events(compileSong(migrated))).toBe(events(compileSong(demo)));
  });

  it('keeps line comments on their track', () => {
    const p = grooveProject();
    p.scenes[0].comments = [{ id: 'c', line: 3, trackId: 'trk_2', text: 'bass' }];
    const migrated = parseProject(JSON.stringify(asSchema3(p)));
    expect(migrated.scenes[0].comments).toEqual([{ id: 'c', line: 3, trackId: 'trk_2', text: 'bass' }]);
  });

  it('stores PCM losslessly as base64', () => {
    const pcm = Int16Array.from([0, 1, -1, 32767, -32768, 12345, -54]);
    expect(Array.from(base64ToInt16(int16ToBase64(pcm)))).toEqual(Array.from(pcm));
  });
});

function wav(channels: number, rate: number, bits: number, frames: number[][], format = 1, smplLoop?: number): ArrayBuffer {
  const bytes = bits / 8;
  const dataLen = frames.length * channels * bytes;
  const smplLen = smplLoop !== undefined ? 8 + 36 + 24 : 0;
  const buf = new ArrayBuffer(12 + 24 + 8 + dataLen + smplLen);
  const v = new DataView(buf);
  const tag = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, buf.byteLength - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, format, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * bytes, true);
  v.setUint16(32, channels * bytes, true);
  v.setUint16(34, bits, true);
  tag(36, 'data');
  v.setUint32(40, dataLen, true);
  let o = 44;
  for (const f of frames) {
    for (const s of f) {
      if (bits === 16) v.setInt16(o, s, true);
      else if (bits === 8) v.setUint8(o, s);
      else if (bits === 32 && format === 3) v.setFloat32(o, s, true);
      o += bytes;
    }
  }
  if (smplLoop !== undefined) {
    tag(o, 'smpl');
    v.setUint32(o + 4, 36 + 24, true);
    v.setUint32(o + 8 + 28, 1, true);
    v.setUint32(o + 8 + 36 + 8, smplLoop, true);
  }
  return buf;
}

describe('WAV reader', () => {
  it('reads 16-bit mono with its original rate', () => {
    const a = parseWav(wav(1, 22050, 16, [[16384], [-16384], [0]]));
    expect(a.sampleRate).toBe(22050);
    expect(Array.from(a.data)).toEqual([0.5, -0.5, 0]);
  });

  it('mixes stereo to mono', () => {
    const a = parseWav(wav(2, 44100, 16, [[16384, 0], [-16384, -16384]]));
    expect(Array.from(a.data)).toEqual([0.25, -0.5]);
  });

  it('reads 8-bit unsigned and 32-bit float', () => {
    expect(Array.from(parseWav(wav(1, 8000, 8, [[128], [192]])).data)).toEqual([0, 0.5]);
    expect(Array.from(parseWav(wav(1, 8000, 32, [[0.25], [-1]], 3)).data)).toEqual([0.25, -1]);
  });

  it('reads the loop start from a smpl chunk', () => {
    expect(parseWav(wav(1, 32000, 16, [[0], [1], [2], [3]], 1, 2)).loopStart).toBe(2);
  });

  it('rejects non-WAV data', () => {
    expect(() => parseWav(new ArrayBuffer(20))).toThrow();
  });
});
