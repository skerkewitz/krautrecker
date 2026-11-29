import { describe, expect, it } from 'vitest';
import { BRR_BLOCK_BYTES, decodeBlock } from '../brr/brr';
import { buildSample } from '../brr/sampleBuild';
import { driverSong } from '../driver/ops';
import { noteFrequency, renderSynth } from '../brr/synth';
import { LivePlayer, liveSetupFor } from '../dsp/live';
import { SDsp } from '../dsp/sdsp';
import { Sequencer } from '../dsp/sequencer';
import { DSP_RATE } from '../dsp/tables';
import { emptyProject, newTrack } from '../model/defaults';
import { migrate } from '../model/schema';
import type { Device, Project, Pwm } from '../model/types';
import { createSynthDevice, DEFAULT_PWM, SYNTH_PRESETS, SYNTH_ROOTS } from '../ui/synthEdit';
import { compileSong } from './compile';
import { addTrack, clipWith, device, fixture, type CellSpec } from './fixtures';
import { MAX_PITCH } from './instrument';
import type { IR, KeyOnEvent, VoiceEvent } from './ir';
import { pwmLoop, pwmOffset, pwmRateAsPlayed } from './pwm';
import { songTempoMap } from './tempoMap';

const PRESET = SYNTH_PRESETS.find((p) => p.name === 'PWM lead')!;
const SAMPLE_IDS = SYNTH_ROOTS.map((r) => `smp_pwm_${r}`);
/** Samples per tick at 125 BPM, 4 lines per beat, 6 ticks per line. */
const TICK = 640;

/** Adds the PWM lead preset as device `dev_pwm` (no vibrato unless asked) to a project. */
function addPwmDevice(p: Project, pwm: Partial<Pwm> = {}, settings: Partial<Device> = {}): Project {
  return createSynthDevice(p, 'PWM', PRESET.wave, { device: 'dev_pwm', samples: SAMPLE_IDS }, { ...PRESET.device, vibrato: null, ...settings, pwm: { ...DEFAULT_PWM, ...pwm } }).project;
}

/** A song whose only track plays the PWM lead. */
function pwmSong(cells: CellSpec[], pwm: Partial<Pwm> = {}, settings: Partial<Device> = {}, lines = 16): Project {
  const project = addPwmDevice(fixture([], () => {}, lines), pwm, settings);
  project.tracks = [newTrack('PWM', 'dev_pwm', 'trk_1')];
  project.clips = [clipWith('trk_1', 'clp_1', lines, 1, cells)];
  project.scenes = [{ ...project.scenes[0], lines, slots: [{ trackId: 'trk_1', clipId: 'clp_1' }] }];
  return project;
}

const keyOns = (lane: VoiceEvent[]) => lane.filter((e): e is KeyOnEvent => e.type === 'keyOn');

/** The pitch register of a lane at every tick, from its key-ons and pitch changes. */
function pitchPerTick(ir: IR, lane: VoiceEvent[]): number[] {
  const out = new Array<number>(ir.totalTicks).fill(0);
  let pitch = 0;
  let i = 0;
  for (let t = 0; t < ir.totalTicks; t++) {
    while (i < lane.length && lane[i].tick === t) {
      const e = lane[i++];
      if (e.type === 'keyOn' || e.type === 'setPitch') pitch = e.pitch;
    }
    out[t] = pitch;
  }
  return out;
}

/** Renders a project through the real playback path; `dsp` reports the clamps. */
function render(project: Project, samples: number, dsp = new SDsp()): Float32Array {
  const ir = compileSong(project);
  dsp.setSamples(project.samples.map((s) => buildSample(s)).map((b) => ({ brr: b.brr, loopBlock: b.loopBlock })));
  const seq = new Sequencer(dsp);
  seq.load(ir);
  seq.play(0, null, false);
  const l = new Float32Array(samples);
  seq.render(l, new Float32Array(samples), 0, samples);
  return l;
}

