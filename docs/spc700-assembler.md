# The SPC700 assembler

The sound driver ([driver.md](driver.md)) is SPC700 code, so Krautrecker needs an assembler. It has
its own, in [src/spc700/](../src/spc700/), written in TypeScript like the rest of the project. That
keeps the toolchain at Node, lets the tests assemble the driver on every run, and lets the browser
build a `.spc` file without a native tool. An existing assembler would have meant a second toolchain
for every contributor and for CI. WLA-DX, asar and bass all have SPC700 targets, but none runs in a
browser.

The assembler is pure and deterministic like the compiler: the same source always gives the same
bytes, which the driver release and the deterministic export zip rely on.

## One opcode table serves the assembler, the disassembler and the emulator

[opcodes.ts](../src/spc700/opcodes.ts) holds all 256 opcodes as a matrix in Sony's operand syntax,
and every encoding question is answered from it: which forms an instruction has, how many bytes
each takes, and the order its operand bytes are stored in. The disassembler reads the same table,
and the SPC700 emulator will too, so the three cannot disagree about an encoding.

The table was checked entry by entry against two references, the
[SNESdev wiki](https://snes.nesdev.org/wiki/SPC-700_instruction_set) and the
[Super Famicom wiki](https://wiki.superfamicom.org/spc700-reference), which agree with it on all 256
mnemonics, operand forms and sizes. The references left two encoding details thin: the source-first
byte order of the memory-to-memory forms, and that a branch offset counts from the next instruction.
The emulator settles both, because it decodes with this table and passes the SingleStepTests suite
on every opcode ([spc700-emulator.md](spc700-emulator.md)). The suite also confirms every cycle
count in the table.

## The syntax follows Sony's documentation

A line holds an optional label, then an instruction, a directive or a constant, then an optional
comment after `;`. Instructions and registers are case-insensitive; symbols are case-sensitive.

```
DSPADDR = $F2               ; a constant
DSPDATA = $F3

        .org $0200
start:  MOV A, #$6C         ; FLG
        MOV DSPADDR, A      ; direct page: $F2 < $100
        MOV A, #$20
        MOV DSPDATA, A
@wait:  BBC $F4.0, @wait    ; local label, bit 0 of port 0
        CALL play
        BRA start

play:   RET
```

The operand forms are the ones in the table:

| Form | Example | Meaning |
| --- | --- | --- |
| `#imm` | `MOV A, #$12` | an 8-bit value |
| `dp`, `dp+X`, `dp+Y` | `MOV A, $12+X` | a direct-page address, below $100 |
| `abs`, `abs+X`, `abs+Y` | `MOV A, !$0012+Y` | a 16-bit address; `!` forces it where a dp form exists |
| `(X)`, `(Y)`, `(X)+` | `MOV (X)+, A` | the byte X or Y points to; `+` increments X afterwards |
| `[dp+X]`, `[dp]+Y`, `[abs+X]` | `MOV A, [$12]+Y` | the indirect modes |
| `dp.bit` | `SET1 $12.3` | a bit of a direct-page byte |
| `mem.bit`, `/mem.bit` | `AND1 C, /$0123.7` | a bit below $2000 for the carry operations; `/` inverts it |
| branch target | `BNE @loop` | a label within -128 to 127 bytes of the next instruction |

Labels end with `:`. A label starting with `@` is local: it belongs to the last global label before
it, so every routine can have its own `@loop`. The symbol table lists it as `routine@loop`. A
constant is `name = expression`. The register names A, X, Y, YA, SP, PSW and C cannot be symbols,
because `MOV A, a` would be ambiguous.

Expressions use decimal, `$1F` or `0x1F` hex and `%1010` binary numbers, the operators `+ - * / %`,
`<< >>`, `& ^ |` and unary `- ~`, and parentheses. Unary `<` and `>` take the low and high byte, as
in `MOV A, #<table`.

The directives are `.org address`, which starts a block at that address; `.byte` (or `.db`) and
`.word` (or `.dw`) with a list of values; and `.fill count, value`. Code before the first `.org` and
blocks that overlap are errors.

## A forward reference takes the absolute form, so two passes are enough

Many instructions exist in a short direct-page form and a long absolute form, and the assembler picks
one by the address. It has to know every instruction's size to give the labels their addresses, so it
decides in the first pass, before all labels are known. A known address below $100 takes the direct
page, a `!` forces the absolute form, and an address not yet known takes the absolute form where
there is one. A form that only exists for the direct page, such as `MOV dp, #imm`, keeps it, and the
second pass reports an error if the address turns out to be $100 or more.

This rule never changes a size between passes, so two passes always settle, and the result does not
depend on how often the assembler iterates. The cost is that a variable used before its definition
gets the long form. Defining the direct-page variables at the top of a file, as driver code does
anyway, avoids that.

Every error names its line and stops the output: an assembly with errors has no segments. The
messages say what fits instead, for example the forms an instruction takes when none matches the
operands.

## The disassembler writes what the assembler reads

[disassembler.ts](../src/spc700/disassembler.ts) turns machine code back into text, writing absolute
operands with `!` and branch targets as addresses, so its output assembles to the same bytes. A test
does exactly that for all 256 opcodes. That round trip checks the parser and the encoder against the
table; the table itself is checked against the references above.
