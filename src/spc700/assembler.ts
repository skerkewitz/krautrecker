import { evaluate, ExprError } from './expr';
import { BY_MNEMONIC, OPERAND_BYTES, type Opcode, type Operand } from './opcodes';

/**
 * An SPC700 assembler for the sound driver, in TypeScript so the driver builds wherever the
 * compiler runs: in tests, on the command line and in the browser for `.spc` export. It is pure and
 * deterministic: the same source always gives the same bytes. The syntax is described in
 * docs/spc700-assembler.md.
 *
 * It works in two passes. The first assigns every label its address, which needs every
 * instruction's size, and so decides each instruction's encoding: an address that is known and
 * below $100 takes the shorter direct-page form, one that is not yet known (a forward reference)
 * takes the absolute form where there is one. The second pass evaluates every operand with all
 * labels known and writes the bytes, keeping the encodings of the first pass.
 */

export interface AsmError {
  /** 1-based source line. */
  line: number;
  message: string;
}

export interface Segment {
  address: number;
  bytes: Uint8Array;
}

export interface ListingLine {
  line: number;
  address: number;
  bytes: number[];
}

export interface AssembleResult {
  /** False when there are errors; the segments are then empty. */
  ok: boolean;
  errors: AsmError[];
  /** The assembled code, one segment per `.org`, in source order. */
  segments: Segment[];
  /** Labels and constants. A local label `@x` after `main:` is listed as `main@x`. */
  symbols: Map<string, number>;
  listing: ListingLine[];
}

const REGISTERS = new Set(['A', 'X', 'Y', 'YA', 'SP', 'PSW', 'C', '(X)', '(Y)', '(X)+']);
const RESERVED = new Set(['A', 'X', 'Y', 'YA', 'SP', 'PSW', 'C']);

/** An operand as written, before it is matched against the opcode table. */
type Parsed =
  | { shape: 'reg'; reg: string }
  | { shape: 'imm'; expr: string }
  | { shape: 'mem' | 'mem+X' | 'mem+Y' | '[mem+X]' | '[mem]+Y'; expr: string; forceAbs: boolean }
  | { shape: 'mem.bit' | '/mem.bit'; expr: string; bit: string };

type Statement =
  | { kind: 'label'; line: number; name: string }
  | { kind: 'const'; line: number; name: string; expr: string }
  | { kind: 'org'; line: number; expr: string }
  | { kind: 'data'; line: number; width: 1 | 2; exprs: string[] }
  | { kind: 'fill'; line: number; count: string; value: string }
  | { kind: 'insn'; line: number; mnemonic: string; operands: Parsed[] };

class LineError extends Error {}

const DP_KINDS: ReadonlySet<Operand> = new Set<Operand>(['dp', 'dp+X', 'dp+Y', '[dp+X]', '[dp]+Y', 'dp.bit']);

// ---------------------------------------------------------------- parsing

