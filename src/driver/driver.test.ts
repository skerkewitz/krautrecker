import { describe, expect, it } from 'vitest';
import { encodeBrr } from '../brr/brr';
import { buildSample } from '../brr/sampleBuild';
import { compileSong } from '../compiler/compile';
import type { GlobalEvent, IR, KeyOnEvent, SourceRef, VoiceEvent } from '../compiler/ir';
import { DspRegisters } from '../dsp/registers';
import { SDsp, type DspEnvelope, type DspSample } from '../dsp/sdsp';
import { Sequencer } from '../dsp/sequencer';
import { DEMOS } from '../model/demos';
import { Apu, CYCLES_PER_SAMPLE } from '../spc700/apu';
import { aramImage, type AramImage } from './image';
import { driverSong, type DriverSong } from './ops';
import { PortHost } from './ports';
import { initWrites, ReferenceDriver, type Write } from './reference';
import { DRIVER_ADDRESS } from './songData';

/** Ticks past the song's end the tests play, so the loop back is covered. */
const AFTER_END = 40;
/** CPU cycles after its start by which a tick's writes are done: 8 ms. */
const LATEST_WRITE = 8192;
/** A demo song takes a few seconds to play through both ways. */
const SLOW = 60_000;

interface Case {
  ir: IR;
  samples: DspSample[];
  song: DriverSong;
  image: AramImage;
  ticks: number;
}

function prepare(ir: IR, samples: DspSample[]): Case {
  const song = driverSong(ir);
  return { ir, samples, song, image: aramImage(song, samples), ticks: song.totalTicks + AFTER_END };
}

/** The reference's writes for ticks 0..ticks-1, and each tick's length in CPU cycles. */
function referenceTicks(song: DriverSong, ticks: number): { writes: Write[][]; cycles: number[] } {
  const ref = new ReferenceDriver(song);
  const writes: Write[][] = [];
  const cycles: number[] = [];
  for (let n = 0; n < ticks; n++) {
    writes.push(ref.tick(n));
    cycles.push(ref.tickCycles);
  }
  return { writes, cycles };
}

/** Plays the reference's writes through the DSP registers and the IR through the Sequencer. */
function expectReferenceSoundsAsSequencer({ ir, samples, song, image, ticks }: Case): void {
  const ref = referenceTicks(song, ticks);
  const regs = new DspRegisters(new SDsp(), image.ram.slice());
  for (const [r, v] of initWrites(image.dirPage, image.esaPage)) regs.write(r, v);
  const total = ref.cycles.reduce((a, c) => a + c, 0) / CYCLES_PER_SAMPLE;
  const got = [new Float32Array(total), new Float32Array(total)];
  let at = 0;
  for (let n = 0; n < ticks; n++) {
    for (const [r, v] of ref.writes[n]) regs.write(r, v);
    const len = ref.cycles[n] / CYCLES_PER_SAMPLE;
    regs.dsp.render(got[0], got[1], at, len);
    at += len;
  }

  const dsp = new SDsp();
  dsp.setSamples(samples);
  const seq = new Sequencer(dsp);
  seq.load(ir);
  seq.play(0, null, true);
  const want = [new Float32Array(total), new Float32Array(total)];
  seq.render(want[0], want[1], 0, total);

  // Compare second by second, so a difference names where it starts.
  const second = 32000;
  for (let s = 0; s < total; s += second) {
    const end = Math.min(total, s + second);
    expect(got[0].subarray(s, end), `left channel from ${s / second} s`).toEqual(want[0].subarray(s, end));
    expect(got[1].subarray(s, end), `right channel from ${s / second} s`).toEqual(want[1].subarray(s, end));
  }
  expect(want[0].some((x) => x !== 0)).toBe(true);
}

