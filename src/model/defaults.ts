import { newId } from '../util/base64';
import type { Cell, Clip, Device, DeviceMode, Envelope, Project, Scene, Slot, Track, Zone } from './types';

/**
 * Version 2 added effect columns, release/GAIN, tremolo, noise, pitch modulation, track mix and the
 * loop point. Version 3 added the song key, chord markers and line comments. Version 4 replaced
 * patterns by song tracks, clips and scenes. Version 5 added synth waveforms (`Sample.synth`). Version 6 added track mute and solo.
 * Version 7 added PWM devices (`Device.pwm`, `SynthWave.pwm`).
 */
export const SCHEMA_VERSION = 7;

/** Instant attack, no decay, full sustain: the note holds until key-off. */
export const DEFAULT_ENVELOPE: Envelope = { attack: 15, decay: 7, sustainLevel: 7, sustainRate: 0 };

/**
 * Device fields with their neutral values: a device with only these behaves exactly like a
 * version-1 device. The migration fills them in for old projects.
 */
export const DEVICE_DEFAULTS: Pick<Device, 'gain' | 'release' | 'tremolo' | 'fineTune' | 'surround' | 'pitchModSource' | 'pwm'> = {
  gain: null,
  release: { mode: 'hardware', rate: 20 },
  tremolo: null,
  fineTune: 0,
  surround: false,
  pitchModSource: null,
  pwm: null,
};

/** Track mix fields with their neutral values. */
export const TRACK_DEFAULTS: Pick<Track, 'volume' | 'pan' | 'mute' | 'solo'> = { volume: 127, pan: 0, mute: false, solo: false };

export function newDevice(name: string, mode: DeviceMode = 'poly', zones: Zone[] = [], id = newId('dev')): Device {
  return {
    id,
    name,
    zones,
    mode,
    maxVoices: mode === 'drum' ? 4 : 3,
    priority: 128,
    volume: 100,
    pan: 0,
    envelope: { ...DEFAULT_ENVELOPE },
    ...DEVICE_DEFAULTS,
    release: { ...DEVICE_DEFAULTS.release },
    vibrato: null,
    arp: { rate: 3, direction: 'up', octaves: 1 },
    legatoPortamento: 0,
    echo: false,
  };
}

export function newZone(sampleId: string, keyRange: [number, number] = [0, 127]): Zone {
  return { sampleId, keyRange, volume: 127, pan: 0 };
}

export function emptyCells(lines: number, columns: number): (Cell | null)[][] {
  return Array.from({ length: lines }, () => Array.from({ length: columns }, () => null));
}

export function newTrack(name: string, deviceId: string | null, id = newId('trk')): Track {
  return { id, name, deviceId, ...TRACK_DEFAULTS };
}

export function newClip(trackId: string, name: string, lines: number, noteColumns = 1, id = newId('clp')): Clip {
  return { id, trackId, name, lines, noteColumns, cells: emptyCells(lines, noteColumns) };
}

export function newScene(name: string, lines: number, slots: Slot[] = [], id = newId('scn')): Scene {
  return { id, name, lines, slots, key: null, chords: [], comments: [] };
}

export function emptyProject(): Project {
  const scene = newScene('Scene 1', 64);
  return {
    schemaVersion: SCHEMA_VERSION,
    title: 'Untitled',
    author: '',
    timing: { bpm: 125, linesPerBeat: 4, ticksPerLine: 6 },
    samples: [],
    devices: [],
    tracks: [1, 2, 3, 4].map((n) => newTrack(`Track ${n}`, null)),
    clips: [],
    scenes: [scene],
    order: [scene.id],
    loopOrderIndex: 0,
    key: null,
    hardware: {
      reservedSfxVoices: 0,
      echo: { delay: 0, feedback: 0, volumeL: 0, volumeR: 0, fir: [127, 0, 0, 0, 0, 0, 0, 0], writeEnabled: true },
      mainVolumeL: 100,
      mainVolumeR: 100,
      driverReserve: 8192,
    },
    seed: 1,
  };
}
