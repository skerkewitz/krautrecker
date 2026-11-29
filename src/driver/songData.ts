import { envelopeBytes } from './reference';
import { GLOBAL_STREAM, STREAM_COUNT, type DriverSong, type StreamOp, type TimedOp } from './ops';

/**
 * The song format: what the driver reads from ARAM, and where things sit there.
 *
 * Each of the nine streams is a top-level list with one call per order entry, ending in a jump
 * back to the loop entry's call. A call runs one order entry's part of that stream, a subroutine
 * that ends with a return; identical subroutines are stored once, across all streams, because an
 * operation does not name its voice (the stream does). The global stream's list runs the loop's
 * restore operations before its jump.
 *
 * A byte below $80 is a wait: the stream is done for this tick and runs again value + 1 ticks
 * later. Every other byte is an operation, followed by its arguments. A subroutine always ends in a
 * wait before its return, so a stream never runs past the tick it is on.
 *
 * An arp is its step count (a word), its rate, the length of its list and the list itself, inline;
 * the driver then plays the steps on its own (see ops.ts).
 */

export const SONG_FORMAT_VERSION = 1;

/** The operations, from $80 in this order; the driver's jump table follows the same list. */
export const OPERATIONS = [
  'keyOnAdsr',
  'keyOnAdsrEcho',
  'keyOnGain',
  'keyOnGainEcho',
  'keyOff',
  'pitch',
  'volume',
  'adsr',
  'gain',
  'noiseOn',
  'noiseOff',
  'pitchModOn',
  'pitchModOff',
  'call',
  'ret',
  'jump',
  'tempo',
  'echo',
  'mainVolume',
  'noiseClock',
  'echoWriteOn',
  'echoWriteOff',
  'silence',
  'arp',
] as const;

export type Operation = (typeof OPERATIONS)[number];

const code = (name: Operation) => 0x80 + OPERATIONS.indexOf(name);

/** Where the driver's code starts, and where it finds the song header. */
export const DRIVER_ADDRESS = 0x0200;
export const SONG_ADDRESS = 0x0800;

/**
 * The header at SONG_ADDRESS: format version, directory page, echo buffer page, timer divisor
 * and periods per tick at the base tempo, the effect voices (one bit each), then the start of each
 * stream (voices 0-7, global).
 */
export const HEADER = { version: 0, dirPage: 1, esaPage: 2, divisor: 3, count: 4, effectVoices: 5, streams: 6, size: 6 + 2 * STREAM_COUNT } as const;

/** A wait byte holds at most this many ticks. */
const WAIT_MAX = 128;
/**
 * Bytes the driver may read from one stream on one tick without a call, return or jump in
 * between: it indexes them with the 8-bit Y register.
 */
const BYTES_PER_TICK_MAX = 255;

const push16 = (out: number[], v: number) => out.push(v & 0xff, v >> 8);

export function encodeOp(o: StreamOp): number[] {
  switch (o.op) {
    case 'keyOn': {
      const [a1, a2] = envelopeBytes(o.envelope);
      const gain = o.envelope.mode === 'gain';
      const name: Operation = gain ? (o.echo ? 'keyOnGainEcho' : 'keyOnGain') : o.echo ? 'keyOnAdsrEcho' : 'keyOnAdsr';
      const bytes = [code(name), o.volL, o.volR, o.pitch & 0xff, o.pitch >> 8, o.srcn];
      return gain ? [...bytes, a2] : [...bytes, a1, a2];
    }
    case 'keyOff':
      return [code('keyOff')];
    case 'pitch':
      return [code('pitch'), o.pitch & 0xff, o.pitch >> 8];
    case 'volume':
      return [code('volume'), o.volL, o.volR];
    case 'envelope': {
      const [a1, a2] = envelopeBytes(o.envelope);
      return o.envelope.mode === 'gain' ? [code('gain'), a2] : [code('adsr'), a1, a2];
    }
    case 'noise':
      return [code(o.on ? 'noiseOn' : 'noiseOff')];
    case 'pitchMod':
      return [code(o.on ? 'pitchModOn' : 'pitchModOff')];
    case 'tempo':
      return [code('tempo'), o.divisor, o.count];
    case 'echo': {
      const p = o.params;
      return [code('echo'), ...[p.delay, p.feedback, p.volumeL, p.volumeR, ...p.fir].map((v) => v & 0xff)];
    }
    case 'mainVolume':
      return [code('mainVolume'), o.volL, o.volR];
    case 'noiseClock':
      return [code('noiseClock'), o.clock];
    case 'echoWrite':
      return [code(o.on ? 'echoWriteOn' : 'echoWriteOff')];
    case 'silence':
      return [code('silence')];
    case 'arp':
      return [code('arp'), o.count & 0xff, o.count >> 8, o.rate, o.steps.length, ...o.steps.flatMap(arpStep)];
  }
}

