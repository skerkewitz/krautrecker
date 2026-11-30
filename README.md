# Krautrecker

Krautrecker is a browser-based music tracker for composing SNES music. You write with high-level
instruments (multisampled sampler devices with mono, legato, poly, arpeggio and drum modes), and a
compiler turns the song into low-level data for the 8 hardware voices of the SNES sound chip. What you
hear is always that compiled data, played by a model of the S-DSP running in an AudioWorklet.

This is the Milestone 1 prototype described in [docs/KICKOFF.md](docs/KICKOFF.md). It opens with the
demo song "Autobahn 16 bit", a motorik krautrock piece built from synthesized samples that uses the
tracker's SNES features in musical context: noise hi-hats, an FM bell made with pitch modulation, long
string releases, echo swells and freezes, a tempo-ramping intro and a key change by track transpose.
Its source, [src/model/demoSong.ts](src/model/demoSong.ts), is commented section by section.

Three more demos are original tunes in the style of C64 games, written to show the synth devices: the
PWM lead on two voices and detuned saws. "Kernal Panic" is a fast action tune with 1-tick chord
arpeggios, "Datasette Dreams" a slow ballad, and "Sprite Run" an upbeat tune with a PWM bass. ☰ →
**Demo: …** loads any of them. They live in [src/model/demos/](src/model/demos/), listed in its
`index.ts`, and share the drum kit and synth helpers of `c64Kit.ts`.

## Run it

You need Node.js 22 or newer.

```sh
npm install
npm run dev        # development server at http://localhost:5173
npm test           # unit tests (Vitest)
npm run build      # type check + static build into dist/
npm run preview    # serve the static build
```

The build is a plain static site and runs from any static host. Web MIDI needs HTTPS (or localhost) and
works in Chrome, Edge and Firefox; Safari has no Web MIDI, and the app runs without it.

On Windows, run the tests from a path with an upper-case drive letter (`D:\...`, not `d:\...`).
Vitest 5 loads modules twice under a lower-case drive path and every suite fails with
"Cannot read properties of undefined (reading 'config')".

## Releases go to GitHub Pages

Every push and pull request runs the tests, the type check and the build on GitHub
([.github/workflows/ci.yml](.github/workflows/ci.yml)). A release is a version tag: pushing `v1.2.3`
checks that it matches the version in `package.json`, runs the same checks and publishes the build at
https://skerkewitz.github.io/krautrecker/ ([.github/workflows/pages.yml](.github/workflows/pages.yml)).

```sh
npm version 0.3.0 --no-git-tag-version   # bump package.json and package-lock.json
git commit -am "Bump version to 0.3.0"
git tag v0.3.0
git push origin main v0.3.0
```

The repository needs two settings once: Settings → Pages → Source set to **GitHub Actions**, and in
Settings → Environments → `github-pages` a deployment rule that allows tags matching `v*`, because
the environment accepts only the default branch until told otherwise. To redeploy a release by hand,
run the release workflow on its tag: pick the tag under "Use workflow from", or run
`gh workflow run pages.yml --ref v0.3.0`. Run on a branch, it builds but the environment rejects the
deploy, so only tagged releases are ever published.

## Using it

The window is laid out like VS Code, with every area in its own island. The editor sits in the
middle. The activity bar on the far left opens the Devices, Samples, Song (order list) and Hardware
views in the left sidebar, and its ☰ menu holds the file commands, the keyboard shortcuts and the
style guide. The bottom panel holds the piano roll, voice
usage, ARAM use, diagnostics and comments, and the right sidebar shows the compiled IR. Ctrl+B, Ctrl+J and Ctrl+Alt+B
show or hide the left sidebar, the panel and the IR view, and the gap between two islands can be dragged to resize them.

