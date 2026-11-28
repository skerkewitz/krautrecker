# Live play

Live play covers every note that does not come from the song: MIDI input, the computer keyboard and
zone audition in the device editor.

## Live play runs the compiler's device rules in real time

Notes played live must sound the way the same notes sound in the song, so a mono device must stay mono
and an arp device must arpeggiate. Writing a second set of device rules for live play would let the two
drift apart. Instead `LivePlayer` (`src/dsp/live.ts`) runs the compiler's own stage 2
(`TrackProcessor`) and stage 3 (`VoiceAllocator`, see [compiler.md](compiler.md)) inside the worklet,
one tick at a time at the song's tempo, and writes the resulting events to its own `SDsp`. That DSP is
mixed on top of the song, so live notes never take one of the song's eight voices. The song itself is
still only played from compiled IR, as principle 3 requires.

Each device being played gets one track processor, and keys become the same column entries a clip
would contain: in poly, arp and drum mode each held key occupies a note column, and releasing it writes
a note-off. Two keyboard conventions are added on top, because a held key is not a tracker cell. In
mono and legato mode, releasing the sounding key falls back to the most recent key still held, as on a
monophonic synthesizer. And one-shot drum hits ignore key release and ring out, as on a drum machine.

A key pressed between two audio blocks plays at the start of the next block rather than at the next
tick boundary, which keeps latency at one block (4 ms) instead of up to one tick (20 ms). Editing a
device while holding notes applies to the held notes; changing its mode ends them.

Raw sample audition in the sample panel bypasses devices on purpose, so it uses a third, small `SDsp`
that renders only while a sample is sounding.
