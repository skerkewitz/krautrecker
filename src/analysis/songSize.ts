import type { GlobalEvent, IR, VoiceEvent } from '../compiler/ir';
import { DSP_RATE } from '../dsp/tables';
import { tickTimer } from '../dsp/timer';

/**
 * How many bytes of ARAM the song data would take on a driver that plays the IR as a byte stream,
 * for the decision between a stream player and a sequencer (docs/driver.md). The encoding below
 * is a sketch of such a stream, not a driver format: it exists so the sizes are realistic and so
 * repeated order entries can be compared byte for byte.
 *
 * Every IR event falls into one of four classes:
 * - composer: caused by a cell (a note, an effect the composer wrote);
 * - modulation: per-tick steps the compiler derives (vibrato, slides, tremolo, volume and echo
 *   slides) and the timed key-off after a GAIN release, all marked `auto` in the IR;
 * - repeat: a key-on of a cell that already keyed on, which is every arp step after the first
 *   and every `R` retrigger;
 * - pair: every event of a PWM pair's second voice, which mirrors the first voice.
 *
 * Each driver design keeps some classes in the data and computes the others. "With calls" sizes
 * the same data when each order entry's part of a voice is a subroutine and identical parts are
 * stored once.
 */

export type EventClass = 'composer' | 'modulation' | 'repeat' | 'pair';

export const EVENT_CLASSES: EventClass[] = ['composer', 'modulation', 'repeat', 'pair'];

export interface DriverVariant {
  id: 'stream' | 'computesPairs' | 'computesRepeats' | 'computesModulation' | 'computesAll';
  label: string;
  /** The event classes this design keeps in the song data. */
  keeps: EventClass[];
}

export const DRIVER_VARIANTS: DriverVariant[] = [
  { id: 'stream', label: 'stream player (all events)', keeps: ['composer', 'modulation', 'repeat', 'pair'] },
  { id: 'computesPairs', label: 'driver computes PWM pairs only', keeps: ['composer', 'modulation', 'repeat'] },
  { id: 'computesRepeats', label: 'driver computes arps/retrigger only', keeps: ['composer', 'modulation', 'pair'] },
  { id: 'computesModulation', label: 'driver computes modulation only', keeps: ['composer', 'repeat', 'pair'] },
  { id: 'computesAll', label: 'driver computes all three', keeps: ['composer'] },
];

export type EventCounts = Record<EventClass, number>;

export interface VariantSize {
  id: DriverVariant['id'];
  label: string;
  /** Bytes per voice (0..7), as one stream per voice that ends in a jump to the loop point. */
  voices: number[];
  global: number;
  /** All voices plus the global lane. */
  total: number;
  /** The same data with one subroutine per order entry and voice, identical ones stored once. */
  withCalls: number;
}

export interface SongSize {
  ticks: number;
  /** Song length at the base tempo (tempo effects are not followed). */
  seconds: number;
  loopTick: number;
  orderEntries: number;
  events: { voices: EventCounts[]; global: EventCounts; total: EventCounts };
  variants: VariantSize[];
  aram: {
    capacity: number;
    driver: number;
    directory: number;
    samples: number;
    echo: number;
    /** What is left for song data after driver, directory, samples and echo buffer. */
    free: number;
    /** The song data in the driver's format, as the compiler counts it: up to the directory's page. */
    songData: number;
  };
}

// The sketched stream format. Waits take 1 byte up to 128 ticks; a voice key-on carries its sample,
// pitch, volume and envelope (EON is chosen by the opcode); other writes are an opcode plus their
// register values.
const WAIT_SHORT_MAX = 128;
const JUMP_BYTES = 3;
const CALL_BYTES = 3;
const RETURN_BYTES = 1;

const Op = {
  wait16: 0x80,
  keyOn: 0x81,
  keyOnEcho: 0x82,
  keyOff: 0x83,
  pitch: 0x84,
  volume: 0x85,
  adsr: 0x86,
  gain: 0x87,
  noiseOn: 0x88,
  noiseOff: 0x89,
  pitchModOn: 0x8a,
  pitchModOff: 0x8b,
  jump: 0x8c,
  ret: 0x8e,
  tempo: 0x90,
  echo: 0x91,
  mainVolume: 0x92,
  noiseClock: 0x93,
  echoWriteOn: 0x94,
  echoWriteOff: 0x95,
} as const;

const u8 = (v: number) => Math.round(v) & 0xff;

function wait(out: number[], ticks: number): void {
  while (ticks > 0) {
    if (ticks <= WAIT_SHORT_MAX) {
      out.push(ticks - 1);
      return;
    }
    const step = Math.min(ticks, 0xffff);
    out.push(Op.wait16, step & 0xff, step >> 8);
    ticks -= step;
  }
}

function envelopeBytes(env: Extract<VoiceEvent, { type: 'keyOn' }>['envelope']): number[] {
  if (env.mode === 'gain') return [0, u8(env.gain)];
  // ADSR1 (enable, decay, attack) and ADSR2 (sustain level, sustain rate), as the DSP takes them.
  return [0x80 | ((env.decay & 7) << 4) | (env.attack & 15), ((env.sustainLevel & 7) << 5) | (env.sustainRate & 31)];
}

