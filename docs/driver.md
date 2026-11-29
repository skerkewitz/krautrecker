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

Two caveats belong with the table. The 8 KB driver reserve is the ARAM estimate's assumption, and a
stream player may need only 1 to 2 KB, which would leave about 6 KB more. And the compiler's current
song-data estimate (3 bytes per event not marked `auto`, see [compiler.md](compiler.md)) counts arp
steps as composer data at 3 bytes each, so it is too low for arp-heavy songs; it should use the real
song format once there is one.

## Timing has to be settled before the driver

The driver counts ticks with an SPC700 timer, which steps every 125 µs (four DSP samples) and fires
after a divisor of 1 to 256 steps. The compiler's tick is a fractional number of DSP samples: at 125 BPM,
4 lines per beat and 6 ticks per line it is 640 samples, which happens to be exact, but at 120 BPM it
would be 666.7 samples, or 166.7 timer steps. A driver must round that, and the song would then drift
against the preview. The compiler should round each tempo to the timer and use the rounded tick in the
S-DSP model too, so preview and hardware run at the same speed. The tempo map listed in
[roadmap.md](roadmap.md) belongs before the driver as well: once the driver plays tempo changes
correctly, the preview's base-tempo note lengths would sound different from the game.

## The release fixes the ARAM layout; the manifest states the song's share

Sound effects and the song share one sample directory (DIR is a single register) and one 64 KB of ARAM.
A driver release therefore fixes where the driver, its variables, the song data and the directory sit,
and which directory entries and ARAM are left for effects. The song's manifest states what the song
takes itself: its samples, its directory entries (one per sample, plus one per later start block of a
PWM pair), its song data and its echo buffer. The game's build adds its effects and stops when the total
does not fit. Whether effects get a fixed range or are placed after the song's data is open.

## The export is a deterministic zip

The zip holds a `manifest.json`, the BRR samples and directory entries from Krautrecker's encoder (so
the game plays what the composer heard), the song data, a rendered preview for builds that cannot run
the driver yet, and optionally the song's `.spc`. The manifest names the song format version, the port
interface version it needs, the Krautrecker version and title, the timer value per tick or a tempo map,
the loop point, the voices the song uses and `reservedSfxVoices`, the echo settings and the ARAM use.

The same project must give the same zip byte for byte: games keep the zip in git and hash what they
upload. So entries come in a fixed order with fixed timestamps and a fixed compression, which extends
rule 2 in [CLAUDE.md](../CLAUDE.md) from the compiler to the export. `npm run export -- song.json
out.zip` will sit beside `analyze`, so an agent can export without the browser. A feature the driver
cannot play yet produces a `Diagnostic` in the app and the command line, in line with rule 5; it is
never dropped silently.

## The driver is tested against the IR

The driver's test runs it in an SPC700 emulator on every demo song, logs its DSP writes per tick and
requires them to equal the IR's register writes. superdevkit compares its own sound the same way. The
SPC700 core itself can be checked opcode by opcode against the
[SingleStepTests SPC700 suite](https://github.com/SingleStepTests/spc700), and Mesen, which plays
`.spc` files headless, can serve as an outside reference. The driver also needs an SPC700 assembler;
one written in TypeScript keeps the toolchain at Node. superdevkit will need an SPC700 emulator too, so
a shared set of test logs (a song and its expected DSP writes per tick) could check all of them.
