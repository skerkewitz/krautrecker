import { emptyProject, newTrack, newZone } from '../defaults';
import { Arrangement, n, type ClipWriter, type TrackTable } from '../songWriter';
import type { Project } from '../types';
import { addSynth, bassBar, BAR, beat, chord, chords, drumDevice, HAT, HAT_OPEN, KICK, kitSamples, preset, SNARE } from './c64Kit';

/**
 * "Datasette Dreams": a slow, melancholic C64-style ballad in D minor. Detuned saws hold the
 * chords, a triangle harp arpeggiates beneath them, and the PWM lead sings legato with a slow,
 * bounded sweep, so the width is heard breathing on every long note.
 *
 * Voice plan (8 voices, no stealing): pad 3, PWM lead 2, harp 1, bass 1, drums 1 (kick, snare and
 * the noise hat share one voice, as on a SID drum channel).
 */

const TRACKS = {
  drums: ['trk_drums', 'dev_drums', 1],
  bass: ['trk_bass', 'dev_bass', 1],
  harp: ['trk_harp', 'dev_harp', 3],
  pad: ['trk_pad', 'dev_pad', 3],
  lead: ['trk_lead', 'dev_lead', 1],
} as const satisfies TrackTable;
type Song = Arrangement<typeof TRACKS>;

const DM = chord('D4', 'F4', 'A4');
const BB = chord('D4', 'F4', 'A#4');
const F = chord('C4', 'F4', 'A4');
const C = chord('C4', 'E4', 'G4');
const GM = chord('D4', 'G4', 'A#4');
const A = chord('C#4', 'E4', 'A4');

const ROOTS = new Map([
  [DM, n('D2')],
  [BB, n('A#1')],
  [F, n('F1')],
  [C, n('C2')],
  [GM, n('G1')],
  [A, n('A1')],
]);

const VERSE_1 = [DM, BB, F, C];
const VERSE_2 = [GM, BB, A, A];
const CHORUS_1 = [GM, C, F, BB];
const CHORUS_2 = [GM, A, DM, DM];

const BASS_VERSE: [number, number, number][] = [
  [0, 0, 0x74],
  [8, 7, 0x5c],
];
const BASS_CHORUS: [number, number, number][] = [
  [0, 0, 0x7a],
  [6, 0, 0x50],
  [8, 7, 0x66],
  [14, 0, 0x58],
];

function bass(c: ClipWriter, progression: number[][], pattern: [number, number, number][]): ClipWriter {
  progression.forEach((ch, i) => bassBar(c, i, ROOTS.get(ch)!, pattern));
  return c;
}

/** Half-time drums: kick on 1, snare on 3, hats on the eighths. */
function drums(c: ClipWriter, bar: number, full: boolean): void {
  const hits: [number, number, number][] = [[0, KICK, 0x7f]];
  for (const l of [2, 4, 6, 10, 12, 14]) hits.push([l, l === 14 && full ? HAT_OPEN : HAT, l % 4 === 0 ? 0x70 : 0x50]);
  hits.push([8, SNARE, 0x6c]);
  if (full) hits.push([11, KICK, 0x5c]);
  beat(c, bar, hits.sort((x, y) => x[0] - y[0]));
}

function arrange(): Song {
  const a = new Arrangement(TRACKS);
  const groove = a.clip('drums', 'Half time', BAR);
  drums(groove, 0, false);
  const grooveFull = a.clip('drums', 'Half time full', BAR);
  drums(grooveFull, 0, true);
  // The harp an octave under the pad: between the bass and the chords, clear of the lead.
  const harp = (name: string, prog: number[][]) => chords(a.clip('harp', name), prog, 0x70, -12);
  const pad = (name: string, prog: number[][]) => chords(a.clip('pad', name), prog, 0x5c);

  // Rewind: the chords alone, the harp comes in on bar 3. The pad clip is linked into Play.
  const padVerse1 = pad('Verse 1', VERSE_1);
  {
    const harpIn = a.clip('harp', 'Rewind');
    chords(harpIn, VERSE_1.slice(2), 0x60, -12, 2);
    a.scene('scn_rewind', 'Rewind', [[padVerse1], [harpIn]]);
  }

  const lead1 = a.clip('lead', 'Verse 1');
  lead1.phrase(0, 0, 'A5:8 F5:4 D5:4 F5:6 G5:2 F5:4 D5:4 C5:4 F5:4 A5:6 G5:2 G5:12 r:4', 0x74);
  a.scene('scn_play', 'Play', [[groove], [bass(a.clip('bass', 'Verse 1'), VERSE_1, BASS_VERSE)], [harp('Verse 1', VERSE_1)], [padVerse1], [lead1]]);

  // A legato note keeps its zone, so the climb to D6 takes a breath first: D6 re-keys on the C6
  // waveform instead of bending the C5 one past its clean range.
  const lead2 = a.clip('lead', 'Verse 2');
  lead2.phrase(0, 0, 'A#5:8 G5:4 D5:4 F5:6 G5:2 A#5:3 r:1 D6:4 C#6:8 A5:4 E5:4 A5:12 r:4', 0x74);
  a.scene('scn_side_a', 'Side A', [[groove], [bass(a.clip('bass', 'Verse 2'), VERSE_2, BASS_VERSE)], [harp('Verse 2', VERSE_2)], [pad('Verse 2', VERSE_2)], [lead2]]);

  // Chorus: the lead climbs an octave, the bass moves in eighths, the drums fill out.
  const lead3 = a.clip('lead', 'Chorus 1');
  lead3.phrase(0, 0, 'D6:4 A#5:4 G5:4 A#5:4 C6:6 A#5:2 G5:4 E5:4 F5:4 A5:4 C6:8 D6:6 C6:2 A#5:8', 0x78);
  a.scene('scn_side_b', 'Side B', [[grooveFull], [bass(a.clip('bass', 'Chorus 1'), CHORUS_1, BASS_CHORUS)], [harp('Chorus 1', CHORUS_1)], [pad('Chorus 1', CHORUS_1)], [lead3]]);

  const lead4 = a.clip('lead', 'Chorus 2');
  lead4.phrase(0, 0, 'D6:4 A#5:4 G5:4 D6:4 E6:6 C#6:2 A5:4 E6:4 F6:8 D6:4 A5:4 D6:12 r:4', 0x78);
  a.scene('scn_loading', 'Loading', [[grooveFull], [bass(a.clip('bass', 'Chorus 2'), CHORUS_2, BASS_CHORUS)], [harp('Chorus 2', CHORUS_2)], [pad('Chorus 2', CHORUS_2)], [lead4]]);

  // Tape hiss: no drums, no bass; long lead notes over the chords, so the PWM sweep is heard alone.
  {
    const lead = a.clip('lead', 'Long notes');
    lead.phrase(0, 0, 'F5:16 D5:16 F5:16 E5:12 r:4', 0x70);
    a.scene('scn_tape', 'Tape hiss', [[harp('Tape', VERSE_1)], [pad('Tape', VERSE_1)], [lead]]);
  }
  return a;
}

