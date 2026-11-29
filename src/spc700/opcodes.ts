/**
 * The SPC700's 256 opcodes, in the operand syntax Sony's documentation uses and most SPC700
 * assemblers follow. One table serves the assembler, the disassembler and the emulator, so the
 * three cannot disagree about an encoding or a cycle count.
 *
 * Operand kinds:
 * - registers A, X, Y, YA, SP, PSW and the carry C, and the indirect forms (X), (Y), (X)+;
 * - #imm, an 8-bit immediate;
 * - dp, an 8-bit address in the direct page (page 0 or 1, chosen by the P flag); dp+X, dp+Y;
 * - abs, a 16-bit address, written `!addr` where a dp form exists too; abs+X, abs+Y;
 * - [dp+X], [dp]+Y and [abs+X], the indirect modes;
 * - dp.bit, a bit of a dp byte, with the bit number encoded in the opcode (SET1, CLR1, BBS, BBC);
 * - mem.bit and /mem.bit, a bit of a 13-bit address (the inverted bit for /), packed into 16 bits;
 * - rel, a branch target 8-bit signed bytes from the next instruction;
 * - up, the low byte of a PCALL target in $FF00-$FFFF;
 * - n, TCALL's vector number 0-15, encoded in the opcode.
 */

export type Operand =
  | 'A'
  | 'X'
  | 'Y'
  | 'YA'
  | 'SP'
  | 'PSW'
  | 'C'
  | '(X)'
  | '(Y)'
  | '(X)+'
  | '#imm'
  | 'dp'
  | 'dp+X'
  | 'dp+Y'
  | 'abs'
  | 'abs+X'
  | 'abs+Y'
  | '[dp+X]'
  | '[dp]+Y'
  | '[abs+X]'
  | 'dp.bit'
  | 'mem.bit'
  | '/mem.bit'
  | 'rel'
  | 'up'
  | 'n';

export interface Opcode {
  opcode: number;
  mnemonic: string;
  operands: Operand[];
  /** The bit of dp.bit, or TCALL's vector number: part of the opcode, not an operand byte. */
  fixed?: number;
  /**
   * Operand bytes in the reverse of the written order. A memory-to-memory instruction is written
   * destination first (`MOV $12, $34`) but encodes the source first (FA 34 12), and the same holds
   * for an immediate into dp (`MOV $12, #$34` is 8F 34 12).
   */
  reversed: boolean;
  /** Bytes including the opcode. */
  size: number;
  /** CPU cycles; a branch that is taken takes 2 more. */
  cycles: number;
}

/** Bytes each operand kind takes in the instruction. */
export const OPERAND_BYTES: Record<Operand, number> = {
  A: 0,
  X: 0,
  Y: 0,
  YA: 0,
  SP: 0,
  PSW: 0,
  C: 0,
  '(X)': 0,
  '(Y)': 0,
  '(X)+': 0,
  '#imm': 1,
  dp: 1,
  'dp+X': 1,
  'dp+Y': 1,
  abs: 2,
  'abs+X': 2,
  'abs+Y': 2,
  '[dp+X]': 1,
  '[dp]+Y': 1,
  '[abs+X]': 2,
  'dp.bit': 1,
  'mem.bit': 2,
  '/mem.bit': 2,
  rel: 1,
  up: 1,
  n: 0,
};

