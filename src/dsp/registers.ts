import { BRR_BLOCK_BYTES } from '../brr/brr';
import type { DspEnvelope, SDsp } from './sdsp';

/**
 * The S-DSP's 128 registers in front of the `SDsp` model, as the SPC700 sees them through $F2/$F3.
 * A write is stored and passed on as the model call it stands for; a key-on reads the voice's
 * registers and finds its sample through the directory (DIR) in ARAM, as the chip does.
 *
 * The model keeps its echo buffer to itself, so ESA is stored but nothing is written to ARAM, and
 * ENDX stays zero. Reads give the stored value, except ENVX and OUTX, which come from the voice.
 */

/** Register addresses: per voice at voice * 16 + offset, the rest global. */
export const Reg = {
  VOLL: 0x0,
  VOLR: 0x1,
  PL: 0x2,
  PH: 0x3,
  SRCN: 0x4,
  ADSR1: 0x5,
  ADSR2: 0x6,
  GAIN: 0x7,
  ENVX: 0x8,
  OUTX: 0x9,
  MVOLL: 0x0c,
  MVOLR: 0x1c,
  EVOLL: 0x2c,
  EVOLR: 0x3c,
  KON: 0x4c,
  KOF: 0x5c,
  FLG: 0x6c,
  ENDX: 0x7c,
  EFB: 0x0d,
  PMON: 0x2d,
  NON: 0x3d,
  EON: 0x4d,
  DIR: 0x5d,
  ESA: 0x6d,
  EDL: 0x7d,
  /** FIR tap n sits at n * 16 + FIR. */
  FIR: 0x0f,
} as const;

/** FLG at power-on: soft reset, mute and echo writes off. */
const FLG_RESET = 0xe0;

const s8 = (v: number) => ((v & 0xff) << 24) >> 24;

export class DspRegisters {
  private readonly regs = new Uint8Array(128);

  /** `ram` is the 64 KB ARAM the directory and the samples live in. */
  constructor(
    readonly dsp: SDsp,
    private readonly ram: Uint8Array,
  ) {
    this.regs[Reg.FLG] = FLG_RESET;
    for (let r = 0; r < 128; r++) if (r !== Reg.KON) this.apply(r);
  }

  read(register: number): number {
    const r = register & 0x7f;
    const voice = r >> 4;
    if ((r & 0x0f) === Reg.ENVX) return this.dsp.envelopeLevel(voice) >> 4;
    if ((r & 0x0f) === Reg.OUTX) return (this.dsp.voices[voice].lastOut >> 8) & 0xff;
    return this.regs[r];
  }

  write(register: number, value: number): void {
    const r = register & 0x7f;
    this.regs[r] = r === Reg.ENDX ? 0 : value & 0xff;
    this.apply(r);
  }

  /** Passes the stored value of one register on to the model. */
  private apply(r: number): void {
    const dsp = this.dsp;
    const regs = this.regs;
    const value = regs[r];
    const voice = r >> 4;
    switch (r & 0x0f) {
      case Reg.VOLL:
      case Reg.VOLR:
        dsp.setVolume(voice, regs[voice << 4], regs[(voice << 4) | Reg.VOLR]);
        return;
      case Reg.PL:
      case Reg.PH:
        dsp.setPitch(voice, this.pitch(voice));
        return;
      case Reg.ADSR1:
      case Reg.ADSR2:
      case Reg.GAIN:
        dsp.setEnvelope(voice, this.envelope(voice));
        return;
      case 0x0f:
        this.applyEcho();
        return;
    }
    switch (r) {
      case Reg.MVOLL:
      case Reg.MVOLR:
        dsp.setMainVolume(regs[Reg.MVOLL], regs[Reg.MVOLR]);
        return;
      case Reg.EVOLL:
      case Reg.EVOLR:
      case Reg.EFB:
      case Reg.EDL:
        this.applyEcho();
        return;
      case Reg.KON:
        for (let v = 0; v < 8; v++) if (value & (1 << v)) this.keyOn(v);
        return;
      case Reg.KOF:
        for (let v = 0; v < 8; v++) if (value & (1 << v)) dsp.keyOff(v);
        return;
      case Reg.FLG:
        // Soft reset silences every voice; NON and PMON are registers, so they survive it.
        if (value & 0x80) {
          dsp.silence();
          this.apply(Reg.NON);
          this.apply(Reg.PMON);
        }
        dsp.mute = (value & 0x40) !== 0;
        dsp.setEchoWrite((value & 0x20) === 0);
        dsp.setNoiseClock(value & 0x1f);
        return;
      case Reg.NON:
        for (let v = 0; v < 8; v++) dsp.setNoise(v, (value & (1 << v)) !== 0);
        return;
      case Reg.PMON:
        for (let v = 0; v < 8; v++) dsp.setPitchMod(v, (value & (1 << v)) !== 0);
        return;
      case Reg.EON:
        for (let v = 0; v < 8; v++) dsp.setVoiceEcho(v, (value & (1 << v)) !== 0);
        return;
    }
  }

