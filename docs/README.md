# Krautrecker documentation

[KICKOFF.md](KICKOFF.md) is the original product brief: what Krautrecker must do and what is out of
scope. The other documents describe how the prototype does it and why, one topic each. Every topic
document states the behaviour first and the reasons with it, so a rule and the decision behind it live
in one place.

Read [architecture.md](architecture.md) first. After that, read the document for the part you are
about to change:

| Document | What it answers |
| --- | --- |
| [architecture.md](architecture.md) | How data flows from the project to sound, and which document covers each step |
| [song-model.md](song-model.md) | Tracks, clips, scenes, the order list, linked clips, track mix and slot overrides, mute and solo, harmony |
| [file-format.md](file-format.md) | What the project file holds and leaves out; schema versions and migrations |
| [effects.md](effects.md) | Every effect and its byte; how effects are resolved; global effects and the loop point |
| [devices-and-samples.md](devices-and-samples.md) | Samples, devices, zones and modes; synth devices and their waveforms; PWM on two voices; BRR encoding and loop alignment |
| [compiler.md](compiler.md) | The three compiler stages, voice groups and allocation, PWM pairs, releases, noise, pitch modulation, volume and pan |
| [dsp.md](dsp.md) | What the S-DSP model covers and leaves out; why loudness belongs in main volume |
| [live-play.md](live-play.md) | How notes played live reuse the compiler's device rules |
| [views.md](views.md) | The scene grid, song view and tracker, the piano roll's place in the bottom panel, and the selection they share |
| [piano-roll.md](piano-roll.md) | What the piano roll does, and how it reads and writes tracker cells |
| [style-guide.md](style-guide.md) | The island layout, the named colours and the named UI components, and the rules for using them |
| [spc700-assembler.md](spc700-assembler.md) | The SPC700 assembler the driver is written for: why our own, the opcode table, the syntax, direct page or absolute |
| [spc700-emulator.md](spc700-emulator.md) | The SPC700 CPU core and the APU around it: the SingleStepTests suite, the memory map and timers, the boot ROM, the DSP registers in front of `SDsp` |
| [driver.md](driver.md) | The SPC700 sound driver: why it is our own, its two interfaces, the stream-or-sequencer measurement, the port interface, the song format and ARAM layout, how it is tested, the export zip |
| [checks-and-analysis.md](checks-and-analysis.md) | The compiler's musical and hardware checks; the analysis command |
| [roadmap.md](roadmap.md) | Known gaps in the prototype and the next steps |

The rules every change must keep are in [CLAUDE.md](../CLAUDE.md). A decision that goes beyond the
kickoff belongs in the topic document it affects; a new topic gets its own file and a line in this
table.
