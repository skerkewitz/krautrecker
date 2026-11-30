# The sound driver

Krautrecker's songs will play on the SNES through a sound driver: SPC700 code that runs on the sound
CPU and writes the S-DSP's registers from song data in ARAM. This document records what was decided
about that driver, what it must offer the games that use it, and what is still open. The first game
toolkit to use it is superdevkit, an SNES development kit (C compiler, library and build); its requests
shaped most of the interface below.

## Krautrecker has a driver of its own, and it lives in this repository

The user decided on 2026-11-28 that the driver is SPC700 code written for Krautrecker's songs, kept
in this repository next to the compiler whose output it plays. superdevkit records the same decision
as [ADR-6FYT4Z4T](https://github.com/skerkewitz/superdevkit/blob/develop/docs/adr/6FYT4Z4T-snes-music-plays-on-a-driver-of-our-own-that-lives.md),
with the survey of existing drivers. [KICKOFF.md](KICKOFF.md) left the choice to Milestone 2; this is
that choice.

Three reasons decided it. Most driver changes will come from music features, and each such feature
changes the compiler, the export and the driver together, which in one repository is one commit.
Krautrecker needs the driver without any game, for `.spc` export and to answer the PWM questions in
[roadmap.md](roadmap.md) on real hardware. And only a test next to the compiler can check, on every
change, that the driver plays a song as the S-DSP model does.

No existing driver fit. Of the maintained ones, the Terrific Audio Driver (TAD) comes closest, but it
runs its own vibrato and portamento, takes a volume and pan instead of raw VOLL and VOLR, has nothing
for a voice that starts mid-sample (which PWM needs) and no API for superdevkit's 65816 compiler. The
others play tracker formats that cannot express Krautrecker's envelopes, echo, noise and pitch
modulation. TAD is still worth reading for its loader, its sound-effect priorities and its ARAM layout.

## Games get a zip; the driver has two interfaces with their own versions

Krautrecker exports a song as a zip, and a game's build reads it without compiling anything itself.
A game pins a release of the driver and moves to a newer one on purpose. Two interfaces cross that
boundary, and they change at different speeds, so each gets its own version number:

- **The song format** is the song data the driver reads. It belongs to Krautrecker and may change with
  every music feature, because the compiler, the export and the driver change together.
- **The port interface** is the set of commands the game's 65816 code sends over the four APU ports.
  superdevkit's code depends on it, so it should change rarely.

## The port interface lets the game play sound effects beside the song

superdevkit makes every sound-effect decision in C on the 65816: which voice, which priority, when a
voice is free. Its desktop build runs the same C, which is why that logic must stay on the CPU and the
driver only passes the effects' register writes on. The port interface therefore needs:

1. **A pass-through for effect voices.** A command that writes one DSP register the CPU names, as
   superdevkit's current 21-byte forwarding driver does: port 1 names the register, port 2 holds the
   value, and a change of port 0 triggers the write and is echoed back. Keeping that protocol keeps
   superdevkit's effect code unchanged.
2. **Shared registers owned by the driver.** KON, KOF, EON, NON and PMON hold one bit per voice, and
   FLG, MVOL, EVOL, EDL, ESA, EFB and the FIR are global, so a write the CPU passes through would
   overwrite the song's bits. The driver owns these registers: an effect's key-on is a request it merges
   into its next KON write, it keeps the effect voices' bits clear in EON, NON and PMON, and it never
   touches their KOF bits. The CPU sends no global writes while the driver runs.
3. **Effect voices from the top.** `reservedSfxVoices` already takes voices 7, 6, and so on
   ([compiler.md](compiler.md)), and superdevkit is moving its effects there to match. The interface
   states it, and it states what the song expects of a reserved voice after an effect: silent, with
   whatever envelope the effect left.
4. **Play, stop, version and ready.** Commands to start and stop the loaded song and to report the port
   interface version, so a game can refuse a driver it does not know, and a sign that the driver is
   running after the upload.
5. **A faster loader.** The boot ROM's upload moves about 350 bytes per frame, so 30 KB of samples take
   about 1.5 s. Only the driver can replace that code, with a loader that moves several bytes per
   exchange. The boot ROM stays mapped at `$FFC0`–`$FFFF` until CONTROL (`$F1`) bit 7 is cleared,
   which matters if the echo buffer sits at the end of ARAM.

## Port interface 1 keeps superdevkit's write protocol and adds four commands

Version 1 of the port interface ([src/driver/ports.ts](../src/driver/ports.ts)) meets those needs.
The user settled its four open choices on 2026-11-29: effect key-ons are written at once, the song
starts on a command, writes outside the effect voices are dropped, and the loader is part of
version 1.

Every exchange works as superdevkit's forwarding driver expects. The game writes ports 1 to 3, then
a new value on port 0, the kick; the driver acts and echoes the kick on port 0. Port 1 says what the
exchange is. A value from $00 to $7F names a DSP register and port 2 holds the value, which is the
forwarding protocol unchanged. A value from $80 up is a command, with its argument on ports 2 and 3.
DSP registers end at $7F, so the two cannot be mistaken for each other, and superdevkit's effect code
keeps working as it is.

The driver lets through only what belongs to the effect voices, the ones the song's header names
from `reservedSfxVoices`:

- **An effect voice's registers** are written as sent. A song voice's registers and the global ones
  (FLG, MVOL, EVOL, EFB, EDL, ESA, DIR, the FIR, EON, NON, PMON) are dropped, so a stray write cannot
  change the song, and superdevkit's old init writes do no harm.
- **KON** is written at once, with only the effect voices' bits. Two KON writes less than two samples
  apart can lose the first on the SNES, so the driver waits 64 cycles after every KON write, its own
  and the game's. The code between two KON writes happens to take at least 88 cycles anyway; the wait
  makes the gap a guarantee rather than a property of the current code.
- **KOF** is kept: the driver stores the effect voices' bits and adds them to every KOF write of its
  own, so the song's key-offs never clear an effect's.

The song never plays on an effect voice, so it expects nothing of one after an effect. At the loop
point the driver cuts only the song's voices, with GAIN direct 0, and leaves the effect voices alone.
A soft reset through FLG, which the first driver used, would have cut a playing effect too, so the
Sequencer now cuts the same way ([effects.md](effects.md)).

The commands:

| Port 1 | Command | Ports 2-3 |
| --- | --- | --- |
| $80 | PLAY: read the song header, set the DSP to its starting state, play from tick 0. A song that plays is cut first | – |
| $81 | STOP: key the song's voices off and stop; effect voices keep playing | – |
| $82 | ADDRESS: where the next LOAD writes | the address |
| $83 | LOAD: stop the song, turn the echo off and wait 256 ms for it to settle, then take the byte count in exchanges of 3 bytes on ports 1-3 | the byte count |

The driver starts idle. It sets the DSP to the model's starting state, but with echo writes off
(FLG $20), because ESA points anywhere until PLAY sets it from the song header: on the SNES the echo
unit would write four bytes per sample into whatever page that is, the driver's own code included.
PLAY switches echo writes on once ESA is set. The driver then answers $5D on port 1,
the value superdevkit already waits for, the port interface version on port 2 and the song format
version on port 3, so a game can refuse a driver it does not know. A game uploads only the driver
(1323 bytes) through the boot ROM, loads the song data and samples with LOAD, and sends PLAY. The
loader moves three bytes per exchange where the boot ROM moves one, so loading is about three times
as fast; the test loads a song that way and checks that it then plays as the reference says.

LOAD turns the echo off for the same reason as the start: what it loads may reach into the last
song's echo buffer, which the echo unit would keep writing over. It sets the echo volume to 0 first,
because the unit goes on reading the frozen buffer, and an effect that still sounds would repeat the
old song's last echo for the whole load. Effects play dry from LOAD until the next PLAY sets the new
song's echo.

Echo writes off are not enough on their own, because the S-DSP takes a new echo delay (EDL) only
when its buffer position wraps. Until then it keeps the old buffer length, up to 240 ms at EDL 15.
If PLAY turned echo writes on during that time, the echo unit would write past the new song's buffer
at the top of ARAM, wrap past $FFFF and overwrite the driver's variables and stack in page 0. That
happens after the start, when EDL holds whatever value it had at power-on, and after LOAD, when the
new song has a shorter echo than the last one. So the start and LOAD both set EDL to 0 and wait
256 ms on timer 1 before they answer, and PLAY, which only plays once one of them has answered,
finds a buffer of four bytes. Both steps are slow anyway: the driver's upload through the boot ROM
takes a few frames, and loading 30 KB of samples about half a second. PLAY itself starts the song
at once. Neither emulator shows the overrun, because Krautrecker's DSP model keeps its echo buffer
to itself and the `.spc` starts with EDL 0, so a test checks the wait instead.

One gap is left for the ARAM split below. DIR comes from the song header, so effects find their
samples only after the first PLAY, and a game without music needs a song with no notes for now.

## The driver streams the IR with calls, and plays arps itself

The IR is already at register level, so the first design question was how much the driver computes
itself. A stream player plays every IR event as written. Its code is small and cannot differ from the
S-DSP model, but per-tick effects cost data: a vibrato is an event per tick per voice. A sequencer
computes some events from compact data, following the compiler's rules exactly.

The user decided on 2026-11-29 for a middle path, on the measurement below. The driver plays a stream
of IR events in which every order entry's part of a voice is a subroutine ("calls"), so a repeated
scene is stored once. From the start it also plays arps and `R` retriggers itself, from the held
pitches and the rate. PWM pairs and per-tick modulation stay in the stream for now, and move into the
driver when songs need the room. The arp's `random` direction was dropped for this (schema 8, see
[devices-and-samples.md](devices-and-samples.md)), so the driver needs no random-number generator.

