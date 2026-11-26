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

## A synth is a sampler that plays generated waveforms

The S-DSP has no oscillator and no filter; it only plays samples. SNES music gets synth sounds the
same way Krautrecker does: a tiny looped waveform, a few dozen bytes of BRR, pitched by the pitch
register. A synth device is therefore an ordinary device whose zones play *synth waveforms*: samples
whose sound is rendered from oscillator settings (`Sample.synth`, rendered by `src/brr/synth.ts`)
instead of recorded audio. The compiler, live play and the ARAM estimate see an ordinary looped
sample, so none of them needed a special case.

The project stores the oscillator settings and the root note, never the rendered audio. The sample
build renders the loop and encodes it on every change, like any other BRR data, so a synth can be
reopened and changed at any time and the file stays small. "New synth" in the Devices view creates a
poly device from a preset (sine, triangle, saw, square, pulse, saw with a sub-octave, detuned saws),
and the device panel's oscillator section edits all of its waveforms at once.

| Setting | What it does |
| --- | --- |
| Wave | Sine, triangle, saw, square or pulse |
| Width | Pulse width, 1–50 %; 50 % is a square |
| Brightness | A fixed low-pass on the harmonics, relative to the fundamental, so the timbre is the same on every key |
| Osc 2 | A second oscillator mixed in: its own wave and width, −1 to +2 octaves, a level, and a detune of up to 50 cents |

Everything here is fixed for the whole note, because a sample cannot change while it plays. Filter
sweeps, real pulse-width modulation and resonance are therefore impossible on the chip, and the panel
does not offer them. What changes over a note comes from the device: envelope, release, vibrato,
tremolo, portamento, the arpeggiator and pitch modulation.

### One waveform per octave keeps every note clean

One waveform cannot cover the keyboard, for two hardware reasons. The pitch register reaches only about
two octaves above a sample's root, and a waveform full of harmonics aliases when it is pitched up: a
harmonic that passes the 16 kHz Nyquist frequency folds back as an off-pitch tone. A synth device
therefore has seven waveforms, rooted at C1 to C7, each in a zone of one octave (the lowest zone reaches
down to the bottom of the keyboard, the highest up to the top). Each waveform keeps only the harmonics
that stay below 15 kHz up to an octave above its root. A bass waveform is long and bright, a treble one
short with few harmonics, which is also how a real string or pipe behaves. The aliasing check confirms
the result like for any other sample.

The loop must be a multiple of 16 samples, while a cycle at a given pitch rarely is. So the renderer
picks the loop length first, as close to 32 kHz as a whole number of blocks allows, and plays the loop
at the rate that makes it sound at the root note. That rate goes into the pitch calculation exactly as
the rate of a resampled recorded loop does, so every note plays in tune. A plain wave costs between 9 bytes (C7) and about 550 bytes (C1) per octave; a whole saw synth takes
about 1 KB.

### Detune costs ARAM, because the beat has to fit into the loop

Two oscillators a few cents apart beat against each other, and the loop can only repeat once the beat
has come round. So a detuned waveform holds many cycles: at 15 cents, 115 cycles of the first
oscillator against 116 of the second. The renderer caps the loop at 8192 samples (4.6 KB of BRR) and
plays it slower if it has to, down to 4 kHz, which darkens the low octaves. Where even that is not
enough, it detunes more than asked rather than less; the device panel shows the detune as rendered.
Seven detuned octaves take about 25 KB, which is a large part of the 64 KB ARAM; the ARAM meter shows
it, and deleting the zones a part does not use frees their waveforms.

Duplicating a synth device copies its waveforms, so the two synths can be edited apart. Deleting it
deletes the waveforms no other device plays, because they exist only as its oscillator.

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
