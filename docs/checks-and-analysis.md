# Checks and analysis

The compiler checks a song for problems a composer usually finds only by ear, and the analysis command
measures a rendered song. Both exist so that a song can be checked before anyone listens to it.

## Musical and hardware checks

The compiler adds checks that catch problems a composer usually finds only by ear. They come in two
categories. Hardware problems are warnings; musical hints are always `info` and can be hidden, because
a clash can be intended and the tool must not nag. The musical checks compare notes with the harmony
the composer stated (see [song-model.md](song-model.md)).

- **Aliasing (hardware).** At sample build, a spectrum analysis finds the sample's highest significant
  partial: within 40 dB of the strongest one, after weighting by the Gaussian interpolation's own
  roll-off, because 40 dB is roughly BRR's quantisation noise. A note that lifts that partial above the
  16 kHz Nyquist frequency of the 32 kHz output folds it back as an off-pitch tone, so the compiler
  warns once per zone at the worst note and names the highest clean note.
- **Detune.** Instruments sounding together whose deviation from equal temperament differs by more
  than 5 cents, near the threshold of hearing for simultaneous tones. The deviation counts device fine
  tune and the 14-bit pitch register's rounding, but not a sample's fine tune, which calibrates the
  sample rather than detuning it.
- **Chord clashes and notes outside the key.** A note starting on a beat that sits a semitone or a
  tritone from a tone of the chord in force, or outside the key when no chord explains it. The bass of
  a slash chord counts as a chord tone, because "D/E" states an E pedal.
- **Register crowding.** Two instruments holding notes within two semitones of each other for at least
  a beat, which is long enough to hear as masking.
- **Rounded tempo (hardware).** A tempo that the driver's timer plays 1 % or more off, as `info`,
  because it is a fact about the hardware rather than a mistake. See [driver.md](driver.md).

## The analysis command: the composer's measuring ears

`npm run analyze` renders a song through the real playback path and reports per section and per track:
loudness, peaks, clamping, spectral balance, masking hints, tuning, voice use, diagnostics and comments.
It exists so that a composer who cannot listen at the moment, or an AI composer that cannot listen at
all, can check a song before anyone hears it.

Stems are rendered by muting, not by removing events: each stem plays the full IR with the other
tracks' volumes at zero. Removing events would change voice allocation (a stolen note would ring on in
its own stem) and would break pitch modulation, which reads the neighbouring voice before its volume.
Without clipping, the stems add up to the mix within one sample step.

The pattern text format serves the same reader. It writes a scene's cells as the tracker shows them,
one line per text line and one column group per song track, so scenes can be read and written outside
the app and exchanged through the system clipboard. Importing a scene keeps the clip of every track
whose cells did not change, links included, and gives every changed track a new clip of its own, so an
import never silently edits another scene.
