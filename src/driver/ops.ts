import type { GlobalEvent, IR, VoiceEvent } from '../compiler/ir';
import type { DspEnvelope, EchoParams } from '../dsp/sdsp';
import { tickTimer } from '../dsp/timer';

/**
 * The IR as the driver plays it: one list of operations per stream, eight voice streams and one
 * global stream, each operation on the tick it fires. The operations are register-level, like the
 * IR, with the values already masked to their register widths, so the reference (reference.ts), the
 * song data (songData.ts) and the driver all read the same numbers.
 *
 * Playback follows the Sequencer: on each tick the global stream runs first, then voices 0 to 7.
 * When the song ends, it cuts the song's voices, brings the global state back to what it was just
 * before the loop tick, and continues there. `loopRestore` holds the operations for that. The voices
 * kept for sound effects are never touched.
 */

export type StreamOp =
  | { op: 'keyOn'; srcn: number; pitch: number; volL: number; volR: number; envelope: DspEnvelope; echo: boolean }
  | { op: 'keyOff' }
  | { op: 'pitch'; pitch: number }
  | { op: 'volume'; volL: number; volR: number }
  | { op: 'envelope'; envelope: DspEnvelope }
  | { op: 'noise'; on: boolean }
  | { op: 'pitchMod'; on: boolean }
  /** Timer 0's divisor as written to $FA (0 is 256), and the timer periods per tick. */
  | { op: 'tempo'; divisor: number; count: number }
  | { op: 'echo'; params: EchoParams }
  | { op: 'mainVolume'; volL: number; volR: number }
  | { op: 'noiseClock'; clock: number }
  | { op: 'echoWrite'; on: boolean }
  /** The song's voices cut at once (GAIN direct 0), noise and pitch modulation off. */
  | { op: 'silence' }
  /**
   * Plays `count` key-ons on this voice, one every `rate` ticks, cycling through `steps`; the first
   * at once, in place of a key-on in the stream. Each later one comes first on its tick, before the
   * stream's operations. Made from the IR's key-ons by `findArps`, never across an order entry.
   */
  | { op: 'arp'; rate: number; count: number; steps: KeyOnOp[] };

export type KeyOnOp = Extract<StreamOp, { op: 'keyOn' }>;

export interface TimedOp {
  tick: number;
  op: StreamOp;
}

/** Index of the global stream; voices are 0-7. */
export const GLOBAL_STREAM = 8;
export const STREAM_COUNT = 9;

export interface DriverSong {
  totalTicks: number;
  loopTick: number;
  /** Start tick of every order entry, ascending, the first one 0. */
  orderStarts: number[];
  /** Per stream, its operations sorted by tick, in IR order within a tick. */
  streams: TimedOp[][];
  /** The tempo the song starts at, before any operation. */
  baseTempo: { divisor: number; count: number };
  /** Global operations that run first on the tick the song loops on. */
  loopRestore: StreamOp[];
  /** Directory entry (SRCN) per sample slot and start block. */
  directory: { slot: number; startBlock: number }[];
  /** The longest echo delay the song uses, which sizes the echo buffer. */
  maxEchoDelay: number;
  /** One bit per voice kept for sound effects; the song plays on the others. */
  effectVoices: number;
}

const env = (e: DspEnvelope): DspEnvelope =>
  e.mode === 'gain'
    ? { mode: 'gain', gain: e.gain & 0xff }
    : { mode: 'adsr', attack: e.attack & 15, decay: e.decay & 7, sustainLevel: e.sustainLevel & 7, sustainRate: e.sustainRate & 31 };

/** Timer settings for a tempo, as the driver writes them. */
export function tempoOp(bpm: number, timing: IR['timing']): { divisor: number; count: number } {
  const t = tickTimer(bpm, timing.linesPerBeat, timing.ticksPerLine);
  if (t.count > 127) throw new Error(`Tempo ${bpm} BPM needs ${t.count} timer periods per tick; the driver counts at most 127`);
  return { divisor: t.divisor & 0xff, count: t.count };
}

function globalOp(g: GlobalEvent, timing: IR['timing']): StreamOp {
  switch (g.type) {
    case 'tempo':
      return { op: 'tempo', ...tempoOp(g.bpm, timing) };
    case 'echo':
      return { op: 'echo', params: echoParams(g.params) };
    case 'mainVolume':
      return { op: 'mainVolume', volL: g.volL & 0xff, volR: g.volR & 0xff };
    case 'noiseClock':
      return { op: 'noiseClock', clock: g.clock & 0x1f };
    case 'echoWrite':
      return { op: 'echoWrite', on: g.enabled };
  }
}

const s8 = (v: number) => ((v & 0xff) << 24) >> 24;

