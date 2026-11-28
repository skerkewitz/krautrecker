import { emptyProject, newTrack } from '../defaults';
import { Arrangement, n, type ClipWriter, type TrackTable } from '../songWriter';
import type { Project } from '../types';
import { addSynth, bassBar, BAR, beat, chord, chords, drumDevice, hatDevice, hats16, KICK, kitSamples, preset, SNARE } from './c64Kit';

/**
 * "Sprite Run": an upbeat C64-style tune in C major that turns the roles around. The PWM is in the
 * bass, a syncopated pulse whose width sweeps fast between narrow and square; a detuned saw plays
 * the lead, and a square arpeggio steps through the chords between them.
 *
 * Voice plan (8 voices, no stealing): drums 1, hats 1, PWM bass 2, arp 1, detuned lead 1.
 */

const TRACKS = {
  drums: ['trk_drums', 'dev_drums', 1],
  hats: ['trk_hats', 'dev_hats', 1],
  bass: ['trk_bass', 'dev_bass', 1],
  arp: ['trk_arp', 'dev_arp', 3],
  lead: ['trk_lead', 'dev_lead', 1],
} as const satisfies TrackTable;
type Song = Arrangement<typeof TRACKS>;

// Voicings that keep the arpeggio between C4 and B4: above the bass's octave jumps, below the lead.
const C = chord('C4', 'E4', 'G4');
const G = chord('D4', 'G4', 'B4');
const AM = chord('C4', 'E4', 'A4');
const F = chord('C4', 'F4', 'A4');

const ROOTS = new Map([
  [C, n('C2')],
  [G, n('G2')],
  [AM, n('A2')],
  [F, n('F2')],
]);

const A1 = [C, G, AM, F];
const A2 = [C, G, F, G];
const B1 = [AM, F, C, G];
const B2 = [AM, F, G, G];

/** Syncopated sixteenths: the root, a push before the beat, octave jumps and the fifth. */
const BOUNCE: [number, number, number][] = [
  [0, 0, 0x7f],
  [3, 0, 0x5c],
  [6, 12, 0x6c],
  [8, 0, 0x78],
  [10, 0, 0x58],
  [11, 12, 0x5c],
  [14, 7, 0x6c],
];
/** Quarter notes, so the PWM sweep of each note is heard. */
const QUARTERS: [number, number, number][] = [
  [0, 0, 0x7f],
  [4, 12, 0x68],
  [8, 7, 0x70],
  [12, 12, 0x68],
];

const GROOVE: [number, number, number][] = [
  [0, KICK, 0x7f],
  [4, SNARE, 0x70],
  [7, KICK, 0x5c],
  [8, KICK, 0x78],
  [12, SNARE, 0x70],
];
const GROOVE_B: [number, number, number][] = [
  [0, KICK, 0x7f],
  [4, SNARE, 0x70],
  [6, KICK, 0x60],
  [8, KICK, 0x78],
  [11, SNARE, 0x50],
  [12, SNARE, 0x70],
];
const FILL: [number, number, number][] = [
  [0, KICK, 0x7f],
  [4, SNARE, 0x70],
  [8, SNARE, 0x60],
  [9, SNARE, 0x64],
  [10, SNARE, 0x68],
  [12, KICK, 0x7f],
  [14, SNARE, 0x78],
  [15, SNARE, 0x7f],
];

function bass(c: ClipWriter, progression: number[][], pattern: [number, number, number][], firstBar = 0): ClipWriter {
  progression.forEach((ch, i) => bassBar(c, firstBar + i, ROOTS.get(ch)!, pattern));
  return c;
}

