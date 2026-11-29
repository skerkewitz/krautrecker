import { describe, expect, it } from 'vitest';
import { BRR_BLOCK_BYTES, encodeBrr } from '../brr/brr';
import { Reg } from '../dsp/registers';
import { SDsp } from '../dsp/sdsp';
import { Apu, CYCLES_PER_SAMPLE } from './apu';
import { assemble, toImage } from './assembler';
import { iplRom, iplUpload } from './ipl';

/** Assembles a program into a fresh APU's RAM and points the CPU at `start`, skipping the boot ROM. */
function load(source: string): Apu {
  const r = assemble(source);
  expect(r.errors).toEqual([]);
  const apu = new Apu();
  apu.ram.set(toImage(r).subarray(0, 0xffc0));
  apu.cpu.pc = r.symbols.get('start')!;
  return apu;
}

describe('the boot ROM', () => {
  it('is the 64 bytes every SNES has, with its reset vector at $FFFE', () => {
    const rom = iplRom();
    expect(rom).toHaveLength(64);
    expect(Buffer.from(rom).toString('hex')).toBe(
      'cdefbde800c61dd0fc8faaf48fbbf578ccf4d0fb2f19ebf4d0fc7ef4d00be4f5cbf4d700fcd0f3ab0110ef7ef410ebbaf6da00baf4c4f4dd5dd0db1f0000c0ff',
    );
  });

  it('clears the direct page and signals ready on ports 0 and 1', () => {
    const apu = new Apu();
    apu.ram.fill(0x55, 0, 0x100);
    apu.runUntil(5000);
    expect(apu.readPort(0)).toBe(0xaa);
    expect(apu.readPort(1)).toBe(0xbb);
    expect([...apu.ram.subarray(0x01, 0xf0)].every((b) => b === 0)).toBe(true);
    expect(apu.cpu.sp).toBe(0xef);
  });

  it('takes an upload in blocks and jumps to it', () => {
    const program = assemble(`
        .org $0400
start:  MOV X, #0
@copy:  MOV A, $0300+X      ; copy the data block to page 5, then report on port 2
        MOV $0500+X, A
        INC X
        CMP X, #3
        BNE @copy
        MOV $F6, #$42
        STOP
`);
    expect(program.errors).toEqual([]);
    const code = program.segments[0].bytes;
    // 300 bytes: the data crosses a page boundary in the ROM's transfer loop.
    const big = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 0xff);
    const apu = new Apu();
    iplUpload(
      apu,
      [
        { address: 0x0300, bytes: Uint8Array.of(1, 2, 3) },
        { address: 0x2000, bytes: big },
        { address: 0x0400, bytes: code },
      ],
      0x0400,
    );
    apu.runUntil(apu.cycles + 1000);
    expect([...apu.ram.subarray(0x2000, 0x2000 + 300)]).toEqual([...big]);
    expect([...apu.ram.subarray(0x0500, 0x0503)]).toEqual([1, 2, 3]);
    expect(apu.readPort(2)).toBe(0x42);
    expect(apu.cpu.halted).toBe(true);
  });
});

describe('the memory map', () => {
  it('shows the boot ROM at $FFC0 until CONTROL bit 7 is cleared, with the RAM written beneath it', () => {
    const apu = new Apu();
    apu.write(0xffc0, 0x12);
    expect(apu.read(0xffc0)).toBe(0xcd);
    apu.write(0xf1, 0x00);
    expect(apu.read(0xffc0)).toBe(0x12);
  });

  it('writes every I/O register through to the RAM, but reads the I/O', () => {
    const apu = new Apu();
    apu.write(0xf4, 0x99);
    expect(apu.ram[0xf4]).toBe(0x99);
    expect(apu.read(0xf4)).toBe(0); // what the main CPU wrote, not what the SPC700 did
    expect(apu.readPort(0)).toBe(0x99);
    apu.write(0xf8, 0x31);
    expect(apu.read(0xf8)).toBe(0x31);
  });

  it('lets CONTROL clear the input ports in pairs', () => {
    const apu = new Apu();
    for (let p = 0; p < 4; p++) apu.writePort(p, 0x10 + p);
    apu.write(0xf1, 0x90);
    expect([0xf4, 0xf5, 0xf6, 0xf7].map((a) => apu.read(a))).toEqual([0, 0, 0x12, 0x13]);
    apu.write(0xf1, 0xa0);
    expect([0xf4, 0xf5, 0xf6, 0xf7].map((a) => apu.read(a))).toEqual([0, 0, 0, 0]);
  });

  it('reaches the DSP registers through $F2 and $F3, and $80-$FF only for reading', () => {
    const apu = new Apu();
    const writes: [number, number][] = [];
    apu.onDspWrite = (r, v) => writes.push([r, v]);
    apu.write(0xf2, Reg.MVOLL);
    apu.write(0xf3, 0x55);
    expect(apu.read(0xf3)).toBe(0x55);
    apu.write(0xf2, 0x80 | Reg.MVOLL);
    expect(apu.read(0xf2)).toBe(0x8c);
    expect(apu.read(0xf3)).toBe(0x55);
    apu.write(0xf3, 0x66);
    expect(apu.dspRegisters.read(Reg.MVOLL)).toBe(0x55);
    expect(writes).toEqual([[Reg.MVOLL, 0x55]]);
  });
});