`npm run size` measures what each design costs. It encodes the IR in a sketched stream format (1-byte
waits, an 8-byte key-on with sample, pitch, volume and envelope, 2 to 3 bytes for other writes; see
[src/analysis/songSize.ts](../src/analysis/songSize.ts)) and sorts every event into one of four classes:

- **composer**: caused by a cell the composer wrote;
- **modulation**: the per-tick steps of vibrato, slides, tremolo and volume and echo slides, and the
  timed key-off after a GAIN release, all marked `auto` in the IR;
- **arp/retrigger**: every key-on of a cell that already keyed on, which covers each arp step after the
  first and each `R` retrigger;
- **PWM pair**: every event of a PWM pair's second voice, which mirrors the first.

It also sizes each design "with calls": every order entry's part of a voice becomes a subroutine, and
identical parts are stored once. The demo songs give these sizes in KB, as one stream / with calls,
next to the ARAM left after the 8 KB driver reserve, the directory, the samples and the echo buffer:

| Song | Length | Stream player | Driver computes PWM pairs | Driver computes arps | Driver computes modulation | Driver computes all three | ARAM free |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Autobahn 16 bit | 0:51 | 13.2 / 11.7 | 13.2 / 11.7 | 10.7 / 9.2 | 9.1 / 7.6 | 6.6 / 5.1 | 30.6 |
| Kernal Panic | 0:55 | 43.6 / 28.6 | 40.1 / 25.7 | 17.5 / 12.2 | 41.3 / 26.6 | 11.7 / 7.4 | 32.4 |
| Datasette Dreams | 1:23 | 22.8 / 14.5 | 19.5 / 12.0 | 10.9 / 7.3 | 19.9 / 12.3 | 4.8 / 2.7 | 32.2 |
| Sprite Run | 0:53 | 26.2 / 18.6 | 23.2 / 16.7 | 14.2 / 9.8 | 22.9 / 16.0 | 8.0 / 5.3 | 36.0 |

