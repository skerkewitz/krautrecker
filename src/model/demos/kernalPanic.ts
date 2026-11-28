import { emptyProject, newTrack } from '../defaults';
import { Arrangement, fx, n, type ClipWriter, type TrackTable } from '../songWriter';
import type { Project } from '../types';
import { addSynth, bassBar, BAR, beat, chord, chords, drumDevice, hatDevice, hats16, KICK, kitSamples, preset, SNARE } from './c64Kit';

/**
 * "Kernal Panic": a fast action tune in A minor in the manner of the C64 classics. Chords are
 * 1-tick arpeggios (50 Hz, as SID drivers play them), the bass jumps octaves, and the lead is the
 * PWM lead on two voices. The B section adds detuned saws underneath.
 *
 * Voice plan (8 voices, no stealing): drums 1, hats 1, bass 1, arp 1, PWM lead 2, detuned pad 2.
 */

const TRACKS = {
  drums: ['trk_drums', 'dev_drums', 1],
  hats: ['trk_hats', 'dev_hats', 1],
  bass: ['trk_bass', 'dev_bass', 1],
  arp: ['trk_arp', 'dev_arp', 3],
  lead: ['trk_lead', 'dev_lead', 1],
  pad: ['trk_pad', 'dev_pad', 2],
} as const satisfies TrackTable;
type Song = Arrangement<typeof TRACKS>;

// Am and G in inversion, so the arpeggio stays under the lead.
const AM = chord('E4', 'A4', 'C5');
const F = chord('F4', 'A4', 'C5');
const G = chord('D4', 'G4', 'B4');
const EM = chord('E4', 'G4', 'B4');
const DM = chord('D4', 'F4', 'A4');
const E = chord('E4', 'G#4', 'B4');

const A1 = [AM, F, G, EM];
const A2 = [AM, F, DM, E];
const B1 = [F, G, AM, AM];
const B2 = [F, G, E, E];
const ROOTS = new Map([
  [AM, n('A2')],
  [F, n('F2')],
  [G, n('G2')],
  [EM, n('E2')],
  [DM, n('D2')],
  [E, n('E2')],
]);
const root = (ch: number[]) => ROOTS.get(ch)!;

/** Octave bass in eighths, with the fifth on the last beat. */
const EIGHTHS: [number, number, number][] = [
  [0, 0, 0x7f],
  [2, 12, 0x58],
  [4, 0, 0x6c],
  [6, 12, 0x58],
  [8, 0, 0x78],
  [10, 12, 0x58],
  [12, 7, 0x6c],
  [14, 12, 0x58],
];
/** The B section drives harder: sixteenths, ghost notes between the octaves. */
const SIXTEENTHS: [number, number, number][] = Array.from({ length: 16 }, (_, l) => [l, l % 4 === 2 ? 12 : l === 12 || l === 13 ? 7 : 0, l % 4 === 0 ? 0x7f : l % 2 === 0 ? 0x5c : 0x40]);

const GROOVE: [number, number, number][] = [
  [0, KICK, 0x7f],
  [4, SNARE, 0x70],
  [8, KICK, 0x78],
  [10, KICK, 0x60],
  [12, SNARE, 0x70],
];
const GROOVE_B: [number, number, number][] = [
  [0, KICK, 0x7f],
  [3, KICK, 0x58],
  [4, SNARE, 0x70],
  [8, KICK, 0x78],
  [12, SNARE, 0x70],
  [14, SNARE, 0x4c],
];
const FILL: [number, number, number][] = [
  [0, KICK, 0x7f],
  [4, SNARE, 0x70],
  [8, SNARE, 0x58],
  [10, SNARE, 0x64],
  [12, SNARE, 0x6c],
  [13, SNARE, 0x72],
  [14, SNARE, 0x78],
  [15, SNARE, 0x7f],
];

function bass(c: ClipWriter, progression: number[][], pattern: [number, number, number][], firstBar = 0): ClipWriter {
  progression.forEach((ch, i) => bassBar(c, firstBar + i, root(ch), pattern));
  return c;
}

/** Two-note pad voicings: the arpeggio's upper two notes an octave down. */
function pad(c: ClipWriter, progression: number[][], volume: number): ClipWriter {
  progression.forEach((ch, i) => c.chord(i * BAR, ch.slice(1).map((x) => x - 12), volume));
  return c;
}

