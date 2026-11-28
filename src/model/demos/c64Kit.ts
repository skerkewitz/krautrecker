import { createSynthDevice, removeZone, SYNTH_PRESETS } from '../../ui/synthEdit';
import { mulberry32 } from '../../util/prng';
import { newDevice, newZone } from '../defaults';
import { drumSample, RATE } from '../demo';
import { int16ToBase64 } from '../../util/base64';
import { n, type ClipWriter } from '../songWriter';
import type { Device, Project, Sample, SynthWave } from '../types';

/**
 * The shared kit of the C64-style demo songs: drums that sound like a SID drum channel (a pitch
 * dropping tone with a noise burst), noise hi-hats, and synth devices from the presets, trimmed to
 * the octaves a song plays so the detuned saws do not fill the ARAM. Everything is deterministic.
 */

export const KICK = 36;
export const SNARE = 38;
export const HAT = 42;
export const HAT_OPEN = 46;

/** A silent one-shot: under a noise voice it only decides how long the noise may sound. */
function gateSample(id: string, name: string, seconds: number): Sample {
  const rate = 8000;
  return { id, name, pcm: int16ToBase64(new Int16Array(Math.round(seconds * rate))), sampleRate: rate, targetRate: rate, rootNote: 60, fineTune: 0, loop: { enabled: false, start: 0 } };
}

/** Kick, snare and the two noise gates. */
export function kitSamples(): Sample[] {
  let phase = 0;
  const kickNoise = mulberry32(0xc64);
  const snareNoise = mulberry32(0x5ad);
  return [
    // A SID kick: a triangle falling from 180 to 45 Hz, with a short noise click on top.
    drumSample(
      'smp_c64_kick',
      'C64 kick',
      0.3,
      (t) => {
        phase += (2 * Math.PI * (45 + 135 * Math.exp(-t * 32))) / RATE;
        const tri = (2 / Math.PI) * Math.asin(Math.sin(phase));
        const click = t < 0.006 ? (kickNoise() * 2 - 1) * (1 - t / 0.006) * 0.5 : 0;
        return tri * Math.exp(-t * 11) + click;
      },
      16000,
    ),
    // A SID snare: a noise burst over a short falling tone.
    drumSample(
      'smp_c64_snare',
      'C64 snare',
      0.2,
      (t) => (snareNoise() * 2 - 1) * Math.exp(-t * 17) * 0.9 + Math.sin(2 * Math.PI * (240 - 300 * t) * t) * Math.exp(-t * 40) * 0.7,
      16000,
    ),
    gateSample('smp_c64_gate_short', 'Gate short (noise)', 0.05),
    gateSample('smp_c64_gate_long', 'Gate long (noise)', 0.3),
  ];
}

/** Kick and snare on one voice, as on a SID drum channel: every hit cuts the one before. */
export function drumDevice(volume: number): Device {
  const d = newDevice('Drums', 'drum', [], 'dev_drums');
  d.zones = [
    { ...newZone('smp_c64_kick', [KICK, KICK]), fixedPitch: 60, chokeGroup: 1 },
    { ...newZone('smp_c64_snare', [SNARE, SNARE]), fixedPitch: 60, chokeGroup: 1 },
  ];
  d.maxVoices = 1;
  d.priority = 220;
  d.volume = volume;
  return d;
}

/** Hi-hats from the noise generator; the silent gate under each zone sets the length. */
export function hatDevice(volume: number, clock = 29): Device {
  const d = newDevice('Noise hats', 'drum', [], 'dev_hats');
  d.zones = [
    { ...newZone('smp_c64_gate_short', [HAT, HAT]), fixedPitch: 60, noise: clock, chokeGroup: 1, envelope: { attack: 15, decay: 7, sustainLevel: 0, sustainRate: 24 } },
    { ...newZone('smp_c64_gate_long', [HAT_OPEN, HAT_OPEN]), fixedPitch: 60, noise: clock, chokeGroup: 1, envelope: { attack: 15, decay: 5, sustainLevel: 2, sustainRate: 20 } },
  ];
  d.maxVoices = 1;
  d.priority = 210;
  d.volume = volume;
  return d;
}

/** A preset's waveform by name. */
export function preset(name: string): { wave: SynthWave; device?: Partial<Device> } {
  const p = SYNTH_PRESETS.find((x) => x.name === name);
  if (!p) throw new Error(`no synth preset ${name}`);
  return p;
}

/**
 * Adds a synth device that keeps only the waveforms rooted at `roots` (C1 = 24 ... C7 = 96). Their
 * zones are widened to cover the keyboard again, so a note outside them plays the nearest octave.
 */
export function addSynth(p: Project, id: string, name: string, wave: SynthWave, settings: Partial<Device>, roots: number[]): Project {
  const ids = { device: id, samples: [24, 36, 48, 60, 72, 84, 96].map((r) => `smp_${id.replace(/^dev_/, '')}_${r}`) };
  let q = createSynthDevice(p, name, wave, ids, settings).project;
  const device = () => q.devices.find((d) => d.id === id)!;
  const rootOf = (sampleId: string) => q.samples.find((s) => s.id === sampleId)!.rootNote;
  for (let i = device().zones.length - 1; i >= 0; i--) if (!roots.includes(rootOf(device().zones[i].sampleId))) q = removeZone(q, id, i);
  const zones = device().zones.map((z, i, all) => ({
    ...z,
    keyRange: [i === 0 ? 0 : rootOf(z.sampleId), i === all.length - 1 ? 127 : rootOf(all[i + 1].sampleId) - 1] as [number, number],
  }));
  return { ...q, devices: q.devices.map((d) => (d.id === id ? { ...d, zones } : d)) };
}

// ------------------------------------------------------------------ patterns

export const BAR = 16;

/** Chord symbols to the notes the arpeggiator holds (written an octave up by the songs as needed). */
export function chord(...names: string[]): number[] {
  return names.map(n);
}

/** Kick and snare hits of one bar: [line, note, volume]. */
export function beat(c: ClipWriter, bar: number, hits: [number, number, number][]): void {
  for (const [l, note, v] of hits) c.note(bar * BAR + l, 0, note, v);
}

/** Sixteenth hats with accents on the eighths; an open hat at `open` (or none). */
export function hats16(c: ClipWriter, bar: number, open: number | null = 14, step = 1): void {
  for (let l = 0; l < BAR; l += step) c.note(bar * BAR + l, 0, l === open ? HAT_OPEN : HAT, l % 4 === 0 ? 0x7f : l % 2 === 0 ? 0x5c : 0x3c);
}

/** One chord per bar for an arpeggiator or pad, starting at `bar`. */
export function chords(c: ClipWriter, progression: number[][], volume: number, shift = 0, firstBar = 0): ClipWriter {
  progression.forEach((ch, i) => c.chord((firstBar + i) * BAR, ch.map((x) => x + shift), volume));
  return c;
}

/** A bass bar from a pattern of [line, semitones above the root, volume]. */
export function bassBar(c: ClipWriter, bar: number, root: number, pattern: [number, number, number][]): void {
  for (const [l, step, v] of pattern) c.note(bar * BAR + l, 0, root + step, v);
}