Four things follow from the numbers:

- **A pure stream does not fit.** Kernal Panic needs 43.6 KB against 32.4 KB free, and every demo is
  under a minute and a half. Calls bring it to 28.6 KB, which fits, but leaves almost nothing for
  sound effects or a longer song.
- **Arps cost the most.** In the three C64-style demos they are the largest class, because each step is
  a full key-on. Kernal Panic's arp voice alone takes 27 KB as a stream. A driver arp needs only the
  held pitches and a rate per voice.
- **Modulation matters where songs use it.** It is 4.1 KB of Autobahn's 13.2 KB, which uses slides and
  vibrato throughout, and 2 to 3 KB in each C64 demo.
- **Calls save 11 to 36 percent of a stream.** That makes them worth having in any design, since an
  order list that repeats scenes is how songs are written here.

With arps in the driver and calls, the demos take 7.3 to 12.2 KB, 23 to 38 percent of the free
ARAM, while the driver stays a stream player in everything else.

The table is the record of that decision, measured with the assumptions of the time: an 8 KB
driver reserve, and the compiler's old estimate of 3 bytes per event. The driver now takes 2 KB with
its variables, and the compiler counts the real song data ([compiler.md](compiler.md)).

## Every tempo is rounded to the driver's timer

The driver counts ticks with SPC700 timer 0 or 1, which steps every 125 µs and signals after a divisor
of 1 to 256 steps. A step is exactly four DSP samples, because the timers and the DSP run from the same
clock. A tempo rarely gives a whole number of steps per tick: at 120 BPM, 4 lines per beat and 6 ticks
per line a tick would be 166.7 steps. A driver has to round that, and if the S-DSP model did not, the
song would drift against the preview.