function arrange(): Song {
  const a = new Arrangement(TRACKS);

  // The groove: one-bar clips, linked into every scene that plays them.
  const groove = a.clip('drums', 'Groove', BAR);
  beat(groove, 0, GROOVE);
  const grooveB = a.clip('drums', 'Groove B', BAR);
  beat(grooveB, 0, GROOVE_B);
  const hats = a.clip('hats', 'Sixteenths', BAR);
  hats16(hats, 0);
  const arpA1 = chords(a.clip('arp', 'A1'), A1, 0x70);
  const arpA2 = chords(a.clip('arp', 'A2'), A2, 0x70);
  const bassA1 = bass(a.clip('bass', 'A1'), A1, EIGHTHS);
  const bassA2 = bass(a.clip('bass', 'A2'), A2, EIGHTHS);

  // Boot: the arpeggio alone, the bass and hats join in bar 3, a snare build in bar 4.
  {
    const bassIn = bass(a.clip('bass', 'Boot'), A1.slice(2), EIGHTHS, 2);
    const hatsIn = a.clip('hats', 'Boot');
    hats16(hatsIn, 2, null, 2);
    hats16(hatsIn, 3, null);
    const build = a.clip('drums', 'Boot');
    beat(build, 2, [[0, KICK, 0x7f], [8, KICK, 0x70]]);
    beat(build, 3, [[0, SNARE, 0x50], [4, SNARE, 0x58], [8, SNARE, 0x60], [10, SNARE, 0x68], [12, SNARE, 0x70], [13, SNARE, 0x74], [14, SNARE, 0x7a], [15, SNARE, 0x7f]]);
    a.scene('scn_boot', 'Boot', [[build], [hatsIn], [bassIn], [arpA1]]);
  }

  // A: the theme, in two halves.
  const leadA1 = a.clip('lead', 'Theme 1');
  leadA1.phrase(0, 0, 'E5:4 A5:4 C6:6 B5:2 C6:6 A5:2 F5:4 A5:4 B5:4 G5:4 D5:4 G5:2 A5:2 B5:12 r:4', 0x78);
  a.scene('scn_load', 'Load', [[groove], [hats], [bassA1], [arpA1], [leadA1]]);

  const leadA2 = a.clip('lead', 'Theme 2');
  leadA2.phrase(0, 0, 'E5:4 A5:4 C6:4 D6:2 E6:2 F6:6 E6:2 C6:4 A5:4 D6:4 C6:4 A5:4 F5:4 G#5:6 A5:2 B5:4 E5:4', 0x78);
  a.scene('scn_run', 'Run', [[groove], [hats], [bassA2], [arpA2], [leadA2]]);

  // B: higher and denser. Sixteenth bass, detuned saws under the arpeggio, a glide up to A6.
  {
    const lead = a.clip('lead', 'Climb');
    lead.phrase(0, 0, 'A5:2 C6:2 F6:6 E6:2 C6:4 D6:2 B5:2 G5:4 D6:4 B5:4 C6:4 E6:4 A6:8/P40 G6:2 E6:2 C6:4 A5:8', 0x78);
    a.scene('scn_poke', 'Poke', [[grooveB], [hats], [bass(a.clip('bass', 'B1'), B1, SIXTEENTHS)], [chords(a.clip('arp', 'B1'), B1, 0x70)], [lead], [pad(a.clip('pad', 'B1'), B1, 0x68)]]);
  }
  {
    const lead = a.clip('lead', 'Summit');
    lead.phrase(0, 0, 'A5:2 C6:2 F6:4 A6:4 F6:4 G6:6 F6:2 D6:4 B5:4 B5:4 G#5:4 E5:4 G#5:4 B5:12 r:4', 0x78);
    const drums = a.clip('drums', 'Fill');
    for (let bar = 0; bar < 3; bar++) beat(drums, bar, GROOVE_B);
    beat(drums, 3, FILL);
    a.scene('scn_peek', 'Peek', [[drums], [hats], [bass(a.clip('bass', 'B2'), B2, SIXTEENTHS)], [chords(a.clip('arp', 'B2'), B2, 0x70)], [lead], [pad(a.clip('pad', 'B2'), B2, 0x68)]]);
  }

  // Crash: half-time drums and long lead notes, so the pulse width is heard sweeping on its own.
  {
    const drums = a.clip('drums', 'Half time');
    for (let bar = 0; bar < 3; bar++) beat(drums, bar, [[0, KICK, 0x7f], [8, SNARE, 0x70]]);
    beat(drums, 3, FILL);
    const hatsHalf = a.clip('hats', 'Eighths', BAR);
    hats16(hatsHalf, 0, null, 2);
    const lead = a.clip('lead', 'Long notes');
    lead.phrase(0, 0, 'E5:32 D5:16 E5:12 r:4', 0x78);
    const arp = chords(a.clip('arp', 'Crash'), A1, 0x58);
    arp.fx(48, 0, fx('K', 0x02));
    for (let l = 49; l < 60; l++) arp.fx(l, 0, fx('K', 0x00));
    a.scene('scn_crash', 'Crash', [[drums], [hatsHalf], [bassA1], [arp], [lead], [pad(a.clip('pad', 'Crash'), A1, 0x68)]]);
  }
  return a;
}