/**
 * One step of an arp's list, 8 bytes: bit 0 of the first set for GAIN, bit 1 for echo, then the
 * key-on's VOLL, VOLR, PL, PH, SRCN, and ADSR1 and ADSR2 (or 0 and GAIN).
 */
function arpStep(k: Extract<StreamOp, { op: 'keyOn' }>): number[] {
  const [a1, a2] = envelopeBytes(k.envelope);
  const kind = (k.envelope.mode === 'gain' ? 1 : 0) | (k.echo ? 2 : 0);
  return [kind, k.volL, k.volR, k.pitch & 0xff, k.pitch >> 8, k.srcn, a1, a2];
}

function wait(out: number[], ticks: number): void {
  for (; ticks > 0; ticks -= WAIT_MAX) out.push(Math.min(ticks, WAIT_MAX) - 1);
}

/** One order entry's part of a stream: its operations in [from, to), waits, and a return. */
function subroutine(ops: TimedOp[], from: number, to: number): number[] {
  const out: number[] = [];
  let cursor = from;
  let tickStart = 0;
  const endTick = () => {
    if (out.length - tickStart > BYTES_PER_TICK_MAX) throw new Error(`A stream has ${out.length - tickStart} bytes on tick ${cursor}; the driver reads at most ${BYTES_PER_TICK_MAX}`);
  };
  for (const e of ops) {
    if (e.tick < from || e.tick >= to) continue;
    if (e.tick > cursor) {
      wait(out, e.tick - cursor);
      endTick();
      tickStart = out.length;
      cursor = e.tick;
    }
    out.push(...encodeOp(e.op));
    // The driver moves past an arp's list and starts counting again from 0.
    if (e.op.op === 'arp') {
      if (out.length - e.op.steps.length * 8 - tickStart > BYTES_PER_TICK_MAX) endTick();
      tickStart = out.length;
    }
  }
  wait(out, to - cursor);
  endTick();
  out.push(code('ret'));
  return out;
}

export interface SongData {
  /** The song data from SONG_ADDRESS, header first. */
  bytes: Uint8Array;
  /** Bytes per part: the header, the nine top-level lists and the subroutines. */
  parts: { header: number; lists: number; subroutines: number };
  /** Subroutines before and after storing identical ones once. */
  subroutineCount: { all: number; unique: number };
}

/**
 * Encodes a song for the driver. The header's directory and echo pages are left at zero for the
 * ARAM layout (image.ts) to fill in.
 */
export function encodeSong(song: DriverSong): SongData {
  const starts = song.orderStarts;
  const loopEntry = starts.indexOf(song.loopTick);
  if (loopEntry < 0) throw new Error(`The loop tick ${song.loopTick} is not the start of an order entry`);

  const unique = new Map<string, { bytes: number[]; address: number }>();
  const calls: { bytes: number[]; address: number }[][] = [];
  for (let s = 0; s < STREAM_COUNT; s++) {
    calls.push(
      starts.map((from, i) => {
        const bytes = subroutine(song.streams[s], from, starts[i + 1] ?? song.totalTicks);
        const key = bytes.join(',');
        let sub = unique.get(key);
        if (!sub) unique.set(key, (sub = { bytes, address: 0 }));
        return sub;
      }),
    );
  }
  const restore = song.loopRestore.flatMap(encodeOp);
  const listSize = (s: number) => starts.length * 3 + (s === GLOBAL_STREAM ? restore.length : 0) + 3;

  let address = SONG_ADDRESS + HEADER.size;
  const listAt: number[] = [];
  for (let s = 0; s < STREAM_COUNT; s++) {
    listAt.push(address);
    address += listSize(s);
  }
  const subsAt = address;
  for (const sub of unique.values()) {
    sub.address = address;
    address += sub.bytes.length;
  }
  if (address > 0x10000) throw new Error(`The song data needs ${address - SONG_ADDRESS} bytes; ARAM ends at $FFFF`);

  const out: number[] = [SONG_FORMAT_VERSION, 0, 0, song.baseTempo.divisor, song.baseTempo.count, song.effectVoices];
  for (const at of listAt) push16(out, at);
  for (let s = 0; s < STREAM_COUNT; s++) {
    for (const sub of calls[s]) {
      out.push(code('call'));
      push16(out, sub.address);
    }
    if (s === GLOBAL_STREAM) out.push(...restore);
    out.push(code('jump'));
    push16(out, listAt[s] + loopEntry * 3);
  }
  for (const sub of unique.values()) out.push(...sub.bytes);

  return {
    bytes: Uint8Array.from(out),
    parts: { header: HEADER.size, lists: subsAt - SONG_ADDRESS - HEADER.size, subroutines: address - subsAt },
    subroutineCount: { all: STREAM_COUNT * starts.length, unique: unique.size },
  };
}
