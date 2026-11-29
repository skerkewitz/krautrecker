import { OPCODES, OPERAND_BYTES, type Operand } from './opcodes';

/**
 * Turns SPC700 machine code back into assembler text, in the syntax the assembler reads: an
 * absolute operand is written `!$1234`, so reassembling the text gives the same bytes. Branch
 * targets are written as addresses.
 */

export interface Disassembled {
  address: number;
  bytes: number[];
  text: string;
}

const hex = (v: number, digits: number) => '$' + v.toString(16).toUpperCase().padStart(digits, '0');

/** Disassembles the instruction at `offset` in `code`, which sits at ARAM `address`. */
export function disassembleOne(code: Uint8Array, offset: number, address: number): Disassembled {
  const op = OPCODES[code[offset]];
  const at = (i: number) => code[offset + i] ?? 0;
  const bytes = Array.from({ length: op.size }, (_, i) => at(i));
  // Operand bytes come in written order, unless the form stores the source first.
  let next = 1;
  const order = op.reversed ? [...op.operands.keys()].reverse() : [...op.operands.keys()];
  const raw = new Array<number[]>(op.operands.length);
  for (const i of order) {
    const n = OPERAND_BYTES[op.operands[i]];
    raw[i] = Array.from({ length: n }, (_, k) => at(next + k));
    next += n;
  }
  const word = (b: number[]) => b[0] | (b[1] << 8);
  const text = op.operands.map((kind, i) => format(kind, raw[i], op.fixed, address + op.size, word));
  return { address, bytes, text: text.length ? `${op.mnemonic} ${text.join(', ')}` : op.mnemonic };
}

function format(kind: Operand, b: number[], fixed: number | undefined, next: number, word: (b: number[]) => number): string {
  switch (kind) {
    case '#imm':
      return `#${hex(b[0], 2)}`;
    case 'dp':
      return hex(b[0], 2);
    case 'dp+X':
      return `${hex(b[0], 2)}+X`;
    case 'dp+Y':
      return `${hex(b[0], 2)}+Y`;
    case '[dp+X]':
      return `[${hex(b[0], 2)}+X]`;
    case '[dp]+Y':
      return `[${hex(b[0], 2)}]+Y`;
    case 'dp.bit':
      return `${hex(b[0], 2)}.${fixed}`;
    case 'abs':
      return `!${hex(word(b), 4)}`;
    case 'abs+X':
      return `!${hex(word(b), 4)}+X`;
    case 'abs+Y':
      return `!${hex(word(b), 4)}+Y`;
    case '[abs+X]':
      return `[!${hex(word(b), 4)}+X]`;
    case 'mem.bit':
    case '/mem.bit': {
      const w = word(b);
      return `${kind === '/mem.bit' ? '/' : ''}${hex(w & 0x1fff, 4)}.${w >> 13}`;
    }
    case 'rel':
      return hex((next + ((b[0] << 24) >> 24)) & 0xffff, 4);
    case 'up':
      return hex(b[0], 2);
    case 'n':
      return String(fixed);
    default:
      return kind;
  }
}

/** Disassembles `length` bytes from `offset`, one instruction per entry. */
export function disassemble(code: Uint8Array, address: number, offset = 0, length = code.length - offset): Disassembled[] {
  const out: Disassembled[] = [];
  let i = offset;
  while (i < offset + length) {
    const d = disassembleOne(code, i, address + (i - offset));
    out.push(d);
    i += d.bytes.length;
  }
  return out;
}
