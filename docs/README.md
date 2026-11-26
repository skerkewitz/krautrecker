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
| [song-model.md](song-model.md) | Tracks, clips, scenes, the order list, linked clips, track mix and slot overrides, harmony |
| [effects.md](effects.md) | How effects are stored and resolved; global effects and the loop point |
| [devices-and-samples.md](devices-and-samples.md) | BRR encoding and loop alignment |
| [compiler.md](compiler.md) | The three compiler stages, voice groups and allocation, releases, noise, pitch modulation, volume and pan |
| [dsp.md](dsp.md) | What the S-DSP model covers and leaves out; why loudness belongs in main volume |
| [live-play.md](live-play.md) | How notes played live reuse the compiler's device rules |
| [views.md](views.md) | The four editor views and the selection they share |
| [piano-roll.md](piano-roll.md) | How the piano roll reads and writes tracker cells |
| [checks-and-analysis.md](checks-and-analysis.md) | The compiler's musical and hardware checks; the analysis command |
| [roadmap.md](roadmap.md) | Known gaps in the prototype |

The rules every change must keep are in [CLAUDE.md](../CLAUDE.md). A decision that goes beyond the
kickoff belongs in the topic document it affects.