/** Runs the driver on the APU and compares its DSP writes, tick by tick, to the reference's. */
function expectDriverMakesReferenceWrites({ song, image, ticks }: Case): void {
  const ref = referenceTicks(song, ticks);
  const apu = new Apu();
  apu.ram.set(image.ram);
  apu.cpu.pc = DRIVER_ADDRESS;
  // The driver starts idle and answers ready; PLAY starts the song.
  const host = new PortHost(apu);
  host.ready();
  const tickVar = 0x48;
  const driverTick = () => apu.ram[tickVar] | (apu.ram[tickVar + 1] << 8);
  const init = initWrites(image.dirPage, image.esaPage);
  const log: { tick: number; write: Write; cycle: number }[] = [];
  apu.onDspWrite = (r, v) => log.push({ tick: log.length < init.length ? -1 : driverTick(), write: [r, v], cycle: apu.cycles });
  // The ticks are timed from the write that switches timer 0 on.
  let timerOn = -1;
  const write = apu.write.bind(apu);
  apu.write = (address, value) => {
    if (address === 0xf1 && value & 1 && timerOn < 0) timerOn = apu.cycles;
    write(address, value);
  };
  host.play();
  while (driverTick() < ticks && !apu.cpu.halted) apu.runUntil(apu.cycles + 100_000);

  expect(log.filter((e) => e.tick === -1).map((e) => e.write)).toEqual(init);
  const byTick: Write[][] = Array.from({ length: ticks }, () => []);
  const firstCycle: number[] = Array(ticks).fill(-1);
  const lastCycle: number[] = Array(ticks).fill(-1);
  for (const e of log) {
    if (e.tick < 0 || e.tick >= ticks) continue;
    byTick[e.tick].push(e.write);
    if (firstCycle[e.tick] < 0) firstCycle[e.tick] = e.cycle;
    lastCycle[e.tick] = e.cycle;
  }
  for (let n = 0; n < ticks; n++) expect(byTick[n], `tick ${n}`).toEqual(ref.writes[n]);

  // A tick starts up to 128 cycles early, because the timer's first step comes at the next multiple
  // of 128 cycles after it is switched on. Its last write, KON, comes when its streams are played:
  // the demos need up to 6.8 ms at the start of an order entry, where every stream calls its next
  // subroutine. The ticks never drift from the tempo, and a tick's writes end before the next tick.
  let start = timerOn;
  for (let n = 0; n < ticks; n++) {
    if (firstCycle[n] >= 0) {
      expect(firstCycle[n] - start, `tick ${n} starts early`).toBeGreaterThanOrEqual(-128);
      expect(lastCycle[n] - start, `tick ${n} ends late`).toBeLessThanOrEqual(Math.min(LATEST_WRITE, ref.cycles[n] - 128));
    }
    start += ref.cycles[n];
  }
}

const demos = DEMOS.map((d) => {
  const project = d.make();
  const samples = project.samples.map((s) => {
    const b = buildSample(s);
    return { brr: b.brr, loopBlock: b.loopBlock };
  });
  return { id: d.id, ...prepare(compileSong(project), samples) };
});

describe.each(demos)('the driver on $id', (c) => {
  it('fits in ARAM with its samples', () => {
    expect(c.image.layout.samples[1]).toBeLessThanOrEqual(c.image.layout.echo[0]);
  });

  it('has reference writes that sound as the Sequencer plays the IR, through the loop', () => expectReferenceSoundsAsSequencer(c), SLOW);

  it('makes the reference writes on the emulated APU, tick for tick and on time', () => expectDriverMakesReferenceWrites(c), SLOW);
});

/**
 * A short song for what the demos leave out: tempos that need several timer periods per tick,
 * a key-on and a key-off on one tick in both orders, a GAIN key-on with echo, envelope changes on a
 * sounding voice, noise and pitch modulation switched off, echo writes off and on, and a later
 * directory entry.
 */
/** A voice event without its tick and source, case by case. */
type Untimed = VoiceEvent extends infer E ? (E extends VoiceEvent ? Omit<E, 'tick' | 'source'> : never) : never;

