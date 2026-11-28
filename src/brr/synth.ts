import type { Oscillator, SynthWave } from '../model/types';

/**
 * Renders a synth waveform: a loop of one or more cycles, built from band-limited harmonics, that
 * the S-DSP plays like any looped sample. The S-DSP has no oscillator, so this is how SNES music
 * gets synth sounds: a tiny looped wave, pitched by the pitch register.
 *
 * Two hardware facts decide the loop's shape. The loop must be a multiple of 16 samples, so the
 * playback rate is chosen to make the cycle fit: `rate` is what the compiler puts into the pitch
 * calculation. And a pitched-up cycle aliases once a harmonic passes 16 kHz, so a synth sample
 * only keeps the harmonics that stay clean up to SYNTH_SPAN semitones above its root; a synth
 * device covers the keyboard with one sample per octave.
 */

/** The rate the loop plays at when it can, the S-DSP's own. */
const FULL_RATE = 32000;
/** A synth sample keeps only partials below this at the top note it covers. */
const CLEAN_LIMIT = 15000;
/** Semitones above its root a synth sample plays without aliasing. */
export const SYNTH_SPAN = 12;
/** Longest loop a detuned wave may use, in samples (4.6 KB of BRR). */
const MAX_LOOP = 8192;
/** Lowest playback rate a detuned loop may drop to before the detune gets coarser. */
const MIN_RATE = 4000;
const PEAK = 28000;
/** Largest pitch register value (just under 4x), which the top note of a PWM zone must not pass. */
const MAX_PITCH = 0x3fff;
/** Start widths a PWM device offers, in percent: the quarters of the cycle. */
export const PWM_STARTS = [25, 50, 75];

export interface RenderedSynth {
  /** The loop, a multiple of 16 samples long. */
  pcm: Int16Array;
  /** Rate at which the loop sounds at the root note. */
  rate: number;
  /** Cycles of the first oscillator in the loop. */
  cycles: number;
  /** Detune of the second oscillator as rendered, in cents; null when not detuned. */
  detune: number | null;
  /**
   * PWM saws: the sample offsets where the second voice of a pair may start, one per start width
   * in `PWM_STARTS`. The BRR blocks there must use filter 0, because a voice keyed on there has no
   * prediction history. Empty for other waveforms.
   */
  starts: number[];
}

/**
 * The block a PWM pair's second voice starts on, for a loop of `blocks` blocks: the start width
 * snapped to the nearest of `PWM_STARTS`, then to a block. It is never block 0, where both voices
 * would cancel out to silence.
 */
export function pwmStartBlock(blocks: number, start: number): number {
  const snapped = PWM_STARTS.reduce((a, b) => (Math.abs(b - start) < Math.abs(a - start) ? b : a));
  return Math.max(1, Math.min(blocks - 1, Math.round((snapped / 100) * blocks)));
}

/**
 * A PWM saw holds exactly one cycle, so a block offset is a fixed phase. Its loop is a multiple of
 * 4 blocks, so 25, 50 and 75 % are whole blocks. In the top octave a 64-sample loop is too long:
 * its top note would need more than the pitch register's 4x. There the loop falls back to 2
 * blocks, where every start width plays as 50 %.
 */
function pwmLoopLength(f: number): number {
  const top = f * Math.pow(2, (SYNTH_SPAN - 1) / 12);
  const quantum = 64 * top <= (FULL_RATE * MAX_PITCH) / 0x1000 ? 64 : 32;
  return Math.max(quantum, Math.round(FULL_RATE / f / quantum) * quantum);
}

