import { DSP_RATE } from './tables';

/**
 * The song tick, as the sound driver will count it. The SPC700's timers 0 and 1 step at 8 kHz,
 * which is one step per 4 DSP samples because both run from the same clock, and signal after a
 * divisor of 1 to 256 steps. A tick longer than 256 steps (32 ms) is `count` timer periods.
 *
 * Every tempo is rounded to such a tick, here and in the driver alike, so the S-DSP model plays
 * a song at exactly the speed the SNES will. See docs/driver.md.
 */

export const TIMER_STEP_SAMPLES = 4;
export const TIMER_DIVISOR_MAX = 256;

export interface TickTimer {
  /** Timer steps per period, 1..256 (the driver writes 256 as 0). */
  divisor: number;
  /** Timer periods per tick, at least 1. */
  count: number;
  /** 4 x divisor x count: always a whole number of samples. */
  samplesPerTick: number;
  /** The tempo the rounded tick plays at. */
  bpm: number;
}

export function tickTimer(bpm: number, linesPerBeat: number, ticksPerLine: number): TickTimer {
  const ticksPerBeat = Math.max(1, linesPerBeat) * Math.max(1, ticksPerLine);
  const exactSteps = (DSP_RATE * 60) / (Math.max(1, bpm) * ticksPerBeat) / TIMER_STEP_SAMPLES;
  // The fewest periods that fit, so the divisor stays large and the rounding error small.
  const count = Math.max(1, Math.ceil(exactSteps / TIMER_DIVISOR_MAX));
  const divisor = Math.max(1, Math.min(TIMER_DIVISOR_MAX, Math.round(exactSteps / count)));
  const samplesPerTick = TIMER_STEP_SAMPLES * divisor * count;
  return { divisor, count, samplesPerTick, bpm: (DSP_RATE * 60) / (samplesPerTick * ticksPerBeat) };
}
