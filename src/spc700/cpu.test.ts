import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assemble, toImage } from './assembler';
import { Flag, Spc700 } from './cpu';
import { OPCODES } from './opcodes';
import { runCase, type CompactCase } from './singleStep';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/singleStep.json', import.meta.url), 'utf8')) as Record<string, CompactCase[]>;

describe('the CPU against SingleStepTests', () => {
  it('has fixture cases for every opcode', () => {
    expect(Object.keys(fixture)).toHaveLength(256);
  });

  for (const op of OPCODES) {
    const key = op.opcode.toString(16).padStart(2, '0');
    it(`${key} ${op.mnemonic} ${op.operands.join(', ')}`, () => {
      for (const c of fixture[key]) expect(runCase(c), c[0]).toEqual([]);
    });
  }
});

/** Assembles a program, runs it on flat RAM until it halts, and returns the RAM and the CPU. */
function run(source: string, maxSteps = 10000) {
  const r = assemble(source);
  expect(r.errors).toEqual([]);
  const ram = toImage(r);
  const writes: [number, number][] = [];
  const cpu = new Spc700({
    read: (a) => ram[a],
    write: (a, v) => {
      ram[a] = v;
      writes.push([a, v]);
    },
  });
  cpu.pc = r.symbols.get('start')!;
  let cycles = 0;
  for (let i = 0; i < maxSteps && !cpu.halted; i++) cycles += cpu.step();
  expect(cpu.halted).toBe(true);
  return { ram, cpu, writes, cycles };
}

describe('programs from the assembler', () => {
  it('runs a loop, a subroutine and the stack', () => {
    const { ram, cpu } = run(`
        .org $0200
start:  MOV X, #$EF
        MOV SP, X
        MOV A, #0
        MOV Y, #10
@loop:  CALL add        ; A += Y
        DBNZ Y, @loop
        MOV $10, A      ; 10 + 9 + ... + 1
        STOP
add:    MOV $11, Y
        CLRC
        ADC A, $11
        RET
`);
    expect(ram[0x10]).toBe(55);
    expect(cpu.sp).toBe(0xef);
    expect(cpu.psw & Flag.Z).toBe(0);
  });

  it('writes the DSP registers through $F2 and $F3 in program order', () => {
    // On the APU, $F2 selects a DSP register and $F3 writes it; on flat RAM the writes show the order.
    const { writes } = run(`
        .org $0200
start:  MOV $F2, #$6C   ; FLG
        MOV $F3, #$20
        MOV $F2, #$4C   ; KON
        MOV $F3, #$01
        STOP
`);
    expect(writes).toEqual([
      [0xf2, 0x6c],
      [0xf3, 0x20],
      [0xf2, 0x4c],
      [0xf3, 0x01],
    ]);
  });

  it('counts cycles as the table gives them, with 2 more for each taken branch', () => {
    // MOV Y,#3 (2), then DBNZ Y three times: taken twice (6 each), not taken once (4), STOP (3).
    const { cycles } = run('.org $0200\nstart: MOV Y, #3\n@l: DBNZ Y, @l\nSTOP');
    expect(cycles).toBe(2 + 6 + 6 + 4 + 3);
  });
});