/** Splits at top-level commas, outside brackets and parentheses. */
function splitOperands(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

function stripAbs(expr: string): { expr: string; forceAbs: boolean } {
  const e = expr.trim();
  return e.startsWith('!') ? { expr: e.slice(1).trim(), forceAbs: true } : { expr: e, forceAbs: false };
}

/** Splits `expr.bit` at its last dot. */
function splitBit(text: string): { expr: string; bit: string } | null {
  const dot = text.lastIndexOf('.');
  if (dot <= 0) return null;
  return { expr: text.slice(0, dot).trim(), bit: text.slice(dot + 1).trim() };
}

function parseOperand(text: string): Parsed {
  const compact = text.replace(/\s+/g, '');
  const upper = compact.toUpperCase();
  if (REGISTERS.has(upper)) return { shape: 'reg', reg: upper };
  if (compact.startsWith('#')) return { shape: 'imm', expr: text.trim().slice(1) };
  if (compact.startsWith('/')) {
    const b = splitBit(compact.slice(1));
    if (!b) throw new LineError(`"${text}" needs a bit: /address.bit`);
    return { shape: '/mem.bit', ...b };
  }
  let m = /^\[(.+)\+X\]$/i.exec(compact);
  if (m) return { shape: '[mem+X]', ...stripAbs(m[1]) };
  m = /^\[(.+)\]\+Y$/i.exec(compact);
  if (m) return { shape: '[mem]+Y', ...stripAbs(m[1]) };
  m = /^(.+)\+X$/i.exec(compact);
  if (m) return { shape: 'mem+X', ...stripAbs(m[1]) };
  m = /^(.+)\+Y$/i.exec(compact);
  if (m) return { shape: 'mem+Y', ...stripAbs(m[1]) };
  const b = splitBit(compact);
  if (b) return { shape: 'mem.bit', ...b };
  return { shape: 'mem', ...stripAbs(compact) };
}

function stripComment(line: string): string {
  const i = line.indexOf(';');
  return i < 0 ? line : line.slice(0, i);
}

function parseLine(raw: string, line: number): Statement[] {
  let text = stripComment(raw).trim();
  const out: Statement[] = [];
  const label = /^([A-Za-z_@][A-Za-z0-9_@]*):/.exec(text);
  if (label) {
    out.push({ kind: 'label', line, name: label[1] });
    text = text.slice(label[0].length).trim();
  }
  if (!text) return out;
  const constant = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(text);
  if (constant) {
    out.push({ kind: 'const', line, name: constant[1], expr: constant[2].trim() });
    return out;
  }
  const space = text.search(/\s/);
  const word = space < 0 ? text : text.slice(0, space);
  const rest = space < 0 ? '' : text.slice(space + 1).trim();
  const operands = rest ? splitOperands(rest) : [];
  const directive = word.toLowerCase();
  switch (directive) {
    case '.org':
      if (operands.length !== 1) throw new LineError('.org takes one address');
      out.push({ kind: 'org', line, expr: operands[0] });
      return out;
    case '.byte':
    case '.db':
    case '.word':
    case '.dw':
      if (operands.length === 0) throw new LineError(`${word} needs at least one value`);
      out.push({ kind: 'data', line, width: directive === '.byte' || directive === '.db' ? 1 : 2, exprs: operands });
      return out;
    case '.fill':
      if (operands.length < 1 || operands.length > 2) throw new LineError('.fill takes a count and an optional byte value');
      out.push({ kind: 'fill', line, count: operands[0], value: operands[1] ?? '0' });
      return out;
  }
  if (word.startsWith('.')) throw new LineError(`Unknown directive ${word}`);
  out.push({ kind: 'insn', line, mnemonic: word.toUpperCase(), operands: operands.map(parseOperand) });
  return out;
}

// ---------------------------------------------------------------- matching

function exprOf(p: Parsed): string | null {
  return p.shape === 'reg' ? null : p.expr;
}

/** Whether a written operand can be this operand kind, regardless of its value. */
function fits(kind: Operand, p: Parsed): boolean {
  switch (kind) {
    case 'A':
    case 'X':
    case 'Y':
    case 'YA':
    case 'SP':
    case 'PSW':
    case 'C':
    case '(X)':
    case '(Y)':
    case '(X)+':
      return p.shape === 'reg' && p.reg === kind;
    case '#imm':
      return p.shape === 'imm';
    case 'dp':
    case 'abs':
    case 'rel':
    case 'up':
    case 'n':
      return p.shape === 'mem' && !(kind === 'dp' && p.forceAbs);
    case 'dp+X':
    case 'abs+X':
      return p.shape === 'mem+X' && !(kind === 'dp+X' && p.forceAbs);
    case 'dp+Y':
    case 'abs+Y':
      return p.shape === 'mem+Y' && !(kind === 'dp+Y' && p.forceAbs);
    case '[dp+X]':
    case '[abs+X]':
      return p.shape === '[mem+X]' && !(kind === '[dp+X]' && p.forceAbs);
    case '[dp]+Y':
      return p.shape === '[mem]+Y' && !p.forceAbs;
    case 'dp.bit':
    case 'mem.bit':
      return p.shape === 'mem.bit';
    case '/mem.bit':
      return p.shape === '/mem.bit';
  }
}

function describeOperands(entries: readonly Opcode[]): string {
  return entries.map((e) => `${e.mnemonic}${e.operands.length ? ' ' + e.operands.join(', ') : ''}`).join(' | ');
}

// ---------------------------------------------------------------- assembling

export function assemble(source: string): AssembleResult {
  const errors: AsmError[] = [];
  const statements: Statement[] = [];
  source.split(/\r?\n/).forEach((raw, i) => {
    try {
      statements.push(...parseLine(raw, i + 1));
    } catch (e) {
      if (e instanceof LineError) errors.push({ line: i + 1, message: e.message });
      else throw e;
    }
  });

  const symbols = new Map<string, number>();
  const defined = new Set<string>();
  // The encoding pass 1 chose for each instruction statement.
  const chosen = new Map<Statement, Opcode>();
  const segments: { address: number; bytes: number[] }[] = [];
  const listing: ListingLine[] = [];

  for (const pass of [1, 2] as const) {
    let pc: number | null = null;
    let scope: string | null = null;
    let segment: { address: number; bytes: number[] } | null = null;

    const qualify = (name: string): string => {
      if (!name.startsWith('@')) return name;
      if (scope === null) throw new LineError(`Local label ${name} before any global label`);
      return `${scope}${name}`;
    };
    // Evaluates an expression; in pass 2 an unknown symbol is an error.
    const value = (expr: string): number | undefined => {
      let missing: string | null = null;
      const v = evaluate(expr, (name) => {
        const key = qualify(name);
        if (RESERVED.has(name.toUpperCase())) throw new LineError(`Register ${name} cannot be used in an expression`);
        const s = symbols.get(key);
        if (s === undefined && missing === null) missing = name;
        return s;
      });
      if (v === undefined && pass === 2) throw new LineError(`Unknown symbol ${missing ?? expr}`);
      return v;
    };
    const known = (expr: string, what: string): number => {
      const v = value(expr);
      if (v === undefined) throw new LineError(`${what} must be known where it is used: define its symbols before this line`);
      return v;
    };
    const emit = (bytes: number[], line: number) => {
      if (pc === null) throw new LineError('Code before the first .org');
      if (pc + bytes.length > 0x10000) throw new LineError('Code runs past the end of ARAM ($FFFF)');
      if (pass === 2) {
        segment!.bytes.push(...bytes);
        listing.push({ line, address: pc, bytes });
      }
      pc += bytes.length;
    };
    const define = (name: string, v: number | undefined) => {
      if (RESERVED.has(name.toUpperCase())) throw new LineError(`${name} is a register name and cannot be a symbol`);
      if (pass === 1) {
        if (defined.has(name)) throw new LineError(`${name} is already defined`);
        defined.add(name);
      }
      if (v !== undefined) symbols.set(name, v);
    };

    for (const st of statements) {
      try {
        switch (st.kind) {
          case 'label': {
            if (pc === null) throw new LineError('Label before the first .org');
            if (!st.name.startsWith('@')) scope = st.name;
            define(qualify(st.name), pc);
            break;
          }
          case 'const':
            define(st.name, value(st.expr));
            break;
          case 'org': {
            const address = known(st.expr, 'The .org address');
            if (address < 0 || address > 0xffff) throw new LineError(`.org ${address} is outside ARAM`);
            pc = address;
            if (pass === 2) {
              segment = { address, bytes: [] };
              segments.push(segment);
            }
            break;
          }
          case 'data': {
            const bytes: number[] = [];
            for (const e of st.exprs) {
              const v = value(e) ?? 0;
              if (st.width === 1) {
                if (pass === 2 && (v < -128 || v > 0xff)) throw new LineError(`${e} = ${v} does not fit a byte`);
                bytes.push(v & 0xff);
              } else {
                if (pass === 2 && (v < -32768 || v > 0xffff)) throw new LineError(`${e} = ${v} does not fit a word`);
                bytes.push(v & 0xff, (v >> 8) & 0xff);
              }
            }
            emit(bytes, st.line);
            break;
          }
          case 'fill': {
            const count = known(st.count, 'The .fill count');
            if (count < 0) throw new LineError('.fill count is negative');
            const v = value(st.value) ?? 0;
            if (pass === 2 && (v < -128 || v > 0xff)) throw new LineError(`.fill value ${v} does not fit a byte`);
            emit(new Array<number>(count).fill(v & 0xff), st.line);
            break;
          }
          case 'insn': {
            if (pc === null) throw new LineError('Code before the first .org');
            let op = chosen.get(st);
            if (pass === 1) {
              op = select(st, (e) => value(e), (e, what) => known(e, what));
              chosen.set(st, op);
            }
            if (!op) break;
            emit(encode(op, st.operands, pc, pass, (e) => value(e) ?? 0), st.line);
            break;
          }
        }
      } catch (e) {
        if (e instanceof LineError || e instanceof ExprError) {
          // Report each problem once, in the pass that finds it.
          if (!errors.some((x) => x.line === st.line && x.message === e.message)) errors.push({ line: st.line, message: e.message });
        } else throw e;
      }
    }
    if (errors.length && pass === 1) break;
  }

  // Segments must not overlap: two .org blocks writing the same ARAM is always a mistake.
  const sorted = [...segments].sort((a, b) => a.address - b.address);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    if (prev.address + prev.bytes.length > sorted[i].address) {
      errors.push({ line: 0, message: `Code at $${hex(sorted[i].address, 4)} overlaps the block from $${hex(prev.address, 4)}` });
    }
  }
  errors.sort((a, b) => a.line - b.line);
  const ok = errors.length === 0;
  return {
    ok,
    errors,
    segments: ok ? segments.map((s) => ({ address: s.address, bytes: Uint8Array.from(s.bytes) })) : [],
    symbols,
    listing: ok ? listing : [],
  };
}

