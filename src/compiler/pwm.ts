import type { BuiltSample } from '../brr/sampleBuild';
import { pwmStartBlock } from '../brr/synth';
import { DSP_RATE } from '../dsp/tables';
import type { Pwm } from '../model/types';
import { MAX_PITCH } from './instrument';
import type { VoiceEvent } from './ir';

/**
 * Pulse-width modulation on two voices. The S-DSP has no oscillator, so a moving pulse cannot be a
 * sample. Instead two voices play the same one-cycle saw: the second one with inverted volume and
 * started part of a cycle later. The difference of two saws a phase φ apart is a pulse of width φ.
 *
 * The second voice's pitch register runs `d` above (or below) the first one's. It then gains d/4096
 * samples on the first voice per output sample, so the width moves through the whole loop at
 * d * 32000 / (4096 * loop) Hz. That rate depends only on d and the loop length, never on the note,
 * so a constant offset sweeps at the same speed on every key, through vibrato and slides alike.
 * Bounded mode turns the sign of d at the bounds, which makes the width a triangle.
 *
 * Stage 2 tracks the phase per tick, as a sound driver would. Phase restarts with every key-on,
 * so the turning points never drift across notes.
 */

export interface PwmPair {
  /** Pitch register offset of the second voice: the speed of the width sweep. */
  d: number;
  /** +1 while the width grows, -1 while it shrinks. */
  sign: 1 | -1;
  bounded: boolean;
  /** Phase lead of the second voice over the first, in samples of the loop. */
  offset: number;
  /** Loop length in samples (one saw cycle). */
  loop: number;
  /** Bounded mode: the turning points, in samples of the loop. */
  min: number;
  max: number;
  /** How far the offset moves in the current tick, in samples of the loop. */
  step: number;
  /** The block the second voice is keyed on at. */
  startBlock: number;
}

/** The width range of a bounded PWM in percent, kept inside 1..99 and in order. */
function bounds(pwm: Pwm): { min: number; max: number } {
  const min = Math.max(1, Math.min(99, pwm.min));
  return { min, max: Math.max(min, Math.min(99, pwm.max)) };
}

/** Loops the phase travels per modulation cycle: once round (free), or there and back (bounded). */
function travel(pwm: Pwm): number {
  if (pwm.mode === 'free') return 1;
  const { min, max } = bounds(pwm);
  return Math.max(0.02, (2 * (max - min)) / 100);
}

/** The pitch register offset that sweeps the width at `pwm.rate` on a loop of `loop` samples. */
export function pwmOffset(pwm: Pwm, loop: number): number {
  const rate = Math.max(0, pwm.rate);
  return Math.max(1, Math.round((rate * travel(pwm) * loop * 0x1000) / DSP_RATE));
}

/** The modulation rate in Hz that the rounded register offset really plays. */
export function pwmRateAsPlayed(pwm: Pwm, loop: number): number {
  return (pwmOffset(pwm, loop) * DSP_RATE) / (0x1000 * loop * travel(pwm));
}

/** The loop of a sample in samples, or 0 when a PWM pair cannot play it (a one-shot, or a 1-block loop). */
export function pwmLoop(built: BuiltSample): number {
  if (built.loopBlock < 0) return 0;
  const blocks = built.length / 16 - built.loopBlock;
  return blocks >= 2 ? blocks * 16 : 0;
}

/** The phase state of a new note's pair, or null when the sample cannot carry one. `samplesPerTick` is the key-on tick's. */
export function newPwmPair(pwm: Pwm, built: BuiltSample, samplesPerTick: number): PwmPair | null {
  const loop = pwmLoop(built);
  if (loop === 0) return null;
  const k = pwmStartBlock(loop / 16, pwm.start);
  const d = pwmOffset(pwm, loop);
  const { min, max } = bounds(pwm);
  const pair: PwmPair = {
    d,
    sign: 1,
    bounded: pwm.mode === 'bounded',
    offset: k * 16,
    loop,
    min: (min / 100) * loop,
    max: (max / 100) * loop,
    step: (d * samplesPerTick) / 0x1000,
    startBlock: built.loopBlock + k,
  };
  turn(pair);
  return pair;
}

/**
 * Moves the phase on by the tick that just ended, at that tick's length, then takes the length of
 * the tick now starting (`samplesPerTick`) for its travel, and turns the sweep at the bounds.
 */
export function advancePwm(p: PwmPair, samplesPerTick: number): void {
  p.offset += p.sign * p.step;
  p.step = (p.d * samplesPerTick) / 0x1000;
  if (p.bounded) turn(p);
  else p.offset = ((p.offset % p.loop) + p.loop) % p.loop;
}

/**
 * Turns at the tick boundary nearest to the bound, so the width passes a bound by at most half a
 * tick's travel. A driver on timer ticks has the same jitter.
 */
function turn(p: PwmPair): void {
  if (!p.bounded) return;
  if (p.sign > 0 && p.offset + p.step / 2 > p.max) p.sign = -1;
  else if (p.sign < 0 && p.offset - p.step / 2 < p.min) p.sign = 1;
}

/** The second voice's pitch register for the first voice's `pitch`. */
export function pairPitch(p: PwmPair, pitch: number): { pitch: number; clamped: boolean } {
  const raw = pitch + p.sign * p.d;
  if (raw > MAX_PITCH) return { pitch: MAX_PITCH, clamped: true };
  if (raw < 1) return { pitch: 1, clamped: true };
  return { pitch: raw, clamped: false };
}

/** A negative volume register inverts the voice; 0 stays 0 (not -0). */
export function invert(v: number): number {
  return v === 0 ? 0 : -v;
}

/**
 * The second voice's copy of an event of the first: the same envelope switches and key-offs, so
 * both voices release together, and every volume inverted. A driver derives these from the first
 * voice, so they are not song data (`auto`).
 */
export function mirrorEvent(ev: VoiceEvent): VoiceEvent {
  if (ev.type === 'setVolume') return { ...ev, volL: invert(ev.volL), volR: invert(ev.volR), auto: true };
  return { ...ev, auto: true };
}
