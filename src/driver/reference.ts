import { Reg } from '../dsp/registers';
import type { DspEnvelope } from '../dsp/sdsp';
import { GLOBAL_STREAM, loopsOn, songTick, type DriverSong, type KeyOnOp, type StreamOp } from './ops';

/**
 * The register writes the driver makes, computed in TypeScript: a twin of the driver's tick
 * routine, write for write and in the same order. The driver test runs the real driver on the
 * emulated APU and requires its DSP writes to equal these; a second test plays these writes through
 * the DSP registers and requires the Sequencer's audio, which ties the driver to the S-DSP model.
 *
 * A tick runs the global stream, then voices 0-7, each writing its voice registers as its
 * operations come. Key-on, key-off, noise, pitch modulation and echo are bits in shared registers,
 * so they are collected and written once at the end of the tick, in the order NON, PMON, EON, KOF,
 * KON, and NON, PMON, EON and KOF only when they change. KOF is a level: it holds the voices whose
 * last key event on this tick was a key-off, which clears the bit of a voice keyed on again before
 * KON is written.
 *
 * A voice with an arp running plays its next step first on each tick the step is due, before the
 * voice's stream operations.
 */

export type Write = [register: number, value: number];

/**
 * The writes PLAY makes before the song's first tick: the S-DSP model's starting state, and KOF with
 * only the bits of the effect voices the game holds released (none in the tests).
 */
export function initWrites(dirPage: number, esaPage: number, effectKof = 0): Write[] {
  return [[Reg.DIR, dirPage], [Reg.ESA, esaPage], ...INIT_TABLE, [Reg.FLG, FLG_PLAY], [Reg.KOF, effectKof]];
}

/**
 * FLG after the table: out of reset and mute in both cases. Echo writes stay off from the start until
 * PLAY has set ESA, because until then the echo buffer would be wherever ESA happens to point, on
 * hardware anywhere in ARAM, the driver included.
 */
export const FLG_START = 0x20;
export const FLG_PLAY = 0;

/** The driver's table of starting values, written when it starts and again on PLAY, each time followed by FLG. */
export const INIT_TABLE: Write[] = [
  [Reg.EDL, 0],
  [Reg.EFB, 0],
  [Reg.EVOLL, 0],
  [Reg.EVOLR, 0],
  ...Array.from({ length: 8 }, (_, n): Write => [(n << 4) | Reg.FIR, n === 0 ? 0x7f : 0]),
  [Reg.MVOLL, 0x7f],
  [Reg.MVOLR, 0x7f],
  [Reg.NON, 0],
  [Reg.PMON, 0],
  [Reg.EON, 0],
];

/** The echo registers in the order the echo operation writes them. */
export const ECHO_REGISTERS = [Reg.EDL, Reg.EFB, Reg.EVOLL, Reg.EVOLR, ...Array.from({ length: 8 }, (_, n) => (n << 4) | Reg.FIR)];

/** ADSR1 and ADSR2 for an ADSR envelope, or 0 and GAIN for GAIN. */
export function envelopeBytes(e: DspEnvelope): [number, number] {
  if (e.mode === 'gain') return [0, e.gain];
  return [0x80 | (e.decay << 4) | e.attack, (e.sustainLevel << 5) | e.sustainRate];
}

export class ReferenceDriver {
  private non = 0;
  private nonOut = 0;
  private pmon = 0;
  private pmonOut = 0;
  private eon = 0;
  private eonOut = 0;
  private kofOut = 0;
  private flg = 0;
  private ons = 0;
  private offs = 0;
  private out: Write[] = [];
  /** Per voice, the arp it is playing: steps left, the next step, ticks until it. */
  private readonly arps: { steps: KeyOnOp[]; rate: number; left: number; next: number; wait: number }[] = Array.from({ length: 8 }, () => ({
    steps: [],
    rate: 1,
    left: 0,
    next: 0,
    wait: 0,
  }));
  tempo: { divisor: number; count: number };
  /** Per stream, its operations by song tick. */
  private readonly byTick: Map<number, StreamOp[]>[];

  constructor(readonly song: DriverSong) {
    this.tempo = song.baseTempo;
    this.byTick = song.streams.map((stream) => {
      const m = new Map<number, StreamOp[]>();
      for (const e of stream) {
        const list = m.get(e.tick);
        if (list) list.push(e.op);
        else m.set(e.tick, [e.op]);
      }
      return m;
    });
  }

  /** CPU cycles the current tempo gives a tick. */
  get tickCycles(): number {
    return (this.tempo.divisor || 256) * this.tempo.count * 128;
  }

