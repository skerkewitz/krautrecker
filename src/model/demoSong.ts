import { int16ToBase64 } from '../util/base64';
import { mulberry32 } from '../util/prng';
import { emptyProject, newClip, newDevice, newScene, newTrack, newZone } from './defaults';
import { drumSample, RATE, toInt16, tuning, waveSample } from './demo';
import { FX_BY_LETTER } from './notes';
import type { Cell, CellNote, Clip, Device, Effect, Project, Sample, Scene, Slot } from './types';
import { NOTE_OFF } from './types';

/**
 * "Autobahn 16 bit", the demo song the app loads: a motorik krautrock piece in E dorian that
 * shows the tracker's SNES features in musical use. Two intro scenes play once, then five
 * scenes loop. The groove's one-bar clips (drums, hats, bass) are written once and linked into
 * every scene that plays them. Everything, samples included, is generated deterministically.
 *
 * Voice plan (8 voices, no stealing): drums 2, hats 1, bass 1, arp 1, pad 3 in the main groove;
 * the lead takes one pad voice in A', the FM bell (carrier + silent modulator) takes the arp's
 * voice and one pad voice in B.
 */

// ------------------------------------------------------------------ samples

/** Three detuned saws that loop seamlessly: 63, 64 and 65 cycles in 8192 samples (about 250 Hz). */
function stringsSample(): Sample {
  const n = 8192;
  const data = new Float64Array(n);
  for (const cycles of [63, 64, 65]) {
    for (let h = 1; h <= 14; h++) {
      const amp = 1 / h;
      for (let i = 0; i < n; i++) data[i] += amp * Math.sin((2 * Math.PI * h * cycles * i) / n);
    }
  }
  return {
    id: 'smp_strings',
    name: 'Strings',
    pcm: int16ToBase64(toInt16(data, 0.7)),
    sampleRate: RATE,
    targetRate: RATE,
    ...tuning(n / 64),
    loop: { enabled: true, start: 0 },
  };
}

/** A silent one-shot: under a noise voice it only decides how long the noise may sound. */
function gateSample(id: string, name: string, seconds: number): Sample {
  const rate = 8000;
  return {
    id,
    name,
    pcm: int16ToBase64(new Int16Array(Math.round(seconds * rate))),
    sampleRate: rate,
    targetRate: rate,
    rootNote: 60,
    fineTune: 0,
    loop: { enabled: false, start: 0 },
  };
}

function samples(): Sample[] {
  let phase = 0;
  return [
    waveSample('smp_saw_lo', 'Saw low', 128, 30, false),
    // Saw high plays up to G6 (8 semitones above its root): 9 harmonics stay below 16 kHz.
    waveSample('smp_saw_hi', 'Saw high', 32, 9, false),
    // The lead square plays up to A5 (10 semitones up): odd harmonics up to the 17th stay below 16 kHz.
    waveSample('smp_square', 'Square', 64, 17, true),
    waveSample('smp_sine', 'Sine', 64, 1, false),
    stringsSample(),
    drumSample(
      'smp_kick',
      'Kick',
      0.32,
      (t) => {
        const f = 48 + 140 * Math.exp(-t * 38);
        phase += (2 * Math.PI * f) / RATE;
        const click = t < 0.004 ? (1 - t / 0.004) * 0.6 : 0;
        return Math.sin(phase) * Math.exp(-t * 10) + click;
      },
      16000,
    ),
    (() => {
      const rnd = mulberry32(0x5a7e);
      return drumSample(
        'smp_snare',
        'Snare',
        0.22,
        (t) => (rnd() * 2 - 1) * Math.exp(-t * 20) * 0.8 + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 35),
        16000,
      );
    })(),
    gateSample('smp_gate_short', 'Gate short (noise)', 0.07),
    gateSample('smp_gate_long', 'Gate long (noise)', 0.38),
  ];
}

// ------------------------------------------------------------------ devices

const KICK = 36;
const SNARE = 38;
const HAT = 42;
const HAT_OPEN = 46;

