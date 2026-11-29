import { tickTimer } from '../dsp/timer';

/**
 * How long each tick lasts, so the compiler can turn a length in samples (a one-shot sample, a
 * release, a PWM sweep) into ticks at the tempo the song has at that point. The IR keeps one tick
 * grid; a tempo change only changes how many samples a tick lasts, as in the sequencer and the
 * driver. Every tick length comes from `tickTimer`, so it is the rounded one the driver plays.
 */
export interface TempoMap {
  /** Samples that tick `tick` lasts. */
  samplesPerTick(tick: number): number;
  /** Whole ticks from the start of `tick` until `samples` samples have passed, rounded up. */
  ticksSpanning(tick: number, samples: number): number;
}

/** One tempo throughout: live play, which does not follow the song's tempo changes. */
export function steadyTempo(samplesPerTick: number): TempoMap {
  return {
    samplesPerTick: () => samplesPerTick,
    ticksSpanning: (_tick, samples) => (samples > 0 ? Math.ceil(samples / samplesPerTick) : 0),
  };
}

/**
 * The song's tempo map from its base tempo and its tempo events, which must be in tick order. A
 * tempo event on tick t sets the length of tick t itself, as the sequencer applies it. Past the
 * song's end the last tempo goes on, for notes that ring out beyond it.
 */
export function songTempoMap(baseBpm: number, linesPerBeat: number, ticksPerLine: number, changes: readonly { tick: number; bpm: number }[], totalTicks: number): TempoMap {
  const spt = (bpm: number) => tickTimer(bpm, linesPerBeat, ticksPerLine).samplesPerTick;
  const total = Math.max(0, totalTicks);
  // starts[t]: the sample at which tick t starts.
  const starts = new Float64Array(total + 1);
  let current = spt(baseBpm);
  let c = 0;
  for (let t = 0; t < total; t++) {
    while (c < changes.length && changes[c].tick <= t) current = spt(changes[c++].bpm);
    starts[t + 1] = starts[t] + current;
  }
  const last = current;
  const sampleAt = (t: number) => (t <= total ? starts[Math.max(0, t)] : starts[total] + (t - total) * last);

  return {
    samplesPerTick(tick) {
      const t = Math.max(0, tick);
      return t < total ? starts[t + 1] - starts[t] : last;
    },
    ticksSpanning(tick, samples) {
      if (samples <= 0) return 0;
      const target = sampleAt(tick) + samples;
      if (target > starts[total]) return total + Math.ceil((target - starts[total]) / last) - tick;
      // The first tick boundary at or after the target.
      let lo = Math.max(0, tick + 1);
      let hi = total;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] >= target) hi = mid;
        else lo = mid + 1;
      }
      return lo - tick;
    },
  };
}