function arrange(): Song {
  const a = new Arrangement(TRACKS);
  const groove = a.clip('drums', 'Groove', BAR);
  beat(groove, 0, GROOVE);
  const grooveB = a.clip('drums', 'Groove B', BAR);
  beat(grooveB, 0, GROOVE_B);
  const hats = a.clip('hats', 'Eighths', BAR);
  hats16(hats, 0, 14, 2);
  const arpA1 = chords(a.clip('arp', 'A1'), A1, 0x70);
  const arpA2 = chords(a.clip('arp', 'A2'), A2, 0x70);
  const bassA1 = bass(a.clip('bass', 'A1'), A1, BOUNCE);
  const bassA2 = bass(a.clip('bass', 'A2'), A2, BOUNCE);

  // Title: the PWM bass alone for two bars, then drums and the arpeggio, hats in the last bar.
  {
    const drums = a.clip('drums', 'Title');
    beat(drums, 2, GROOVE);
    beat(drums, 3, FILL);
    const hatsIn = a.clip('hats', 'Title');
    hats16(hatsIn, 3, 14, 2);
    a.scene('scn_title', 'Title', [[drums], [hatsIn], [bassA1], [chords(a.clip('arp', 'Title'), A1.slice(2), 0x70, 0, 2)]]);
  }

  const lead1 = a.clip('lead', 'Level 1');
  lead1.phrase(0, 0, 'E5:2 G5:2 C6:6 B5:2 G5:4 D6:4 B5:4 G5:4 D5:4 C6:2 B5:2 A5:4 E5:4 A5:4 F5:4 A5:4 C6:8', 0x78);
  a.scene('scn_level1', 'Level 1', [[groove], [hats], [bassA1], [arpA1], [lead1]]);

  const lead2 = a.clip('lead', 'Level 2');
  lead2.phrase(0, 0, 'E6:2 D6:2 C6:4 G5:4 E5:4 D5:2 G5:2 B5:4 D6:4 B5:4 C6:4 A5:4 F5:4 A5:4 G5:4 B5:4 D6:8', 0x78);
  a.scene('scn_level2', 'Level 2', [[groove], [hats], [bassA2], [arpA2], [lead2]]);

  // Bonus and Boss: the minor turn, with a syncopated lead and a busier kick.
  const lead3 = a.clip('lead', 'Bonus');
  lead3.phrase(0, 0, 'A5:3 C6:3 E6:2 D6:2 C6:2 A5:4 F5:3 A5:3 C6:2 A5:4 F5:4 G5:3 C6:3 E6:2 D6:4 C6:4 B5:4 D6:4 G6:8', 0x78);
  a.scene('scn_bonus', 'Bonus', [[grooveB], [hats], [bass(a.clip('bass', 'B1'), B1, BOUNCE)], [chords(a.clip('arp', 'B1'), B1, 0x70)], [lead3]]);
  {
    const lead = a.clip('lead', 'Boss');
    lead.phrase(0, 0, 'A5:3 C6:3 E6:2 A6:4 G6:4 F6:3 E6:3 C6:2 A5:8 B5:3 D6:3 G6:2 D6:4 B5:4 D6:12 r:4', 0x78);
    const drums = a.clip('drums', 'Boss');
    for (let bar = 0; bar < 3; bar++) beat(drums, bar, GROOVE_B);
    beat(drums, 3, FILL);
    a.scene('scn_boss', 'Boss', [[drums], [hats], [bass(a.clip('bass', 'B2'), B2, BOUNCE)], [chords(a.clip('arp', 'B2'), B2, 0x70)], [lead]]);
  }

  // High score: drums and the PWM bass in quarter notes, so each note's sweep is heard.
  {
    const drums = a.clip('drums', 'High score');
    for (let bar = 0; bar < 3; bar++) beat(drums, bar, [[0, KICK, 0x7f], [4, SNARE, 0x60], [8, KICK, 0x78], [12, SNARE, 0x70]]);
    beat(drums, 3, FILL);
    a.scene('scn_hiscore', 'High score', [[drums], [hats], [bass(a.clip('bass', 'High score'), A1, QUARTERS)]]);
  }
  return a;
}

export function spriteRunProject(): Project {
  let project = emptyProject();
  project.title = 'Sprite Run';
  project.author = 'Krautrecker demo';
  project.timing = { bpm: 144, linesPerBeat: 4, ticksPerLine: 6 };
  project.samples = kitSamples();
  project.devices = [drumDevice(70), hatDevice(29)];

  const pwm = preset('PWM lead');
  project = addSynth(
    project,
    'dev_bass',
    'PWM bass',
    pwm.wave,
    {
      ...pwm.device,
      volume: 21,
      priority: 200,
      vibrato: null,
      pwm: { mode: 'bounded', start: 25, rate: 3, min: 12, max: 50 },
      envelope: { attack: 15, decay: 4, sustainLevel: 4, sustainRate: 12 },
    },
    [24, 36, 48],
  );
  project = addSynth(
    project,
    'dev_arp',
    'Square arp',
    preset('Square').wave,
    { mode: 'arp', arp: { rate: 2, direction: 'upDown', octaves: 1 }, volume: 13, priority: 150, pan: 18, envelope: { attack: 15, decay: 6, sustainLevel: 5, sustainRate: 0 } },
    [48, 60],
  );
  project = addSynth(
    project,
    'dev_lead',
    'Detuned lead',
    preset('Detuned saws').wave,
    {
      mode: 'mono',
      volume: 40,
      priority: 190,
      echo: true,
      pan: -8,
      envelope: { attack: 15, decay: 5, sustainLevel: 5, sustainRate: 0 },
      vibrato: { depth: 0.15, rate: 18, delay: 18, fadeIn: 12 },
    },
    [72, 84],
  );

  const names = new Map(project.devices.map((d) => [d.id, d.name]));
  project.tracks = Object.values(TRACKS).map(([id, deviceId]) => newTrack(names.get(deviceId)!, deviceId, id));
  const a = arrange();
  project.clips = a.clips;
  project.scenes = a.scenes;
  project.key = { root: 0, mode: 'major' };
  const bars = (symbols: string[]) => symbols.map((symbol, i) => ({ line: i * BAR, symbol }));
  const chordsOf: Record<string, string[]> = {
    scn_title: ['C', 'G', 'Am', 'F'],
    scn_level1: ['C', 'G', 'Am', 'F'],
    scn_level2: ['C', 'G', 'F', 'G'],
    scn_bonus: ['Am', 'F', 'C', 'G'],
    scn_boss: ['Am', 'F', 'G', 'G'],
    scn_hiscore: ['C', 'G', 'Am', 'F'],
  };
  for (const scene of project.scenes) scene.chords = bars(chordsOf[scene.id] ?? []);
  project.order = ['scn_title', 'scn_level1', 'scn_level2', 'scn_bonus', 'scn_boss', 'scn_level1', 'scn_level2', 'scn_hiscore'];
  project.loopOrderIndex = 1;
  project.hardware.echo = { delay: 3, feedback: 0x30, volumeL: 0x20, volumeR: 0x20, fir: [96, 16, 8, 4, 2, 1, 0, 0], writeEnabled: true };
  // Loudness lives in main volume, which acts after the voice mix is clamped to 16 bits.
  project.hardware.mainVolumeL = 127;
  project.hardware.mainVolumeR = 127;
  project.seed = 0x5917;
  return project;
}
