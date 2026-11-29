import { Spc700, type CpuState } from './cpu';
import { OPCODES } from './opcodes';

/**
 * Runs cases of the SingleStepTests SPC700 suite (https://github.com/SingleStepTests/spc700, MIT
 * licence): each gives the CPU state and the RAM bytes an instruction touches, the state after one
 * instruction, and every bus cycle. The CPU runs on flat 64 KB RAM here, as in the suite, and a case
 * passes when the registers, the touched RAM, the writes in their order and the cycle count all
 * agree.
 *
 * The full suite (1000 cases per opcode, 81 MB) runs with `npm run spc700-tests`. The tests run a
 * subset kept in fixtures/singleStep.json, in the compact form below.
 */

/** A case as the suite's JSON files hold it. */
export interface SuiteCase {
  name: string;
  initial: CpuState & { ram: [number, number][] };
  final: CpuState & { ram: [number, number][] };
  /** [address, value, 'read' | 'write' | 'wait'], with null for an internal cycle's bus. */
  cycles: [number | null, number | null, string][];
}

/**
 * A case as the fixture stores it: name, registers before (pc, a, x, y, sp, psw), RAM before as
 * address/value pairs, registers after, RAM after, cycle count, and the writes as address/value
 * pairs in their order.
 */
export type CompactCase = [string, number[], number[], number[], number[], number, number[]];

const REGISTERS = ['pc', 'a', 'x', 'y', 'sp', 'psw'] as const;

const regs = (s: CpuState) => REGISTERS.map((r) => s[r]);
const state = (r: number[]): CpuState => ({ pc: r[0], a: r[1], x: r[2], y: r[3], sp: r[4], psw: r[5] });
const pairs = (flat: number[]) => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]] as [number, number]);

export function compactCase(c: SuiteCase): CompactCase {
  const writes = c.cycles.filter((x) => x[2] === 'write').flatMap((x) => [x[0]!, x[1]!]);
  return [c.name, regs(c.initial), c.initial.ram.flat(), regs(c.final), c.final.ram.flat(), c.cycles.length, writes];
}

const hex = (v: number) => '$' + v.toString(16).toUpperCase().padStart(2, '0');

/** Runs one case; returns what differed, or an empty list when it passes. */
export function runCase(c: CompactCase): string[] {
  const [, before, ramBefore, after, ramAfter, cycleCount, expectedWrites] = c;
  const ram = new Uint8Array(0x10000);
  for (const [address, value] of pairs(ramBefore)) ram[address] = value;
  const writes: number[] = [];
  const cpu = new Spc700({
    read: (address) => ram[address],
    write: (address, value) => {
      ram[address] = value;
      writes.push(address, value);
    },
  });
  cpu.state = state(before);
  const opcode = ram[cpu.pc];
  const cycles = cpu.step();

  const problems: string[] = [];
  const want = state(after);
  for (const r of REGISTERS) {
    if (cpu[r] !== want[r]) problems.push(`${r} is ${hex(cpu[r])}, expected ${hex(want[r])}`);
  }
  for (const [address, value] of pairs(ramAfter)) {
    if (ram[address] !== value) problems.push(`RAM ${hex(address)} is ${hex(ram[address])}, expected ${hex(value)}`);
  }
  if (writes.join() !== expectedWrites.join()) problems.push(`writes [${writes.join(', ')}], expected [${expectedWrites.join(', ')}]`);
  // SLEEP and STOP halt; the suite records a few idle cycles after them, which is not a count.
  const m = OPCODES[opcode].mnemonic;
  if (m !== 'SLEEP' && m !== 'STOP' && cycles !== cycleCount) problems.push(`took ${cycles} cycles, expected ${cycleCount}`);
  return problems;
}

/**
 * The fixture's cases for one opcode: up to `max` cases that differ in outcome (the flags that
 * changed, the cycle count, the number of writes), so flag results and both sides of a branch are
 * covered without keeping all 1000.
 */
export function selectCases(cases: SuiteCase[], max: number): CompactCase[] {
  const seen = new Set<string>();
  const out: CompactCase[] = [];
  for (const c of cases) {
    const key = `${c.initial.psw ^ c.final.psw}:${c.cycles.length}:${c.cycles.filter((x) => x[2] === 'write').length}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(compactCase(c));
    if (out.length === max) break;
  }
  return out;
}
