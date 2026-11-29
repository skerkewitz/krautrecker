import type { Apu } from './apu';
import { assemble, toImage } from './assembler';

/**
 * The SPC700's 64-byte boot ROM (IPL) at $FFC0-$FFFF, and the main CPU's side of its upload protocol.
 *
 * After reset the ROM clears the direct page, signals $AA/$BB on ports 0 and 1 and waits for the main
 * CPU. That sends blocks of bytes, each with its address on ports 2-3, and finally an address to jump
 * to. Every byte is acknowledged by echoing its index on port 0, so the transfer moves one byte per
 * handshake; that is why a driver brings its own faster loader (see docs/driver.md).
 */

const SOURCE = `
        .org $FFC0
reset:  MOV X, #$EF
        MOV SP, X
        MOV A, #$00
@clear: MOV (X), A          ; clear $01-$EF
        DEC X
        BNE @clear
        MOV $F4, #$AA       ; ready
        MOV $F5, #$BB
@wait:  CMP $F4, #$CC       ; the main CPU starts with $CC
        BNE @wait
        BRA command
start:  MOV Y, $F4          ; a block's data begins with index 0
        BNE start
next:   CMP Y, $F4
        BNE @ahead
        MOV A, $F5          ; port 1: the byte, port 0: its index
        MOV $F4, Y          ; acknowledge
        MOV [$00]+Y, A
        INC Y
        BNE next
        INC $01             ; next page
@ahead: BPL next            ; the index is behind: wait for it
        CMP Y, $F4
        BPL next
command: MOVW YA, $F6       ; ports 2-3: the address
        MOVW $00, YA
        MOVW YA, $F4        ; port 0: the command's index, port 1: zero to jump
        MOV $F4, A
        MOV A, Y
        MOV X, A
        BNE start
        JMP [!$0000+X]
        .word reset
`;

let rom: Uint8Array | undefined;

/** The boot ROM's 64 bytes, assembled on first use. */
export function iplRom(): Uint8Array {
  if (!rom) {
    const r = assemble(SOURCE);
    if (!r.ok) throw new Error(`IPL ROM: ${r.errors.map((e) => e.message).join('; ')}`);
    rom = toImage(r).slice(0xffc0);
  }
  return rom;
}

/** A block of bytes the main CPU uploads to ARAM. */
export interface UploadBlock {
  address: number;
  bytes: Uint8Array;
}

/** CPU cycles the upload waits for an acknowledgement before it gives up. */
const ACK_TIMEOUT = 100_000;

/**
 * Uploads blocks through the boot ROM as the main CPU would, then makes the SPC700 jump to `entry`.
 * The APU must be fresh from reset or back in the ROM's wait loop. Between two port writes the APU
 * runs until the ROM acknowledges, so the upload takes as many cycles as the handshakes need.
 * Returns the last value written to port 0, from which the program jumped to counts on.
 */
export function iplUpload(apu: Apu, blocks: UploadBlock[], entry: number): number {
  const until = (ack: (port0: number) => boolean, what: string) => {
    const limit = apu.cycles + ACK_TIMEOUT;
    while (!ack(apu.readPort(0))) {
      if (apu.cycles >= limit) throw new Error(`IPL upload: no acknowledgement ${what}`);
      apu.runUntil(apu.cycles + 1);
    }
  };
  until((p) => p === 0xaa && apu.readPort(1) === 0xbb, 'of the ready signal');

  // The first command is $CC; each later one must be ahead of the last index by 2 or more, and
  // never zero, which would read as a block's first byte.
  let kick = 0xcc;
  const command = (address: number, transfer: boolean) => {
    apu.writePort(2, address & 0xff);
    apu.writePort(3, address >> 8);
    apu.writePort(1, transfer ? 1 : 0);
    apu.writePort(0, kick);
    const k = kick;
    until((p) => p === k, `of command ${k}`);
  };

  for (const block of blocks) {
    // An empty block would leave the ROM waiting for its first byte.
    if (!block.bytes.length) continue;
    command(block.address, true);
    let index = 0;
    for (const byte of block.bytes) {
      apu.writePort(1, byte);
      apu.writePort(0, index);
      const i = index;
      until((p) => p === i, `of byte ${i}`);
      index = (index + 1) & 0xff;
    }
    kick = (index + 1) & 0xff || 1;
  }
  command(entry, false);
  return kick;
}
