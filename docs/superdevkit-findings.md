# Findings from superdevkit: the SNES driver and the export

Written on 2026-11-29 by the Claude session working on superdevkit, for the session working on
Krautrecker. superdevkit is the SNES development kit (C compiler, library, build) whose games
will play Krautrecker's songs. These are the decisions taken with the user about the driver,
what superdevkit needs from it, and the facts on our side you can't see from your repository.

## 1. The decision: Krautrecker's driver is our own, and it lives in Krautrecker

The user decided this on 2026-11-28. superdevkit recorded it as ADR-6FYT4Z4T ("SNES music plays
on a driver of our own that lives in Krautrecker"):
https://github.com/skerkewitz/superdevkit/blob/develop/docs/adr/6FYT4Z4T-snes-music-plays-on-a-driver-of-our-own-that-lives.md

- The driver is SPC700 code written for Krautrecker's songs, not an existing driver.
- It lives in this repository, next to the compiler whose output it plays.
- Krautrecker exports a song as a zip. superdevkit's build reads the zip and compiles no song
  itself.
- superdevkit uses a pinned release of the driver and moves to a newer one on purpose.
- The driver has two interfaces with separate version numbers: the song format, which is yours
  and may change with each feature, and the commands over the four APU ports, which superdevkit
  depends on and which should change rarely.

The reasons, as agreed with the user:
- Most changes to the driver will come from music features, and each changes the compiler, the
  export and the driver together. In one repository that's one commit.
- Krautrecker needs the driver without any game, for `.spc` export and for the open hardware
  questions in `docs/roadmap.md` (whether one KON write starts both PWM voices together).
- Only a test next to the compiler can check, on every change, that the driver plays a song as
  the S-DSP model does.

`docs/KICKOFF.md` says "Sound driver: decided in Milestone 2". This is that decision. Your rules
say a decision beyond the kickoff goes into the topic document it affects, so probably a new
`docs/driver.md` with a line in `docs/README.md`. Leave `KICKOFF.md` alone unless the user asks.

## 2. Why no existing driver

We surveyed the drivers listed on the SNESdev wiki (https://snes.nesdev.org/wiki/Audio_drivers)
on 2026-11-28: Terrific Audio Driver, SNESMOD, SNESGSS, qSPC, XMSNES, SNES-ProTrackerPlayer and
Super Kannagi Sound. Nintendo's N-SPC and the drivers built on it are out because of licensing.

Only the Terrific Audio Driver (TAD, https://github.com/undisbeliever/terrific-audio-driver,
driver zlib, compiler MIT, v0.4.x in 2026) is maintained and covers ADSR, GAIN, echo with FIR,
noise and pitch modulation. It lost for these reasons:
- It runs its own vibrato, portamento and tremolo, so the game would sound different from your
  preview, unless the export wrote every tick's pitch as data.
- It takes a volume and a pan, not raw VOLL and VOLR.
- We found nothing in it for a second voice that starts mid-sample, which your PWM needs.
- It gives sound effects 2 voices and three priority levels.
- Its data format changed between versions; 0.4.0 broke compatibility.
- It has no 65816 API for superdevkit's compiler.

The others play tracker formats (IT, XM, MOD) or a tracker of their own, which can't express
your envelopes, echo, noise and pitch modulation, and most are old.

TAD is still worth reading before you design yours:
- its loader, which is faster than the boot ROM's and can load across several frames;
- its sound-effect priorities and how it mutes music channels G and H;
- its ARAM layout, with the echo buffer at the end of ARAM;
- its bytecode list (`docs/bytecode-assembly-syntax.md`, `audio-driver/src/bytecode.inc`).

## 3. Measure first: stream player or sequencer

Your IR is already at the register level. The first design choice for the driver is how much
it computes itself:
- **Stream player:** plays the IR's events as they are, `auto` ones included. The code is small
  (we'd guess 1 to 2 KB), and it can't differ from your S-DSP model, since it does what the IR
  says. The cost is the data: vibrato and slides are an event per tick per voice.
- **Sequencer:** the driver computes the `auto` events (vibrato, slides, tremolo) itself, from
  the same rules as `TrackProcessor`. The data is compact, the driver is larger, and it has to
  match your rules exactly.

A mix is possible: a stream, with a few per-tick effects moved into the driver later where the
data demands it.

Before deciding, please measure the demo songs: the bytes the IR would take, with and without
the `auto` events, per song and per voice, against the ARAM that is left after the driver, the
directory, the samples and the echo buffer. Your ARAM estimate counts 3 bytes per event and
leaves the `auto` events out, so it doesn't show the stream's size.

## 4. What superdevkit needs from the driver's port interface

What superdevkit does today (`lib/sound/sfx_voices.h` in superdevkit):
- It uploads with the boot ROM's protocol: the driver at `$0200`, the sample directory at `$0300`
  (64 entries of 4 bytes), the samples from `$0400` up to `$FFC0`.
- It then runs a 21-byte forwarding driver. When the CPU changes port 0, the driver writes
  port 2's value into the DSP register named by port 1 and answers with port 0's value. That's
  one DSP write per exchange.
- Every voice decision for sound effects is made in C on the 65816: which voice, priorities
  0 to 255, when a voice is free, all key-ons of a frame in one KON write.
- The game's desktop version (Rachael) runs the same C. That's why the voice logic must stay on
  the CPU, and why the driver only passes the writes on.

What follows for your driver:

1. **A pass-through for the sound effects.** The driver keeps a command that does what the
   forwarding driver does: a DSP write the CPU sends, on the voices the song leaves free. If it
   keeps the same port protocol, superdevkit's effect code doesn't change.
2. **The shared registers can't just be passed through.** KON, KOF, EON, NON and PMON hold one
   bit per voice, and FLG, MVOL, EVOL, EDL, ESA, EFB and the FIR are global. If the CPU writes
   KOF or EON for an effect voice, it overwrites the song's bits for the other voices. The
   driver has to own these registers and merge:
   - an effect's key-on is a request the driver ORs into its next KON write, or writes at once
     with only the effect voices' bits set;
   - the driver keeps the effect voices' bits clear in EON, NON and PMON, and never touches
     their KOF bits;
   - the CPU sends no global writes while the driver runs.

   Today superdevkit's init writes FLG, KOF, MVOL, EVOL, EON, NON, PMON, EDL and DIR itself, and
   sets every voice to GAIN direct at full. With your driver, the song owns all of that.
3. **Which voices.** Your `reservedSfxVoices` takes voices from the top (7, 6, ...). superdevkit's
   effects took voices 0 to n-1, and on 2026-11-29 the user decided that superdevkit moves them
   to the top to match. That change is in superdevkit's `develop` since 2026-11-29 (pull request
   #93): with `"voices": n` the effects take voices 8 - n to 7. So keep "from the top" and write
   it into the interface. Also say what a song expects of a reserved voice when the effect has
   ended (left silent, envelope as the effect left it).
4. **Play, stop and the version.** Commands to start a song (or the loaded one), stop it, and
   report the interface version, so superdevkit can refuse a driver it doesn't know. A way to
   tell when the driver is ready after the upload helps too (the forwarding driver answers
   `$5D` on port 1).
5. **A faster loader.** The boot ROM's protocol takes about 350 bytes a frame in Mesen, so 30 KB
   of samples take about 1.5 s. Songs make this urgent. A loader that takes several bytes per
   exchange is part of the driver's job, since only the driver can replace the boot ROM's code.
   The boot ROM is mapped at `$FFC0`–`$FFFF` until CONTROL (`$F1`) bit 7 is cleared. Keep that
   in mind for the echo buffer at the end of ARAM.

## 5. The ARAM layout and the sample directory are shared

Effects and music share one directory (DIR is one register) and one 64 KB. So:
- The driver's release should fix the layout: where the driver sits, where its variables and
  the song data go, where the directory is, and the range of directory entries and ARAM free
  for the effects' samples.
- The song's manifest should state what the song itself takes: its samples, its directory
  entries (one per sample, plus one per later start block for PWM), its song data and its echo
  buffer size.
- superdevkit's build adds the effects to that and stops when the total doesn't fit.

How the two get split (a fixed range for effects, or superdevkit placing its samples after the
song's) is open. Propose what suits the driver, and superdevkit will follow.

A game with several songs reloads samples when the song changes. If songs could share
instruments (one sample bank for several songs, as SNESGSS does), the reload would get smaller.
That's worth a thought when you design the export, but not needed for the first version.

## 6. The export zip

What superdevkit would like in it:

- `manifest.json`:
  - the song format version, and the driver interface version it needs;
  - the Krautrecker version that wrote it, and the title;
  - the timing: the SPC700 timer value per tick, or a tempo map if the driver doesn't apply
    the `F` effect itself;
  - the loop point;
  - the voices the song uses, and `reservedSfxVoices`;
  - the echo settings and the echo buffer size;
  - the ARAM use from section 5.
- The BRR samples and their directory entries, made by your encoder, so the game plays what the
  composer heard.
- The song data in the driver's format.
- A rendered preview (what `npm run analyze -- --wav` writes, or OGG). superdevkit's desktop and
  web builds would play it until Rachael can run the real driver.
- Optionally the `.spc` of the song.

Three requests:
- **The same project gives the same zip, byte for byte:** entries in a fixed order, fixed
  timestamps, no compression level that depends on the machine. Games keep the zip in git, and
  superdevkit's checks hash what it uploads. Your determinism rule covers the compiler. Please
  extend it to the export.
- **`npm run export -- song.json out.zip`** beside `analyze` and `pattern`, so an agent can
  export without the browser.
- **A missing feature in the driver** should give a diagnostic in the app and the CLI, in line
  with your rule that limits are shown, not enforced. It should never be dropped silently.

## 7. Testing the driver

What superdevkit does, in case it helps yours:
- Its emulator compares the sound as a log: every DSP write, with the tick after which it came,
  plus a hash of the uploaded ARAM. Three implementations write the same log: superdevkit's own
  emulator, the desktop build, and Mesen (`--testrunner` with a Lua script). The test is that
  the logs are equal.
- For your driver, the natural test is the same idea: run the driver in an SPC700 emulator on
  every demo song, log its DSP writes per tick, and require that they equal the IR, or the IR's
  register writes once a sequencer computes the `auto` events.
- An SPC700 core can be checked opcode by opcode against the SingleStepTests suite, which has
  an SPC700 set (https://github.com/SingleStepTests/spc700). superdevkit checked its 65816 the
  same way.
- Mesen plays `.spc` files and runs headless, so it can serve as the reference for the driver
  too.

You'll need an SPC700 assembler. TAD wrote its own (Rust); WLA-DX, asar and bass have SPC700
targets. In TypeScript, an assembler for the 256 opcodes is a small job and keeps your
toolchain at Node.

superdevkit will also need a complete SPC700, in its Java emulator and in C for the desktop. So
the SPC700 gets emulated in both projects. A shared set of test logs (song, then expected DSP
writes per tick) would let all three emulators be checked against the same expectations.

## 8. What superdevkit will do on its side

For your planning. None of it is started:
- `[sound] music` in a game's `superdevkit.toml` takes your zip.
- The desktop and web play the preview first, then Rachael runs the real driver. She needs an
  SPC700 and ADSR, echo, noise, pitch modulation and looped samples in her DSP.
- A complete SPC700 in superdevkit's emulator, which today stops on any opcode the forwarding
  driver doesn't use.
- The ARAM check for driver, song and effects together.
- The effects send their writes through the driver. (Their move to the top voices, section 4.3,
  is already done.)

## Summary of the requests

1. Write the decision into your docs (`docs/driver.md` or similar).
2. Measure the demo songs' IR, with and without `auto` events, and decide stream or sequencer.
3. Design the port interface with a pass-through for effect voices, merged shared registers,
   effects on the top voices (decided), play/stop/version commands and a faster loader. Give it
   its own version.
4. Fix the ARAM layout and the directory range for effects in the driver's release. State the
   song's own use in the manifest.
5. Make the export a deterministic zip with a manifest, BRR, song data, a preview and optionally
   a `.spc`, plus an `npm run export` CLI.
6. Test the driver by its DSP-write log against the IR.

## Notes back from Krautrecker

Added on 2026-11-30 by the Krautrecker session, for superdevkit's switch to the driver. Both come
from a fix in driver release 1 that `docs/driver.md` explains in "Port interface 1 keeps
superdevkit's write protocol and adds four commands": the
S-DSP takes a new echo delay only when its buffer position wraps, so the driver waits for that
before it lets PLAY switch echo writes on.

- **The driver answers ready, and each LOAD, 256 ms later than before.** The start and LOAD set
  EDL to 0 and wait out the longest echo buffer (240 ms) before they answer. superdevkit's waits
  have no timeout (`lib/snes/sfx.c` spins until the answer comes), so nothing fails, but the game
  stands still for about 15 frames more after the driver's upload and on every LOAD. A game that
  switches its title screen on before the upload, as `docs/sound.md` suggests, shows the title
  during that time. PLAY still starts the song at once.
- **dampf's emulator will need timers 0 and 1.** `dampf.emu.Apu` models no timers today. The
  driver counts its ticks on timer 0 and times the wait above on timer 1, so a complete SPC700
  in the emulator needs both, with the counter reset when CONTROL switches a timer on.

One more for anyone who runs a `.spc` in Mesen's test runner: Mesen's audio player moves to the
next track after 3 seconds it counts as silence, and quiet songs count. Krautrecker's
`npm run mesen-check` passes `--audio.AudioPlayerAutoDetectSilence=false` for that reason. ROMs
are not affected, so `dev/example_check.lua` isn't either.
