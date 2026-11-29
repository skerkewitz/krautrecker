# The SPC700 emulator

Krautrecker needs to run its sound driver without a SNES, so that a test can check, on every change,
that the driver plays a song as the S-DSP model does ([driver.md](driver.md)). That needs the SNES's
audio unit (APU) in TypeScript: the SPC700 sound CPU in [src/spc700/cpu.ts](../src/spc700/cpu.ts), and
around it, in [src/spc700/apu.ts](../src/spc700/apu.ts), the 64 KB of ARAM, the I/O registers at
$F0-$FF, the timers, the ports to the main CPU, the boot ROM and the S-DSP.

The APU runs the driver in tests and tools. It does not play songs in the app: there the song plays
from the IR through `Sequencer` and `SDsp`, as rule 3 in [CLAUDE.md](../CLAUDE.md) requires, and the
driver test checks that the two agree.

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

## The APU runs the CPU, the timers and the DSP from one clock

`Apu` counts CPU cycles from reset. The SPC700 runs at 1.024 MHz, so a DSP sample at 32 kHz is 32
cycles, a step of timers 0 and 1 (8 kHz) is 128 cycles and a step of timer 2 (64 kHz) is 16. `render`
runs the CPU up to the end of each sample and then renders that sample, so a register write lands on
the sample whose cycles it falls in. Timers step between instructions, never inside one, which moves
a timer event by at most the length of one instruction. 10 seconds of audio take about 0.25 s to
render, so the driver test can run every demo song.

The memory map follows the hardware:

- **The I/O registers** at $F0-$FF are CONTROL ($F1), the DSP address and data ($F2, $F3), the four
  ports ($F4-$F7), the timer targets ($FA-$FC) and the 4-bit timer counters ($FD-$FF), which reading
  clears. A write to any of them also reaches the RAM underneath, as on the SNES; a read returns the
  I/O, and the write-only registers read as zero. TEST ($F0) is stored and otherwise ignored.
- **CONTROL** switches the timers (switching one on restarts it from zero), clears the input ports in
  pairs, and maps the boot ROM. It starts at $B0, as at power-on.
- **The ports** are two latches each way. `writePort` and `readPort` are the main CPU's side, so a test
  can play the 65816 (the SNES's main CPU) against a driver.
- **The boot ROM** reads at $FFC0-$FFFF while CONTROL bit 7 is set; writes there always go to the RAM.

## The boot ROM is assembled from source

The boot ROM (IPL) is 64 bytes of SPC700 code in every SNES. After reset it clears the direct page,
signals ready on ports 0 and 1, and takes blocks of bytes from the main CPU one handshake per byte,
then jumps to an address it is given. [src/spc700/ipl.ts](../src/spc700/ipl.ts) holds it as source for
Krautrecker's assembler, and the test checks that it assembles to the 64 bytes the hardware has. The
same file has the main CPU's side of the protocol, `iplUpload`, which a test uses to load a program the
way a game does, and which a test of the driver's own faster loader will start from.

## The DSP registers turn writes into calls on the S-DSP model

`SDsp` takes calls such as `keyOn(voice, params)`, because the sequencer plays IR events. The SPC700
writes registers instead, so [src/dsp/registers.ts](../src/dsp/registers.ts) sits between the two: it
stores the 128 registers and passes each write on as the call it stands for. A KON write reads the
voice's registers at that moment and finds the sample through the directory in ARAM, as the chip does,
so a driver that sets up a voice wrongly sounds wrong here too. The test plays the same note through
the registers and through `SDsp` directly and requires identical output.

The model keeps three simplifications:

- **The echo buffer is the model's own.** ESA is stored, but the echo unit writes nothing to ARAM, so a
  driver whose echo buffer overlaps its code or samples does not break here as it would on the SNES.
- **ENDX stays zero**, because `SDsp` does not report the end of a sample.
- **A directory entry's loop address must be a whole number of BRR blocks from its start**, because
  `SDsp` plays samples in blocks. Krautrecker's export lays samples out so, including the second
  directory entry of a PWM pair; another loop address is replaced by the start.

KOF is modelled as the level it is: a voice keyed on while its KOF bit is set is released at once. FLG
starts at $E0 as at power-on, with the chip in soft reset, muted and with echo writes off, so a driver
that forgets to clear it stays silent, as it would on the SNES. `SDsp` has a mute flag for that.