/** Echo settings as the registers hold them: signed bytes, 4-bit delay, 8 taps. */
function echoParams(p: EchoParams): EchoParams {
  return {
    delay: p.delay & 15,
    feedback: s8(p.feedback),
    volumeL: s8(p.volumeL),
    volumeR: s8(p.volumeR),
    fir: Array.from({ length: 8 }, (_, i) => s8(p.fir[i] ?? 0)),
  };
}

export function driverSong(ir: Pick<IR, 'voices' | 'global' | 'lines' | 'loopTick' | 'totalTicks' | 'timing' | 'sampleSlots' | 'reservedVoices'>): DriverSong {
  // One directory entry per sample slot, then one per later start block a key-on uses.
  const directory = ir.sampleSlots.map((_, slot) => ({ slot, startBlock: 0 }));
  const srcnOf = new Map<string, number>();
  const srcn = (slot: number, startBlock: number) => {
    if (!startBlock) return slot;
    const key = `${slot}:${startBlock}`;
    let n = srcnOf.get(key);
    if (n === undefined) {
      n = directory.length;
      directory.push({ slot, startBlock });
      srcnOf.set(key, n);
    }
    return n;
  };

  const voiceOp = (e: VoiceEvent): StreamOp => {
    switch (e.type) {
      case 'keyOn':
        return {
          op: 'keyOn',
          srcn: srcn(e.sampleSlot, e.startBlock ?? 0),
          pitch: e.pitch & 0x3fff,
          volL: e.volL & 0xff,
          volR: e.volR & 0xff,
          envelope: env(e.envelope),
          echo: e.echo,
        };
      case 'keyOff':
        return { op: 'keyOff' };
      case 'setPitch':
        return { op: 'pitch', pitch: e.pitch & 0x3fff };
      case 'setVolume':
        return { op: 'volume', volL: e.volL & 0xff, volR: e.volR & 0xff };
      case 'setEnvelope':
        return { op: 'envelope', envelope: env(e.envelope) };
      case 'noise':
        return { op: 'noise', on: e.enabled };
      case 'pitchMod':
        return { op: 'pitchMod', on: e.enabled };
    }
  };

  // Events past the end are dropped, as the Sequencer drops them. The sort is stable, so events on
  // one tick keep their IR order.
  const inSong = <E extends { tick: number }>(lane: E[]) => lane.filter((e) => e.tick >= 0 && e.tick < ir.totalTicks).sort((a, b) => a.tick - b.tick);
  const streams: TimedOp[][] = ir.voices.map((lane) => inSong(lane).map((e) => ({ tick: e.tick, op: voiceOp(e) })));
  while (streams.length < 8) streams.push([]);
  streams.push(inSong(ir.global).map((g) => ({ tick: g.tick, op: globalOp(g, ir.timing) })));

  // The loop restores what Sequencer.applyGlobalStateAt does: the base tempo, echo writes on, then
  // the last global event of each type before the loop tick, in the order the types first appear.
  const baseTempo = tempoOp(ir.timing.bpm, ir.timing);
  const last = new Map<GlobalEvent['type'], GlobalEvent>();
  for (const g of ir.global) if (g.tick < ir.loopTick) last.set(g.type, g);
  const tempo = last.get('tempo');
  const loopRestore: StreamOp[] = [
    { op: 'silence' },
    tempo ? globalOp(tempo, ir.timing) : { op: 'tempo', ...baseTempo },
    { op: 'echoWrite', on: true },
    ...[...last.values()].filter((g) => g.type !== 'tempo').map((g) => globalOp(g, ir.timing)),
  ];

  const orderStarts: number[] = [];
  let lastOrder = -1;
  for (const l of ir.lines) {
    if (l.orderIndex === lastOrder) continue;
    lastOrder = l.orderIndex;
    orderStarts.push(l.tick);
  }
  if (orderStarts[0] !== 0) orderStarts.unshift(0);

  for (let v = 0; v < 8; v++) streams[v] = findArps(streams[v], orderStarts, ir.totalTicks);

  let maxEchoDelay = 0;
  for (const g of ir.global) if (g.type === 'echo') maxEchoDelay = Math.max(maxEchoDelay, g.params.delay & 15);

  const effectVoices = ir.reservedVoices.reduce((m, v) => m | (1 << v), 0) & 0xff;
  return { totalTicks: ir.totalTicks, loopTick: ir.loopTick, orderStarts, streams, baseTempo, loopRestore, directory, maxEchoDelay, effectVoices };
}

/**
 * The song tick the driver plays on its own tick `n`: the song once, then the part from the loop
 * tick over and over.
 */