/** The pulse width around output sample `at`: the share of samples above the middle of the swing, over a few cycles. */
function widthAt(out: Float32Array, at: number, period: number): number {
  const n = Math.round(period * 4);
  const win = out.subarray(at, at + n);
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of win) {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  const mid = (lo + hi) / 2;
  return win.filter((x) => x > mid).length / win.length;
}

describe('PWM saws', () => {
  it('hold one cycle in whole quarters of the loop, short enough for the top note of their octave', () => {
    for (const root of SYNTH_ROOTS) {
      const r = renderSynth(PRESET.wave, root);
      expect(r.cycles).toBe(1);
      expect(r.pcm.length % (root >= 96 ? 32 : 64)).toBe(0);
      const topPitch = (0x1000 * r.rate * Math.pow(2, 11 / 12)) / DSP_RATE;
      expect(topPitch).toBeLessThanOrEqual(MAX_PITCH);
      expect((r.rate * r.cycles) / r.pcm.length).toBeCloseTo(noteFrequency(root), 6);
    }
    // C4: 122 samples per cycle at 32 kHz round to a 128-sample loop, whose quarters are blocks 2, 4 and 6.
    const c4 = renderSynth(PRESET.wave, 60);
    expect(c4.pcm.length).toBe(128);
    expect(c4.starts).toEqual([32, 64, 96]);
    // The top octave has 2 blocks: every start width plays as 50 %.
    expect(renderSynth(PRESET.wave, 96).starts).toEqual([16]);
  });

  it('decode the same from a start block with no history as when played through, so the second voice starts clean', () => {
    for (const root of [36, 60, 96]) {
      const built = buildSample({ id: `s${root}`, name: '', synth: PRESET.wave, pcm: '', sampleRate: 32000, targetRate: 32000, rootNote: root, fineTune: 0, loop: { enabled: true, start: 0 } });
      const blocks = built.length / 16;
      const through = new Int16Array(built.length);
      const hist = { p1: 0, p2: 0 };
      for (let b = 0; b < blocks; b++) decodeBlock(built.brr, b * BRR_BLOCK_BYTES, hist, through, b * 16);
      for (const start of renderSynth(PRESET.wave, root).starts) {
        const cold = new Int16Array(built.length);
        const h = { p1: 0, p2: 0 };
        for (let b = start / 16; b < blocks; b++) decodeBlock(built.brr, b * BRR_BLOCK_BYTES, h, cold, b * 16);
        expect(cold.subarray(start)).toEqual(through.subarray(start));
      }
    }
  });
});

