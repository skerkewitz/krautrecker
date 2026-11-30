import { describe, expect, it } from 'vitest';
import { encodeBrr } from '../brr/brr';
import type { IR, SourceRef, VoiceEvent } from '../compiler/ir';
import { Reg } from '../dsp/registers';
import { Apu } from '../spc700/apu';
import { iplUpload } from '../spc700/ipl';
import { driver } from './driver';
import { aramImage } from './image';
import { driverSong } from './ops';
import { PORT_INTERFACE_VERSION, PortHost, READY } from './ports';
import { initWrites, ReferenceDriver, type Write } from './reference';
import { DRIVER_ADDRESS, SONG_ADDRESS, SONG_FORMAT_VERSION } from './songData';

/** A short song on voices 0 and 1 that keeps voices 6 and 7 for effects and loops at tick 8. */
function tinySong() {
  const saw = encodeBrr(
    Int16Array.from({ length: 128 }, (_, i) => ((i % 32) - 16) * 1500),
    32,
  );
  const source: SourceRef = { orderIndex: 0, sceneId: 's', track: 0, line: 0, column: 0, clipId: null, clipLine: 0 };
  const keyOn = (tick: number, pitch: number): VoiceEvent => ({
    type: 'keyOn',
    tick,
    source,
    note: 60,
    deviceId: 'd',
    sampleSlot: 0,
    pitch,
    volL: 60,
    volR: 60,
    envelope: { mode: 'adsr', attack: 15, decay: 0, sustainLevel: 7, sustainRate: 0 },
    echo: false,
  });
  const voices: VoiceEvent[][] = Array.from({ length: 8 }, () => []);
  for (let t = 0; t < 24; t += 2) voices[0].push(keyOn(t, 0x0c00 + (t % 6) * 0x100));
  voices[1] = [keyOn(1, 0x0800), { type: 'keyOff', tick: 5, source }, keyOn(9, 0x0900), { type: 'keyOff', tick: 20, source }];
  const line = (orderIndex: number, tick: number) => ({ orderIndex, sceneId: 's', line: 0, tick });
  const ir: IR = {
    timing: { bpm: 150, linesPerBeat: 4, ticksPerLine: 6 },
    totalTicks: 24,
    loopTick: 8,
    voices,
    global: [{ tick: 0, type: 'mainVolume', volL: 100, volR: 100 }],
    reservedVoices: [6, 7],
    sampleSlots: ['saw'],
    lines: [line(0, 0), line(1, 8)],
    voiceUsage: [],
    diagnostics: [],
    aram: { driver: 0, song: 0, directory: 0, samples: [], samplesTotal: 0, effects: 0, echo: 0, total: 0, capacity: 0 },
  };
  const song = driverSong(ir);
  return { song, image: aramImage(song, [{ brr: saw.data, loopBlock: saw.loopBlock }]) };
}

/** An APU with the song's image loaded and the driver running, ready for commands. */
function running() {
  const { song, image } = tinySong();
  const apu = new Apu();
  apu.ram.set(image.ram);
  apu.cpu.pc = DRIVER_ADDRESS;
  const host = new PortHost(apu);
  const versions = host.ready();
  const log: { write: Write; cycle: number }[] = [];
  apu.onDspWrite = (r, v) => log.push({ write: [r, v], cycle: apu.cycles });
  const tick = () => apu.ram[0x48] | (apu.ram[0x49] << 8);
  const runTicks = (n: number) => {
    const until = tick() + n;
    while (tick() < until) apu.runUntil(apu.cycles + 1000);
  };
  return { song, image, apu, host, versions, log, tick, runTicks };
}

const writesTo = (log: { write: Write }[], register: number) => log.filter((e) => e.write[0] === register).map((e) => e.write[1]);