function devices(): Device[] {
  const drums = newDevice('Drums', 'drum', [], 'dev_drums');
  drums.zones = [
    { ...newZone('smp_kick', [KICK, KICK]), fixedPitch: 60 },
    { ...newZone('smp_snare', [SNARE, SNARE]), fixedPitch: 60, volume: 112, chokeGroup: 2 },
  ];
  drums.maxVoices = 2;
  drums.priority = 220;
  drums.volume = 48;

  // Hi-hats from the noise generator. The silent one-shot under each zone sets the length.
  const hats = newDevice('Noise hats', 'drum', [], 'dev_hats');
  hats.zones = [
    { ...newZone('smp_gate_short', [HAT, HAT]), fixedPitch: 60, noise: 29, chokeGroup: 1, envelope: { attack: 15, decay: 6, sustainLevel: 1, sustainRate: 22 } },
    { ...newZone('smp_gate_long', [HAT_OPEN, HAT_OPEN]), fixedPitch: 60, noise: 29, chokeGroup: 1, envelope: { attack: 15, decay: 4, sustainLevel: 3, sustainRate: 19 } },
  ];
  hats.maxVoices = 1;
  hats.priority = 210;
  hats.volume = 36;
  hats.pan = 12;

  const bass = newDevice('Motor bass', 'mono', [newZone('smp_saw_lo')], 'dev_bass');
  bass.envelope = { attack: 15, decay: 5, sustainLevel: 3, sustainRate: 12 };
  bass.priority = 200;
  bass.volume = 52;

  const arp = newDevice('Arp', 'arp', [newZone('smp_saw_lo', [0, 71]), newZone('smp_saw_hi', [72, 127])], 'dev_arp');
  arp.arp = { rate: 6, direction: 'upDown', octaves: 2 };
  arp.envelope = { attack: 15, decay: 6, sustainLevel: 3, sustainRate: 14 };
  arp.priority = 150;
  arp.volume = 35;
  arp.pan = -22;
  arp.echo = true;

  const pad = newDevice('Strings', 'poly', [newZone('smp_strings')], 'dev_pad');
  pad.maxVoices = 3;
  pad.envelope = { attack: 7, decay: 2, sustainLevel: 5, sustainRate: 0 };
  pad.release = { mode: 'exp', rate: 18 };
  pad.priority = 100;
  pad.volume = 31;
  pad.surround = true;
  pad.echo = true;

  const lead = newDevice('Lead', 'legato', [newZone('smp_square')], 'dev_lead');
  lead.legatoPortamento = 0;
  lead.vibrato = { depth: 0.12, rate: 24, delay: 30, fadeIn: 24 };
  lead.release = { mode: 'linear', rate: 12 };
  lead.envelope = { attack: 13, decay: 7, sustainLevel: 7, sustainRate: 0 };
  lead.priority = 190;
  lead.volume = 25;
  lead.pan = 10;
  lead.echo = true;

  // FM bell: a silent sine modulates the audible sine on the voice above it (pitch modulation).
  // Its own envelope decays faster, so the bell starts bright and mellows.
  const bellMod = newDevice('Bell modulator', 'mono', [newZone('smp_sine')], 'dev_bellmod');
  bellMod.volume = 0;
  bellMod.envelope = { attack: 15, decay: 3, sustainLevel: 2, sustainRate: 9 };
  bellMod.priority = 230;

  const bell = newDevice('FM bell', 'mono', [newZone('smp_sine')], 'dev_bell');
  bell.pitchModSource = 'dev_bellmod';
  bell.envelope = { attack: 15, decay: 5, sustainLevel: 3, sustainRate: 11 };
  bell.release = { mode: 'exp', rate: 16 };
  bell.priority = 230;
  bell.volume = 47;
  bell.pan = -12;
  bell.echo = true;

  // Wind and riser: sustained noise with slow tremolo gusts.
  const wind = newDevice('Wind', 'mono', [{ ...newZone('smp_sine'), noise: 20 }], 'dev_wind');
  wind.envelope = { attack: 4, decay: 7, sustainLevel: 7, sustainRate: 0 };
  wind.release = { mode: 'exp', rate: 18 };
  wind.tremolo = { depth: 34, rate: 40, delay: 0 };
  wind.priority = 120;
  wind.volume = 34;
  wind.echo = true;

  return [drums, hats, bass, arp, pad, lead, bellMod, bell, wind];
}

// ------------------------------------------------------------------ tracks and clip helpers