// The opcode matrix, one row per high nibble, written as `MNEMONIC operand, operand`. `dp.3` is
// dp.bit with bit 3, and `TCALL 5` is vector 5.
// prettier-ignore
const MATRIX: string[][] = [
  ['NOP', 'TCALL 0', 'SET1 dp.0', 'BBS dp.0, rel', 'OR A, dp', 'OR A, abs', 'OR A, (X)', 'OR A, [dp+X]', 'OR A, #imm', 'OR dp, dp', 'OR1 C, mem.bit', 'ASL dp', 'ASL abs', 'PUSH PSW', 'TSET1 abs', 'BRK'],
  ['BPL rel', 'TCALL 1', 'CLR1 dp.0', 'BBC dp.0, rel', 'OR A, dp+X', 'OR A, abs+X', 'OR A, abs+Y', 'OR A, [dp]+Y', 'OR dp, #imm', 'OR (X), (Y)', 'DECW dp', 'ASL dp+X', 'ASL A', 'DEC X', 'CMP X, abs', 'JMP [abs+X]'],
  ['CLRP', 'TCALL 2', 'SET1 dp.1', 'BBS dp.1, rel', 'AND A, dp', 'AND A, abs', 'AND A, (X)', 'AND A, [dp+X]', 'AND A, #imm', 'AND dp, dp', 'OR1 C, /mem.bit', 'ROL dp', 'ROL abs', 'PUSH A', 'CBNE dp, rel', 'BRA rel'],
  ['BMI rel', 'TCALL 3', 'CLR1 dp.1', 'BBC dp.1, rel', 'AND A, dp+X', 'AND A, abs+X', 'AND A, abs+Y', 'AND A, [dp]+Y', 'AND dp, #imm', 'AND (X), (Y)', 'INCW dp', 'ROL dp+X', 'ROL A', 'INC X', 'CMP X, dp', 'CALL abs'],
  ['SETP', 'TCALL 4', 'SET1 dp.2', 'BBS dp.2, rel', 'EOR A, dp', 'EOR A, abs', 'EOR A, (X)', 'EOR A, [dp+X]', 'EOR A, #imm', 'EOR dp, dp', 'AND1 C, mem.bit', 'LSR dp', 'LSR abs', 'PUSH X', 'TCLR1 abs', 'PCALL up'],
  ['BVC rel', 'TCALL 5', 'CLR1 dp.2', 'BBC dp.2, rel', 'EOR A, dp+X', 'EOR A, abs+X', 'EOR A, abs+Y', 'EOR A, [dp]+Y', 'EOR dp, #imm', 'EOR (X), (Y)', 'CMPW YA, dp', 'LSR dp+X', 'LSR A', 'MOV X, A', 'CMP Y, abs', 'JMP abs'],
  ['CLRC', 'TCALL 6', 'SET1 dp.3', 'BBS dp.3, rel', 'CMP A, dp', 'CMP A, abs', 'CMP A, (X)', 'CMP A, [dp+X]', 'CMP A, #imm', 'CMP dp, dp', 'AND1 C, /mem.bit', 'ROR dp', 'ROR abs', 'PUSH Y', 'DBNZ dp, rel', 'RET'],
  ['BVS rel', 'TCALL 7', 'CLR1 dp.3', 'BBC dp.3, rel', 'CMP A, dp+X', 'CMP A, abs+X', 'CMP A, abs+Y', 'CMP A, [dp]+Y', 'CMP dp, #imm', 'CMP (X), (Y)', 'ADDW YA, dp', 'ROR dp+X', 'ROR A', 'MOV A, X', 'CMP Y, dp', 'RETI'],
  ['SETC', 'TCALL 8', 'SET1 dp.4', 'BBS dp.4, rel', 'ADC A, dp', 'ADC A, abs', 'ADC A, (X)', 'ADC A, [dp+X]', 'ADC A, #imm', 'ADC dp, dp', 'EOR1 C, mem.bit', 'DEC dp', 'DEC abs', 'MOV Y, #imm', 'POP PSW', 'MOV dp, #imm'],
  ['BCC rel', 'TCALL 9', 'CLR1 dp.4', 'BBC dp.4, rel', 'ADC A, dp+X', 'ADC A, abs+X', 'ADC A, abs+Y', 'ADC A, [dp]+Y', 'ADC dp, #imm', 'ADC (X), (Y)', 'SUBW YA, dp', 'DEC dp+X', 'DEC A', 'MOV X, SP', 'DIV YA, X', 'XCN A'],
  ['EI', 'TCALL 10', 'SET1 dp.5', 'BBS dp.5, rel', 'SBC A, dp', 'SBC A, abs', 'SBC A, (X)', 'SBC A, [dp+X]', 'SBC A, #imm', 'SBC dp, dp', 'MOV1 C, mem.bit', 'INC dp', 'INC abs', 'CMP Y, #imm', 'POP A', 'MOV (X)+, A'],
  ['BCS rel', 'TCALL 11', 'CLR1 dp.5', 'BBC dp.5, rel', 'SBC A, dp+X', 'SBC A, abs+X', 'SBC A, abs+Y', 'SBC A, [dp]+Y', 'SBC dp, #imm', 'SBC (X), (Y)', 'MOVW YA, dp', 'INC dp+X', 'INC A', 'MOV SP, X', 'DAS A', 'MOV A, (X)+'],
  ['DI', 'TCALL 12', 'SET1 dp.6', 'BBS dp.6, rel', 'MOV dp, A', 'MOV abs, A', 'MOV (X), A', 'MOV [dp+X], A', 'CMP X, #imm', 'MOV abs, X', 'MOV1 mem.bit, C', 'MOV dp, Y', 'MOV abs, Y', 'MOV X, #imm', 'POP X', 'MUL YA'],
  ['BNE rel', 'TCALL 13', 'CLR1 dp.6', 'BBC dp.6, rel', 'MOV dp+X, A', 'MOV abs+X, A', 'MOV abs+Y, A', 'MOV [dp]+Y, A', 'MOV dp, X', 'MOV dp+Y, X', 'MOVW dp, YA', 'MOV dp+X, Y', 'DEC Y', 'MOV A, Y', 'CBNE dp+X, rel', 'DAA A'],
  ['CLRV', 'TCALL 14', 'SET1 dp.7', 'BBS dp.7, rel', 'MOV A, dp', 'MOV A, abs', 'MOV A, (X)', 'MOV A, [dp+X]', 'MOV A, #imm', 'MOV X, abs', 'NOT1 mem.bit', 'MOV Y, dp', 'MOV Y, abs', 'NOTC', 'POP Y', 'SLEEP'],
  ['BEQ rel', 'TCALL 15', 'CLR1 dp.7', 'BBC dp.7, rel', 'MOV A, dp+X', 'MOV A, abs+X', 'MOV A, abs+Y', 'MOV A, [dp]+Y', 'MOV X, dp', 'MOV X, dp+Y', 'MOV dp, dp', 'MOV Y, dp+X', 'INC Y', 'MOV Y, A', 'DBNZ Y, rel', 'STOP'],
];