function hex(v: number, digits: number): string {
  return v.toString(16).toUpperCase().padStart(digits, '0');
}

/**
 * Picks the opcode for an instruction. Of the forms that fit what was written, a form whose
 * direct-page operands are all known and below $100 wins, the shortest first; otherwise a form whose
 * unknown operands are absolute; a dp operand still unknown is checked in pass 2.
 */
function select(st: Extract<Statement, { kind: 'insn' }>, value: (e: string) => number | undefined, known: (e: string, what: string) => number): Opcode {
  const entries = BY_MNEMONIC.get(st.mnemonic);
  if (!entries) throw new LineError(`Unknown instruction ${st.mnemonic}`);
  const shaped = entries.filter((e) => e.operands.length === st.operands.length && e.operands.every((k, i) => fits(k, st.operands[i])));
  if (shaped.length === 0) throw new LineError(`${st.mnemonic} has no form with these operands; it takes ${describeOperands(entries)}`);

  // A bit number or TCALL vector is part of the opcode, so it must be known now.
  const withFixed = shaped.filter((e) => {
    if (e.fixed === undefined) return true;
    const i = e.operands.findIndex((k) => k === 'dp.bit' || k === 'n');
    const p = st.operands[i];
    const n = e.operands[i] === 'n' ? known(exprOf(p)!, 'A TCALL number') : known((p as { bit: string }).bit, 'A bit number');
    return n === e.fixed;
  });
  if (withFixed.length === 0) {
    const kind = shaped[0].operands.includes('n') ? 'TCALL takes 0 to 15' : 'The bit number must be 0 to 7';
    throw new LineError(kind);
  }

  const status = (e: Opcode): 'ok' | 'unknown' | 'bad' => {
    let s: 'ok' | 'unknown' = 'ok';
    for (let i = 0; i < e.operands.length; i++) {
      if (!DP_KINDS.has(e.operands[i])) continue;
      const v = value(exprOf(st.operands[i])!);
      if (v === undefined) s = 'unknown';
      else if (v < 0 || v > 0xff) return 'bad';
    }
    return s;
  };
  const bySize = (list: Opcode[]) => [...list].sort((a, b) => a.size - b.size)[0];
  const ok = withFixed.filter((e) => status(e) === 'ok');
  if (ok.length) return bySize(ok);
  const unknown = withFixed.filter((e) => status(e) === 'unknown');
  if (unknown.length) return bySize(unknown);
  throw new LineError(`${st.mnemonic}: the address is above $FF, but this form takes a direct-page address`);
}