/** The song tracks, top to bottom: [id, device, note columns of their clips]. */
const TRACKS = {
  drums: ['trk_drums', 'dev_drums', 2],
  hats: ['trk_hats', 'dev_hats', 1],
  bass: ['trk_bass', 'dev_bass', 1],
  arp: ['trk_arp', 'dev_arp', 3],
  pad: ['trk_pad', 'dev_pad', 3],
  lead: ['trk_lead', 'dev_lead', 1],
  bellMod: ['trk_bellmod', 'dev_bellmod', 1],
  bell: ['trk_bell', 'dev_bell', 1],
  wind: ['trk_wind', 'dev_wind', 1],
  // Tempo, main volume and echo automation only: a track without a device.
  cond: ['trk_cond', null, 1],
} as const satisfies Record<string, readonly [string, string | null, number]>;
type TrackKey = keyof typeof TRACKS;

const BAR = 16;
const LINES = 64;

const PITCH: Record<string, number> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
/** Note name to MIDI number: 'E2' = 40, 'C4' = 60. */
function n(name: string): number {
  const m = /^([A-G]#?)(\d)$/.exec(name);
  if (!m) throw new Error(`bad note ${name}`);
  return (Number(m[2]) + 1) * 12 + PITCH[m[1]];
}

/** Effect from its letter, e.g. fx('H', 0x10). */
function fx(letter: string, value: number): Effect {
  const type = FX_BY_LETTER[letter];
  if (!type) throw new Error(`bad effect ${letter}`);
  return { type, value };
}

/** Writes the cells of one clip. */
class ClipWriter {
  constructor(readonly clip: Clip) {}

  /** Writes into a cell, keeping what is there; effects fill the free effect columns. */
  put(line: number, col: number, cell: { note?: CellNote; volume?: number }, ...effects: Effect[]): this {
    const old: Cell = this.clip.cells[line][col] ?? {};
    const list = [...(old.fx ?? []).filter((e): e is Effect => !!e), ...effects];
    if (list.length > 2) throw new Error(`more than two effects in clip ${this.clip.name} at line ${line}`);
    const next: Cell = { ...old, ...cell };
    if (list.length) next.fx = list;
    this.clip.cells[line][col] = next;
    return this;
  }

  note(line: number, col: number, note: CellNote, volume?: number, ...effects: Effect[]): this {
    return this.put(line, col, volume === undefined ? { note } : { note, volume }, ...effects);
  }

  fx(line: number, col: number, ...effects: Effect[]): this {
    return this.put(line, col, {}, ...effects);
  }

  chord(line: number, notes: number[], volume: number, ...effects: Effect[]): this {
    notes.forEach((note, c) => this.note(line, c, note, volume, ...effects));
    return this;
  }

  off(line: number, cols: number): this {
    for (let c = 0; c < cols; c++) this.note(line, c, NOTE_OFF);
    return this;
  }
}

/** Collects the clips and scenes of the song. */
class Arrangement {
  readonly clips: Clip[] = [];
  readonly scenes: Scene[] = [];

  /** A new clip on a track. Its ID comes from the track and the clip name, so it stays stable. */
  clip(track: TrackKey, name: string, lines = LINES): ClipWriter {
    const [trackId, , columns] = TRACKS[track];
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const clip = newClip(trackId, name, lines, columns, `clp_${track.toLowerCase()}_${slug}`);
    this.clips.push(clip);
    return new ClipWriter(clip);
  }

  /** A scene of four bars; each entry puts a clip on its track, with optional slot overrides. */
  scene(id: string, name: string, slots: [ClipWriter, Partial<Omit<Slot, 'trackId' | 'clipId'>>?][]): Scene {
    const scene = newScene(
      name,
      LINES,
      slots.map(([w, mix]) => ({ trackId: w.clip.trackId, clipId: w.clip.id, ...mix })),
      id,
    );
    this.scenes.push(scene);
    return scene;
  }
}

// ------------------------------------------------------------------ musical material (E dorian)

/** Em, D/E, C/E, D/E over an E pedal: the harmonic loop of the whole piece. */
const PROG = [
  ['B3', 'E4', 'G4'],
  ['A3', 'D4', 'F#4'],
  ['G3', 'C4', 'E4'],
  ['A3', 'D4', 'F#4'],
].map((c) => c.map(n));

/** Motorik bass: driving eighths on the E pedal, with a turn at the end of each bar. */
const BASS: [number, string, number][] = [
  [0, 'E2', 0x7f],
  [2, 'E2', 0x50],
  [4, 'E3', 0x6c],
  [6, 'E2', 0x50],
  [8, 'E2', 0x7a],
  [10, 'E2', 0x50],
  [12, 'D3', 0x6c],
  [14, 'B2', 0x5c],
];

function motorik(c: ClipWriter, bar: number, snare = true): void {
  const b = bar * BAR;
  for (const l of [0, 4, 8, 12]) c.note(b + l, 0, KICK, l === 0 ? 0x7f : 0x70);
  if (snare) for (const l of [4, 12]) c.note(b + l, 1, SNARE, 0x6c);
}

function hats(c: ClipWriter, bar: number): void {
  const b = bar * BAR;
  for (let l = 0; l < BAR; l += 2) c.note(b + l, 0, l === 14 ? HAT_OPEN : HAT, l % 4 === 0 ? 0x7f : 0x58);
}

function bass(c: ClipWriter, bar: number, ...effects: Effect[]): void {
  for (const [l, name, vol] of BASS) c.note(bar * BAR + l, 0, n(name), vol, ...effects);
}

/** The snare build-up: retriggered snares getting louder, continued by effect memory (R00, A00). */
function snareRoll(c: ClipWriter): void {
  c.note(56, 1, SNARE, 0x38, fx('R', 0x03), fx('A', 0x10));
  for (const [l, v] of [
    [58, 0x48],
    [60, 0x58],
    [62, 0x68],
  ]) {
    c.note(l, 1, SNARE, v, fx('R', 0x00), fx('A', 0x00));
  }
}

/** The progression as a four-bar clip: one chord per bar, `voices` of its three notes, shifted by `shift`. */
function progression(c: ClipWriter, voices: number, volume: number, shift = 0, ...effects: Effect[]): ClipWriter {
  for (let bar = 0; bar < 4; bar++) c.chord(bar * BAR, PROG[bar].slice(3 - voices).map((x) => x + shift), volume, ...effects);
  return c;
}

/** A bell phrase on the FM pair: the carrier plays it, the silent modulator a tritone above (+6) for a metallic ring. */
function bellPhrase(a: Arrangement, name: string, phrase: [number, string][], volume: number, off: number): [ClipWriter, ClipWriter] {
  const mod = a.clip('bellMod', name);
  const bell = a.clip('bell', name);
  for (const [l, note] of phrase) {
    mod.note(l, 0, n(note) + 6, 0x7f);
    bell.note(l, 0, n(note), volume);
  }
  mod.note(off, 0, NOTE_OFF);
  bell.note(off, 0, NOTE_OFF);
  return [mod, bell];
}

// ------------------------------------------------------------------ the arrangement

function arrange(): Arrangement {
  const a = new Arrangement();

  // The loop material, written once and linked into every scene that plays it. The one-bar clips
  // repeat four times in a four-bar scene.
  const motorikBar = a.clip('drums', 'Motorik', BAR);
  motorik(motorikBar, 0);
  const eighths = a.clip('hats', 'Eighths', BAR);
  hats(eighths, 0);
  const motorBass = a.clip('bass', 'Motor', BAR);
  bass(motorBass, 0);
  const prog = progression(a.clip('arp', 'Prog'), 3, 0x6c, 12);
  // Tempo, main volume and echo as they are in the main sections, so each scene plays alone too.
  const cruise = a.clip('cond', 'Cruise');
  cruise.fx(0, 0, fx('F', 132), fx('W', 0x74));
  cruise.fx(1, 0, fx('E', 0x28), fx('B', 0x30));

  // Intro 1: wind rises out of silence, the strings swell in, the bell calls, the tempo picks up.
  {
    const cond = a.clip('cond', 'Fade in, speed up');
    // Main volume fades in: W sets the start, H slides, H00 continues the slide by effect memory.
    cond.fx(0, 0, fx('F', 100), fx('W', 0x10));
    cond.fx(1, 0, fx('H', 0x20), fx('E', 0x30));
    cond.fx(2, 0, fx('B', 0x50));
    for (let l = 3; l <= 9; l++) cond.fx(l, 0, fx('H', 0x00));
    cond.fx(10, 0, fx('W', 0x74));
    // Accelerando, one step per bar.
    cond.fx(16, 0, fx('F', 108));
    cond.fx(32, 0, fx('F', 116));
    cond.fx(48, 0, fx('F', 124));

    // Wind: noise whose clock rises (N), panned across by pan slides (L, then L00).
    const wind = a.clip('wind', 'Wind');
    wind.note(0, 0, n('C4'), 0x60, fx('N', 0x14));
    wind.fx(16, 0, fx('N', 0x16), fx('L', 0x10));
    for (let l = 17; l < 24; l++) wind.fx(l, 0, fx('L', 0x00));
    wind.fx(32, 0, fx('N', 0x18), fx('L', 0x01));
    for (let l = 33; l < 44; l++) wind.fx(l, 0, fx('L', 0x00));
    wind.fx(48, 0, fx('N', 0x1a));
    wind.note(58, 0, NOTE_OFF);

    // Strings: the first chord swells in on a GAIN linear increase (G C5) instead of its ADSR.
    const swell = a.clip('pad', 'Swell');
    swell.chord(0, PROG[0], 0x60, fx('G', 0xc5));
    swell.chord(32, PROG[1], 0x58);
    swell.chord(48, PROG[2], 0x58);

    const [mod, bell] = bellPhrase(
      a,
      'Calls',
      [
        [8, 'B5'],
        [20, 'G5'],
        [28, 'E5'],
        [40, 'F#5'],
        [52, 'D6'],
      ],
      0x70,
      60,
    );

    // The arp wakes up in the second half.
    const wake = a.clip('arp', 'Wake');
    wake.chord(32, PROG[1].map((x) => x + 12), 0x50);
    wake.chord(48, PROG[2].map((x) => x + 12), 0x60);
    a.scene('scn_dawn', 'Dämmerung', [[wake], [swell], [mod], [bell], [wind], [cond]]);
  }

  // Intro 2: the motor starts. Staccato bass (cut), hats from bar 2, snare roll into the loop.
  {
    const cond = a.clip('cond', 'Tempo up');
    cond.fx(0, 0, fx('F', 130), fx('B', 0x30));
    cond.fx(32, 0, fx('F', 132));
    const drums = a.clip('drums', 'Motor in');
    const hatsIn = a.clip('hats', 'Hats in');
    const staccato = a.clip('bass', 'Motor staccato');
    for (let bar = 0; bar < 4; bar++) {
      motorik(drums, bar, bar >= 2);
      if (bar >= 1) hats(hatsIn, bar);
      // The first two bars are clipped short by the cut effect (C02: release after 2 ticks).
      if (bar < 2) bass(staccato, bar, fx('C', 0x02));
      else bass(staccato, bar);
    }
    snareRoll(drums);
    const pad = a.clip('pad', 'Pad half');
    pad.chord(0, PROG[0], 0x50);
    pad.chord(32, PROG[1], 0x50);
    const arp = a.clip('arp', 'Prog half');
    arp.chord(0, PROG[0].map((x) => x + 12), 0x68);
    arp.chord(32, PROG[1].map((x) => x + 12), 0x68);
    a.scene('scn_motor', 'Motor', [[drums], [hatsIn], [staccato], [arp], [pad], [cond]]);
  }

  // A: the full groove, and the song's loop point.
  const pad3 = progression(a.clip('pad', 'Pad'), 3, 0x60);
  a.scene('scn_autobahn', 'Autobahn', [[motorikBar], [eighths], [motorBass], [prog], [pad3], [cruise]]);

  // A': a legato lead on top: chord tones on the beats, one portamento leap (P, P00), vibrato that
  // blooms on held notes, a short fall and a linear release. The pad thins to two voices and the
  // arp steps back under the lead (a slot volume, so the clip stays linked).
  {
    const pad2 = progression(a.clip('pad', 'Pad, 2 voices'), 2, 0x60);
    pad2.note(0, 2, NOTE_OFF);
    const lead = a.clip('lead', 'Überholspur');
    lead
      .note(0, 0, n('E5'), 0x70)
      .note(4, 0, n('G5'))
      .note(6, 0, n('F#5'))
      .note(8, 0, n('E5'))
      .note(12, 0, n('B4'))
      .note(14, 0, n('D5'))
      .note(16, 0, n('F#5'))
      .note(24, 0, n('A5'))
      .note(26, 0, n('G5'))
      .note(28, 0, n('F#5'))
      .note(30, 0, n('C5'))
      // The one deliberate glide: a fifth up from C5 to G5 (P20), continued by effect memory (P00).
      .note(32, 0, n('G5'), undefined, fx('P', 0x20))
      .fx(33, 0, fx('P', 0x00))
      .fx(34, 0, fx('P', 0x00))
      .note(40, 0, n('E5'))
      .note(44, 0, n('C5'))
      .note(46, 0, n('D5'))
      .note(48, 0, n('F#5'))
      .note(52, 0, n('A5'))
      .note(56, 0, n('E5'))
      // A short fall as the last note is let go (D18), then the linear release.
      .fx(61, 0, fx('D', 0x18))
      .note(62, 0, NOTE_OFF);
    a.scene('scn_lane', 'Überholspur', [[motorikBar], [eighths], [motorBass], [prog, { volume: 88 }], [pad2], [lead], [cruise]]);
  }

  // The exit before B: the groove once more; in the last bar the arp and one pad voice drop out,
  // and the snare doubles on the last off-beat as a small fill.
  {
    const fill = a.clip('drums', 'Motorik fill');
    for (let bar = 0; bar < 4; bar++) motorik(fill, bar);
    fill.note(62, 1, SNARE, 0x50);
    const arp = progression(a.clip('arp', 'Prog drop'), 3, 0x6c, 12).off(48, 3);
    const pad = progression(a.clip('pad', 'Pad drop'), 3, 0x60);
    pad.note(48, 2, NOTE_OFF);
    a.scene('scn_exit', 'Ausfahrt', [[fill], [eighths], [motorBass], [arp], [pad], [cruise]]);
  }

  // B: the same harmony moved up a fourth by slot transpose (so bass and strings sound in A
  // dorian from the same notes); the FM bell sings; the strings tremble.
  {
    const tremolo = progression(a.clip('pad', 'Tremolo'), 2, 0x60, 0, fx('T', 0x46));
    // Tremolo on every line: T46 at each chord, T00 (memory) in between.
    for (let l = 0; l < LINES; l++) if (l % BAR !== 0) for (const c of [0, 1]) tremolo.fx(l, c, fx('T', 0x00));
    const [mod, bell] = bellPhrase(
      a,
      'Melody',
      [
        [0, 'E5'], [6, 'A5'], [8, 'G5'], [12, 'E5'],
        [16, 'D5'], [20, 'E5'], [24, 'C5'], [28, 'D5'],
        [32, 'C5'], [38, 'F#5'], [40, 'E5'], [44, 'C5'],
        [48, 'D5'], [52, 'B4'], [56, 'A4'],
      ],
      0x74,
      62,
    );
    a.scene('scn_valley', 'Talfahrt', [[motorikBar], [eighths], [motorBass, { transpose: 5 }], [tremolo, { transpose: 5 }], [mod], [bell], [cruise]]);
  }

  // Breakdown: the drums stop, chords ring out on their long release, the echo swells and freezes
  // into a stutter, the arp wanders across and fades, and a noise riser leads back into the groove.
  {
    const stop = a.clip('bass', 'Stop');
    stop.note(0, 0, NOTE_OFF);
    // Echo: more feedback (B48), echo volume swell (Y10, then Y00), freeze (Z00) and release (Z01).
    const cond = a.clip('cond', 'Echo freeze');
    cond.fx(0, 0, fx('F', 132), fx('B', 0x48));
    cond.fx(1, 0, fx('E', 0x28), fx('Y', 0x10));
    for (let l = 2; l <= 4; l++) cond.fx(l, 0, fx('Y', 0x00));
    cond.fx(30, 0, fx('Z', 0x00));
    cond.fx(40, 0, fx('Z', 0x01));
    cond.fx(48, 0, fx('B', 0x30), fx('E', 0x28));

    // Strings: each chord is released early, so its long exponential tail rings into the gap.
    const tails = a.clip('pad', 'Tails');
    tails.chord(0, PROG[0], 0x58).off(10, 3);
    tails.chord(16, PROG[1], 0x58, fx('G', 0xc6)).off(28, 3);
    tails.chord(32, PROG[2], 0x58).off(42, 3);

    // A falling bell phrase whose echo gets frozen.
    const [mod, bell] = bellPhrase(
      a,
      'Fall',
      [
        [0, 'E6'],
        [4, 'D6'],
        [8, 'B5'],
        [12, 'A5'],
        [16, 'G5'],
        [24, 'E5'],
      ],
      0x6c,
      29,
    );

    // Arp: track pan moves it left, right and back (X); then a track volume fade (K02, K00).
    const wander = progression(a.clip('arp', 'Wander'), 3, 0x60, 12);
    wander.fx(0, 0, fx('X', 0x10));
    wander.fx(16, 0, fx('X', 0x70));
    wander.fx(32, 0, fx('X', 0x40));
    wander.fx(40, 0, fx('K', 0x02));
    for (let l = 41; l < 48; l++) wander.fx(l, 0, fx('K', 0x00));

    // Riser: noise whose clock climbs every two lines while it gets louder (A20, then A00).
    const riser = a.clip('wind', 'Riser');
    riser.note(48, 0, n('C4'), 0x18, fx('N', 0x10), fx('A', 0x20));
    for (let l = 49; l < 63; l++) {
      const step = l % 2 === 0 ? [fx('N', 0x10 + (l - 48))] : [];
      riser.fx(l, 0, ...step, fx('A', 0x00));
    }
    riser.note(63, 0, NOTE_OFF);
    const roll = a.clip('drums', 'Roll');
    roll.note(48, 0, KICK, 0x70);
    snareRoll(roll);
    a.scene('scn_silence', 'Funkstille', [[roll], [stop], [wander], [tails], [mod], [bell], [riser], [cond]]);
  }
  return a;
}

// ------------------------------------------------------------------ project

export function demoProject(): Project {
  const project = emptyProject();
  project.title = 'Autobahn 16 bit';
  project.author = 'Krautrecker demo';
  project.timing = { bpm: 132, linesPerBeat: 4, ticksPerLine: 6 };
  project.samples = samples();
  project.devices = devices();
  const names = new Map(project.devices.map((d) => [d.id, d.name]));
  project.tracks = Object.values(TRACKS).map(([id, deviceId]) => newTrack(deviceId ? names.get(deviceId)! : 'Conductor', deviceId, id));
  // The noise hats sit a little back in the mix.
  project.tracks.find((t) => t.id === TRACKS.hats[0])!.volume = 100;

  const a = arrange();
  project.clips = a.clips;
  project.scenes = a.scenes;
  // Harmony as stated intent: the song key, the B section's modulation and a marker per chord.
  // They change nothing in the sound; the editor and the musical checks read them.
  project.key = { root: 4, mode: 'dorian' };
  const bars = (symbols: string[]) => symbols.map((symbol, i) => ({ line: i * BAR, symbol }));
  const chords: Record<string, { line: number; symbol: string }[]> = {
    scn_dawn: [
      { line: 0, symbol: 'Em' },
      { line: 32, symbol: 'D/E' },
      { line: 48, symbol: 'C/E' },
    ],
    scn_motor: [
      { line: 0, symbol: 'Em' },
      { line: 32, symbol: 'D/E' },
    ],
    scn_autobahn: bars(['Em', 'D/E', 'C/E', 'D/E']),
    scn_lane: bars(['Em', 'D/E', 'C/E', 'D/E']),
    scn_exit: bars(['Em', 'D/E', 'C/E', 'D/E']),
    scn_valley: bars(['Am', 'G/A', 'F/A', 'G/A']),
    scn_silence: bars(['Em', 'D/E', 'C/E', 'D/E']),
  };
  for (const scene of project.scenes) scene.chords = chords[scene.id] ?? [];
  project.scenes.find((s) => s.id === 'scn_valley')!.key = { root: 9, mode: 'dorian' };
  project.order = ['scn_dawn', 'scn_motor', 'scn_autobahn', 'scn_lane', 'scn_exit', 'scn_valley', 'scn_silence'];
  project.loopOrderIndex = 2;
  project.hardware.echo = { delay: 7, feedback: 0x30, volumeL: 0x28, volumeR: 0x28, fir: [96, 16, 8, 4, 2, 1, 0, 0], writeEnabled: true };
  // Loudness lives in main volume, which acts after the voice mix is clamped to 16 bits.
  project.hardware.mainVolumeL = 116;
  project.hardware.mainVolumeR = 116;
  project.seed = 0x4b52;
  return project;
}
