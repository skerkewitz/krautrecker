import { newDevice, newZone } from '../model/defaults';
import { noteName } from '../model/notes';
import type { Device, Project, Pwm, Sample, SynthWave } from '../model/types';
import { newId } from '../util/base64';

/**
 * Synth devices: a device whose zones play synth waveforms, one per octave. The oscillator
 * settings live on those samples (`Sample.synth`); the device panel edits them on all of a
 * device's synth samples at once, so the device behaves like one synthesizer.
 */

/** PWM settings a device starts with when PWM is switched on. */
export const DEFAULT_PWM: Pwm = { mode: 'bounded', start: 50, rate: 1.5, min: 15, max: 85 };

/** A preset: the waveform, and device settings that differ from a new device's. */
export const SYNTH_PRESETS: { name: string; wave: SynthWave; device?: Partial<Device> }[] = [
  { name: 'Sine', wave: { osc1: { wave: 'sine', width: 50 }, osc2: null, brightness: 100 } },
  { name: 'Triangle', wave: { osc1: { wave: 'triangle', width: 50 }, osc2: null, brightness: 100 } },
  { name: 'Saw', wave: { osc1: { wave: 'saw', width: 50 }, osc2: null, brightness: 100 } },
  { name: 'Square', wave: { osc1: { wave: 'square', width: 50 }, osc2: null, brightness: 100 } },
  { name: 'Pulse', wave: { osc1: { wave: 'pulse', width: 25 }, osc2: null, brightness: 100 } },
  { name: 'Saw + sub', wave: { osc1: { wave: 'saw', width: 50 }, osc2: { wave: 'square', width: 50, octave: -1, level: 60, detune: 0 }, brightness: 70 } },
  { name: 'Detuned saws', wave: { osc1: { wave: 'saw', width: 50 }, osc2: { wave: 'saw', width: 50, octave: 0, level: 100, detune: 12 }, brightness: 80 } },
  {
    name: 'PWM lead',
    wave: { osc1: { wave: 'pulse', width: 50 }, osc2: null, brightness: 90, pwm: true },
    // Two voices peak at up to twice one voice: volume 64 keeps a full-volume note out of the voice mix's clamp.
    device: { mode: 'mono', volume: 64, pwm: { ...DEFAULT_PWM }, vibrato: { depth: 0.15, rate: 24, delay: 24, fadeIn: 24 } },
  },
];

/** Root notes of a new synth's samples: C1 to C7, one per octave. */
export const SYNTH_ROOTS = [24, 36, 48, 60, 72, 84, 96];

export function newSynthSample(name: string, rootNote: number, wave: SynthWave, id = newId('smp')): Sample {
  return {
    id,
    name,
    synth: structuredClone(wave),
    pcm: '',
    sampleRate: 32000,
    targetRate: 32000,
    rootNote,
    fineTune: 0,
    loop: { enabled: true, start: 0 },
  };
}

/** Adds a device (poly unless `settings` say otherwise) covering the keyboard with one synth sample per octave. */
export function createSynthDevice(
  p: Project,
  name: string,
  wave: SynthWave,
  ids?: { device: string; samples: string[] },
  settings: Partial<Device> = {},
): { project: Project; deviceId: string } {
  const samples = SYNTH_ROOTS.map((root, i) => newSynthSample(`${name} ${noteName(root)}`, root, wave, ids?.samples[i]));
  const zones = samples.map((s, i) => {
    const low = i === 0 ? 0 : s.rootNote;
    const high = i === samples.length - 1 ? 127 : s.rootNote + 11;
    return newZone(s.id, [low, high]);
  });
  const device = { ...newDevice(name, settings.mode ?? 'poly', zones, ids?.device), ...structuredClone(settings) };
  return { project: { ...p, samples: [...p.samples, ...samples], devices: [...p.devices, device] }, deviceId: device.id };
}

/** The synth samples a device's zones play, in zone order. */
export function synthSamplesOf(p: Project, device: Device): Sample[] {
  const ids = new Set(device.zones.map((z) => z.sampleId));
  return p.samples.filter((s) => s.synth && ids.has(s.id));
}

/** The oscillator settings a device shows: those of its first synth sample, or null. */
export function deviceSynth(p: Project, device: Device): SynthWave | null {
  return synthSamplesOf(p, device)[0]?.synth ?? null;
}

