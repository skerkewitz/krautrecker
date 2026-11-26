import { describe, expect, it } from 'vitest';
import { compileSong } from '../compiler/compile';
import { fixture } from '../compiler/fixtures';
import type { KeyOnEvent } from '../compiler/ir';
import type { SynthWave, Waveform } from '../model/types';
import { createSynthDevice, SYNTH_PRESETS, SYNTH_ROOTS } from '../ui/synthEdit';
import { buildSample } from './sampleBuild';
import { noteFrequency, renderSynth } from './synth';

const wave = (w: Waveform, patch: Partial<SynthWave> = {}): SynthWave => ({ osc1: { wave: w, width: 25 }, osc2: null, brightness: 100, ...patch });

/** Amplitude of the component with `k` cycles in the loop (a single DFT bin). */
function bin(pcm: Int16Array, k: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < pcm.length; i++) {
    re += pcm[i] * Math.cos((2 * Math.PI * k * i) / pcm.length);
    im -= pcm[i] * Math.sin((2 * Math.PI * k * i) / pcm.length);
  }
  return (2 * Math.hypot(re, im)) / pcm.length;
}

describe('renderSynth', () => {
  it('makes a loop of whole 16-sample blocks that sounds at the root note', () => {
    for (const root of [24, 45, 60, 81, 96]) {
      for (const w of ['sine', 'saw', 'pulse'] as const) {
        const r = renderSynth(wave(w), root);
        expect(r.pcm.length % 16).toBe(0);
        expect((r.rate * r.cycles) / r.pcm.length).toBeCloseTo(noteFrequency(root), 6);
      }
    }
  });

  it('gives each wave its harmonic series', () => {
    const sine = renderSynth(wave('sine'), 48).pcm;
    expect(bin(sine, 2) / bin(sine, 1)).toBeLessThan(0.001);
    const saw = renderSynth(wave('saw'), 48).pcm;
    expect(bin(saw, 2) / bin(saw, 1)).toBeCloseTo(1 / 2, 2);
    expect(bin(saw, 3) / bin(saw, 1)).toBeCloseTo(1 / 3, 2);
    const square = renderSynth(wave('square'), 48).pcm;
    expect(bin(square, 2) / bin(square, 1)).toBeLessThan(0.001);
    expect(bin(square, 3) / bin(square, 1)).toBeCloseTo(1 / 3, 2);
    const triangle = renderSynth(wave('triangle'), 48).pcm;
    expect(bin(triangle, 3) / bin(triangle, 1)).toBeCloseTo(1 / 9, 2);
    // A pulse of 25 % lacks every fourth harmonic.
    const pulse = renderSynth(wave('pulse'), 48).pcm;
    expect(bin(pulse, 4) / bin(pulse, 1)).toBeLessThan(0.001);
    expect(bin(pulse, 2) / bin(pulse, 1)).toBeGreaterThan(0.5);
  });

  it('is identical for the same settings', () => {
    const w = SYNTH_PRESETS.find((p) => p.name === 'Detuned saws')!.wave;
    expect(renderSynth(w, 57).pcm).toEqual(renderSynth(w, 57).pcm);
  });

  it('keeps every partial clean up to an octave above the root', () => {
    for (const root of SYNTH_ROOTS) {
      const built = buildSample({ id: `s${root}`, name: '', synth: wave('saw'), pcm: '', sampleRate: 32000, targetRate: 32000, rootNote: root, fineTune: 0, loop: { enabled: true, start: 0 } });
      expect(built.highestFrequency! * 2).toBeLessThan(16000);
    }
  });

  it('lets brightness take away the upper harmonics', () => {
    const bright = renderSynth(wave('saw'), 48).pcm;
    const dark = renderSynth(wave('saw', { brightness: 40 }), 48).pcm;
    expect(bin(dark, 40) / bin(dark, 1)).toBeLessThan((bin(bright, 40) / bin(bright, 1)) * 0.1);
  });

  it('mixes a second oscillator an octave below by putting two cycles into the loop', () => {
    const r = renderSynth(wave('saw', { osc2: { wave: 'sine', width: 50, octave: -1, level: 100, detune: 0 } }), 60);
    expect(r.cycles).toBe(2);
    expect(bin(r.pcm, 1)).toBeGreaterThan(bin(r.pcm, 2) * 0.5);
  });

  it('detunes the second oscillator with a longer loop', () => {
    const r = renderSynth(wave('saw', { osc2: { wave: 'saw', width: 50, octave: 0, level: 100, detune: 12 } }), 60);
    expect(Math.abs(r.detune! - 12)).toBeLessThan(0.2);
    expect(r.pcm.length).toBeLessThanOrEqual(8192);
    expect((r.rate * r.cycles) / r.pcm.length).toBeCloseTo(noteFrequency(60), 6);
    // Low down the loop cannot hold a slow beat, so the detune gets coarser rather than the loop longer.
    const low = renderSynth(wave('saw', { osc2: { wave: 'saw', width: 50, octave: 0, level: 100, detune: 5 } }), 24);
    expect(low.pcm.length).toBeLessThanOrEqual(8192);
    expect(low.rate).toBeGreaterThan(3900);
    expect(low.detune!).toBeGreaterThan(5);
  });
});

describe('synth devices in the compiler', () => {
  it('play in tune and without aliasing over the whole keyboard', () => {
    const notes = [24, 30, 41, 47, 55, 60, 66, 71, 79, 90, 100, 107];
    const p = fixture([], () => {}, notes.length);
    const { project, deviceId } = createSynthDevice(p, 'Saw', SYNTH_PRESETS[2].wave, { device: 'dev_saw', samples: SYNTH_ROOTS.map((r) => `smp_saw_${r}`) });
    project.tracks = [{ id: 'trk_1', name: 'Saw', deviceId, volume: 127, pan: 0, mute: false, solo: false }];
    const cells = Array.from({ length: notes.length }, (_, l) => [{ note: notes[l] }]);
    project.clips = [{ id: 'clp_1', trackId: 'trk_1', name: '', lines: notes.length, noteColumns: 1, cells }];
    project.scenes = [{ ...project.scenes[0], lines: notes.length, slots: [{ trackId: 'trk_1', clipId: 'clp_1' }] }];

    const ir = compileSong(project);
    expect(ir.diagnostics.filter((d) => d.kind === 'aliasing' || d.kind === 'detune' || d.kind === 'noZone')).toEqual([]);
    const keyOns = ir.voices.flat().filter((e): e is KeyOnEvent => e.type === 'keyOn');
    expect(keyOns.map((k) => k.note).sort((a, b) => a - b)).toEqual(notes);
    for (const k of keyOns) {
      const root = Math.max(24, Math.min(96, k.note - (k.note % 12)));
      const built = buildSample(project.samples.find((s) => s.rootNote === root && s.synth)!);
      const ideal = 0x1000 * (built.effectiveRate / 32000) * Math.pow(2, (k.note - root) / 12);
      expect(Math.abs(k.pitch - ideal)).toBeLessThanOrEqual(0.5);
      expect(k.clamped).toBeFalsy();
    }
  });
});
