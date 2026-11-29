import { describe, expect, it } from 'vitest';
import { assemble, toImage } from './assembler';
import { disassemble, disassembleOne } from './disassembler';
import { OPCODES } from './opcodes';

/** Assembles at $0200 and returns the bytes, failing the test on errors. */
function bytes(source: string, org = 0x0200): number[] {
  const r = assemble(`.org ${org}\n${source}`);
  expect(r.errors).toEqual([]);
  return r.segments.flatMap((s) => [...s.bytes]);
}

function errorsOf(source: string): string[] {
  return assemble(source).errors.map((e) => `${e.line}: ${e.message}`);
}

describe('the opcode table', () => {
  it('has 256 entries in opcode order', () => {
    expect(OPCODES).toHaveLength(256);
    OPCODES.forEach((op, i) => expect(op.opcode).toBe(i));
  });

  it('never gives two opcodes the same written form, so the assembler can always choose', () => {
    const forms = OPCODES.map((op) => `${op.mnemonic} ${op.operands.join(',')} ${op.fixed ?? ''}`);
    expect(new Set(forms).size).toBe(256);
  });
});

describe('encodings', () => {
  it('writes immediates, direct page and absolute addresses little-endian', () => {
    expect(bytes('MOV A, #$12')).toEqual([0xe8, 0x12]);
    expect(bytes('MOV A, $12')).toEqual([0xe4, 0x12]);
    expect(bytes('MOV A, $1234')).toEqual([0xe5, 0x34, 0x12]);
    expect(bytes('CALL $1234')).toEqual([0x3f, 0x34, 0x12]);
    expect(bytes('JMP [!$1234+X]')).toEqual([0x1f, 0x34, 0x12]);
  });

  it('stores the source first in memory-to-memory and immediate-to-dp forms', () => {
    expect(bytes('MOV $12, $34')).toEqual([0xfa, 0x34, 0x12]);
    expect(bytes('MOV $12, #$34')).toEqual([0x8f, 0x34, 0x12]);
    expect(bytes('OR $12, #$34')).toEqual([0x18, 0x34, 0x12]);
    expect(bytes('ADC $12, $34')).toEqual([0x89, 0x34, 0x12]);
  });

  it('keeps the written order for a dp and a branch target', () => {
    // .org $0200: the branch is 3 bytes, so the offset counts from $0203.
    expect(bytes('t: CBNE $12, t')).toEqual([0x2e, 0x12, 0xfd]);
    expect(bytes('t: DBNZ $12, t')).toEqual([0x6e, 0x12, 0xfd]);
    expect(bytes('t: BBS $12.3, t')).toEqual([0x63, 0x12, 0xfd]);
  });

  it('puts the bit of SET1, CLR1, BBS and BBC into the opcode', () => {
    expect(bytes('SET1 $12.3')).toEqual([0x62, 0x12]);
    expect(bytes('CLR1 $12.7')).toEqual([0xf2, 0x12]);
    expect(bytes('FLAG = 5\nt: BBC $40.FLAG, t')).toEqual([0xb3, 0x40, 0xfd]);
  });

  it('packs a 13-bit address and a 3-bit bit number for the carry bit operations', () => {
    expect(bytes('MOV1 C, $1234.5')).toEqual([0xaa, 0x34, 0xb2]);
    expect(bytes('AND1 C, /$0123.7')).toEqual([0x6a, 0x23, 0xe1]);
    expect(bytes('NOT1 $0010.0')).toEqual([0xea, 0x10, 0x00]);
  });

  it('assembles the indirect and auto-increment forms, TCALL and PCALL', () => {
    expect(bytes('MOV A, [$12]+Y')).toEqual([0xf7, 0x12]);
    expect(bytes('MOV [$12+X], A')).toEqual([0xc7, 0x12]);
    expect(bytes('MOV (X)+, A')).toEqual([0xaf]);
    expect(bytes('MOV A, (X)')).toEqual([0xe6]);
    expect(bytes('TCALL 15')).toEqual([0xf1]);
    expect(bytes('PCALL $C0')).toEqual([0x4f, 0xc0]);
    expect(bytes('PCALL $FFC0')).toEqual([0x4f, 0xc0]);
  });

  it('branches backwards and forwards relative to the next instruction', () => {
    expect(bytes('loop: NOP\nBRA loop')).toEqual([0x00, 0x2f, 0xfd]);
    expect(bytes('BNE done\nNOP\ndone: RET')).toEqual([0xd0, 0x01, 0x00, 0x6f]);
  });
});