describe('the port interface', () => {
  it('answers ready with its versions, and leaves the DSP out of reset and mute', () => {
    const { apu, versions } = running();
    expect(apu.readPort(1)).toBe(READY);
    expect(versions).toEqual({ portInterface: PORT_INTERFACE_VERSION, songFormat: SONG_FORMAT_VERSION });
    expect(apu.dspRegisters.read(Reg.FLG)).toBe(0x20); // echo writes off until PLAY
    expect(apu.dsp.mute).toBe(false);
  });

  it('keeps echo writes off from its start until PLAY has set ESA', () => {
    // Until then ESA points anywhere, on hardware into the driver itself. The model keeps its echo
    // buffer to itself, so the test watches FLG's echo-write bit instead of ARAM.
    const { image } = tinySong();
    const apu = new Apu();
    apu.ram.set(image.ram);
    apu.cpu.pc = DRIVER_ADDRESS;
    const log: Write[] = [];
    apu.onDspWrite = (r, v) => log.push([r, v]);
    const host = new PortHost(apu);
    host.ready();
    for (let i = 0; i < 100; i++) host.dsp(0x6f, 0);
    const beforePlay = log.length;
    host.play();
    const flgBefore = writesTo(log.slice(0, beforePlay).map((write) => ({ write })), Reg.FLG);
    expect(flgBefore.length).toBeGreaterThan(0);
    expect(flgBefore.every((v) => v & 0x20)).toBe(true);
    const afterPlay = log.slice(beforePlay).map((w) => w[0]);
    expect(afterPlay.indexOf(Reg.ESA)).toBeLessThan(afterPlay.indexOf(Reg.FLG));
    expect(apu.dspRegisters.read(Reg.FLG)).toBe(0);
  });

  it('starts the song only on PLAY, with the starting writes of the reference', () => {
    const { host, log, tick, runTicks, image } = running();
    runTicks(0);
    for (let i = 0; i < 5000; i++) host.dsp(0x6f, 0); // exchanges take time; no song plays meanwhile
    expect(tick()).toBe(0);
    log.length = 0;
    host.play();
    expect(log.slice(0, initWrites(image.dirPage, image.esaPage).length).map((e) => e.write)).toEqual(initWrites(image.dirPage, image.esaPage));
    runTicks(3);
    expect(tick()).toBe(4); // PLAY plays tick 0 at once
  });

  it('passes an effect voice write through, and drops song voices and global registers', () => {
    const { apu, host, log } = running();
    host.play();
    log.length = 0;
    host.dsp(0x60 | Reg.VOLL, 0x33); // voice 6: an effect voice
    host.dsp(0x70 | Reg.SRCN, 0x01);
    host.dsp(0x00 | Reg.VOLL, 0x44); // voice 0: the song's
    host.dsp(Reg.FLG, 0xe0);
    host.dsp(Reg.MVOLL, 0);
    host.dsp(Reg.EON, 0xff);
    host.dsp(Reg.DIR, 0x99);
    host.dsp(0x6a, 0x12); // $xA: not a voice register
    const passed = log.filter((e) => e.write[0] !== Reg.KOF && e.write[0] !== Reg.KON && (e.write[0] & 0x0f) <= Reg.OUTX && e.write[0] >> 4 >= 6);
    expect(passed.map((e) => e.write)).toEqual([
      [0x60, 0x33],
      [0x74, 0x01],
    ]);
    expect(apu.dspRegisters.read(Reg.FLG)).toBe(0);
    expect(apu.dspRegisters.read(Reg.DIR)).not.toBe(0x99);
    expect(writesTo(log, Reg.EON).every((v) => (v & 0xc0) === 0)).toBe(true);
    expect(log.some((e) => e.write[0] === 0x00 && e.write[1] === 0x44)).toBe(false);
  });

  it('writes an effect key-on at once with only the effect bits, and spaces every KON write', () => {
    const { host, log, runTicks } = running();
    host.play();
    log.length = 0;
    host.dsp(Reg.KON, 0xc3);
    expect(log.map((e) => e.write)).toEqual([[Reg.KON, 0xc0]]);
    // Effect key-ons between and during the song's ticks: no two KON writes closer than 2 samples.
    for (let i = 0; i < 400; i++) {
      host.dsp(Reg.KON, 0x80);
      if (i % 20 === 0) runTicks(1);
    }
    const kon = log.filter((e) => e.write[0] === Reg.KON);
    expect(kon.length).toBeGreaterThan(400);
    for (let i = 1; i < kon.length; i++) expect(kon[i].cycle - kon[i - 1].cycle).toBeGreaterThanOrEqual(64);
  });

  it('keeps an effect voice key-off beside the song', () => {
    const { host, log, runTicks } = running();
    host.play();
    log.length = 0;
    host.dsp(Reg.KOF, 0x41); // voice 6 is an effect voice; voice 0 is not
    expect(writesTo(log, Reg.KOF).at(-1)).toBe(0x40);
    runTicks(30); // the song's key-offs and their clearing, past the loop
    expect(writesTo(log, Reg.KOF).every((v) => (v & 0x40) !== 0)).toBe(true);
    host.dsp(Reg.KOF, 0);
    log.length = 0;
    runTicks(30);
    expect(writesTo(log, Reg.KOF).every((v) => (v & 0xc0) === 0)).toBe(true);
  });

  it('lets an effect play through the song loop, which cuts only the song voices', () => {
    const { apu, host, log, runTicks, song } = running();
    host.play();
    // An effect on voice 7: the song's sample, GAIN direct at full.
    host.dsp(0x70 | Reg.VOLL, 0x40);
    host.dsp(0x70 | Reg.VOLR, 0x40);
    host.dsp(0x70 | Reg.PH, 0x08);
    host.dsp(0x70 | Reg.SRCN, 0);
    host.dsp(0x70 | Reg.ADSR1, 0);
    host.dsp(0x70 | Reg.GAIN, 0x7f);
    host.dsp(Reg.KON, 0x80);
    log.length = 0;
    const l = new Float32Array(64);
    const r = new Float32Array(64);
    while (apu.ram[0x48] < song.totalTicks + 4) apu.render(l, r, 0, 64);
    expect(apu.dsp.envelopeLevel(7)).toBe(0x7f0);
    expect(writesTo(log, Reg.FLG).every((v) => !(v & 0x80))).toBe(true);
    // The loop wrote GAIN direct 0 to the song's voices 0-5, and nothing to 6 and 7.
    const cut = log.filter((e) => (e.write[0] & 0x0f) === Reg.GAIN && e.write[1] === 0).map((e) => e.write[0] >> 4);
    expect([...new Set(cut)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    runTicks(1);
  });

  it('stops the song on STOP, keying off only its voices, and restarts it on PLAY', () => {
    const { host, log, tick, runTicks, image } = running();
    host.play();
    runTicks(5);
    host.dsp(Reg.KOF, 0x80);
    log.length = 0;
    host.stop();
    expect(log.map((e) => e.write)).toEqual([[Reg.KOF, 0xbf]]);
    const stoppedAt = tick();
    for (let i = 0; i < 3000; i++) host.dsp(0x60 | Reg.VOLL, i & 0x7f);
    expect(tick()).toBe(stoppedAt);
    log.length = 0;
    host.play();
    // A fresh start after STOP: no cut, the starting writes with the effect's KOF bit kept.
    expect(log.slice(0, 3).map((e) => e.write)).toEqual(initWrites(image.dirPage, image.esaPage, 0x80).slice(0, 3));
    expect(writesTo(log, Reg.KOF)[0]).toBe(0x80);
    expect(tick()).toBe(1);
  });

  it('cuts the song voices first when PLAY restarts a song that plays', () => {
    const { host, log, runTicks } = running();
    host.play();
    runTicks(3);
    log.length = 0;
    host.play();
    const first = log.slice(0, 12).map((e) => e.write);
    expect(first).toEqual([0, 1, 2, 3, 4, 5].flatMap((v): Write[] => [
      [(v << 4) | Reg.ADSR1, 0],
      [(v << 4) | Reg.GAIN, 0],
    ]));
  });

  it('ignores an unknown command, answering it', () => {
    const { host, tick, runTicks } = running();
    host.play();
    runTicks(2);
    (host as unknown as { exchange(p: number): void }).exchange(0xfe);
    runTicks(1);
    expect(tick()).toBe(4); // tick 0 on PLAY, then 2 and 1 more: the song plays on
  });
});

describe('the loader', () => {
  it('loads a song after the boot ROM uploaded only the driver, three bytes per exchange', () => {
    const { song, image } = tinySong();
    const apu = new Apu();
    const lastKick = iplUpload(apu, [{ address: DRIVER_ADDRESS, bytes: driver().code }], DRIVER_ADDRESS);
    const host = new PortHost(apu);
    host.ready(lastKick);

    const end = image.layout.samples[1];
    const data = image.ram.subarray(SONG_ADDRESS, end);
    const before = host.exchanges;
    host.load(SONG_ADDRESS, data);
    expect(host.exchanges - before).toBe(2 + Math.ceil(data.length / 3));
    expect([...apu.ram.subarray(SONG_ADDRESS, end)]).toEqual([...data]);

    // And it plays as the reference says.
    const log: Write[] = [];
    host.play();
    apu.onDspWrite = (r, v) => log.push([r, v]);
    const ref = new ReferenceDriver(song);
    ref.tick(0);
    const want: Write[] = [];
    for (let n = 1; n < 30; n++) want.push(...ref.tick(n));
    while ((apu.ram[0x48] | (apu.ram[0x49] << 8)) < 30) apu.runUntil(apu.cycles + 1000);
    expect(log).toEqual(want);
  });

  it('waits out the longest echo buffer after EDL 0, at its start and before it loads', () => {
    // The S-DSP takes a new EDL only when its buffer position wraps: up to 240 ms at EDL 15.
    const LONGEST_ECHO = (240 * 1_024_000) / 1000;
    const { image } = tinySong();
    const apu = new Apu();
    apu.ram.set(image.ram);
    apu.cpu.pc = DRIVER_ADDRESS;
    let lastEdl = Number.NEGATIVE_INFINITY;
    let echoWrites = false;
    apu.onDspWrite = (r, v) => {
      if (r === Reg.EDL && v === 0) lastEdl = apu.cycles;
      if (r === Reg.FLG) echoWrites = (v & 0x20) === 0;
    };
    // The waits end with the ready answer, and with the first byte the loader stores.
    const at = image.layout.samples[1];
    const waits: { what: string; after: number; echoWrites: boolean }[] = [];
    const write = apu.write.bind(apu);
    apu.write = (a, v) => {
      if ((a === 0xf5 && v === READY) || (a === at && v === 1)) {
        waits.push({ what: a === at ? 'load' : 'ready', after: apu.cycles - lastEdl, echoWrites });
      }
      write(a, v);
    };
    const host = new PortHost(apu);
    host.ready();
    host.play();
    // A delay after PLAY's own EDL 0, as a song's echo operation sets one: LOAD must write EDL 0
    // again and wait that out.
    apu.dspRegisters.write(Reg.EDL, 15);
    host.load(at, Uint8Array.of(1, 2, 3));
    expect(waits.map((w) => w.what)).toEqual(['ready', 'load']);
    for (const w of waits) {
      expect(w.after).toBeGreaterThanOrEqual(LONGEST_ECHO);
      expect(w.echoWrites).toBe(false);
    }
  });

  it('turns the echo off before it loads, and PLAY turns it on again', () => {
    // What it loads may reach into the last song's echo buffer.
    const { apu, host, log, runTicks, image } = running();
    host.play();
    runTicks(2);
    log.length = 0;
    const at = image.layout.samples[1];
    host.load(at, Uint8Array.of(1, 2, 3, 4));
    const writes = log.map((e) => e.write);
    expect(writes.filter((w) => w[0] === Reg.EVOLL || w[0] === Reg.EVOLR || w[0] === Reg.FLG)).toEqual([
      [Reg.EVOLL, 0],
      [Reg.EVOLR, 0],
      [Reg.FLG, 0x20],
    ]);
    expect([...apu.ram.subarray(at, at + 4)]).toEqual([1, 2, 3, 4]);
    host.play();
    expect(apu.dspRegisters.read(Reg.FLG)).toBe(0);
  });
});
