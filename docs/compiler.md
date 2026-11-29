# The compiler

The compiler turns the project into the IR: eight voice lanes of tick-stamped events plus a global
lane. Read this before changing `src/compiler/`, because most of its behaviour follows from the reasons
below. How the song it reads is structured is in [song-model.md](song-model.md); how effects are
resolved is in [effects.md](effects.md).

## The compiler runs in three stages

**Stage 1** parses a clip into time-ordered column entries: notes, volume and pan changes at their
delayed tick, effects at the start of their line. It depends only on the clip and ticks-per-line, so
its result is cached per clip object, and each scene then repeats or cuts those entries to its own
length. Editing one clip re-parses that clip alone, which is the "incremental recompilation per
pattern" the kickoff asks for.

**Stage 2** runs each track through its device's rules, tick by tick, and produces *logical notes*: one
for everything that wants a hardware voice, with the events it will send. Mono, legato, arpeggio and
drum behaviour, effects and vibrato all live here. **Stage 3** assigns the logical notes to the eight
hardware voices.

Lengths that the hardware measures in samples become ticks through a *tempo map*
(`src/compiler/tempoMap.ts`): the end of a one-shot sample, the key-off after a GAIN release, the
8 ms of a hardware key-off and the PWM sweep's travel per tick. Each length is counted in the ticks
it actually spans, at the tempo of each tick, so a note that rings across an `F` effect ends where it
really falls silent. The map is built before stage 2 from the tempo effects alone, which is possible
because tempo depends on nothing but the cells: `F` has no effect memory and acts whether or not a
note sounds. A test requires the map's tempo changes to equal the ones the full resolution of global
effects puts into the IR. Live play uses the base tempo throughout, because it does not follow the
song's tempo changes.

Stages 2 and 3 run over the whole song rather than per scene, because a note can ring across a
scene boundary and voice ownership carries over from one scene to the next. Caching their output
per scene would give wrong results at every boundary. Both stages are linear in the number of ticks,
and the demo song compiles in a few milliseconds, so this costs nothing noticeable today.

## Groups express which notes share a voice

The kickoff's first allocation rule says device-internal rules come first: mono and legato reuse their
voice, choke groups cut each other, and a poly device at its limit steals its own oldest voice. Stage 2
expresses this through a `group` on every logical note. A new note whose group already owns a voice
takes that voice over, without a key-off and without counting as a steal.

| Device mode | Group | Effect |
| --- | --- | --- |
| mono, arp | one per track | every note or arp step re-keys the same voice |
| legato | one per track | later notes become pitch changes on the first note |
| poly | one per note column | a new note in a column replaces the old one, like a tracker channel |
| drum | one per hit | hits ring out until their sample ends, a choke, or the voice limit |

Drum hits get their own group because a drum kit should let a kick decay while the hi-hat plays in the
same column. Choke groups are resolved by the allocator: a drum note with a choke key takes the voice of
a running note with the same key, across tracks, since the key is device-wide.

## Stage 3 hands out voices in a fixed order

`VoiceAllocator` (`src/compiler/allocate.ts`) walks the song tick by tick. Within a tick, notes that
already own a voice go first, then new notes, sorted by device priority (highest first), then track,
then note column. The fixed order is what makes allocation deterministic, and live play uses the same
allocator, so a live note gets its voice exactly as it would in the song. Each new note tries, in turn:

1. **Its device's rules.** It takes over its group's voice, cuts its choke group, or, when its device
   is at `maxVoices`, steals that device's own oldest voice.
2. **A free voice.** The lowest-numbered free voice, minus the voices reserved for sound effects
   (taken from the top: voice 7, then 6, and so on).
3. **A steal.** From the lowest priority first, then voices in release, then the oldest note. A note
   never steals from a device of higher priority; if nothing qualifies, it is dropped with a warning.

## A PWM note asks for two voices and keeps both or neither

A device with PWM plays each note as two voices that add up to a pulse (see
[devices-and-samples.md](devices-and-samples.md)). Stage 2 gives such a note a second voice,
`LogicalNote.pair`, with its own key-on and events: every volume inverted, every envelope switch and
key-off repeated on the same tick, and a pitch of its own, the first voice's pitch plus or minus the
offset d. In bounded mode stage 2 tracks the phase per tick and flips the sign of d at the tick nearest
to each bound (`src/compiler/pwm.ts`). The second voice's events are marked `auto`, because a driver
derives them from the first voice, so they do not count as song data.

Stage 3 gives a paired note two voices. The first follows the rules above. The second is the other
voice of the note it replaced, when that note was a pair too, so a mono PWM lead keeps the same two
voices from note to note without a key-off. Otherwise the second voice comes from the device's voice
limit, a free voice or a steal, as for a note of its own, and the voice the pair already got counts
towards its device's limit.

