# The SPC700 emulator

Krautrecker needs to run its sound driver without a SNES, so that a test can check, on every change,
that the driver plays a song as the S-DSP model does ([driver.md](driver.md)). That needs an SPC700,
the SNES's sound CPU, in TypeScript. This document covers the CPU core in
[src/spc700/cpu.ts](../src/spc700/cpu.ts). The rest of the APU it will run in (the I/O registers at
$F0-$FF, the timers, the ports to the main CPU, the boot ROM and the bridge to `SDsp`) comes next.

## The CPU runs one instruction at a time on a bus

`Spc700.step()` runs one instruction and returns its cycle count; `halted` turns true after SLEEP or
STOP. Memory is a `Bus` with a `read` and a `write`, so the same core runs on flat RAM in the tests and
on the APU's memory map later. The core decodes operands from the opcode table the assembler encodes
with ([spc700-assembler.md](spc700-assembler.md)), so every addressing mode exists once, and the
cycle counts sit in the same table: 2 more for a branch that is taken.

The core works at instruction level, not cycle by cycle. It makes every read and write an instruction
makes on purpose, in the hardware's order, which is what the driver test needs: the DSP writes a
driver makes have to come out in the order and on the tick the hardware makes them. What it leaves
out are the dummy reads some instructions make in between, such as the read of the destination
before `MOV dp, A` writes it. On the SPC700 a read changes something only at the timer counters
$FD-$FF, which reset when read, and no instruction a driver uses touches them by accident. A
cycle-by-cycle core would cost far more code for that one case.

## It passes the SingleStepTests suite in full

The [SingleStepTests SPC700 suite](https://github.com/SingleStepTests/spc700) (MIT licence) gives,
for each of the 256 opcodes, 1000 random cases: registers and RAM before one instruction, the state
after it, and every bus cycle. A case passes here when the registers, the RAM, the writes in their
order and the cycle count all agree. The core passes all 256,000 cases.

Two parts of the suite need a remark. Its cases run on flat RAM, with no I/O registers, so they check
the CPU and nothing of the APU around it. And it records SLEEP and STOP as an instruction followed by
idle cycles; the CPU halts there for good, so the harness checks their state and leaves out the
cycle count.

The full suite is 81 MB, so it stays out of the repository. `npm run spc700-tests -- <dir>
--download` fetches it into a directory of your choice and runs it; run it after any change to
`cpu.ts` or the opcode table. The unit tests run a subset in
[src/spc700/fixtures/singleStep.json](../src/spc700/fixtures/singleStep.json) (134 KB): for every
opcode, up to 8 cases that differ in outcome (the flags that changed, the cycle count, the number of
writes), so each flag result and both sides of each branch are covered. `--fixture` regenerates it.
The suite's licence travels with the subset in `fixtures/SINGLESTEP-LICENSE`.

The harness was checked by breaking the core on purpose: a wrong half-carry fails 28 opcodes on their
flags, and swapping the two writes of INCW fails INCW and DECW on their write order.

## A few instructions follow the hardware, not the manual

Most instructions do what Sony's manual says. These four follow the hardware, as the suite records it:

- **ADDW and SUBW** add the two bytes one after the other with the carry between them, so H and V come
  from the high byte, and only Z looks at the whole word.
- **DIV** gives a 9-bit quotient; when the quotient does not fit, the result follows the hardware's
  own algorithm, as bsnes documents it, rather than a plain division.
- **MUL** sets N and Z from the high byte (Y) only.
- **CLRV** clears H as well as V.