function encodeVoiceEvent(out: number[], e: VoiceEvent): void {
  switch (e.type) {
    case 'keyOn': {
      const p = Math.round(e.pitch) & 0x3fff;
      out.push(e.echo ? Op.keyOnEcho : Op.keyOn, u8(e.sampleSlot), p & 0xff, p >> 8, u8(e.volL), u8(e.volR), ...envelopeBytes(e.envelope));
      return;
    }
    case 'keyOff':
      out.push(Op.keyOff);
      return;
    case 'setPitch': {
      const p = Math.round(e.pitch) & 0x3fff;
      out.push(Op.pitch, p & 0xff, p >> 8);
      return;
    }
    case 'setVolume':
      out.push(Op.volume, u8(e.volL), u8(e.volR));
      return;
    case 'setEnvelope':
      if (e.envelope.mode === 'gain') out.push(Op.gain, u8(e.envelope.gain));
      else out.push(Op.adsr, ...envelopeBytes(e.envelope));
      return;
    case 'noise':
      out.push(e.enabled ? Op.noiseOn : Op.noiseOff);
      return;
    case 'pitchMod':
      out.push(e.enabled ? Op.pitchModOn : Op.pitchModOff);
      return;
  }
}

function encodeGlobalEvent(out: number[], e: GlobalEvent): void {
  switch (e.type) {
    case 'tempo':
      // The driver would set a timer divisor; one byte holds it.
      out.push(Op.tempo, u8(e.bpm));
      return;
    case 'echo': {
      const p = e.params;
      out.push(Op.echo, u8(p.delay), u8(p.feedback), u8(p.volumeL), u8(p.volumeR), ...p.fir.slice(0, 8).map(u8));
      return;
    }
    case 'mainVolume':
      out.push(Op.mainVolume, u8(e.volL), u8(e.volR));
      return;
    case 'noiseClock':
      out.push(Op.noiseClock, u8(e.clock));
      return;
    case 'echoWrite':
      out.push(e.enabled ? Op.echoWriteOn : Op.echoWriteOff);
      return;
  }
}

interface Classified<E> {
  event: E;
  cls: EventClass;
}

/**
 * Sorts a lane by tick (stable) and classes each event. A PWM pair's key-on opens a pair note;
 * `keyedCells` holds the cells that keyed on so far, across all lanes.
 */
function classifyVoice(lane: VoiceEvent[], keyedCells: Set<string>): Classified<VoiceEvent>[] {
  const sorted = [...lane].sort((a, b) => a.tick - b.tick);
  let pair = false;
  return sorted.map((event) => {
    if (event.type === 'keyOn') pair = event.pairVoice === true;
    let cls: EventClass = pair ? 'pair' : event.auto ? 'modulation' : 'composer';
    if (cls === 'composer' && event.type === 'keyOn') {
      const s = event.source;
      const cell = `${s.orderIndex}:${s.track}:${s.line}:${s.column}`;
      if (keyedCells.has(cell)) cls = 'repeat';
      keyedCells.add(cell);
    }
    return { event, cls };
  });
}

function classifyGlobal(lane: GlobalEvent[]): Classified<GlobalEvent>[] {
  return [...lane]
    .sort((a, b) => a.tick - b.tick)
    .map((event) => ({ event, cls: 'auto' in event && event.auto ? 'modulation' : 'composer' }));
}

/** Encodes the events of [from, to) with waits relative to `from`, padded to `to`. */
function encodeSpan<E extends { tick: number }>(events: E[], from: number, to: number, encode: (out: number[], e: E) => void): { bytes: number[]; count: number } {
  const bytes: number[] = [];
  let cursor = from;
  let count = 0;
  for (const e of events) {
    if (e.tick < from || e.tick >= to) continue;
    wait(bytes, e.tick - cursor);
    cursor = e.tick;
    encode(bytes, e);
    count++;
  }
  wait(bytes, to - cursor);
  return { bytes, count };
}

function emptyCounts(): EventCounts {
  return { composer: 0, modulation: 0, repeat: 0, pair: 0 };
}

/** Start tick of each order entry, in song order. */
function orderStarts(ir: Pick<IR, 'lines'>): number[] {
  const starts: number[] = [];
  let last = -1;
  for (const l of ir.lines) {
    if (l.orderIndex === last) continue;
    last = l.orderIndex;
    starts.push(l.tick);
  }
  return starts;
}