export function kernalPanicProject(): Project {
  let project = emptyProject();
  project.title = 'Kernal Panic';
  project.author = 'Krautrecker demo';
  project.timing = { bpm: 140, linesPerBeat: 4, ticksPerLine: 6 };
  project.samples = kitSamples();
  project.devices = [drumDevice(70), hatDevice(29)];

  const pulse = preset('Pulse');
  project = addSynth(project, 'dev_bass', 'Pulse bass', pulse.wave, { mode: 'mono', volume: 42, priority: 200, envelope: { attack: 15, decay: 4, sustainLevel: 3, sustainRate: 14 } }, [36, 48]);
  project = addSynth(
    project,
    'dev_arp',
    'Chord arp',
    preset('Square').wave,
    { mode: 'arp', arp: { rate: 1, direction: 'up', octaves: 1 }, volume: 13, priority: 150, pan: -16, envelope: { attack: 15, decay: 7, sustainLevel: 7, sustainRate: 0 } },
    [60, 72],
  );
  const lead = preset('PWM lead');
  project = addSynth(project, 'dev_lead', 'PWM lead', lead.wave, { ...lead.device, volume: 18, priority: 190, echo: true, pan: 8 }, [60, 72, 84]);
  project = addSynth(
    project,
    'dev_pad',
    'Detuned saws',
    preset('Detuned saws').wave,
    { mode: 'poly', maxVoices: 2, volume: 23, priority: 100, echo: true, surround: true, envelope: { attack: 10, decay: 2, sustainLevel: 5, sustainRate: 0 }, release: { mode: 'exp', rate: 18 } },
    [48, 60],
  );

  const names = new Map(project.devices.map((d) => [d.id, d.name]));
  project.tracks = Object.values(TRACKS).map(([id, deviceId]) => newTrack(names.get(deviceId)!, deviceId, id));
  const a = arrange();
  project.clips = a.clips;
  project.scenes = a.scenes;
  project.key = { root: 9, mode: 'minor' };
  const bars = (symbols: string[]) => symbols.map((symbol, i) => ({ line: i * BAR, symbol }));
  const chordsOf: Record<string, string[]> = {
    scn_boot: ['Am', 'F', 'G', 'Em'],
    scn_load: ['Am', 'F', 'G', 'Em'],
    scn_run: ['Am', 'F', 'Dm', 'E'],
    scn_poke: ['F', 'G', 'Am', 'Am'],
    scn_peek: ['F', 'G', 'E', 'E'],
    scn_crash: ['Am', 'F', 'G', 'Em'],
  };
  for (const scene of project.scenes) scene.chords = bars(chordsOf[scene.id] ?? []);
  project.order = ['scn_boot', 'scn_load', 'scn_run', 'scn_poke', 'scn_peek', 'scn_load', 'scn_run', 'scn_crash'];
  project.loopOrderIndex = 1;
  project.hardware.echo = { delay: 4, feedback: 0x28, volumeL: 0x24, volumeR: 0x24, fir: [96, 16, 8, 4, 2, 1, 0, 0], writeEnabled: true };
  // Loudness lives in main volume, which acts after the voice mix is clamped to 16 bits.
  project.hardware.mainVolumeL = 127;
  project.hardware.mainVolumeR = 127;
  project.seed = 0xc64a;
  return project;
}