describe('direct page or absolute', () => {
  it('takes the direct page for a known address below $100 and absolute with !', () => {
    expect(bytes('ptr = $10\nMOV A, ptr')).toEqual([0xe4, 0x10]);
    expect(bytes('ptr = $10\nMOV A, !ptr')).toEqual([0xe5, 0x10, 0x00]);
  });

  it('takes the absolute form for a forward reference, which keeps sizes stable', () => {
    expect(bytes('MOV A, later\nlater = $10')).toEqual([0xe5, 0x10, 0x00]);
  });

  it('uses the direct page for a forward reference that has no absolute form, and checks it', () => {
    expect(bytes('MOV later, #1\nlater = $10')).toEqual([0x8f, 0x01, 0x10]);
    expect(errorsOf('.org $200\nMOV later, #1\nlater = $123')).toEqual(['2: Direct-page address $123 is out of range']);
  });

  it('refuses a direct-page-only form with an address above $FF', () => {
    expect(errorsOf('.org $200\nMOV $123, #1')).toEqual(['2: MOV: the address is above $FF, but this form takes a direct-page address']);
  });
});

describe('labels, constants and expressions', () => {
  it('scopes local labels to the global label before them', () => {
    const r = assemble('.org $200\nfirst: NOP\n@loop: BRA @loop\nsecond: NOP\n@loop: BRA @loop');
    expect(r.errors).toEqual([]);
    expect(r.symbols.get('first@loop')).toBe(0x201);
    expect(r.symbols.get('second@loop')).toBe(0x204);
  });

  it('evaluates expressions with low and high byte operators', () => {
    expect(bytes('target = $1234\nMOV A, #<target\nMOV Y, #>target\nMOV X, #(2+3)*4')).toEqual([0xe8, 0x34, 0x8d, 0x12, 0xcd, 20]);
    expect(bytes('.byte 1 << 4 | 1, %1010, $ff & ~$0f')).toEqual([0x11, 10, 0xf0]);
  });

  it('writes data with .byte, .word and .fill', () => {
    expect(bytes('.byte 1, -1\n.word $1234, here\nhere: .fill 3, $AA')).toEqual([1, 0xff, 0x34, 0x12, 0x06, 0x02, 0xaa, 0xaa, 0xaa]);
  });

  it('is case-insensitive for instructions and registers, and ignores comments', () => {
    expect(bytes('mov a, #1 ; load\n  Mov  X , a')).toEqual([0xe8, 0x01, 0x5d]);
  });

  it('starts a segment at every .org and builds a 64 KB image', () => {
    const r = assemble('.org $200\nNOP\n.org $FFC0\n.byte 1');
    expect(r.segments.map((s) => [s.address, s.bytes.length])).toEqual([
      [0x200, 1],
      [0xffc0, 1],
    ]);
    const image = toImage(r);
    expect(image.length).toBe(0x10000);
    expect(image[0xffc0]).toBe(1);
  });
});

describe('errors', () => {
  it('names the line and the problem, and produces no code', () => {
    const r = assemble('.org $200\nMOV A, #1\nFOO A\nMOV A, missing');
    expect(r.ok).toBe(false);
    expect(r.segments).toEqual([]);
    expect(r.errors.map((e) => e.line)).toEqual([3]);
    expect(errorsOf('.org $200\nMOV A, missing')).toEqual(['2: Unknown symbol missing']);
  });

  it('reports branches out of range, code before .org, duplicates and overlaps', () => {
    expect(errorsOf('.org $200\nt: .fill 200\nBRA t')).toEqual(['3: Branch target is -202 bytes away; a branch reaches -128 to 127']);
    expect(errorsOf('NOP')).toEqual(['1: Code before the first .org']);
    expect(errorsOf('.org $200\nstart: NOP\nstart: NOP')).toEqual(['3: start is already defined']);
    expect(errorsOf('.org $200\n.fill 4\n.org $202\nNOP')).toEqual(['0: Code at $0202 overlaps the block from $0200']);
  });

  it('says which forms an instruction takes when the operands fit none', () => {
    expect(errorsOf('.org $200\nMOVW A, $12')[0]).toMatch(/MOVW has no form with these operands; it takes MOVW YA, dp \| MOVW dp, YA/);
  });

  it('keeps register names out of symbols and expressions', () => {
    expect(errorsOf('.org $200\nA = 1')).toEqual(['2: A is a register name and cannot be a symbol']);
  });
});

describe('disassembler', () => {
  it('reads back every opcode as text that assembles to the same bytes', () => {
    for (const op of OPCODES) {
      const code = Uint8Array.from([op.opcode, 0x12, 0x34]);
      const d = disassembleOne(code, 0, 0x0400);
      const r = assemble(`.org $0400\n${d.text}`);
      expect(r.errors, `${d.text} (opcode ${op.opcode.toString(16)})`).toEqual([]);
      expect([...r.segments[0].bytes], d.text).toEqual(d.bytes);
    }
  });

  it('lists a block of code instruction by instruction', () => {
    const r = assemble('.org $200\nstart: MOV A, #$10\nMOV $F2, A\nBRA start');
    const lines = disassemble(r.segments[0].bytes, 0x200).map((d) => `${d.address.toString(16)} ${d.text}`);
    expect(lines).toEqual(['200 MOV A, #$10', '202 MOV $F2, A', '204 BRA $0200']);
  });
});