So `tickTimer` in [src/dsp/timer.ts](../src/dsp/timer.ts) rounds every tempo, the base tempo and each
`F` effect, to a whole number of steps, and the compiler, the sequencer, live play and the analysis all
take the tick length from it. 120 BPM plays at 167 steps, which is 119.76 BPM. A tick longer than 256
steps, which happens below 78 BPM at 4 × 6 ticks per beat, becomes several timer periods: the
driver waits for `count` periods of `divisor` steps. The fewest periods that fit are used, so the
divisor stays large and the error small.

At the usual 4 lines per beat and 6 ticks per line, every tempo from 32 to 300 BPM plays within 0.75 %
of what was written. Finer grids make the ticks shorter and the steps relatively coarser: at 16 × 12
ticks per beat near 300 BPM the error reaches 6 %. A tempo that plays 1 % or more off gets an info
diagnostic, `tempoRounded`, so the composer sees it without being warned about ordinary tempos.

The other choice was an accumulator, as some drivers use: a fixed timer adds the tempo to a counter
each period and plays a tick on each overflow. The average tempo is then exact, but ticks differ in
length by one period, and the model would have to copy that pattern tick by tick. Whole ticks are
simpler to model and to test, and an error below 1 % is inaudible in a game.

The compiler converts lengths in samples to ticks with a tempo map (see [compiler.md](compiler.md)),
so a one-shot's end, a release's key-off and a PWM sweep follow tempo changes as the driver will.

## The first driver plays the IR as streams with calls

The driver in [src/driver/](../src/driver/) is a stream player with calls, as decided above, and it
plays arps and `R` retriggers itself (see the next section).

The song plays as nine streams: one per voice and one global stream for tempo, echo, main volume,
the noise clock and echo writes. Each tick the driver runs the global stream first, then voices 0
to 7, which is the order in which the Sequencer fires a tick's events. A stream runs operations until
it reaches a wait, which says how many ticks it sleeps. A voice operation writes that voice's
registers at once, such as VOLL and VOLR for a volume change. Key-on, key-off, noise, pitch
modulation and echo are bits in registers that all voices share, so the driver collects them and
writes NON, PMON, EON, KOF and KON once, at the end of the tick. KOF is a level, not a trigger. It
holds the voices whose last key event on this tick was a key-off, so the bit of a voice that is keyed
on again is cleared before KON is written.

The format ([src/driver/songData.ts](../src/driver/songData.ts)) follows the sketch that
`npm run size` measured. A byte below $80 is a wait of up to 128 ticks. Every other byte is one of 24
operations followed by its arguments, such as 7 bytes for a key-on with its volume, pitch, directory
entry and envelope. Each
stream starts with a list of calls, one per order entry, and ends with a jump back to the loop
entry's call. Every subroutine ends in a wait and a return, so a stream cannot run past its tick. An
operation does not name its voice, because the stream does, so identical subroutines are stored once
across all streams.

When the song ends, the global stream runs what the Sequencer does at its loop point before it
jumps: the song's voices are cut with GAIN direct 0, noise and pitch modulation go off, and the tempo,
echo, main volume and noise clock return to their state just before the loop tick. The voices kept
for sound effects are left alone.

Song format version 1 is what this paragraph and the code describe. It will change as music features
move into the driver, and the version in the song header lets a driver refuse data it cannot play.

## The driver plays arps from the key-ons they make, found in the IR

An arp step in the compiler is a whole new note: it picks the zone for its key, which may be another
sample an octave up, and it takes the held key's volume and pan, a fresh envelope and a voice from
the allocator. A retrigger is the same. So the exact record of what an arp plays is the IR's key-ons,
and the driver plays those instead of computing the steps from the held pitches and the rate, as the
decision above first put it. The compiler needs no change, and the sound stays exactly what the S-DSP
model plays.

`findArps` in [src/driver/ops.ts](../src/driver/ops.ts) looks for runs of key-ons on one voice that
come at a fixed distance, the rate, and repeat a list of at most 32 key-ons. Each later key-on of a
run must come first on its tick, because the driver plays a step before the voice's stream on that
tick. A run that saves bytes becomes one `arp` operation: its step count, its rate and its list,
8 bytes per key-on. The driver then plays one step every `rate` ticks until the count runs out. A
run never crosses the start of an order entry, so every subroutine starts and ends with no arp
running, and identical subroutines can still be stored once.