function syntheticCase(): Case {
  const saw = encodeBrr(
    Int16Array.from({ length: 256 }, (_, i) => ((i % 32) - 16) * 1200),
    64,
  );
  const source: SourceRef = { orderIndex: 0, sceneId: 's', track: 0, line: 0, column: 0, clipId: null, clipLine: 0 };
  const adsr: DspEnvelope = { mode: 'adsr', attack: 12, decay: 4, sustainLevel: 5, sustainRate: 14 };
  const keyOn = (tick: number, rest: Partial<KeyOnEvent> = {}): VoiceEvent => ({
    type: 'keyOn',
    tick,
    source,
    note: 60,
    deviceId: 'd',
    sampleSlot: 0,
    pitch: 0x0d00,
    volL: 70,
    volR: 50,
    envelope: adsr,
    echo: false,
    ...rest,
  });
  const at = (tick: number, e: Untimed) => ({ ...e, tick, source }) as VoiceEvent;
  const echo = (tick: number, delay: number, feedback: number): GlobalEvent => ({
    tick,
    type: 'echo',
    params: { delay, feedback, volumeL: 40, volumeR: -30, fir: [100, 20, -10, 0, 0, 5, 0, 0] },
  });

  const voices: VoiceEvent[][] = Array.from({ length: 8 }, () => []);
  voices[0] = [
    keyOn(0),
    at(3, { type: 'keyOff' }),
    keyOn(3, { pitch: 0x0e00 }),
    keyOn(5),
    at(5, { type: 'keyOff' }),
    keyOn(9, { envelope: { mode: 'gain', gain: 0x7f }, echo: true }),
    at(12, { type: 'setEnvelope', envelope: adsr }),
    at(14, { type: 'setEnvelope', envelope: { mode: 'gain', gain: 0x9c }, release: true }),
    at(16, { type: 'keyOff' }),
    keyOn(28, { echo: true, volL: -60 & 0xff }),
    at(31, { type: 'setPitch', pitch: 0x1100 }),
  ];
  voices[1] = [
    keyOn(2, { envelope: { mode: 'gain', gain: 0x40 } }),
    at(4, { type: 'noise', enabled: true }),
    at(6, { type: 'noise', enabled: false }),
    at(7, { type: 'pitchMod', enabled: true }),
    at(11, { type: 'pitchMod', enabled: false }),
    at(13, { type: 'setVolume', volL: 30, volR: 90 }),
    keyOn(30, { echo: true }),
    at(33, { type: 'pitchMod', enabled: true }),
  ];
  // An arp of three steps every 2 ticks across the order entry at tick 8, one step in GAIN mode
  // with echo, and a volume change on the tick of a step.
  const arpSteps: Partial<KeyOnEvent>[] = [{ pitch: 0x0800 }, { pitch: 0x0a00, envelope: { mode: 'gain', gain: 0x30 }, echo: true }, { pitch: 0x0c00 }];
  for (let t = 1; t < 21; t += 2) voices[2].push(keyOn(t, arpSteps[((t - 1) / 2) % 3]));
  voices[2].push(at(11, { type: 'setVolume', volL: 20, volR: 100 }));
  voices[2].sort((a, b) => a.tick - b.tick);
  // A retrigger every 3 ticks, broken once by a pitch change that comes before the key-on.
  for (let t = 24; t < 40; t += 3) {
    if (t === 33) voices[3].push(at(t, { type: 'setPitch', pitch: 0x0900 }));
    voices[3].push(keyOn(t, { pitch: 0x0900, volL: 50 }));
  }
  voices[7] = [keyOn(26, { startBlock: 2, pairVoice: true }), at(38, { type: 'keyOff' })];
  const global: GlobalEvent[] = [
    { tick: 0, type: 'mainVolume', volL: 100, volR: 90 },
    echo(0, 2, 60),
    { tick: 10, type: 'tempo', bpm: 150 },
    { tick: 15, type: 'echoWrite', enabled: false },
    { tick: 18, type: 'noiseClock', clock: 12 },
    { tick: 20, type: 'tempo', bpm: 30 },
    { tick: 22, type: 'echoWrite', enabled: true },
    echo(25, 3, -40),
    { tick: 27, type: 'mainVolume', volL: 80, volR: 80 },
  ];
  const line = (orderIndex: number, tick: number) => ({ orderIndex, sceneId: 's', line: 0, tick });
  const ir: IR = {
    // 40 BPM at 4 x 6 ticks per beat is 500 timer steps a tick: two periods.
    timing: { bpm: 40, linesPerBeat: 4, ticksPerLine: 6 },
    totalTicks: 40,
    loopTick: 8,
    voices,
    global,
    reservedVoices: [],
    sampleSlots: ['saw'],
    lines: [line(0, 0), line(1, 8), line(2, 24)],
    voiceUsage: [],
    diagnostics: [],
    aram: { driver: 0, song: 0, directory: 0, samples: [], samplesTotal: 0, effects: 0, echo: 0, total: 0, capacity: 0 },
  };
  return prepare(ir, [{ brr: saw.data, loopBlock: saw.loopBlock }]);
}

describe('the driver on a song made for its edge cases', () => {
  const c = syntheticCase();

  it('turns the repeated key-ons into arps that end at each order entry', () => {
    const arps = (v: number) => c.song.streams[v].flatMap((e) => (e.op.op === 'arp' ? [[e.tick, e.op.rate, e.op.count, e.op.steps.length]] : []));
    // Ticks 1-7 and 9-19 on voice 2, split at the order entry starting at tick 8.
    expect(arps(2)).toEqual([
      [1, 2, 4, 3],
      [9, 2, 6, 3],
    ]);
    // The retrigger runs to tick 30; at 33 the key-on comes after a pitch change, and a new run starts.
    expect(arps(3)).toEqual([
      [24, 3, 3, 1],
      [33, 3, 3, 1],
    ]);
  });

  it('uses tempos of one, two and three timer periods per tick', () => {
    const counts = c.song.streams[8].flatMap((e) => (e.op.op === 'tempo' ? [e.op.count] : []));
    expect([c.song.baseTempo.count, ...counts]).toEqual([2, 1, 3]);
  });

  it('has reference writes that sound as the Sequencer plays the IR, through the loop', () => expectReferenceSoundsAsSequencer(c));

  it('makes the reference writes on the emulated APU, tick for tick and on time', () => expectDriverMakesReferenceWrites(c));
});
