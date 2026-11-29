# The S-DSP model

`SDsp` in `src/dsp/` plays the IR the way the SNES sound chip would. This document says how close to
the hardware it is, and why loudness has to be set in main volume.

## What the DSP model covers, and what it leaves out

`SDsp` models what defines the SNES sound: live BRR decoding (so the filter history really carries over
at the loop point), 4-point Gaussian interpolation with the hardware table, the 14-bit pitch register,
ADSR and GAIN envelopes driven by the hardware rate tables and the shared rate counter, signed per-voice
and main volume, the noise generator, pitch modulation, and the echo unit with its 8-tap FIR filter,
feedback and write enable.

It is not cycle-exact. Register writes take effect at once, the key-on delay of a few samples is
skipped, and samples are held as separate arrays rather than inside a 64 KB ARAM image with a sample
directory. A key-on may therefore name a start block: it stands in for a second directory entry that
points into the same sample, which is how a PWM pair's second voice starts later in the cycle. For
the SPC700 emulator, `DspRegisters` puts the chip's register file in front of the model and reads
samples through the directory in ARAM ([spc700-emulator.md](spc700-emulator.md)). The noise generator and pitch modulation follow blargg's snes_spc and Anomie's S-DSP notes
as recalled from memory; the tests confirm the noise register's maximal period and rates, but the exact
cycle order of noise and pitch-modulation updates is unverified. A real emulator core (kickoff §8, out
of scope) would replace this model as the "hardware-exact" player.

One envelope detail can look like a bug: a note with attack 10 often peaks at about 0x7E0, not 0x7FF.
The S-DSP switches from attack to decay when the computed level overflows, even on a sample where the
rate counter does not let it write that level. The model copies this deliberately.

The AudioContext is created at 32 kHz, the S-DSP's own rate, so samples reach the browser unchanged and
the browser resamples to the output device. If a browser refuses that rate, the worklet resamples
linearly instead.

iOS needs three things before it makes a sound, and `AudioEngine.ensureStarted` does all of them on
the first tap. It creates and resumes the context before the first `await`, because Safari forgets
the gesture after that. It never waits for a later `resume()`, which iOS can leave pending outside a
gesture. And it asks for the "playback" audio session, as a music app does, because Web Audio
otherwise plays in the "ambient" session, which the ring/silent switch mutes. Safari 17 offers the
Audio Session API for this; older iOS gets a silent looping audio element, since iOS switches to
playback only while a media element plays.

## Loudness belongs in main volume, because the voice mix clips first

The S-DSP adds the eight voices with a 16-bit clamp and applies main volume only afterwards. A song can
therefore clip inside the chip while its output peak looks harmless: with main volume at 90/128 the
output never reaches full scale, but the clamped sum underneath already distorts. The fix is headroom in
the voices (device, zone, note and track volume) and loudness in main volume, which is what the demo
song does. The DSP model counts clamped frames in the voice mix, the echo input and the output, so the
analysis command can report all three (see [checks-and-analysis.md](checks-and-analysis.md)).