The search does not know what an arpeggio is, so it also finds a retrigger (a list of one), a
repeating bass line and a drum pattern. That is why the demos shrink further than the size table
above predicted for arps alone:

| Song | Stream with calls | With arps | Predicted for arps | ARAM free |
| --- | --- | --- | --- | --- |
| Autobahn 16 bit | 11.7 | 8.9 | 9.2 | 27.6 |
| Kernal Panic | 28.6 | 11.5 | 12.2 | 26.9 |
| Datasette Dreams | 14.5 | 6.9 | 7.3 | 31.2 |
| Sprite Run | 18.7 | 9.3 | 9.8 | 32.5 |

Sizes are in KB; "ARAM free" is what the layout below leaves after the driver, the song data, the
samples and the echo buffer. Arps cover 3617 of Kernal Panic's 4184 key-ons, and 796 to 1744 in the
other demos.

## Driver release 1 puts the song after the driver and the echo buffer at the top

[src/driver/image.ts](../src/driver/image.ts) lays out ARAM. Each part starts where the one before
it ends:

| Address | What |
| --- | --- |
| $0000-$00BF | the driver's variables: the song's, including each voice's arp, then the port interface's |
| $0100-$01FF | the stack |
| $0200 | the driver, 1323 bytes, which must end before $0800 |
| $0800 | the song header and the song data |
| next page | the sample directory: 64 entries, the song's first (one per sample and per later start block of a PWM pair), then the effects' |
| after it | the song's samples |
| after them | free for the game's effect samples |
| top of ARAM | the echo buffer, sized for the longest delay the song uses |

The driver switches the boot ROM off when it starts, so the echo buffer can take the top page. The
header gives the directory page, the echo buffer page, the base tempo as a timer divisor and periods
per tick, the effect voices, and the start of each stream. With this layout the demos leave 26.9 to 32.5 KB of
ARAM free. The reserve for sound effects is still open, as the next section says.

## Effects go after the song, and the manifest says where

Sound effects and the song share one sample directory (DIR is a single register) and one 64 KB of
ARAM, so someone has to decide where the game's effect samples go. The user decided on 2026-11-30
that they go after the song: the directory page holds 64 entries, the song's come first, and the
effects take the entries after them, in the ARAM between the song's samples and its echo buffer. The
song data then never moves, so it needs no relocation, and a game with several songs places its
effects in the range that is free in all of them. A fixed effect region was the other choice. It
would keep effects loaded across songs, but its size would waste ARAM in a game with few effects and
limit one with many.

The project's `effectsReserve` (the "SFX reserve" in the Hardware view) is the ARAM a game wants
kept free for its effects. The compiler counts it, so a song that leaves too little gets an
`aramOverBudget` error while it is written, not when the game is built.

## The export is a deterministic zip for a game's build

`npm run export -- song.json out.zip`, and **Export for SNES** in the app's menu, write
[src/export/exportSong.ts](../src/export/exportSong.ts)'s zip:

| File | What |
| --- | --- |
| `manifest.json` | versions, ARAM layout, samples, directory, voices, timing, loop, echo, preview, diagnostics |
| `driver.bin` | the driver, loaded at $0200 through the boot ROM |
| `song.bin` | the song header and data, at $0800 |
| `directory.bin` | the song's directory entries, at the start of the directory page |
| `samples.bin` | the song's BRR samples, right after the directory page |
| `intro.wav`, `loop.wav` | the preview at 32 kHz: the intro once, and the loop as it plays the second time |
| `song.spc` | a snapshot that SPC players and emulators play |

The manifest gives each part's address and size, the free range and the first free directory entry
for the effects, the song's voices and the effect voices, the timer divisor and periods per tick at
the base tempo and at each tempo change, the loop tick and the length of intro and loop, the echo
delay, buffer and starting settings, and the hardware warnings and errors. A game uploads
`driver.bin` through the boot ROM, the rest with the driver's loader, and sends PLAY.

The preview's loop is the loop's second pass, so the tails of the song's end lead into its start and
the WAV repeats without a seam; a game plays the intro once and then the loop. Both WAVs together
take about 7.7 MB per minute, which a game keeps in git.

