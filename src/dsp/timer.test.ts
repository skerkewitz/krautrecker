import { describe, expect, it } from 'vitest';
import { buildSample } from '../brr/sampleBuild';
import { compileSong } from '../compiler/compile';
import { device, fixture } from '../compiler/fixtures';
import { SDsp } from './sdsp';
import { Sequencer } from './sequencer';
import { tickTimer, TIMER_DIVISOR_MAX } from './timer';

describe('the tick timer', () => {
  it('keeps a tempo the timer can count exactly', () => {
    // 125 BPM, 4 lines per beat, 6 ticks per line: 50 ticks/s, 640 samples, 160 steps.
    expect(tickTimer(125, 4, 6)).toEqual({ divisor: 160, count: 1, samplesPerTick: 640, bpm: 125 });
  });

  it('rounds other tempos to whole timer steps', () => {
    // 120 BPM wants 166.7 steps per tick and gets 167.
    const t = tickTimer(120, 4, 6);
    expect(t).toMatchObject({ divisor: 167, count: 1, samplesPerTick: 668 });
    expect(t.bpm).toBeCloseTo(119.76, 2);
  });

  it('splits a tick longer than 256 steps into several timer periods', () => {
    // 32 BPM wants 625 steps: 3 periods of 208.
    expect(tickTimer(32, 4, 6)).toMatchObject({ divisor: 208, count: 3, samplesPerTick: 2496 });
  });

  it('always yields a divisor the timer takes and a whole number of samples', () => {
    for (let bpm = 32; bpm <= 300; bpm += 7) {
      for (const lpb of [1, 3, 4, 16]) {
        for (const tpl of [1, 5, 6, 12]) {
          const t = tickTimer(bpm, lpb, tpl);
          expect(t.divisor).toBeGreaterThanOrEqual(1);
          expect(t.divisor).toBeLessThanOrEqual(TIMER_DIVISOR_MAX);
          expect(t.samplesPerTick).toBe(4 * t.divisor * t.count);
        }
      }
    }
  });
});

describe('playback at the rounded tick', () => {
  it('the sequencer plays 120 BPM at 668 samples per tick, as the driver will', () => {
    const project = fixture([{ device: device('a', 'mono'), cells: [[0, 0, { note: 60 }]] }], (p) => (p.timing = { bpm: 120, linesPerBeat: 4, ticksPerLine: 6 }));
    const dsp = new SDsp();
    dsp.setSamples(project.samples.map((s) => buildSample(s)).map((b) => ({ brr: b.brr, loopBlock: b.loopBlock })));
    const seq = new Sequencer(dsp);
    seq.load(compileSong(project));
    seq.play(0, 0, false);
    // Tick 0 fires at sample 0. Exact ticks (666.7 samples) would fire tick 10 at sample 6667, the
    // rounded ones fire it at 6680, after the 6679 samples rendered here.
    const n = 6679;
    seq.render(new Float32Array(n), new Float32Array(n), 0, n);
    expect(seq.tick).toBe(10);
  });

  it('tells the composer when the timer plays a tempo noticeably off', () => {
    const at = (bpm: number, ticksPerLine: number) =>
      compileSong(fixture([{ device: device('a', 'mono'), cells: [[0, 0, { note: 60 }]] }], (p) => (p.timing = { bpm, linesPerBeat: 4, ticksPerLine })));
    expect(at(125, 6).diagnostics.filter((d) => d.kind === 'tempoRounded')).toEqual([]);
    // 290 BPM at 4 x 12 ticks per beat wants 34.5 steps per tick and gets 34: 294.1 BPM, 1.4 % fast.
    const rounded = at(290, 12).diagnostics.filter((d) => d.kind === 'tempoRounded');
    expect(rounded).toHaveLength(1);
    expect(rounded[0]).toMatchObject({ severity: 'info', category: 'hardware', tick: 0 });
  });
});
