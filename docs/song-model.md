# The song model

This document describes how a song is put together: tracks, clips, scenes and the order list, how a
scene sets each track's mix, mute and solo, and the harmony layer that sits on top without changing the
sound. The
types live in `src/model/types.ts`, the lookups in `src/model/song.ts`.

## A song is tracks, clips and scenes

The kickoff describes a tracker song: patterns that hold every track at once, played in the order list.
Version 4 of the project file splits that up the way NI Maschine does, because a pattern welds all
tracks together: a drum groove that runs through the whole song had to be copied into every pattern,
and any change to it copied again. The song now has four parts:

| Part | What it is |
| --- | --- |
| `Track` | A song track: one device for the whole song, with its volume and pan. |
| `Clip` | One track's music: tracker cells with their own length and note columns. |
| `Scene` | One slot per track that plays something: a clip, and optional volume, pan and transpose for this scene. Key, chord markers and comments belong to the scene too. |
| `order` | Scene IDs in play order, with the loop point, exactly as before. |

A clip shorter than its scene loops, and a longer one is cut, so a one-bar drum clip fills a four-bar
scene by itself. A clip can sit in several scenes; it is then *linked*, and an edit reaches every scene
that plays it. Linking is the default because it is what saves the copying, and it matches how SNES
drivers store songs: Nintendo's driver points each channel of a block at a sequence, and the same
sequence can be pointed at again. A scene that needs a variation gets its own copy ("make unique"), and
a transposed or quieter repeat needs no copy at all, because the slot holds those values.

Slot values replace the track's own for that scene only, and the editor stores a value only where it
differs. We chose song-level tracks with slot overrides over a full mix header per slot, because the
same clip at the same level is the common case and a mixer per track is what the composer expects.

The compiler sees none of this structure. For each scene in the order list it builds one `SceneTrack`
per song track (device, the mix the scene starts with, the clip) and tiles the clip's cells over the
scene's lines; from there stages 2 and 3 run as they always did (see [compiler.md](compiler.md)). The
track index is the position in `project.tracks`, so per-track state such as the arpeggiator's seed
stays put.

Old files migrate without changing a sound: every pattern becomes a scene with the same ID, every
non-empty pattern track its own clip (nothing is linked behind the composer's back), the most common
header becomes the track's mix, and differing headers become slot overrides. The test in
`src/io/io.test.ts` pushes the demo song through the old format and back and requires identical IR.
Two rare cases differ: a pattern with fewer tracks, or with no device on a track, used to cut the notes
still ringing on that track from the pattern before; now they ring on.

## Track mix: every scene starts from its own values

Each scene starts a track at the track's volume and pan, or at the values its slot overrides them with,
and at the slot's transpose; the tracker's track header shows these starting values and highlights the
overridden ones. `M`, `K` and `X` change the track's current volume and pan, and that change lasts until
the next scene starts, where the values return to that scene's own. We chose the reset so that a scene
sounds the same wherever it sits in the order list and when it is played on its own, and so that the
header shows what the track really starts with. The cost is that a fade across two scenes needs the
second scene's slot volume, or an `M` on its first line.

Transpose shifts notes before zone selection, so on a drum track it changes which drum plays. A
device's fine tune adds cents to every note's pitch.

## Mute and solo belong to the track and silence it in the player

Mute and solo are switches on the song track (`Track.mute`, `Track.solo`), not on a scene's slot, so
a track soloed while you work on one scene is still soloed when you play the song. They are saved with
the project, as in Maschine, so a song reopens the way you left it. A track is silent when it is muted,
or when any track is soloed and it is not. Solos add up, so several tracks can be soloed together;
mute wins over solo, so a track that is both stays silent.

The compiler ignores both switches. Mute and solo are a way of listening, not part of the music, so
the IR, the IR view and the analysis command always cover the whole song. The player applies them
instead: the sequencer writes volume 0 for the notes of silent tracks (`Sequencer.setSilent`), the same
way the analysis renders stems. Their notes still take their voices, because removing them would hand
those voices to other tracks and change what the audible tracks play; a muted modulator also keeps
modulating, since pitch modulation reads a voice's output before its volume. A change takes effect at
once, also on notes that are already sounding, and unmuting restores the volume those notes have in
the IR. Notes played live on the keyboard or by MIDI are not muted, so a muted track's device can still
be auditioned.

## Harmony is stated, not inferred

A song can declare its key, a scene can declare a different key (a modulation), and chord markers
name the chord at a line until the next marker, also across scene boundaries in song order. None of
this changes the sound. It records what the composer intends, so the editor can show a note's scale
degree and its relation to the chord, and the musical checks can compare the notes with that intent.
We chose stated harmony over chord detection because detection guesses, and a check built on a guess
produces hints nobody trusts. Line comments sit in the same layer: notes for the composer or feedback
anchored to a cell, never part of the compiled song.