describe('a PWM note in the compiler', () => {
  it('keys on two voices together: the second inverted, started half a cycle later and detuned by d', () => {
    const ir = compileSong(pwmSong([[0, 0, { note: 60, volume: 100 }], [8, 0, { note: 'OFF' }]], { mode: 'free', start: 50, rate: 2 }));
    const [a] = keyOns(ir.voices[0]);
    const [b] = keyOns(ir.voices[1]);
    const loop = pwmLoop(compileSampleFor(ir, b));
    expect(b.tick).toBe(a.tick);
    expect(b.pairVoice).toBe(true);
    expect(a.pairVoice).toBeUndefined();
    expect(b.sampleSlot).toBe(a.sampleSlot);
    expect(b.startBlock).toBe(loop / 32);
    expect([b.volL, b.volR]).toEqual([-a.volL, -a.volR]);
    expect(b.pitch - a.pitch).toBe(pwmOffset({ ...DEFAULT_PWM, mode: 'free', rate: 2 }, loop));
    // Both voices release on the same tick.
    const offs = [0, 1].map((v) => ir.voices[v].filter((e) => e.type === 'keyOff').map((e) => e.tick));
    expect(offs[0]).toEqual([48]);
    expect(offs[1]).toEqual(offs[0]);
    expect(ir.diagnostics.filter((d) => d.kind.startsWith('pwm'))).toEqual([]);
  });

  it('keeps the second voice d above the first through vibrato and slides, so the sweep rate stays the same', () => {
    const cells: CellSpec[] = [[0, 0, { note: 60, fx: [{ type: 'vibrato', value: 0x84 }] }], [4, 0, { fx: [{ type: 'slideUp', value: 0x20 }] }]];
    const ir = compileSong(pwmSong(cells, { mode: 'free', rate: 1 }));
    const a = pitchPerTick(ir, ir.voices[0]);
    const b = pitchPerTick(ir, ir.voices[1]);
    expect(new Set(a).size).toBeGreaterThan(5);
    const d = b[0] - a[0];
    expect(d).toBeGreaterThan(0);
    for (let t = 0; t < ir.totalTicks; t++) expect(b[t] - a[t]).toBe(d);
  });

  it('turns a bounded sweep at its bounds, so the width stays inside them', () => {
    const lines = 64;
    const pwm = { mode: 'bounded' as const, start: 50, rate: 4, min: 20, max: 80 };
    const ir = compileSong(pwmSong([[0, 0, { note: 60 }]], pwm, {}, lines));
    const b0 = keyOns(ir.voices[1])[0];
    const loop = pwmLoop(compileSampleFor(ir, b0));
    const a = pitchPerTick(ir, ir.voices[0]);
    const b = pitchPerTick(ir, ir.voices[1]);
    const d = pwmOffset(pwm, loop);
    const step = (d * TICK) / 0x1000;
    let offset = b0.startBlock! * 16;
    let turns = 0;
    for (let t = 0; t < ir.totalTicks; t++) {
      expect(Math.abs(b[t] - a[t])).toBe(d);
      if (t > 0 && b[t] - a[t] !== b[t - 1] - a[t - 1]) turns++;
      offset += ((b[t] - a[t]) * TICK) / 0x1000;
      expect(offset).toBeGreaterThanOrEqual(0.2 * loop - step / 2 - 1e-9);
      expect(offset).toBeLessThanOrEqual(0.8 * loop + step / 2 + 1e-9);
    }
    // 64 lines at 125 BPM last 7.7 s: at 4 Hz that is about 30 cycles, two turns each.
    const seconds = (ir.totalTicks * TICK) / DSP_RATE;
    expect(turns).toBeGreaterThan(2 * seconds * pwmRateAsPlayed(pwm, loop) - 3);
  });

  it('keeps a bounded sweep inside its bounds across a tempo change', () => {
    const lines = 64;
    const pwm = { mode: 'bounded' as const, start: 50, rate: 4, min: 20, max: 80 };
    // The tempo halves the tick at line 16 (250 BPM, 320 samples) and slows to 80 BPM at line 40.
    const cells: CellSpec[] = [[0, 0, { note: 60 }], [16, 0, { fx: [{ type: 'tempo', value: 250 }] }], [40, 0, { fx: [{ type: 'tempo', value: 80 }] }]];
    const ir = compileSong(pwmSong(cells, pwm, {}, lines));
    const tempo = songTempoMap(ir.timing.bpm, ir.timing.linesPerBeat, ir.timing.ticksPerLine, ir.global.filter((e) => e.type === 'tempo'), ir.totalTicks);
    const b0 = keyOns(ir.voices[1])[0];
    const loop = pwmLoop(compileSampleFor(ir, b0));
    const a = pitchPerTick(ir, ir.voices[0]);
    const b = pitchPerTick(ir, ir.voices[1]);
    const d = pwmOffset(pwm, loop);
    let offset = b0.startBlock! * 16;
    for (let t = 0; t < ir.totalTicks; t++) {
      const spt = tempo.samplesPerTick(t);
      const step = (d * spt) / 0x1000;
      offset += ((b[t] - a[t]) * spt) / 0x1000;
      expect(offset).toBeGreaterThanOrEqual(0.2 * loop - step / 2 - 1e-9);
      expect(offset).toBeLessThanOrEqual(0.8 * loop + step / 2 + 1e-9);
    }
  });

  it('counts two voices in the voice demand, and one more directory entry for the driver', () => {
    const p = pwmSong([[0, 0, { note: 60 }]]);
    const ir = compileSong(p);
    expect(ir.voiceUsage[0]).toEqual({ used: 2, demand: 2 });
    expect(driverSong(ir).directory).toHaveLength(p.samples.length + 1);
  });

  it('warns when a sample cannot carry a pair, and plays it on one voice', () => {
    const p = pwmSong([[0, 0, { note: 60 }]]);
    p.devices[p.devices.length - 1].zones = [{ sampleId: 'smp_test', keyRange: [0, 127], volume: 127, pan: 0 }];
    p.samples[0] = { ...p.samples[0], loop: { enabled: false, start: 0 } };
    const ir = compileSong(p);
    expect(ir.diagnostics.map((d) => d.kind)).toContain('pwmWaveform');
    expect(ir.voices.flat().filter((e) => e.type === 'keyOn')).toHaveLength(1);
  });
});