// Cycles per opcode, laid out like MATRIX. A taken branch (Bxx, BBS, BBC, CBNE, DBNZ) adds 2.
// prettier-ignore
const CYCLES: number[][] = [
  [2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 5, 4, 5, 4, 6, 8],
  [2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 6, 5, 2, 2, 4, 6],
  [2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 5, 4, 5, 4, 5, 4],
  [2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 6, 5, 2, 2, 3, 8],
  [2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 4, 4, 5, 4, 6, 6],
  [2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 4, 5, 2, 2, 4, 3],
  [2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 4, 4, 5, 4, 5, 5],
  [2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 5, 5, 2, 2, 3, 6],
  [2, 8, 4, 5, 3, 4, 3, 6, 2, 6, 5, 4, 5, 2, 4, 5],
  [2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 5, 5, 2, 2, 12, 5],
  [3, 8, 4, 5, 3, 4, 3, 6, 2, 6, 4, 4, 5, 2, 4, 4],
  [2, 8, 4, 5, 4, 5, 5, 6, 5, 5, 5, 5, 2, 2, 3, 4],
  [3, 8, 4, 5, 4, 5, 4, 7, 2, 5, 6, 4, 5, 2, 4, 9],
  [2, 8, 4, 5, 5, 6, 6, 7, 4, 5, 5, 5, 2, 2, 6, 3],
  [2, 8, 4, 5, 3, 4, 3, 6, 2, 4, 5, 3, 4, 3, 4, 3],
  [2, 8, 4, 5, 4, 5, 5, 6, 3, 4, 5, 4, 2, 2, 4, 3],
];

function parseEntry(opcode: number, spec: string): Opcode {
  const space = spec.indexOf(' ');
  const mnemonic = space < 0 ? spec : spec.slice(0, space);
  const raw = space < 0 ? [] : spec.slice(space + 1).split(', ');
  let fixed: number | undefined;
  const operands = raw.map((o): Operand => {
    const bit = /^dp\.(\d)$/.exec(o);
    if (bit) {
      fixed = Number(bit[1]);
      return 'dp.bit';
    }
    if (/^\d+$/.test(o)) {
      fixed = Number(o);
      return 'n';
    }
    if (!(o in OPERAND_BYTES)) throw new Error(`Bad operand "${o}" in opcode table entry "${spec}"`);
    return o as Operand;
  });
  const reversed = operands.length === 2 && operands[0] === 'dp' && (operands[1] === 'dp' || operands[1] === '#imm');
  const size = 1 + operands.reduce((n, o) => n + OPERAND_BYTES[o], 0);
  const entry: Opcode = { opcode, mnemonic, operands, reversed, size, cycles: CYCLES[opcode >> 4][opcode & 15] };
  if (fixed !== undefined) entry.fixed = fixed;
  return entry;
}

/** All 256 opcodes, indexed by opcode. */
export const OPCODES: readonly Opcode[] = MATRIX.flatMap((row, hi) => row.map((spec, lo) => parseEntry((hi << 4) | lo, spec)));

/** The opcodes of each mnemonic, for the assembler. */
export const BY_MNEMONIC: ReadonlyMap<string, readonly Opcode[]> = (() => {
  const map = new Map<string, Opcode[]>();
  for (const op of OPCODES) {
    const list = map.get(op.mnemonic) ?? [];
    list.push(op);
    map.set(op.mnemonic, list);
  }
  return map;
})();
