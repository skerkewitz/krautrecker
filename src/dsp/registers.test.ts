import { describe, expect, it } from 'vitest';
import { BRR_BLOCK_BYTES, encodeBrr } from '../brr/brr';
import { DspRegisters, Reg } from './registers';
import { SDsp, type KeyOnParams } from './sdsp';

/** A looping saw wave, 4 blocks long, looping from block 1. */
const saw = encodeBrr(
  Int16Array.from({ length: 64 }, (_, i) => ((i % 32) - 16) * 1500),
  16,
);
const SAMPLE_AT = 0x1000;
const DIR_PAGE = 0x02;

/** ARAM with the saw at $1000 and two directory entries: the saw, and the saw from block 2. */
function aram(): Uint8Array {
  const ram = new Uint8Array(0x10000);
  ram.set(saw.data, SAMPLE_AT);
  const loop = SAMPLE_AT + saw.loopBlock * BRR_BLOCK_BYTES;
  const entry = (i: number, start: number) => {
    ram.set([start & 0xff, start >> 8, loop & 0xff, loop >> 8], (DIR_PAGE << 8) + i * 4);
  };
  entry(0, SAMPLE_AT);
  entry(1, SAMPLE_AT + 2 * BRR_BLOCK_BYTES);
  return ram;
}

function render(dsp: SDsp, n: number): Float32Array[] {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  dsp.render(l, r, 0, n);
  return [l, r];
}

/** A DSP behind its registers, out of reset and mute, with one voice set up but not keyed on. */
function viaRegisters(voice: number, srcn: number) {
  const regs = new DspRegisters(new SDsp(), aram());
  const v = voice << 4;
  regs.write(Reg.FLG, 0x20); // out of reset and mute, echo writes off
  regs.write(Reg.DIR, DIR_PAGE);
  regs.write(Reg.MVOLL, 100);
  regs.write(Reg.MVOLR, 0x90); // -112
  regs.write(v | Reg.VOLL, 90);
  regs.write(v | Reg.VOLR, 40);
  regs.write(v | Reg.PL, 0x80);
  regs.write(v | Reg.PH, 0x0c);
  regs.write(v | Reg.SRCN, srcn);
  regs.write(v | Reg.ADSR1, 0x80 | (3 << 4) | 12);
  regs.write(v | Reg.ADSR2, (5 << 5) | 10);
  return regs;
}

/** The same through SDsp's own calls. */
function direct(voice: number, startBlock: number) {
  const dsp = new SDsp();
  dsp.setSamples([{ brr: saw.data, loopBlock: saw.loopBlock }]);
  dsp.setMainVolume(100, 0x90);
  dsp.setEcho({ delay: 0, feedback: 0, volumeL: 0, volumeR: 0, fir: [0, 0, 0, 0, 0, 0, 0, 0] });
  dsp.setEchoWrite(false);
  const p: KeyOnParams = {
    sampleSlot: 0,
    pitch: 0x0c80,
    volL: 90,
    volR: 40,
    envelope: { mode: 'adsr', attack: 12, decay: 3, sustainLevel: 5, sustainRate: 10 },
    echo: false,
    startBlock,
  };
  return { dsp, keyOn: () => dsp.keyOn(voice, p) };
}