  private pitch(voice: number): number {
    return ((this.regs[(voice << 4) | Reg.PH] & 0x3f) << 8) | this.regs[(voice << 4) | Reg.PL];
  }

  private envelope(voice: number): DspEnvelope {
    const adsr1 = this.regs[(voice << 4) | Reg.ADSR1];
    const adsr2 = this.regs[(voice << 4) | Reg.ADSR2];
    if (!(adsr1 & 0x80)) return { mode: 'gain', gain: this.regs[(voice << 4) | Reg.GAIN] };
    return { mode: 'adsr', attack: adsr1 & 0x0f, decay: (adsr1 >> 4) & 7, sustainLevel: adsr2 >> 5, sustainRate: adsr2 & 0x1f };
  }

  private applyEcho(): void {
    const regs = this.regs;
    this.dsp.setEcho({
      delay: regs[Reg.EDL] & 0x0f,
      feedback: s8(regs[Reg.EFB]),
      volumeL: s8(regs[Reg.EVOLL]),
      volumeR: s8(regs[Reg.EVOLR]),
      fir: Array.from({ length: 8 }, (_, n) => s8(regs[(n << 4) | Reg.FIR])),
    });
  }

  /**
   * Keys a voice on from its registers. The directory entry gives a start and a loop address; the
   * model plays a sample from a base address in whole BRR blocks, so the base is the lower of the two
   * and the other must be a whole number of blocks away. Krautrecker's export always lays samples out
   * so; a loop address that is not is replaced by the start, and the sample loops from there.
   */
  private keyOn(voice: number): void {
    const regs = this.regs;
    const srcn = regs[(voice << 4) | Reg.SRCN];
    const entry = (regs[Reg.DIR] << 8) + srcn * 4;
    const start = this.word(entry);
    const loop = this.word(entry + 2);
    const base = loop < start && (start - loop) % BRR_BLOCK_BYTES === 0 ? loop : start;
    const loopBlock = loop >= base && (loop - base) % BRR_BLOCK_BYTES === 0 ? (loop - base) / BRR_BLOCK_BYTES : 0;
    this.dsp.samples[srcn] = { brr: this.ram.subarray(base), loopBlock };
    this.dsp.keyOn(voice, {
      sampleSlot: srcn,
      pitch: this.pitch(voice),
      volL: regs[voice << 4],
      volR: regs[(voice << 4) | Reg.VOLR],
      envelope: this.envelope(voice),
      echo: (regs[Reg.EON] & (1 << voice)) !== 0,
      startBlock: (start - base) / BRR_BLOCK_BYTES,
    });
    // KOF is a level, not an edge: a voice keyed on while its KOF bit is set is released at once.
    if (regs[Reg.KOF] & (1 << voice)) this.dsp.keyOff(voice);
  }

  private word(address: number): number {
    return this.ram[address & 0xffff] | (this.ram[(address + 1) & 0xffff] << 8);
  }
}
