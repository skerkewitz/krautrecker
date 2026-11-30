# Known gaps and next steps

This document lists what the prototype leaves open: gaps that are known and accepted for now, and the
next steps already identified. A gap that gets fixed is removed here and its behaviour described in the
topic document it belongs to.

## Known gaps in this prototype

These are open on purpose, so that the prototype stays small:

- The compiler runs on the main thread. It takes milliseconds for the demo; move it to a Web Worker when
  songs get long enough to make typing lag.
- Zones can override the envelope in the model, but the device editor does not offer it yet.
- The sample editor sets the loop point but cannot trim.
- Autosave to IndexedDB has no automated test, because Node has no IndexedDB. The file round trip that
  autosave uses is tested.
- The BRR encoder runs on the main thread too. A 10-second sample takes a noticeable moment to import.
- The sound driver has run only on emulators: Krautrecker's own and Mesen, which agree write for write
  on every demo ([driver.md](driver.md)). Nobody has played an exported `.spc` or a game's upload on a
  real SNES yet, so behaviour the emulators share but the chip doesn't would go unnoticed.
- PWM is checked against the S-DSP model only. Two hardware questions stay open until a test SPC runs
  on a real SNES: whether one KON write starts both voices' envelopes on the same sample, and whether
  the DC offset that moves with the width stays inaudible behind the console's AC-coupled output, also
  with echo.
- Sound effects need a song. The driver takes the sample directory page (DIR) from the song header, so
  effects find their samples only after the first PLAY, and a game without music has to load and play
  a song with no notes.
- Pitch slides, vibrato and tremolo freeze when a note is released, because the note leaves stage 2's
  active list at note-off.
- Live play runs at the base tempo with the Hardware view's echo settings; it does not follow tempo or
  echo changes made by effects in the song. A pitch-modulated device played live sounds unmodulated
  unless its source device is also sounding.
- Global events carry no source reference, so the IR view cannot jump from them to their cell.
- In the tracker, a track with one note column is too narrow for its clip name, which is cut off. The
  scene grid shows the full name.
- The scene grid scrolls sideways once a song has more scenes than fit the window; it has no zoom.

## Next steps

These follow from the move to clips and scenes and are not started yet:

- **Edit effects in the piano roll.** Effects are shown there but edited in the tracker. Drawing
  continuous effects (slides, volume and pan slides) as curves in a lane would make them readable at a
  glance.
- **Show the pitch as played.** A lane that draws each note's real pitch from the IR, with glides,
  vibrato and arpeggios, so the composer sees what the device rules made of the written notes.
- **Launch scenes live.** Trigger scenes from the grid while the song plays, as on Maschine, switching
  at the next bar.
- **Draw a synth waveform by its harmonics.** A drawbar editor that sets each harmonic's level, as on
  an organ, would give the synth timbres no preset wave has. The renderer already sums harmonics, so
  this is a new source for its amplitudes rather than a new renderer.
- **More two-voice instruments.** The voice pair behind PWM is a general mechanism. The same two voices
  in phase with a small detune would give a chorused dual saw without the long loops a detuned waveform
  needs. A PWM with an exact width on one voice is possible too, by rewriting a double-buffered sample
  while it plays, but it costs SPC700 time and so needs the driver first.
- **Choose a synth's range.** A synth always gets seven octaves of waveforms. A range setting would
  create only the octaves a part plays, which matters for detuned synths and their ARAM.
