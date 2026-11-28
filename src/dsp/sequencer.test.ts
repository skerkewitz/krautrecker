import { describe, expect, it } from 'vitest';
import { buildSample } from '../brr/sampleBuild';
import { compileSong } from '../compiler/compile';
import { demoProject } from '../model/demoSong';
import { SDsp } from './sdsp';
import { Sequencer } from './sequencer';

function setup() {
  const project = demoProject();
  const ir = compileSong(project);
  const dsp = new SDsp();
  dsp.setSamples(project.samples.map((s) => buildSample(s)).map((b) => ({ brr: b.brr, loopBlock: b.loopBlock })));
  const seq = new Sequencer(dsp);
  seq.load(ir);
  return { project, ir, dsp, seq };
}

describe('sequencer playing the compiled demo song', () => {
  it('advances ticks at the song tempo: the intro starts at 100 BPM (F64), 4 LPB, 6 TPL = 800 samples per tick', () => {
    const { seq } = setup();
    seq.play(0, 0, false);
    const l = new Float32Array(8000);
    const r = new Float32Array(8000);
    seq.render(l, r, 0, 8000);
    expect(seq.tick).toBe(10);
  });

  it('produces audible, finite, unclipped output', () => {
    const { seq } = setup();
    seq.play(0, 0, false);
    const n = 32000 * 3;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    seq.render(l, r, 0, n);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      expect(Number.isFinite(l[i])).toBe(true);
      sum += l[i] * l[i] + r[i] * r[i];
      peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    }
    const rms = Math.sqrt(sum / (2 * n));
    expect(rms).toBeGreaterThan(0.02);
    expect(peak).toBeLessThan(1);
  });

  it('stops at the end of the song unless looping', () => {
    const { ir, seq } = setup();
    seq.play(ir.totalTicks - 2, 0, false);
    const l = new Float32Array(4000);
    const r = new Float32Array(4000);
    seq.render(l, r, 0, 4000);
    expect(seq.playing).toBe(false);

    seq.play(ir.totalTicks - 2, 5, true);
    seq.render(l, r, 0, 4000);
    expect(seq.playing).toBe(true);
    expect(seq.tick).toBeGreaterThan(5);
    expect(seq.tick).toBeLessThan(20);
  });

  it('silences muted tracks at once, also notes already sounding, and restores them on unmute', () => {
    const { ir, dsp, seq } = setup();
    seq.play(0, 0, false);
    const l = new Float32Array(32000);
    const r = new Float32Array(32000);
    seq.render(l, r, 0, 32000);
    const owner = (v: number) => {
      const ons = ir.voices[v].filter((e) => e.type === 'keyOn' && e.tick < seq.tick);
      return dsp.voices[v].idle || ons.length === 0 ? null : ons[ons.length - 1].source.track;
    };
    const track = [0, 1, 2, 3, 4, 5, 6, 7].map(owner).find((t) => t !== null)!;
    const sounding = [0, 1, 2, 3, 4, 5, 6, 7].filter((v) => owner(v) === track);
    expect(sounding.length).toBeGreaterThan(0);
    const before = sounding.map((v) => [dsp.voices[v].volL, dsp.voices[v].volR]);
    expect(before.some(([a, b]) => a !== 0 || b !== 0)).toBe(true);
    seq.setSilent([track]);
    for (const v of sounding) expect([dsp.voices[v].volL, dsp.voices[v].volR]).toEqual([0, 0]);
    seq.setSilent([]);
    expect(sounding.map((v) => [dsp.voices[v].volL, dsp.voices[v].volR])).toEqual(before);
  });

  it('keeps silent tracks silent for new notes, without moving any note to another voice', () => {
    const { project, dsp, seq } = setup();
    seq.setSilent(project.tracks.map((_, i) => i));
    seq.play(0, 0, false);
    const n = 32000 * 2;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    seq.render(l, r, 0, n);
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    expect(peak).toBe(0);
    expect(dsp.voices.some((v) => !v.idle)).toBe(true);
  });
});
