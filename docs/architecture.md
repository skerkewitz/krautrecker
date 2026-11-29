# Architecture

[KICKOFF.md](KICKOFF.md) says what Krautrecker must do; this document and the others in `docs/` explain
how the Milestone 1 prototype does it. Start here: the one-way data flow below is the frame every other
document fills in.

## Data flows one way, from project to sound

Everything starts from the `Project` in `src/model/types.ts`, the only thing that is ever saved. Two
pure functions derive what the hardware needs from it. `buildSample` turns each sample into BRR data,
and `compileSong` turns the whole song into the IR: eight voice lanes of tick-stamped events plus a
global lane, with diagnostics and the song's ARAM use. The UI sends the BRR bank and the IR to an
AudioWorklet, where `Sequencer` fires each tick's events into `SDsp`, the S-DSP model.

Because nothing flows back, the editor can recompile on every keystroke and the player never needs to
know what a device or a clip is. It only knows key-on, key-off, pitch, volume and envelope, which is
also all a real sound driver will receive in Milestone 2.

## Where each step is documented

| Step | Code | Document |
| --- | --- | --- |
| The song the composer writes | `src/model/` | [song-model.md](song-model.md), [effects.md](effects.md) |
| Saving and loading | `src/io/`, `src/model/schema.ts` | [file-format.md](file-format.md) |
| Samples and instruments | `src/model/`, `src/brr/` | [devices-and-samples.md](devices-and-samples.md) |
| Project to IR | `src/compiler/` | [compiler.md](compiler.md) |
| IR to sound | `src/dsp/` | [dsp.md](dsp.md) |
| Notes played live | `src/dsp/live.ts` | [live-play.md](live-play.md) |
| The editor | `src/ui/` | [views.md](views.md), [piano-roll.md](piano-roll.md) |
| Checks and measurements | `src/compiler/checks.ts`, `src/analysis/` | [checks-and-analysis.md](checks-and-analysis.md) |
| IR to the SNES sound driver | `src/driver/` | [driver.md](driver.md) |
| The export for a game | `src/export/` | [driver.md](driver.md) |
| The SPC700 toolchain and emulator | `src/spc700/` | [spc700-assembler.md](spc700-assembler.md), [spc700-emulator.md](spc700-emulator.md) |
