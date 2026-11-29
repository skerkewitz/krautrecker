import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileSong } from '../compiler/compile';
import { driverSong } from '../driver/ops';
import { initWrites, ReferenceDriver, type Write } from '../driver/reference';
import { tickTimer } from '../dsp/timer';
import { demoById } from '../model/demos';
import { Apu } from '../spc700/apu';
import { KRAUTRECKER_VERSION } from '../version';
import { exportSong, type Manifest } from './exportSong';
import { readSpc, SPC_BYTES } from './spc';
import { crc32, zip } from './zip';

/** Reads a zip's entries back through its central directory, checking each CRC. */
function unzip(bytes: Uint8Array): { name: string; bytes: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: { name: string; bytes: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const dataAt = local + 30 + view.getUint16(local + 26, true);
    const data = bytes.subarray(dataAt, dataAt + size);
    expect(crc32(data), name).toBe(crc);
    out.push({ name, bytes: data });
    at += 46 + nameLength;
  }
  return out;
}

describe('the zip writer', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('stores its entries in order, readable back', () => {
    const files = [
      { name: 'a.txt', bytes: new TextEncoder().encode('hello') },
      { name: 'dir/b.bin', bytes: Uint8Array.of(0, 1, 2, 255) },
      { name: 'empty', bytes: new Uint8Array(0) },
    ];
    expect(unzip(zip(files))).toEqual(files);
  });

  it('refuses a name that is not ASCII', () => {
    expect(() => zip([{ name: 'süß', bytes: new Uint8Array(1) }])).toThrow(/ASCII/);
  });
});

describe('the export of a demo song', () => {
  const project = demoById('kernal-panic')!.make();
  const exported = exportSong(project);
  const entries = unzip(exported.zip);
  const file = (name: string) => entries.find((e) => e.name === name)!.bytes;
  const manifest = JSON.parse(new TextDecoder().decode(file('manifest.json'))) as Manifest;

  // A second export renders the preview again, which takes a few seconds.
  it('is the same zip, byte for byte, every time', () => {
    expect(exportSong(demoById('kernal-panic')!.make()).zip).toEqual(exported.zip);
  }, 60_000);

  it('holds its files in a fixed order', () => {
    expect(entries.map((e) => e.name)).toEqual(['manifest.json', 'driver.bin', 'song.bin', 'directory.bin', 'samples.bin', 'intro.wav', 'loop.wav', 'song.spc']);
  });

  it('names the versions and the song in its manifest', () => {
    expect(manifest.krautrecker).toBe(KRAUTRECKER_VERSION);
    expect(manifest.songFormat).toBe(1);
    expect(manifest.portInterface).toBe(1);
    expect(manifest.title).toBe(project.title);
    expect(manifest.diagnostics).toEqual([]);
  });

  it('places every file in ARAM where the manifest says, and the parts do not overlap', () => {
    const a = manifest.aram!;
    const parts = [a.driver, a.song, a.directory, a.samples];
    for (const p of parts) expect(file(p.file!).length, p.file!).toBe(p.bytes);
    expect(a.driver.address).toBe(0x0200);
    expect(a.song.address).toBe(0x0800);
    expect(a.driver.address + a.driver.bytes).toBeLessThanOrEqual(a.song.address);
    expect(a.song.address + a.song.bytes).toBeLessThanOrEqual(a.directory.address);
    expect(a.directory.address % 256).toBe(0);
    expect(a.directory.address + a.directory.capacity * 4).toBe(a.samples.address);
    expect(a.samples.address + a.samples.bytes).toBe(a.free.address);
    expect(a.free.address + a.free.bytes).toBe(a.echo.address);
    expect(a.echo.address + a.echo.bytes).toBe(0x10000);
    expect(a.directory.firstFree).toBe(a.directory.entries);
  });

  it('describes each directory entry as the directory file holds it', () => {
    const dir = file('directory.bin');
    manifest.directory.forEach((d, i) => {
      expect(dir[i * 4] | (dir[i * 4 + 1] << 8)).toBe(d.start);
      expect(dir[i * 4 + 2] | (dir[i * 4 + 3] << 8)).toBe(d.loop);
      const s = manifest.samples[d.slot];
      expect(d.start).toBe(s.address + d.startBlock * 9);
      expect(d.loop).toBe(s.loopAddress ?? d.start);
    });
  });

  it('gives the timing, the loop and the voices', () => {
    const ir = compileSong(project);
    const timer = tickTimer(ir.timing.bpm, ir.timing.linesPerBeat, ir.timing.ticksPerLine);
    expect([manifest.timing.divisor, manifest.timing.periodsPerTick]).toEqual([timer.divisor, timer.count]);
    expect(manifest.loop).toMatchObject({ tick: ir.loopTick, totalTicks: ir.totalTicks });
    expect(manifest.voices.effects).toEqual(ir.reservedVoices);
    expect(manifest.preview).toEqual({ sampleRate: 32000, intro: 'intro.wav', loop: 'loop.wav' });
    // Each WAV is 44 bytes of header and 4 bytes per stereo frame of its part of the song.
    expect(file('intro.wav').length).toBe(44 + Math.round(manifest.loop.introSeconds * 32000) * 4);
    expect(file('loop.wav').length).toBe(44 + Math.round(manifest.loop.loopSeconds * 32000) * 4);
  });

  it('has a .spc that plays the song as the driver does, without a command', () => {
    const spc = readSpc(file('song.spc'));
    expect(file('song.spc').length).toBe(SPC_BYTES);
    const apu = new Apu();
    apu.ram.set(spc.ram);
    apu.write(0xf1, spc.ram[0xf1]);
    for (let r = 0; r < 128; r++) apu.dspRegisters.write(r, spc.dspRegisters[r]);
    apu.cpu.state = spc.cpu;
    const log: Write[] = [];
    apu.onDspWrite = (r, v) => log.push([r, v]);
    const ticks = 50;
    while ((apu.ram[0x48] | (apu.ram[0x49] << 8)) < ticks) apu.runUntil(apu.cycles + 10_000);

    const ir = compileSong(project);
    const ref = new ReferenceDriver(driverSong(ir));
    const a = manifest.aram!;
    const want: Write[] = [...initWrites(a.directory.address >> 8, a.echo.address >> 8)];
    for (let n = 0; n < ticks; n++) want.push(...ref.tick(n));
    expect(log.slice(0, want.length)).toEqual(want);
  });
});

describe('the export of a song that needs more ARAM than the game leaves', () => {
  it('says so in its diagnostics, and still writes the song', () => {
    const project = demoById('sprite-run')!.make();
    project.hardware.effectsReserve = 40000;
    const exported = exportSong(project);
    expect(exported.diagnostics.map((d) => d.kind)).toContain('aramOverBudget');
    expect(exported.manifest.diagnostics.some((d) => d.severity === 'error')).toBe(true);
    expect(exported.files.map((f) => f.name)).toContain('song.bin');
  });
});

describe('the version', () => {
  it('is the one package.json states', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(KRAUTRECKER_VERSION).toBe(pkg.version);
  });
});