A song has tracks, clips and scenes. A track plays one device for the whole song. A clip holds one
track's notes and has its own length; in a longer scene it loops, so a one-bar drum clip fills a
four-bar scene. A scene plays one clip per track, and the order list (the Song view) arranges scenes.
A clip can play in several scenes: it is then linked (⛓ and the number of scenes in the track header),
and editing it changes all of them; the ⛓ button gives the current scene its own copy. The track
header's V, P and T set the volume, pan and transpose this scene starts the track with; values that
differ from the track's own are highlighted. **M** and **S** on every track mute or solo it for the
whole song (Ctrl-click on S solos that track alone), and **Unmute all** and **Unsolo all** in the toolbar
clear them. In the Song view, **Linked copy** duplicates a scene with
the same clips and **Copy** with copies of them.

Tabs above the editor switch between three views (Alt+1 to Alt+3). The app opens on **Song**, with
every sidebar closed; Ctrl+B, Ctrl+J and Ctrl+Alt+B open them. **Song** shows the order list as a
timeline with every clip, the chords, keys, loop and tempo; click the ruler to play from a bar, and
move, insert or remove sections with the buttons above it. **Scenes** shows the grid of tracks and
scenes: click a cell to select it and edit it in the panel on the right, double-click (or Enter) to open
it in the tracker, drag a clip onto another cell of its track to link it there (with Alt or Ctrl to copy
it), and press Delete to empty a cell. **Tracker** edits one scene.

The **Piano roll** sits in the bottom panel (Alt+4), under whichever view is open, and edits the
selected clip as notes: click to draw a note (drag to stretch it), drag a note to move it or its right
edge to change its length, double-click or Delete removes it, and the arrow keys nudge the selected
note. The lanes below set velocity and pan (Alt-click clears a value), and effects show as tags on their
notes. A drum track folds to one row per zone; "fold" does the same for any track.

The tracker works like FastTracker 2 or Renoise; lines that repeat a shorter clip are dimmed. ☰ → Keyboard shortcuts lists all keys; the most important ones:

| Key | Action |
| --- | --- |
| Z…M, Q…P (two piano rows) | enter a note; works by key position, so QWERTZ and AZERTY behave like QWERTY |
| 1 / ^ (key left of 1) | note off / note cut |
| Esc | toggle edit mode (off: keys only play the device) |
| Space, Shift+Space, Enter | play song / play scene / play from cursor |
| Shift+arrows, Ctrl+C/X/V | select, copy, cut, paste |
| Ctrl+Z, Ctrl+Y | undo, redo |

Each note column has six fields: note, volume (`00`–`7F`), pan (`00`–`7F`, `40` is centre), note delay
in ticks, and two effect columns. An effect is a letter plus one hex byte and acts on the line it is
on; for slides and other continuous effects, `00` repeats the last value, so you continue a slide by
writing its letter with `00` on the next lines. With the cursor on an effect field, the scene bar
explains that effect.

| Group | Letters |
| --- | --- |
| Note | `U`/`D` pitch slide, `P` portamento, `V` vibrato, `T` tremolo, `A` volume slide, `L` pan slide, `C` cut, `R` retrigger, `G` switch to a GAIN envelope, `N` noise on/off |
| Track | `M` track volume, `K` track volume slide, `X` track pan |
| Song | `F` tempo, `W` main volume, `H` main volume slide, `E` echo volume, `Y` echo volume slide, `B` echo feedback, `Z` echo freeze |

Devices also offer long releases, a raw GAIN envelope, tremolo, vibrato fade-in, fine tune, surround
and pitch modulation, and each zone can play the chip's noise generator instead of its sample.
**New synth…** in the Devices view creates a synth instead of a sampler: pick a preset, then shape the
sound in its Oscillator section (wave, pulse width, brightness and a second oscillator with octave,
level and detune). The synth plays generated waveforms, one per octave, so it needs no samples; detune
makes them much larger, which the ARAM meter shows. The Song
view sets the loop point where playback continues after the end.