describe('the timers', () => {
  it('count timer 0 every target steps of 128 cycles, in 4 bits that reading clears', () => {
    // The boot ROM idles meanwhile; it does not touch the timers.
    const apu = new Apu();
    apu.write(0xfa, 1);
    apu.write(0xf1, 0x81);
    apu.runUntil(17 * 128);
    expect(apu.read(0xfd)).toBe(17 & 0x0f);
    expect(apu.read(0xfd)).toBe(0);
    apu.write(0xfa, 0); // 0 is 256 steps
    apu.runUntil(apu.cycles + 255 * 128);
    expect(apu.read(0xfd)).toBe(0);
    apu.runUntil(apu.cycles + 2 * 128);
    expect(apu.read(0xfd)).toBe(1);
  });

  it('run timer 2 eight times as fast', () => {
    const apu = new Apu();
    apu.write(0xfc, 10);
    apu.write(0xf1, 0x84);
    apu.runUntil(10 * 16 * 3 + 8);
    expect(apu.read(0xff)).toBe(3);
  });

  it('restart from zero when switched on, and keep the count when switched off', () => {
    const apu = new Apu();
    apu.write(0xfb, 2);
    apu.write(0xf1, 0x82);
    apu.runUntil(5 * 128);
    apu.write(0xf1, 0x80);
    apu.runUntil(20 * 128);
    expect(apu.read(0xfe)).toBe(2);
    apu.runUntil(21 * 128);
    apu.write(0xf1, 0x82);
    apu.runUntil(21 * 128 + 3 * 128);
    expect(apu.read(0xfe)).toBe(1);
  });

  it('pace a driver loop at a tempo: a tick of 167 steps is 21,376 cycles', () => {
    // 120 BPM at 4 lines per beat and 6 ticks per line rounds to 167 steps (see src/dsp/timer.ts).
    const apu = load(`
        .org $0200
start:  MOV $FA, #167
        MOV $F1, #$81
@wait:  MOV A, $FD
        BEQ @wait
        CLRC
        ADC A, $10
        MOV $10, A
        BRA @wait
`);
    apu.runUntil(Math.floor(9.5 * 167 * 128));
    expect(apu.ram[0x10]).toBe(9);
    apu.runUntil(Math.floor(10.5 * 167 * 128));
    expect(apu.ram[0x10]).toBe(10);
  });
});

describe('the APU with the DSP', () => {
  it('plays a key-on from a program as SDsp plays it, from the sample the write lands on', () => {
    const saw = encodeBrr(
      Int16Array.from({ length: 64 }, (_, i) => ((i % 32) - 16) * 1500),
      16,
    );
    const apu = load(`
        .org $0200
start:  MOV $F2, #$5D       ; DIR: page 3
        MOV $F3, #$03
        MOV $F2, #$6C       ; FLG: out of reset and mute, echo writes off
        MOV $F3, #$20
        MOV $F2, #$0C       ; MVOL
        MOV $F3, #$7F
        MOV $F2, #$1C
        MOV $F3, #$7F
        MOV $F2, #$00       ; voice 0: volume, pitch, sample 0, ADSR
        MOV $F3, #$60
        MOV $F2, #$01
        MOV $F3, #$60
        MOV $F2, #$03
        MOV $F3, #$10
        MOV $F2, #$05
        MOV $F3, #$8F
        MOV $F2, #$06
        MOV $F3, #$E0
        MOV $F2, #$4C       ; KON
        MOV $F3, #$01
        STOP
`);
    apu.ram.set(saw.data, 0x1000);
    const loop = 0x1000 + saw.loopBlock * BRR_BLOCK_BYTES;
    apu.ram.set([0x00, 0x10, loop & 0xff, loop >> 8], 0x0300);
    let keyOnSample = -1;
    apu.onDspWrite = (r) => {
      if (r === Reg.KON) keyOnSample = Math.floor(apu.cycles / CYCLES_PER_SAMPLE);
    };

    const n = 2000;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    apu.render(l, r, 0, n);
    expect(keyOnSample).toBeGreaterThan(0);

    const dsp = new SDsp();
    dsp.setSamples([{ brr: saw.data, loopBlock: saw.loopBlock }]);
    dsp.setEcho({ delay: 0, feedback: 0, volumeL: 0, volumeR: 0, fir: [0, 0, 0, 0, 0, 0, 0, 0] });
    dsp.setEchoWrite(false);
    const wantL = new Float32Array(n);
    const wantR = new Float32Array(n);
    dsp.render(wantL, wantR, 0, keyOnSample);
    dsp.keyOn(0, {
      sampleSlot: 0,
      pitch: 0x1000,
      volL: 0x60,
      volR: 0x60,
      envelope: { mode: 'adsr', attack: 15, decay: 0, sustainLevel: 7, sustainRate: 0 },
      echo: false,
    });
    dsp.render(wantL, wantR, keyOnSample, n - keyOnSample);
    expect(l).toEqual(wantL);
    expect(r).toEqual(wantR);
    expect(l.some((x) => x !== 0)).toBe(true);
  });
});