A pair that loses either voice loses both, whether to a steal, a choke or a successor. Its other voice
is keyed off on the same tick, so a stolen pair ends as a stolen single note does, instead of going on
as a plain saw. A steal from a pair therefore frees two voices, and a pair that steals takes both. When no second
voice is to be had at all, the note plays on one voice and the compiler warns
(`pwmVoiceUnavailable`), for the same reason a note without its pitch modulation still plays: a saw at
the right time and pitch does less damage than a missing note. Voice demand counts two per paired note,
so the voice meter shows what the music asks for.

## When a voice is free again

The allocator needs to know when a voice stops sounding, and the IR alone does not say. Two hardware
facts answer it. A key-off releases the envelope by 8 steps per sample from at most 0x7FF, so a voice is
silent 256 samples (8 ms) later; the compiler rounds that up to whole ticks, which is one tick at normal
tempos. And a sample without a loop ends on its own; the compiler computes when from the sample's
length and the pitch at key-on. A drum voice is therefore free as soon as its hit has finished.

"Oldest note" in the stealing order means the note assigned first, not the note with the earliest
tick. Several notes often start on the same tick; with tick order, the second steal of that tick would
take the voice the first steal had just handed out.

The allocator reports a `voiceStolen` diagnostic only when it cuts a note that was still held. Taking a
voice from a note in release, or from a finished one-shot, is normal and stays silent.

## Long releases switch the voice to GAIN

The S-DSP's own key-off silences a voice in about 8 ms, which is too short for pads and strings. SNES
drivers get longer releases by switching the voice to a GAIN decrease mode at note-off and keying it off
only once it is silent, and a device's `release` setting does the same. The compiler computes when the
envelope reaches zero by simulating the hardware's step arithmetic from the worst-case level 0x7FF, and
emits the key-off then. From note-off the voice counts as releasing, so it is the first choice for
stealing and is not reported when stolen; voice demand ends at note-off, while voice use lasts until
the key-off. A cut (`^^^` or the `C` effect) is always a hard key-off.

The worst-case timing is safe but generous: an exponential fade becomes inaudible well before it
reaches zero, so a slow exponential release holds its voice longer than it is heard. A new note in the
same column, or any new note on a mono or arp device, takes over the releasing voice and ends the tail,
as on tracker channels and SNES drivers.

Tremolo only ever lowers the volume. Its dip follows a raised cosine scaled to the note's volume, so a
note at full volume dips by exactly the set depth and nothing clips. Device tremolo and the `T` effect
add up. An advanced device setting replaces ADSR by a raw GAIN byte for the whole note, and the `G`
effect switches a sounding note to a GAIN byte.

## Noise, pitch modulation and surround

A zone with `noise`, or the `N` effect, makes a note play the chip's noise generator instead of its
sample. The noise clock is a single global register, so overlapping noise notes that ask for different
clocks overwrite each other; the last write wins and the compiler warns. A noise voice still decodes
its sample underneath, so a one-shot sample ending silences the noise too. That is a legitimate way to
shape a noise burst, so the compiler only notes it rather than warning. Every noise key-on re-sends the
noise flag and its clock, which keeps mid-song starts and loops correct.

Pitch modulation lets a voice's pitch follow the output of the voice just below it. A device with a
`pitchModSource` therefore needs a voice whose lower neighbour plays a note of the source device, and
the allocator places such notes last within a tick and looks for that position. When a modulator and
its partner start on the same tick, the modulator takes the lowest free voice whose upper neighbour is
free as well, rather than simply the lowest free voice, so that the pair can sit together. When no
position exists, the note plays unmodulated with a warning rather than being dropped, because an
unmodulated note at the right time and pitch does less damage than a missing one. The modulator may be
silent: modulation uses the voice's output before its volume.

Surround inverts a device's right channel, the classic SNES widening trick. It is applied last in the
volume calculation, so every volume write, including tremolo and track mix changes, keeps the
inversion.

## Volume, pan and the ARAM figure

Device, zone, note and track volume multiply, tremolo then dips the result, and surround inverts the
right side last. Pan adds device, zone, note and track pan, and the pan law keeps the centre at full
volume on both sides, attenuating only the far side. That way a centred note is exactly as loud as
before, and panning never makes a sound quieter than leaving it centred.

The ARAM figure follows the layout of the sound driver's release ([driver.md](driver.md)). It adds
the 2 KB below the song data (the driver, its variables and the stack), the song data in the driver's
format up to the next page, the directory page, the real BRR sizes, the reserve the game keeps for its
sound effects (`effectsReserve`), and the echo buffer for the longest delay the song uses (2 KB per
16 ms). The song data is encoded on every compile, which costs a few milliseconds. A song the driver
cannot encode, or one that needs more than the directory's 64 entries (one per sample, plus one per
later start block a PWM pair keys on), gets a `driverLimit` error.