export function measureSongSize(ir: Pick<IR, 'voices' | 'global' | 'lines' | 'loopTick' | 'totalTicks' | 'timing' | 'aram'>): SongSize {
  const keyedCells = new Set<string>();
  const voices = ir.voices.map((lane) => classifyVoice(lane, keyedCells));
  const global = classifyGlobal(ir.global);

  const voiceCounts = voices.map((lane) => {
    const c = emptyCounts();
    for (const e of lane) c[e.cls]++;
    return c;
  });
  const globalCounts = emptyCounts();
  for (const e of global) globalCounts[e.cls]++;
  const total = emptyCounts();
  for (const c of [...voiceCounts, globalCounts]) for (const k of EVENT_CLASSES) total[k] += c[k];

  const starts = orderStarts(ir);
  const bounds = starts.map((s, i) => [s, starts[i + 1] ?? ir.totalTicks] as const);

  const variants = DRIVER_VARIANTS.map((variant): VariantSize => {
    const keep = (cls: EventClass) => variant.keeps.includes(cls);
    // Each lane as its event count and an encoder for a tick range of its kept events.
    const lane = <E extends { tick: number }>(all: Classified<E>[], encode: (out: number[], e: E) => void) => {
      const events = all.filter((e) => keep(e.cls)).map((e) => e.event);
      return { count: events.length, span: (from: number, to: number) => encodeSpan(events, from, to, encode) };
    };
    const lanes = [...voices.map((l) => lane(l, encodeVoiceEvent)), lane(global, encodeGlobalEvent)];

    // One stream per lane: its events, then a jump back to the loop point. A lane with nothing
    // to play takes no bytes.
    const flat = lanes.map((l) => (l.count === 0 ? 0 : l.span(0, ir.totalTicks).bytes.length + JUMP_BYTES));

    // With calls: a lane is a list of calls, one per order entry, then a jump to the loop entry.
    // An entry with no events is a plain wait in that list instead of a call.
    const stored = new Set<string>();
    let withCalls = 0;
    for (const l of lanes) {
      if (l.count === 0) continue;
      for (const [from, to] of bounds) {
        const span = l.span(from, to);
        if (span.count === 0) {
          withCalls += span.bytes.length;
          continue;
        }
        withCalls += CALL_BYTES;
        const key = span.bytes.join(',');
        if (stored.has(key)) continue;
        stored.add(key);
        withCalls += span.bytes.length + RETURN_BYTES;
      }
      withCalls += JUMP_BYTES;
    }

    return {
      id: variant.id,
      label: variant.label,
      voices: flat.slice(0, -1),
      global: flat[flat.length - 1],
      total: flat.reduce((a, b) => a + b, 0),
      withCalls,
    };
  });

  const { timing, aram } = ir;
  const ticksPerSecond = DSP_RATE / tickTimer(timing.bpm, timing.linesPerBeat, timing.ticksPerLine).samplesPerTick;
  const used = aram.driver + aram.directory + aram.samplesTotal + aram.effects + aram.echo;
  return {
    ticks: ir.totalTicks,
    seconds: ir.totalTicks / ticksPerSecond,
    loopTick: ir.loopTick,
    orderEntries: starts.length,
    events: { voices: voiceCounts, global: globalCounts, total },
    variants,
    aram: {
      capacity: aram.capacity,
      driver: aram.driver,
      directory: aram.directory,
      samples: aram.samplesTotal,
      echo: aram.echo,
      free: aram.capacity - used,
      songData: aram.song,
    },
  };
}

/** A plain-text report of one song's size, for the command line. */
export function formatSongSize(title: string, s: SongSize): string {
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`.padStart(9);
  const num = (n: number, w = 10) => String(n).padStart(w);
  const time = `${Math.floor(s.seconds / 60)}:${String(Math.round(s.seconds % 60)).padStart(2, '0')}`;
  const lines: string[] = [];
  lines.push(`${title}: ${s.ticks} ticks (${time} at base tempo), ${s.orderEntries} order entries, loop at tick ${s.loopTick}`);
  lines.push('');
  lines.push(`Events      ${'composer'.padStart(10)}${'modulation'.padStart(12)}${'arp/retrig'.padStart(12)}${'PWM pair'.padStart(10)}`);
  const row = (name: string, c: EventCounts) => `${name.padEnd(12)}${num(c.composer)}${num(c.modulation, 12)}${num(c.repeat, 12)}${num(c.pair)}`;
  s.events.voices.forEach((c, v) => lines.push(row(`voice ${v}`, c)));
  lines.push(row('global', s.events.global));
  lines.push(row('total', s.events.total));
  lines.push('');
  lines.push(`Bytes${' '.repeat(39)}${'one stream'.padStart(11)}${'with calls'.padStart(11)}`);
  for (const v of s.variants) lines.push(`${v.label.padEnd(44)}${kb(v.total).padStart(11)}${kb(v.withCalls).padStart(11)}`);
  const stream = s.variants[0];
  lines.push(`  per voice (stream player): ${stream.voices.map((b, i) => `${i}: ${(b / 1024).toFixed(1)}`).join('  ')}  global: ${(stream.global / 1024).toFixed(1)} KB`);
  lines.push('');
  const a = s.aram;
  lines.push(
    `ARAM free for song data: ${kb(a.free).trim()} (${a.capacity} - driver ${a.driver} - directory ${a.directory} - samples ${a.samples} - effects and echo ${a.capacity - a.driver - a.directory - a.samples - a.free})`,
  );
  lines.push(`Song data in the driver's format: ${kb(a.songData).trim()}`);
  return lines.join('\n') + '\n';
}