describe('PWM pairs in voice allocation', () => {
  const pad = device('pad', 'poly', { maxVoices: 8, priority: 200 });

  it('let a mono PWM device keep both voices from note to note, without a key-off', () => {
    const ir = compileSong(pwmSong([[0, 0, { note: 60 }], [4, 0, { note: 64 }], [8, 0, { note: 67 }]]));
    expect(keyOns(ir.voices[0]).map((k) => k.tick)).toEqual([0, 24, 48]);
    expect(keyOns(ir.voices[1]).map((k) => k.tick)).toEqual([0, 24, 48]);
    expect(ir.voices.slice(2).flat()).toEqual([]);
    expect(ir.voices[1].some((e) => e.type === 'keyOff' && e.tick < 96)).toBe(false);
  });

  it('play on one voice with a warning when no second voice is free', () => {
    const p = addPwmDevice(fixture([{ device: pad, columns: 6, cells: [0, 1, 2, 3, 4, 5].map((c): CellSpec => [0, c, { note: 60 + c }]) }]));
    p.hardware.reservedSfxVoices = 1;
    addTrack(p, 'dev_pwm', [[0, 0, { note: 72 }]]);
    const ir = compileSong(p);
    const pwmOns = ir.voices.flat().filter((e): e is KeyOnEvent => e.type === 'keyOn' && e.deviceId === 'dev_pwm');
    expect(pwmOns).toHaveLength(1);
    expect(ir.diagnostics.filter((d) => d.kind === 'pwmVoiceUnavailable')).toHaveLength(1);
  });

  it('lose both voices when one is stolen, so no half pair goes on as a plain saw', () => {
    const p = addPwmDevice(fixture([{ device: pad, columns: 7, cells: [0, 1, 2, 3, 4, 5, 6].map((c): CellSpec => [4, c, { note: 60 + c }]) }], () => {}), {}, { priority: 0 });
    addTrack(p, 'dev_pwm', [[0, 0, { note: 72 }]]);
    const ir = compileSong(p);
    const stolenAt = 4 * 6;
    const pwmVoices = [0, 1].filter((v) => keyOns(ir.voices[v]).some((k) => k.deviceId === 'dev_pwm'));
    expect(pwmVoices).toEqual([0, 1]);
    // One voice goes to the pad's seventh note; the other is keyed off on the same tick.
    const offs = pwmVoices.map((v) => ir.voices[v].some((e) => e.type === 'keyOff' && e.tick === stolenAt));
    const padOns = pwmVoices.map((v) => keyOns(ir.voices[v]).some((k) => k.deviceId === 'pad' && k.tick === stolenAt));
    expect(offs.filter(Boolean).length + padOns.filter(Boolean).length).toBe(2);
    expect(ir.diagnostics.filter((d) => d.kind === 'voiceStolen')).toHaveLength(1);
  });

  it('count both voices against the device voice limit', () => {
    const chord: CellSpec[] = [[0, 0, { note: 60 }], [0, 1, { note: 64 }]];
    const p = pwmSong([], {}, { mode: 'poly', maxVoices: 4 });
    p.clips[0] = clipWith('trk_1', 'clp_1', 16, 3, [...chord, [4, 2, { note: 67 }]]);
    const ir = compileSong(p);
    expect(ir.voiceUsage[0].used).toBe(4);
    // The third note steals the oldest pair, both of its voices.
    expect(ir.voiceUsage[4].used).toBe(4);
    expect(ir.diagnostics.filter((d) => d.kind === 'voiceStolen')).toHaveLength(1);
  });
});