You can also write down the harmony you intend and leave notes; neither changes the sound. The **Key**
button in the scene bar sets the song key and, for a modulation, a scene's own key. Ctrl+K (or a
double-click in the chord lane left of the first track) sets a chord marker such as `Em` or `D/E` at the
cursor line; it holds until the next marker, also into the following scenes, and symbols Krautrecker
cannot read are kept but underlined in red. With the cursor on a note, the scene bar shows its scale
degree and how it relates to the chord. Ctrl+M comments the cell under the cursor and Ctrl+Alt+M the
whole line; commented cells get a blue corner mark, and the Comments tab in the bottom panel lists every
comment and jumps to it. Clearing the text removes a marker or comment.

The project autosaves to the browser (IndexedDB). ☰ → **Save** downloads it as a single `.json` file with
the samples inside; ☰ → **Open** loads one back.

## Command-line tools

Three commands let you check and edit a song without opening the app. All three take a saved project file,
`demo` for the song the app opens with, or `demo:<id>` for any demo (`autobahn`, `kernal-panic`,
`datasette-dreams`, `sprite-run`).

```sh
npm run analyze -- song.json                  # report: levels, clipping, balance, tuning, voices
npm run analyze -- demo --json                # the full result as JSON
npm run analyze -- demo:sprite-run            # one of the C64-style demos
npm run analyze -- song.json --wav mix.wav --stems stems/
npm run pattern -- export song.json "Verse" verse.txt
npm run pattern -- import song.json "Verse" verse.txt --out song2.json
npm run size -- song.json demo:kernal-panic   # song data per driver design, against free ARAM
```

`analyze` renders the song through the same compiler and S-DSP model the app plays, once through the
intro and once through the loop, and reports each order entry and each track: RMS and peak level,
clipping (including clipping inside the DSP's voice mix, which the output level does not show), share
of the mix, energy in four frequency bands with a hint where two tracks crowd the same band, and how
far each track's notes are from equal temperament in cents. It also lists voice usage, diagnostics, the
key and chords, and line comments. `--wav` writes the mix and `--stems` one file per track (stereo,
16-bit, 32 kHz); the stems add up to the mix.

`pattern` converts a scene (by ID or name) to and from pattern text, a tracker-style text form with
one line per scene line, such as `00 | C-4 70 .. . P20 ... | OFF .. .. . ... ... |`; the format is
described at the top of [src/io/patternText.ts](src/io/patternText.ts). Export writes the scene as it
plays, with every clip looped to the scene length. Import replaces the scene's content: a track whose
cells changed gets a new clip of its own, so other scenes that shared its clip stay as they were. The
tracker uses the same text for the system
clipboard, so Ctrl+C in the editor gives you text you can paste anywhere, and Ctrl+V accepts it back.

`npm run export -- <project.json | demo:id> out.zip` writes what a game's build needs: the sound
driver, the song in its format, the samples, a manifest, a WAV preview and a `.spc`. **Export for
SNES** in the menu downloads the same zip. [docs/driver.md](docs/driver.md) describes its contents.

`npm run mesen-check -- <Mesen.exe> [project.json | demo:id ...]` plays each song's `.spc` in the
emulator Mesen and in Krautrecker's own, and reports the first DSP write where they differ. Without
songs it checks every demo ([docs/driver.md](docs/driver.md)).

For work on the SPC700 core, `npm run spc700-tests -- <dir> --download` fetches the SingleStepTests
suite into a directory and runs all 256,000 cases ([docs/spc700-emulator.md](docs/spc700-emulator.md)).

`size` compiles each song it is given and reports how many bytes its song data would take on the SNES,
for a pure stream player and for drivers that compute arps, modulation or PWM pairs themselves, next to
the ARAM left after driver, samples and echo buffer. [docs/driver.md](docs/driver.md) explains what the
numbers are for.

## Where to read next

- [docs/KICKOFF.md](docs/KICKOFF.md): the product brief and the source of truth for scope.
- [docs/README.md](docs/README.md): how each part works and why, one document per topic (song model,
  effects, compiler, DSP, views, piano roll and more).
- [CLAUDE.md](CLAUDE.md): the rules every change must follow.

## License

Krautrecker is released under the [MIT License](LICENSE).
