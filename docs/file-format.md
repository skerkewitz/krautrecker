# The project file

A project is saved as one JSON file. This document describes what the file holds, what it leaves out on
purpose, and how files from older versions are brought up to date.

## The file is the project, and nothing derived from it

The file is the `Project` object from `src/model/types.ts`, serialized as it is (`src/io/projectFile.ts`).
It holds the song (tracks, clips, scenes, the order list and the loop point), the devices, the hardware
settings, the timing, the seed for every random behaviour, and the samples with their original audio:
mono 16-bit PCM, base64 encoded, with its sample rate. A saved file is therefore complete on its own,
and ☰ → Save downloads it as `<title>.krautrecker.json`.

A synth waveform is the exception among the samples: it holds its oscillator settings and root note
instead of audio (see [devices-and-samples.md](devices-and-samples.md)), so its `pcm` is empty.

The file never holds BRR data, the IR or anything else the app can compute. Those are rebuilt from the file on
every change, so they can never disagree with it, and an improvement to the BRR encoder or the compiler
reaches old songs without converting them. This is the first rule in [CLAUDE.md](../CLAUDE.md).

The browser keeps an autosave in IndexedDB (`src/io/autosave.ts`): one record holding the same JSON
string, written one second after the last change and read when the app starts; without an autosave
the app opens the demo song. Loading the autosave goes through
the same migration as opening a file.

## Every file carries its schema version, and old versions migrate one step at a time

`schemaVersion` says which version of the model wrote the file; the current one is `SCHEMA_VERSION` in
`src/model/defaults.ts`. Loading a file runs one migration per version until it reaches the current one,
then `normalize` fills optional fields with their defaults and checks that the required lists exist. A
file from a newer version is refused with a message instead of being read wrongly.

| Step | What changes |
| --- | --- |
| 1 → 2 | A cell's single effect becomes a list of effect columns, and the one main volume becomes a left and a right value. |
| 2 → 3 | Key, chord markers and comments are added; old files get none. |
| 3 → 4 | Patterns become scenes, their tracks become song tracks and clips. See below. |
| 4 → 5 | Samples may be synth waveforms. Old samples are recorded audio and stay as they are; the step exists so that an older build refuses a file whose synths it would play as silence. |
| 5 → 6 | Tracks get mute and solo, both switched off. |
| 6 → 7 | Devices may play PWM on two voices, and synth waveforms may be PWM saws. Old devices get PWM switched off; the step exists so that an older build refuses a file whose PWM leads it would play as plain saws. |
| 7 → 8 | The arp's `random` direction is removed; a device that used it plays `up`, the default. This is the one step that changes how an old file sounds. |
| 8 → 9 | `hardware.driverReserve`, which stood in for the driver's size, is removed; `hardware.effectsReserve`, the ARAM a game keeps for its sound effects, starts at 0. |

New fields with a neutral value, such as a device's surround or tremolo, need no step of their own:
`normalize` adds them with values that leave the sound unchanged.

## Version 4 turns patterns into scenes without changing the sound

The 3 → 4 step (`patternsToScenes` in `src/model/schema.ts`) converts the tracker song described in the
kickoff into tracks, clips and scenes (see [song-model.md](song-model.md)):

- Every pattern becomes a scene with the same ID, so the order list and the loop point stay valid.
- Each track position becomes a song track (`trk_1`, `trk_2`, …) playing the device that position
  plays first. A position that plays a different device in some pattern gets one more track per
  device, added at the end.
- Each non-empty pattern track becomes a clip of its own (`clp_<pattern>_<n>`). Nothing is linked, so
  editing behaves exactly as before; linking clips is the composer's decision.
- A track's volume and pan become the most common values of its pattern headers. A pattern whose
  header differs keeps its values as slot overrides, and a pattern's transpose becomes the slot's.
- Comments that pointed at a track position now point at the song track.

`src/io/io.test.ts` saves the demo song in the version 3 format, loads it again and requires the same
IR. Two rare cases sound different afterwards: a pattern with fewer tracks, or with no device on a
track, used to cut notes still ringing on that track from the pattern before, and now they ring on.

## A change to the model needs a migration

Changing the shape of the saved data means bumping `SCHEMA_VERSION` and adding a step to `MIGRATIONS`,
so that every file saved so far keeps loading. A migration has to keep the sound unchanged; where that
is impossible, its comment names the cases that differ, and a test pushes a real song through it.