/** Sets the oscillator settings on every synth sample of a device. */
export function setDeviceSynth(p: Project, deviceId: string, wave: SynthWave): Project {
  const device = p.devices.find((d) => d.id === deviceId);
  if (!device) return p;
  const ids = new Set(synthSamplesOf(p, device).map((s) => s.id));
  if (ids.size === 0) return p;
  return { ...p, samples: p.samples.map((s) => (ids.has(s.id) ? { ...s, synth: structuredClone(wave) } : s)) };
}

/**
 * Switches a device's PWM on with these settings, or off (null). Its synth waveforms follow: with
 * PWM they hold the saw that two voices combine into the pulse, without it the static pulse again.
 */
export function setDevicePwm(p: Project, deviceId: string, pwm: Pwm | null): Project {
  const device = p.devices.find((d) => d.id === deviceId);
  if (!device) return p;
  const ids = new Set(synthSamplesOf(p, device).map((s) => s.id));
  return {
    ...p,
    devices: p.devices.map((d) => (d.id === deviceId ? { ...d, pwm: pwm && { ...pwm } } : d)),
    samples: p.samples.map((s) => (ids.has(s.id) ? { ...s, synth: withPwm(s.synth!, pwm !== null) } : s)),
  };
}

/** A waveform with the PWM saw flag set or removed. */
export function withPwm(wave: SynthWave, on: boolean): SynthWave {
  if (on) return { ...wave, pwm: true };
  const { pwm: _, ...rest } = wave;
  return rest;
}

/**
 * Copies a device. Its synth samples are copied too, because they are the copy's oscillator:
 * shared samples would make an edit of one synth change the other.
 */
export function duplicateDevice(p: Project, deviceId: string, newIds: () => string = () => newId('smp'), deviceIdOfCopy = newId('dev')): { project: Project; deviceId: string } {
  const device = p.devices.find((d) => d.id === deviceId);
  if (!device) return { project: p, deviceId };
  const copies = new Map(synthSamplesOf(p, device).map((s) => [s.id, { ...structuredClone(s), id: newIds() }]));
  const copy: Device = {
    ...structuredClone(device),
    id: deviceIdOfCopy,
    name: `${device.name} copy`,
    zones: device.zones.map((z) => ({ ...z, sampleId: copies.get(z.sampleId)?.id ?? z.sampleId })),
  };
  return { project: { ...p, samples: [...p.samples, ...copies.values()], devices: [...p.devices, copy] }, deviceId: copy.id };
}

/** Removes a zone, and its synth waveform when no zone plays it any more. */
export function removeZone(p: Project, deviceId: string, index: number): Project {
  const device = p.devices.find((d) => d.id === deviceId);
  const zone = device?.zones[index];
  if (!device || !zone) return p;
  const devices = p.devices.map((d) => (d.id === deviceId ? { ...d, zones: d.zones.filter((_, i) => i !== index) } : d));
  const orphan = p.samples.find((s) => s.id === zone.sampleId && s.synth) && !devices.some((d) => d.zones.some((z) => z.sampleId === zone.sampleId));
  return { ...p, devices, samples: orphan ? p.samples.filter((s) => s.id !== zone.sampleId) : p.samples };
}

/**
 * Deletes a device: its tracks fall silent, devices it modulated lose their source, and synth
 * samples that no other device plays go with it, since they exist only as its oscillator.
 */
export function deleteDevice(p: Project, deviceId: string): Project {
  const device = p.devices.find((d) => d.id === deviceId);
  if (!device) return p;
  const devices = p.devices.filter((d) => d.id !== deviceId).map((d) => (d.pitchModSource === deviceId ? { ...d, pitchModSource: null } : d));
  const stillUsed = new Set(devices.flatMap((d) => d.zones.map((z) => z.sampleId)));
  const orphans = new Set(synthSamplesOf(p, device).filter((s) => !stillUsed.has(s.id)).map((s) => s.id));
  return {
    ...p,
    devices,
    samples: p.samples.filter((s) => !orphans.has(s.id)),
    tracks: p.tracks.map((t) => (t.deviceId === deviceId ? { ...t, deviceId: null } : t)),
  };
}