describe('PWM on the S-DSP', () => {
  const period = DSP_RATE / noteFrequency(60);

  it('sounds as a pulse that starts at the set width', () => {
    for (const start of [25, 50, 75]) {
      const out = render(pwmSong([[0, 0, { note: 60 }]], { mode: 'free', start, rate: 0.25 }), 4000);
      expect(widthAt(out, 1000, period)).toBeCloseTo(start / 100, 1);
    }
  });

  it('sweeps the width at the set rate', () => {
    const pwm: Pwm = { ...DEFAULT_PWM, mode: 'free', start: 25, rate: 1 };
    const out = render(pwmSong([[0, 0, { note: 60 }]], pwm), DSP_RATE);
    const loop = pwmLoop(buildSample(pwmSong([], pwm).samples.find((s) => s.id === 'smp_pwm_60')!));
    const rate = pwmRateAsPlayed(pwm, loop);
    for (const seconds of [0.1, 0.3, 0.5]) {
      const expected = (0.25 + rate * seconds) % 1;
      expect(Math.abs(widthAt(out, Math.round(seconds * DSP_RATE), period) - expected)).toBeLessThan(0.06);
    }
  });

  it('leaves the preset headroom: a full-volume note never clamps the voice mix at any width', () => {
    // A free sweep at 2 Hz passes every width, the narrowest included, within one second.
    for (const note of [36, 60, 84]) {
      const dsp = new SDsp();
      render(pwmSong([[0, 0, { note, volume: 127 }]], { mode: 'free', rate: 2 }, { volume: PRESET.device!.volume }), DSP_RATE, dsp);
      expect(dsp.clips.voice).toBe(0);
    }
  });
});

describe('PWM in live play', () => {
  it('keys on and off both voices of a pair', () => {
    const project = pwmSong([]);
    const dsp = new SDsp();
    const live = new LivePlayer(dsp);
    live.setup(liveSetupFor(project));
    const buf = [new Float32Array(TICK * 4), new Float32Array(TICK * 4)];
    live.noteOn('dev_pwm', 60, 100);
    live.render(buf[0], buf[1], 0, TICK * 2);
    expect(dsp.voices[0].volL).toBeGreaterThan(0);
    expect(dsp.voices[1].volL).toBe(-dsp.voices[0].volL);
    expect(dsp.voices[1].pitch).toBeGreaterThan(dsp.voices[0].pitch);
    live.noteOff('dev_pwm', 60);
    live.render(buf[0], buf[1], 0, TICK * 4);
    expect(dsp.voices[0].idle && dsp.voices[1].idle).toBe(true);
  });
});

describe('PWM in the file format', () => {
  it('switches PWM off for devices from older files', () => {
    const old = { ...emptyProject(), schemaVersion: 6, devices: [device('d', 'poly')].map(({ pwm: _, ...rest }) => rest) };
    expect(migrate(JSON.parse(JSON.stringify(old))).devices[0].pwm).toBeNull();
  });
});

/** The built sample a key-on plays. */
function compileSampleFor(ir: IR, k: KeyOnEvent) {
  const id = ir.sampleSlots[k.sampleSlot];
  return buildSample({ id, name: '', synth: PRESET.wave, pcm: '', sampleRate: 32000, targetRate: 32000, rootNote: rootOf(id), fineTune: 0, loop: { enabled: true, start: 0 } });
}

function rootOf(sampleId: string): number {
  return Number(sampleId.replace('smp_pwm_', ''));
}
