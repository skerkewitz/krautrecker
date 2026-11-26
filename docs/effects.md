# Effects

Effects are the tracker's way of changing a sound while it plays: slides, vibrato, cuts, tempo and
echo changes. This document covers how they are stored and resolved, and how the global ones interact
with the song's loop point.

## Effects are one byte, act on their line, and remember their last value

Every effect stores a type and one byte, as in classic trackers, so it fits in one cell and is typed as
a letter plus two hex digits. Each note column has two effect columns, so a slide and a volume fade can
share a line. The byte's meaning for each of the 21 effects is documented on `Effect` in
`src/model/types.ts`, and the tracker shows it while the cursor is on an effect field.

Effects act on the line they are written on. To keep a slide going, you write it again on the next
line with the value `00`, which repeats the last non-zero value of that effect in the same column (the
FastTracker 2 convention). This effect memory is resolved in one place, `FxMemory`, as a line's effects
are read, so every effect implementation sees the value that actually plays. It carries across lines
and scenes in song order. Vibrato and tremolo remember each nibble separately, so `V05` after `V23`
plays as `V25`. Two consequences follow from resolving memory at compile time: playing one scene on
its own starts with empty memory, and after the song loops back, memory continues from the song's end,
not from the loop point.

Effects fall into three groups. Note effects (slides, porta, vibrato, tremolo, volume and pan slides,
cut, retrigger, GAIN switch, noise) act on the note of their column. Track effects (`M` volume, `K`
volume slide, `X` pan) act on the whole track, and global effects (`F` tempo, main and echo volume,
echo feedback, echo freeze) act on the whole song. Track and global effects work on lines where no note
sounds, so they run through their own hooks in `TrackProcessor.tick` rather than through the per-note
effect code.

## Global effects and the song loop point

Tempo, main volume and echo settings can change during the song. Global effects are collected from all
tracks during stage 2 and resolved in a second pass in tick order, because a slide on one track must
continue from a value that another track set earlier, and stage 2 runs one track over the whole song
before the next. When two tracks set the same value on the same tick, the later track wins. The IR
keeps its tick grid; the sequencer changes its samples-per-tick at each tempo event.

`Project.loopOrderIndex` marks where the song continues after its last order entry, as almost every
SNES track plays an intro once. When playback starts mid-song or jumps back to the loop point, the
sequencer replays the last global event of each kind before that tick, so tempo, volumes and echo are
what the song has there. Replaying the events already in the IR keeps a single source for that state,
where per-line snapshots would duplicate it.

`W`, `E`, `H` and `Y` change the magnitude of the main and echo volume but keep each side's sign, so a
phase inversion set in the Hardware view survives a fade. Freezing the echo (`Z00`) stops writes to the
echo buffer, which then repeats what it holds.