describe('the DSP registers', () => {
  it('play a key-on as SDsp does, finding the sample through the directory', () => {
    const regs = viaRegisters(3, 0);
    regs.write(Reg.KON, 1 << 3);
    const d = direct(3, 0);
    d.keyOn();
    expect(render(regs.dsp, 3000)).toEqual(render(d.dsp, 3000));
    expect(render(regs.dsp, 100)[0].some((x) => x !== 0)).toBe(true);
  });

  it('start a directory entry that points into a sample on its later block', () => {
    const regs = viaRegisters(0, 1);
    regs.write(Reg.KON, 1);
    const d = direct(0, 2);
    d.keyOn();
    expect(render(regs.dsp, 2000)).toEqual(render(d.dsp, 2000));
  });

  it('pass pitch, volume and GAIN writes to a sounding voice', () => {
    const regs = viaRegisters(1, 0);
    regs.write(Reg.KON, 2);
    const d = direct(1, 0);
    d.keyOn();
    render(regs.dsp, 500);
    render(d.dsp, 500);
    regs.write(0x10 | Reg.PH, 0x10);
    regs.write(0x10 | Reg.VOLR, 0xc0);
    regs.write(0x10 | Reg.GAIN, 0x9f);
    regs.write(0x10 | Reg.ADSR1, 0x00);
    d.dsp.setPitch(1, 0x1080);
    d.dsp.setVolume(1, 90, 0xc0);
    d.dsp.setEnvelope(1, { mode: 'gain', gain: 0x9f });
    expect(render(regs.dsp, 1500)).toEqual(render(d.dsp, 1500));
  });

  it('treat KOF as a level: a key-on while the bit is set releases at once', () => {
    const regs = viaRegisters(0, 0);
    regs.write(Reg.KOF, 1);
    regs.write(Reg.KON, 1);
    render(regs.dsp, 2000);
    expect(regs.dsp.active).toBe(false);
    regs.write(Reg.KOF, 0);
    regs.write(Reg.KON, 1);
    render(regs.dsp, 100);
    expect(regs.dsp.active).toBe(true);
  });

  it('start in reset and mute, and FLG brings the chip out of both', () => {
    const regs = new DspRegisters(new SDsp(), aram());
    expect(regs.read(Reg.FLG)).toBe(0xe0);
    expect(regs.dsp.mute).toBe(true);
    expect(regs.dsp.echoWrite).toBe(false);
    regs.write(Reg.FLG, 0x05);
    expect(regs.dsp.mute).toBe(false);
    expect(regs.dsp.echoWrite).toBe(true);
    expect(regs.dsp.noiseClock).toBe(5);
  });

  it('keep NON across a soft reset, which silences every voice', () => {
    const regs = viaRegisters(2, 0);
    regs.write(Reg.NON, 1 << 2);
    regs.write(Reg.KON, 1 << 2);
    render(regs.dsp, 100);
    regs.write(Reg.FLG, 0x80);
    expect(regs.dsp.active).toBe(false);
    expect(regs.dsp.voices[2].noise).toBe(true);
  });

  it('give the echo unit its registers as signed values', () => {
    const regs = new DspRegisters(new SDsp(), aram());
    const seen: unknown[] = [];
    regs.dsp.setEcho = (p) => seen.push(p);
    regs.write(Reg.EDL, 3);
    regs.write(Reg.EFB, 0xb0);
    regs.write(Reg.EVOLL, 40);
    regs.write(Reg.EVOLR, 0xd8);
    regs.write(Reg.FIR, 0x7f);
    regs.write(0x70 | Reg.FIR, 0xff);
    expect(seen.at(-1)).toEqual({ delay: 3, feedback: -80, volumeL: 40, volumeR: -40, fir: [127, 0, 0, 0, 0, 0, 0, -1] });
  });

  it('read back what was written, the voice envelope as ENVX, and ENDX as cleared', () => {
    const regs = viaRegisters(0, 0);
    expect(regs.read(Reg.ADSR1)).toBe(0x80 | (3 << 4) | 12);
    expect(regs.read(0x80 | Reg.ADSR1)).toBe(0x80 | (3 << 4) | 12); // $80-$FF mirror $00-$7F
    regs.write(Reg.KON, 1);
    render(regs.dsp, 200);
    expect(regs.read(Reg.ENVX)).toBe(regs.dsp.envelopeLevel(0) >> 4);
    expect(regs.read(Reg.ENVX)).toBeGreaterThan(0);
    regs.write(Reg.ENDX, 0xff);
    expect(regs.read(Reg.ENDX)).toBe(0);
  });
});
