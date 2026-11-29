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
keeps its tick grid; the sequencer changes its samples-per-tick at each tempo event. Every tempo is
rounded to a whole number of the sound driver's 125 µs timer steps per tick, so the S-DSP model plays
at the speed the SNES will ([driver.md](driver.md)).

`Project.loopOrderIndex` marks where the song continues after its last order entry, as almost every
SNES track plays an intro once. When playback starts mid-song or jumps back to the loop point, the
sequencer replays the last global event of each kind before that tick, so tempo, volumes and echo are
what the song has there. Replaying the events already in the IR keeps a single source for that state,
where per-line snapshots would duplicate it. At the loop it first cuts the song's voices with GAIN
direct 0, as the sound driver does, and leaves the voices kept for sound effects alone, because on
the SNES a game's effect may be playing on them ([driver.md](driver.md)).

`W`, `E`, `H` and `Y` change the magnitude of the main and echo volume but keep each side's sign, so a
phase inversion set in the Hardware view survives a fade. Freezing the echo (`Z00`) stops writes to the
echo buffer, which then repeats what it holds.

## Every effect and what its byte means

The byte is written as two hex digits. Where the table speaks of *x* and *y*, it means the high and the
low digit: `A40` slides the volume up by 4 per tick, `A04` down by 4. "Memory" marks the effects for
which `00` repeats the last non-zero value in the same column.

| Letter | Effect | Group | Value | Memory |
| --- | --- | --- | --- | --- |
| `U` | slide up | note | value / 16 semitones per line | yes |
| `D` | slide down | note | value / 16 semitones per line | yes |
| `P` | portamento | note | glide to the cell's note at value / 16 semitones per line, without a new key-on | yes |
| `V` | vibrato | note | x = depth in quarter semitones, y = period in units of 2 ticks | per digit |
| `T` | tremolo | note | x = depth in steps of 8 volume units, y = period in units of 2 ticks | per digit |
| `A` | volume slide | note | x = up per tick, y = down per tick | yes |
| `L` | pan slide | note | x = right per tick, y = left per tick | yes |
| `C` | cut | note | release the note after value ticks | no |
| `R` | retrigger | note | key the note on again every value ticks | yes |
| `G` | GAIN | note | switch the sounding note to this raw GAIN byte; the next note uses the device envelope again | no |
| `N` | noise | note | `00`–`1F` switch the note to noise at that noise clock, `20`–`FF` switch noise off | no |
| `M` | track volume | track | set the track volume, `00`–`7F` | no |
| `K` | track volume slide | track | x = up per tick, y = down per tick | yes |
| `X` | track pan | track | set the track pan, `00`–`7F`, `40` is centre | no |
| `F` | tempo | global | set the tempo in BPM, `20`–`FF` (32–255) | no |
| `W` | main volume | global | set main volume on both sides, `00`–`7F` | no |
| `H` | main volume slide | global | x = up per tick, y = down per tick | yes |
| `E` | echo volume | global | set the echo return volume on both sides, `00`–`7F` | no |
| `Y` | echo volume slide | global | x = up per tick, y = down per tick | yes |
| `B` | echo feedback | global | set the echo feedback, read as signed (`80`–`FF` = −128 to −1) | no |
| `Z` | echo write | global | `00` freezes the echo buffer, any other value enables writes again | no |

Track effects last until the next scene starts, which resets the track to that scene's mix (see
[song-model.md](song-model.md)). Global effects last until another effect changes the same value. The
same meanings appear in the doc comment on `Effect` in `src/model/types.ts` and in the tracker's effect
help (`src/ui/fxHelp.ts`), so a change to an effect updates all three.