export function datasetteDreamsProject(): Project {
  let project = emptyProject();
  project.title = 'Datasette Dreams';
  project.author = 'Krautrecker demo';
  project.timing = { bpm: 92, linesPerBeat: 4, ticksPerLine: 6 };
  project.samples = kitSamples();
  const drums = drumDevice(110);
  drums.zones.push({
    ...newZone('smp_c64_gate_short', [HAT, HAT]),
    fixedPitch: 60,
    noise: 29,
    chokeGroup: 1,
    volume: 70,
    envelope: { attack: 15, decay: 7, sustainLevel: 0, sustainRate: 24 },
  });
  drums.zones.push({
    ...newZone('smp_c64_gate_long', [HAT_OPEN, HAT_OPEN]),
    fixedPitch: 60,
    noise: 29,
    chokeGroup: 1,
    volume: 60,
    envelope: { attack: 15, decay: 5, sustainLevel: 2, sustainRate: 20 },
  });
  project.devices = [drums];

  const triangle = preset('Triangle').wave;
  project = addSynth(project, 'dev_bass', 'Triangle bass', triangle, { mode: 'mono', volume: 40, priority: 200, envelope: { attack: 14, decay: 3, sustainLevel: 5, sustainRate: 10 } }, [24, 36]);
  project = addSynth(
    project,
    'dev_harp',
    'Harp',
    triangle,
    { mode: 'arp', arp: { rate: 2, direction: 'upDown', octaves: 1 }, volume: 30, priority: 150, pan: -20, echo: true, envelope: { attack: 15, decay: 5, sustainLevel: 2, sustainRate: 16 } },
    [36, 48],
  );
  project = addSynth(
    project,
    'dev_pad',
    'Detuned saws',
    preset('Detuned saws').wave,
    { mode: 'poly', maxVoices: 3, volume: 26, priority: 100, echo: true, surround: true, envelope: { attack: 8, decay: 2, sustainLevel: 5, sustainRate: 0 }, release: { mode: 'exp', rate: 16 } },
    [60],
  );
  const lead = preset('PWM lead');
  project = addSynth(
    project,
    'dev_lead',
    'PWM lead',
    lead.wave,
    {
      ...lead.device,
      mode: 'legato',
      legatoPortamento: 2,
      volume: 19,
      priority: 190,
      echo: true,
      pan: 10,
      pwm: { mode: 'bounded', start: 50, rate: 0.75, min: 25, max: 75 },
      vibrato: { depth: 0.2, rate: 30, delay: 30, fadeIn: 30 },
      release: { mode: 'linear', rate: 12 },
    },
    [60, 72, 84],
  );

  const names = new Map(project.devices.map((d) => [d.id, d.name]));
  project.tracks = Object.values(TRACKS).map(([id, deviceId]) => newTrack(names.get(deviceId)!, deviceId, id));
  const a = arrange();
  project.clips = a.clips;
  project.scenes = a.scenes;
  project.key = { root: 2, mode: 'minor' };
  const bars = (symbols: string[]) => symbols.map((symbol, i) => ({ line: i * BAR, symbol }));
  const chordsOf: Record<string, string[]> = {
    scn_rewind: ['Dm', 'Bb', 'F', 'C'],
    scn_play: ['Dm', 'Bb', 'F', 'C'],
    scn_side_a: ['Gm', 'Bb', 'A', 'A'],
    scn_side_b: ['Gm', 'C', 'F', 'Bb'],
    scn_loading: ['Gm', 'A', 'Dm', 'Dm'],
    scn_tape: ['Dm', 'Bb', 'F', 'C'],
  };
  for (const scene of project.scenes) scene.chords = bars(chordsOf[scene.id] ?? []);
  project.order = ['scn_rewind', 'scn_play', 'scn_side_a', 'scn_side_b', 'scn_loading', 'scn_play', 'scn_side_a', 'scn_tape'];
  project.loopOrderIndex = 1;
  project.hardware.echo = { delay: 6, feedback: 0x40, volumeL: 0x30, volumeR: 0x30, fir: [96, 16, 8, 4, 2, 1, 0, 0], writeEnabled: true };
  // Loudness lives in main volume, which acts after the voice mix is clamped to 16 bits.
  project.hardware.mainVolumeL = 120;
  project.hardware.mainVolumeR = 120;
  project.seed = 0xd47a;
  return project;
}
