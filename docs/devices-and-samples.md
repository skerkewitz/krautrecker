# Devices and samples

A sample is raw audio and the only thing that costs ARAM; a device is the instrument that plays
samples through its zones. This document describes both, and how a sample becomes BRR data the hardware
can play. The fields are defined on `Sample`, `Device` and `Zone` in `src/model/types.ts`.

## A sample keeps its original audio and is encoded on load

A sample stores its original audio (mono, 16-bit, at its own sample rate) and the settings that decide
how it is built: the `targetRate` it is resampled to before BRR encoding, the `rootNote` it sounds at
when played at its own rate, a `fineTune` in cents, and an optional loop. The loop always ends at the
end of the sample, as on the hardware, so only its start is stored.

A lower target rate saves ARAM but sounds darker, because the BRR data then holds fewer samples per
second. Keeping the original audio means the composer can change that trade-off at any time without
losing quality; the BRR data is rebuilt each time (see [file-format.md](file-format.md)).

## A device is a sampler that maps notes to zones

A track plays exactly one device. The device decides which sample a note plays, how many voices it may
use and how its notes behave over time.

A **zone** maps a key range to a sample, with its own volume, pan, optional envelope and optional root
note. A note plays the first zone whose range contains it. When no range does, the compiler uses the
zone with the nearest root note and warns (`noZone`), because a note at the wrong timbre is easier to
spot and fix than a missing one. A drum zone can play at a `fixedPitch` whatever the key, belong to a
`chokeGroup`, and a zone with `noise` plays the chip's noise generator instead of its sample.

The **mode** decides how notes share voices:

| Mode | Behaviour |
| --- | --- |
| `mono` | one voice; each new note keys on again |
| `legato` | one voice; an overlapping note changes the pitch without a new key-on, with an optional portamento time |
| `poly` | up to `maxVoices` voices, so a chord costs one voice per note |
| `arp` | the held notes are played one after another on one voice, at `rate` ticks per step, over 1–4 octaves, in the order `up`, `down`, `upDown`, `asPlayed` or `random` (seeded from the project) |
| `drum` | each key plays its zone; hits ring out, and a hit cuts the running hit of its choke group |

How these rules become voice assignments is in [compiler.md](compiler.md).

The device's other settings shape the sound of every note:

- **Envelope.** The hardware ADSR values, in the register ranges the S-DSP takes, so no conversion
  can drift from what the chip does. An advanced setting replaces ADSR by a raw GAIN byte.
- **Release.** `hardware` is the chip's own 8 ms key-off. `exp` and `linear` switch the voice to a
  GAIN decrease at note-off, which gives pads and strings a long tail.
- **Vibrato and tremolo.** Depth, period in ticks and a delay after note-on; vibrato also fades in.
- **Volume, pan, fine tune.** Multiplied into, added to, or added in cents to every note.
- **Priority** (0–255). A device's notes are stolen last, and never by a device of lower priority.
- **Echo, surround and pitch modulation.** Echo routes the voices to the echo unit; surround inverts
  the right channel; pitch modulation lets the voice below modulate this one.
  [compiler.md](compiler.md) explains the last two.

## BRR encoding chooses filters against the real decoder

The decoder in `src/brr/brr.ts` follows the S-DSP's integer arithmetic exactly, including the
16-bit wrap-around after doubling and the invalid shifts 13–15. The encoder tries every filter and
shift for each block and picks the nibble for each sample by running that same decoder, so it optimises
for what the hardware will actually output, including the drift of the prediction filters.

The first block and the loop-start block always use filter 0. Their prediction history differs
between the first pass and later loop passes, and filter 0 is the only one that ignores it.

## Loops are aligned by resampling, and the pitch is compensated

The hardware can only loop to the start of a 9-byte block, and the loop always ends at the end of the
sample, so both the loop start and the loop length must be multiples of 16 samples. The sample build
handles the length by resampling the whole sample by a tiny factor until the loop is a multiple of 16
long, and the start by padding silence in front. Resampling avoids the click that cutting or stretching
only the loop would cause.

The resampling changes the sample's real playback rate, so `BuiltSample.effectiveRate` carries the
exact rate and the compiler uses it in the pitch calculation. The note plays in tune, and the sample
panel and diagnostics report what was changed.