function encode(op: Opcode, operands: Parsed[], pc: number, pass: 1 | 2, value: (e: string) => number): number[] {
  const groups: number[][] = [];
  for (let i = 0; i < op.operands.length; i++) {
    const kind = op.operands[i];
    const p = operands[i];
    if (pass === 1) {
      // Sizes are all pass 1 needs; values may not be known yet.
      groups.push(new Array<number>(OPERAND_BYTES[kind]).fill(0));
      continue;
    }
    groups.push(encodeOperand(kind, p, pc, op.size, value));
  }
  if (op.reversed) groups.reverse();
  return [op.opcode, ...groups.flat()];
}

function range(v: number, lo: number, hi: number, what: string): number {
  if (v < lo || v > hi) throw new LineError(`${what} ${v < 0 ? '-' : ''}$${hex(Math.abs(v), 2)} is out of range`);
  return v;
}

function encodeOperand(kind: Operand, p: Parsed, pc: number, size: number, value: (e: string) => number): number[] {
  const e = exprOf(p);
  switch (kind) {
    case '#imm':
      return [range(value(e!), -128, 0xff, 'Immediate') & 0xff];
    case 'dp':
    case 'dp+X':
    case 'dp+Y':
    case '[dp+X]':
    case '[dp]+Y':
    case 'dp.bit':
      return [range(value(e!), 0, 0xff, 'Direct-page address')];
    case 'abs':
    case 'abs+X':
    case 'abs+Y':
    case '[abs+X]': {
      const v = range(value(e!), 0, 0xffff, 'Address');
      return [v & 0xff, v >> 8];
    }
    case 'rel': {
      const offset = value(e!) - (pc + size);
      if (offset < -128 || offset > 127) throw new LineError(`Branch target is ${offset} bytes away; a branch reaches -128 to 127`);
      return [offset & 0xff];
    }
    case 'up': {
      const v = value(e!);
      if (v >= 0xff00 && v <= 0xffff) return [v & 0xff];
      return [range(v, 0, 0xff, 'PCALL target')];
    }
    case 'mem.bit':
    case '/mem.bit': {
      const address = range(value(e!), 0, 0x1fff, 'Bit address');
      const bit = range(value((p as { bit: string }).bit), 0, 7, 'Bit number');
      const word = (bit << 13) | address;
      return [word & 0xff, word >> 8];
    }
    default:
      return [];
  }
}

/** The assembled segments as one 64 KB image, for loading into ARAM. Gaps are zero. */
export function toImage(result: AssembleResult): Uint8Array {
  const image = new Uint8Array(0x10000);
  for (const s of result.segments) image.set(s.bytes, s.address);
  return image;
}