  /** The writes of the driver's tick `n`; ticks must be run in order from 0. */
  tick(n: number): Write[] {
    const song = this.song;
    const t = songTick(song, n);
    this.out = [];
    this.ons = 0;
    this.offs = 0;
    const atTick = (stream: number) => this.byTick[stream].get(t) ?? [];
    const global = atTick(GLOBAL_STREAM);
    for (const op of loopsOn(song, n) ? [...song.loopRestore, ...global] : global) this.run(op, GLOBAL_STREAM);
    for (let v = 0; v < 8; v++) {
      const arp = this.arps[v];
      if (arp.left) {
        if (arp.wait) arp.wait--;
        else this.arpStep(v);
      }
      for (const op of atTick(v)) this.run(op, v);
    }

    const w = (r: number, v: number) => this.out.push([r, v]);
    if (this.non !== this.nonOut) w(Reg.NON, (this.nonOut = this.non));
    if (this.pmon !== this.pmonOut) w(Reg.PMON, (this.pmonOut = this.pmon));
    if (this.eon !== this.eonOut) w(Reg.EON, (this.eonOut = this.eon));
    if (this.offs !== this.kofOut) w(Reg.KOF, (this.kofOut = this.offs));
    if (this.ons) w(Reg.KON, this.ons);
    return this.out;
  }

  /** Plays an arp's next step and counts it. */
  private arpStep(voice: number): void {
    const arp = this.arps[voice];
    this.keyOn(arp.steps[arp.next], voice);
    arp.next = (arp.next + 1) % arp.steps.length;
    arp.left--;
    arp.wait = arp.rate - 1;
  }

  private keyOn(o: KeyOnOp, voice: number): void {
    const w = (r: number, v: number) => this.out.push([r, v]);
    const base = voice << 4;
    const bit = 1 << voice;
    const [a1, a2] = envelopeBytes(o.envelope);
    w(base | Reg.VOLL, o.volL);
    w(base | Reg.VOLR, o.volR);
    w(base | Reg.PL, o.pitch & 0xff);
    w(base | Reg.PH, o.pitch >> 8);
    w(base | Reg.SRCN, o.srcn);
    w(base | Reg.ADSR1, a1);
    w(base | (o.envelope.mode === 'gain' ? Reg.GAIN : Reg.ADSR2), a2);
    this.ons |= bit;
    this.offs &= ~bit;
    this.eon = o.echo ? this.eon | bit : this.eon & ~bit;
  }

  private run(o: StreamOp, voice: number): void {
    const w = (r: number, v: number) => this.out.push([r, v]);
    const base = voice << 4;
    const bit = 1 << voice;
    switch (o.op) {
      case 'keyOn':
        this.keyOn(o, voice);
        return;
      case 'arp':
        Object.assign(this.arps[voice], { steps: o.steps, rate: o.rate, left: o.count, next: 0 });
        this.arpStep(voice);
        return;
      case 'keyOff':
        this.offs |= bit;
        return;
      case 'pitch':
        w(base | Reg.PL, o.pitch & 0xff);
        w(base | Reg.PH, o.pitch >> 8);
        return;
      case 'volume':
        w(base | Reg.VOLL, o.volL);
        w(base | Reg.VOLR, o.volR);
        return;
      case 'envelope': {
        const [a1, a2] = envelopeBytes(o.envelope);
        w(base | Reg.ADSR1, a1);
        w(base | (o.envelope.mode === 'gain' ? Reg.GAIN : Reg.ADSR2), a2);
        return;
      }
      case 'noise':
        this.non = o.on ? this.non | bit : this.non & ~bit;
        return;
      case 'pitchMod':
        this.pmon = o.on ? this.pmon | bit : this.pmon & ~bit;
        return;
      case 'tempo':
        this.tempo = { divisor: o.divisor, count: o.count };
        return;
      case 'echo': {
        const p = o.params;
        const values = [p.delay, p.feedback, p.volumeL, p.volumeR, ...p.fir];
        ECHO_REGISTERS.forEach((r, i) => w(r, values[i] & 0xff));
        return;
      }
      case 'mainVolume':
        w(Reg.MVOLL, o.volL);
        w(Reg.MVOLR, o.volR);
        return;
      case 'noiseClock':
        this.flg = (this.flg & 0xe0) | o.clock;
        w(Reg.FLG, this.flg);
        return;
      case 'echoWrite':
        this.flg = o.on ? this.flg & ~0x20 : this.flg | 0x20;
        w(Reg.FLG, this.flg);
        return;
      case 'silence':
        for (const v of songVoices(this.song.effectVoices)) {
          w((v << 4) | Reg.ADSR1, 0);
          w((v << 4) | Reg.GAIN, 0);
        }
        this.non = this.nonOut = 0;
        this.pmon = this.pmonOut = 0;
        w(Reg.NON, 0);
        w(Reg.PMON, 0);
        return;
    }
  }
}

/** The voices the song plays on: those not kept for effects, in order. */
export function songVoices(effectVoices: number): number[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].filter((v) => !(effectVoices & (1 << v)));
}