export function noteFrequency(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

/** Fourier series of a wave: amplitude of harmonic h, and whether it is a cosine term. */
function harmonic(osc: Oscillator, h: number): { a: number; cos: boolean } {
  switch (osc.wave) {
    case 'sine':
      return { a: h === 1 ? 1 : 0, cos: false };
    case 'saw':
      return { a: (h % 2 ? 1 : -1) / h, cos: false };
    case 'triangle':
      return { a: h % 2 ? ((h - 1) / 2) % 2 ? -1 / (h * h) : 1 / (h * h) : 0, cos: false };
    case 'square':
    case 'pulse': {
      const w = osc.wave === 'square' ? 0.5 : Math.min(50, Math.max(1, osc.width)) / 100;
      return { a: Math.sin(Math.PI * h * w) / h, cos: true };
    }
  }
}

export function renderSynth(wave: SynthWave, rootNote: number): RenderedSynth {
  const f = noteFrequency(rootNote);
  if (wave.pwm) return renderPwmSaw(wave, f);
  const osc2 = wave.osc2 && wave.osc2.level > 0 ? wave.osc2 : null;
  const ratio = osc2 ? Math.pow(2, Math.min(2, Math.max(-1, Math.round(osc2.octave)))) : 1;
  const step = Math.max(1, ratio);

  // k = the second oscillator's cycles in the loop at its own octave; detuning adds one cycle,
  // so the detune is 1/k of a cycle per cycle. Without detune, the loop holds whole cycles of
  // both oscillators.
  let k = ratio < 1 ? 1 : ratio;
  let detune: number | null = null;
  if (osc2 && osc2.detune > 0) {
    const wanted = 1 / (Math.pow(2, osc2.detune / 1200) - 1);
    const most = (ratio * MAX_LOOP * f) / MIN_RATE;
    k = Math.max(step, Math.round(Math.min(wanted, most) / step) * step);
    detune = 1200 * Math.log2((k + 1) / k);
  }
  const cycles = k / ratio;
  const length = Math.max(16, Math.floor(Math.min((cycles * FULL_RATE) / f, MAX_LOOP) / 16) * 16);
  const rate = (length * f) / cycles;

  const data = new Float64Array(length);
  addHarmonics(data, wave.osc1, cycles, 1, rate, f, wave.brightness);
  if (osc2) addHarmonics(data, osc2, k + (detune === null ? 0 : 1), osc2.level / 100, rate, f, wave.brightness);
  return { pcm: normalise(data), rate, cycles, detune, starts: [] };
}

/** One saw cycle for a PWM pair, whatever `osc1` says (see `SynthWave.pwm`). */
function renderPwmSaw(wave: SynthWave, f: number): RenderedSynth {
  const length = pwmLoopLength(f);
  const rate = length * f;
  const data = new Float64Array(length);
  addHarmonics(data, { wave: 'saw', width: 50 }, 1, 1, rate, f, wave.brightness);
  const starts = [...new Set(PWM_STARTS.map((w) => pwmStartBlock(length / 16, w) * 16))];
  return { pcm: normalise(data), rate, cycles: 1, detune: null, starts };
}

/**
 * Adds an oscillator with `n` cycles in the loop. It keeps only the harmonics that stay below
 * CLEAN_LIMIT up to SYNTH_SPAN above the root, shaped by the brightness low-pass.
 */
function addHarmonics(data: Float64Array, osc: Oscillator, n: number, level: number, rate: number, f: number, brightness: number): void {
  const length = data.length;
  const brightCut = Math.pow(2, Math.min(100, Math.max(0, brightness)) / 12.5);
  const top = Math.pow(2, SYNTH_SPAN / 12);
  const fo = (n * rate) / length;
  for (let h = 1; h * n < length / 2 && h * fo * top < CLEAN_LIMIT; h++) {
    const { a, cos } = harmonic(osc, h);
    if (a === 0) continue;
    const r = (h * fo) / f;
    const g = (level * a) / Math.sqrt(1 + Math.pow(r / brightCut, 4));
    const w = (2 * Math.PI * h * n) / length;
    for (let i = 0; i < length; i++) data[i] += g * (cos ? Math.cos(w * i) : Math.sin(w * i));
  }
}

function normalise(data: Float64Array): Int16Array {
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const pcm = new Int16Array(data.length);
  const scale = peak > 0 ? PEAK / peak : 0;
  for (let i = 0; i < data.length; i++) pcm[i] = Math.round(data[i] * scale);
  return pcm;
}