The `.spc` is the driver started on the emulated APU until it is ready, saved with the CPU at the
driver's `autoplay` entry, so a player starts the song without a command from a game. Mesen plays it:
after 300 frames (5 s) its emulator had played 279 of the driver's ticks, and Krautrecker's own 280,
with the song playing in both. That is the first check of the driver by an emulator that is not
Krautrecker's own.

The same project gives the same zip byte for byte, because games keep it in git and hash what they
upload. The zip stores its files without compression, in a fixed order, with every timestamp at
1980-01-01 and no field that depends on the machine; the `.spc` leaves its dump date empty. Rule 2 in
[CLAUDE.md](../CLAUDE.md) covers `src/export/` for that reason, and a test exports a demo twice and
compares the bytes.

A song the driver cannot play is still exported, without its driver files, and the manifest and the
command line say why; the command then exits with 1. A song that fits but leaves less than the
effects reserve is exported whole, with the error in its manifest. Nothing is dropped silently.

## The driver is tested against the IR in two halves

[src/driver/reference.ts](../src/driver/reference.ts) is a twin of the driver's tick in
TypeScript: for every tick it gives the DSP writes the driver must make, in their order. The test in
[src/driver/driver.test.ts](../src/driver/driver.test.ts) checks two things, on every demo song and
on a short song made for the cases the demos leave out:

- **The writes mean what the IR means.** Played through the DSP registers in front of `SDsp`
  ([spc700-emulator.md](spc700-emulator.md)), from an ARAM image with the song's samples, the writes
  must sound as the Sequencer plays the IR, sample for sample, through the loop back.
- **The driver makes those writes.** The driver runs on the emulated APU, and its DSP writes must
  equal the reference's, tick for tick, from the start to past the loop. The ticks must not drift,
  and each tick's last write, KON, must come within 8 ms of the tick's start and before the next
  tick.

The two halves together tie the driver to the S-DSP model, which is what the app plays. A
deliberately broken driver or reference fails them: a tempo change that ignores the periods per tick,
a key-on that leaves its voice's KOF bit set, an arp step played after the voice's stream instead of
before it, or an arp that runs across an order entry.

The S-DSP model applies a tick's writes at the tick's first sample; the driver needs time to make
them. KON comes last, so a tick's notes start when its streams are done: half a millisecond to a
millisecond after the tick in the median, under 4 ms in 99 ticks of 100, and at most 6.8 ms, at the
start of an order entry, where every stream calls its next subroutine and most voices key on. One
KON write keys all of a tick's voices together, so a chord never flams; the notes of a busy tick just
come a few milliseconds late together. If that ever matters, the driver's inner loop can be made
faster by inlining its register writes. superdevkit will need an SPC700 emulator too, so a shared set
of test logs (a song and its expected DSP writes per tick) could check all of them.

The SPC700 core passes the [SingleStepTests SPC700 suite](https://github.com/SingleStepTests/spc700)
on every opcode, and the driver is written for Krautrecker's own SPC700 assembler
([spc700-assembler.md](spc700-assembler.md)), which keeps the toolchain at Node.

## Mesen checks the driver write for write

Both halves of the driver test run on Krautrecker's own SPC700 and DSP model, so a mistake shared by
the driver and the emulator would pass them. `npm run mesen-check -- <Mesen.exe> [song ...]` closes
that gap with [Mesen](https://www.mesen.ca/), an emulator written by someone else. It exports each
song's `.spc`, plays it in Mesen headless with a Lua script that logs every DSP write with the
driver tick it belongs to, plays the same `.spc` on Krautrecker's APU, and reports the first write
where the two logs differ. It runs to 40 ticks past the song's end, so the loop back is covered.
Without songs it checks every demo, in about a minute.

All four demos give the same writes in both: from 9,663 writes in 2,728 ticks (Autobahn) to 36,038
in 3,112 (Kernal Panic). A deliberately changed write fails the check at that write.

The tool starts Mesen with three settings of its own, whatever the user has set. Mesen's audio
player moves to the next track after 3 seconds it counts as silence, or at a fixed track length,
and either ends the run early. The soft pads that open Datasette Dreams count as silence to it,
although its DSP plays them, so the song appeared to break off after 3.2 s until silence detection
was switched off. The third setting lets the Lua script write its log to a file. If Mesen still
stops before the last tick, the check fails and says so.

Mesen is not part of the build, and `npm test` does not run the check: it needs a Mesen binary and takes
a minute. Run it after a change to the driver, the APU or the export.
