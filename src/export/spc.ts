import type { CpuState } from '../spc700/cpu';

/**
 * The .spc file: a snapshot of the SNES audio unit that SPC players and emulators such as Mesen
 * load and run. Version 0.30 with a text ID666 tag: a 256-byte header with the CPU registers and
 * the tag, the 64 KB of ARAM, the 128 DSP registers, and the 64 bytes of RAM under the boot ROM.
 */

const SIGNATURE = 'SNES-SPC700 Sound File Data v0.30';
export const SPC_BYTES = 0x10200;

export interface SpcTags {
  title: string;
  game: string;
  artist: string;
  comment: string;
  /** Seconds a player plays before it fades out, at most 999. */
  seconds: number;
  fadeMs: number;
}

/** ASCII only, so the bytes cannot depend on an encoding; other characters become `?`. */
function text(out: Uint8Array, at: number, length: number, value: string): void {
  for (let i = 0; i < length && i < value.length; i++) {
    const c = value.charCodeAt(i);
    out[at + i] = c >= 0x20 && c < 0x7f ? c : 0x3f;
  }
}

export function spcFile(cpu: CpuState, ram: Uint8Array, dspRegisters: Uint8Array, tags: SpcTags): Uint8Array {
  const out = new Uint8Array(SPC_BYTES);
  text(out, 0, SIGNATURE.length, SIGNATURE);
  out.set([26, 26, 26, 30], 0x21); // separator, "has an ID666 tag", minor version 30
  out.set([cpu.pc & 0xff, cpu.pc >> 8, cpu.a, cpu.x, cpu.y, cpu.psw, cpu.sp], 0x25);
  text(out, 0x2e, 32, tags.title);
  text(out, 0x4e, 32, tags.game);
  text(out, 0x6e, 16, 'Krautrecker');
  text(out, 0x7e, 32, tags.comment);
  // 0x9e: the dump date stays empty, so the file does not depend on the day it was made.
  text(out, 0xa9, 3, String(Math.max(1, Math.min(999, Math.round(tags.seconds)))));
  text(out, 0xac, 5, String(Math.max(0, Math.min(99999, Math.round(tags.fadeMs)))));
  text(out, 0xb1, 32, tags.artist);
  out.set(ram.subarray(0, 0x10000), 0x100);
  out.set(dspRegisters.subarray(0, 128), 0x10100);
  out.set(ram.subarray(0xffc0, 0x10000), 0x101c0);
  return out;
}

/** Reads a .spc back: the CPU registers, ARAM and the DSP registers (for tests). */
export function readSpc(file: Uint8Array): { cpu: CpuState; ram: Uint8Array; dspRegisters: Uint8Array } {
  if (new TextDecoder().decode(file.subarray(0, SIGNATURE.length)) !== SIGNATURE) throw new Error('Not a .spc file');
  return {
    cpu: { pc: file[0x25] | (file[0x26] << 8), a: file[0x27], x: file[0x28], y: file[0x29], psw: file[0x2a], sp: file[0x2b] },
    ram: file.slice(0x100, 0x10100),
    dspRegisters: file.slice(0x10100, 0x10180),
  };
}