export function songTick(song: Pick<DriverSong, 'totalTicks' | 'loopTick'>, n: number): number {
  if (n < song.totalTicks) return n;
  return song.loopTick + ((n - song.totalTicks) % (song.totalTicks - song.loopTick));
}

/** True when the driver's tick `n` is a loop back to the loop tick. */
export function loopsOn(song: Pick<DriverSong, 'totalTicks' | 'loopTick'>, n: number): boolean {
  return n >= song.totalTicks && (n - song.totalTicks) % (song.totalTicks - song.loopTick) === 0;
}

/** Bytes a key-on takes in the stream, and an arp's operation before its list and per step. */
const KEY_ON_BYTES = (k: KeyOnOp) => (k.envelope.mode === 'gain' ? 7 : 8);
const ARP_BYTES = 5;
const ARP_STEP_BYTES = 8;
/** Steps an arp's list holds at most: 4 keys over 4 octaves up and down is 30. */
const ARP_STEPS_MAX = 32;

const sameKeyOn = (a: KeyOnOp, b: KeyOnOp) =>
  a.srcn === b.srcn && a.pitch === b.pitch && a.volL === b.volL && a.volR === b.volR && a.echo === b.echo && JSON.stringify(a.envelope) === JSON.stringify(b.envelope);

/**
 * Replaces runs of key-ons on one voice by arps, wherever that saves bytes. A run starts at any
 * key-on; its later steps are key-ons at a fixed distance (the rate) that come first on their tick,
 * and their payloads repeat with a period of at most ARP_STEPS_MAX. An arpeggio, a retrigger and a
 * drum roll are all such runs, so the driver plays them without knowing which one it is. A run stays
 * inside its order entry, so the entry's subroutine starts and ends with no arp running.
 */
export function findArps(ops: TimedOp[], orderStarts: number[], totalTicks: number): TimedOp[] {
  const out: TimedOp[] = [];
  for (let i = 0; i < orderStarts.length; i++) {
    const from = orderStarts[i];
    const to = orderStarts[i + 1] ?? totalTicks;
    out.push(...findArpsInSpan(ops.filter((e) => e.tick >= from && e.tick < to), to));
  }
  return out;
}

function findArpsInSpan(ops: TimedOp[], end: number): TimedOp[] {
  // The first operation on each tick, by its index.
  const firstAt = new Map<number, number>();
  ops.forEach((e, i) => {
    if (!firstAt.has(e.tick)) firstAt.set(e.tick, i);
  });
  const leadingKeyOn = (tick: number): number | undefined => {
    const i = firstAt.get(tick);
    return i !== undefined && ops[i].op.op === 'keyOn' ? i : undefined;
  };

  const consumed = new Set<number>();
  const arpAt = new Map<number, TimedOp>();
  let busyUntil = -1;
  for (let i = 0; i < ops.length; i++) {
    const start = ops[i];
    if (consumed.has(i) || start.op.op !== 'keyOn' || start.tick < busyUntil) continue;
    // The rate is the distance to the next key-on that leads its tick.
    let rate = 0;
    for (let t = start.tick + 1; t < Math.min(end, start.tick + 256); t++) {
      if (leadingKeyOn(t) !== undefined) {
        rate = t - start.tick;
        break;
      }
    }
    if (!rate) continue;
    const chain = [i];
    for (let t = start.tick + rate; t < end; t += rate) {
      const j = leadingKeyOn(t);
      if (j === undefined || consumed.has(j)) break;
      chain.push(j);
    }
    const payloads = chain.map((j) => ops[j].op as KeyOnOp);

    // The period that covers the most steps, and the smaller one on a tie.
    let best = { period: 0, steps: 0, saved: 0 };
    for (let period = 1; period <= Math.min(ARP_STEPS_MAX, payloads.length - 1); period++) {
      let steps = period;
      while (steps < payloads.length && sameKeyOn(payloads[steps], payloads[steps - period])) steps++;
      const streamed = payloads.slice(0, steps).reduce((n, k) => n + KEY_ON_BYTES(k), 0);
      const saved = streamed - (ARP_BYTES + period * ARP_STEP_BYTES);
      if (saved > best.saved) best = { period, steps, saved };
    }
    if (best.saved <= 0 || best.steps > 0xffff) continue;

    for (const j of chain.slice(1, best.steps)) consumed.add(j);
    arpAt.set(i, { tick: start.tick, op: { op: 'arp', rate, count: best.steps, steps: payloads.slice(0, best.period) } });
    busyUntil = start.tick + (best.steps - 1) * rate;
  }
  return ops.flatMap((e, i) => (consumed.has(i) ? [] : [arpAt.get(i) ?? e]));
}
