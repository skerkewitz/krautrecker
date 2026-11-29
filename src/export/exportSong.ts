import { tickStartSamples } from '../analysis/render';
import { buildSample } from '../brr/sampleBuild';
import { compileSong } from '../compiler/compile';
import type { Diagnostic, IR } from '../compiler/ir';
import { driver } from '../driver/driver';
import { aramImage, DIRECTORY_ENTRIES, DIRECTORY_ENTRY_BYTES, type AramImage } from '../driver/image';
import { driverSong, tempoOp, type DriverSong } from '../driver/ops';
import { PORT_INTERFACE_VERSION, PortHost } from '../driver/ports';
import { DRIVER_ADDRESS, SONG_FORMAT_VERSION } from '../driver/songData';
import { SDsp, type DspSample } from '../dsp/sdsp';
import { Sequencer } from '../dsp/sequencer';
import { DSP_RATE } from '../dsp/tables';
import { encodeWav16 } from '../io/wav';
import type { Project } from '../model/types';
import { Apu } from '../spc700/apu';
import { KRAUTRECKER_VERSION } from '../version';
import { spcFile } from './spc';
import { zip, type ZipEntry } from './zip';

/**
 * The export for a game: a zip with the driver, the song in the driver's format, the samples and
 * their directory entries, a manifest that says where each goes and what the song needs, a
 * preview to play where the driver cannot run yet, and a .spc of the song. The same project gives
 * the same zip, byte for byte (docs/driver.md).
 *
 * A song the driver cannot play is still exported, without its driver files, and the manifest and
 * the diagnostics say why: a limit is shown, never enforced silently.
 */

export interface SongExport {
  zip: Uint8Array;
  files: ZipEntry[];
  manifest: Manifest;
  /** The hardware warnings and errors, as the manifest lists them. */
  diagnostics: Diagnostic[];
}

/** A range of ARAM, and the zip entry that fills it. */
interface Part {
  file: string | null;
  address: number;
  bytes: number;
}

export interface Manifest {
  krautrecker: string;
  title: string;
  author: string;
  songFormat: number;
  portInterface: number;
  aram: {
    driver: Part;
    song: Part;
    directory: Part & { entries: number; capacity: number; firstFree: number };
    samples: Part;
    /** ARAM the song leaves for the game's effect samples. */
    free: { address: number; bytes: number };
    echo: { address: number; bytes: number };
    effectsReserve: number;
  } | null;
  samples: { slot: number; name: string; address: number; bytes: number; loopAddress: number | null }[];
  directory: { entry: number; slot: number; startBlock: number; start: number; loop: number }[];
  voices: { song: number[]; effects: number[] };
  timing: {
    bpm: number;
    linesPerBeat: number;
    ticksPerLine: number;
    divisor: number;
    periodsPerTick: number;
    tempoChanges: { tick: number; bpm: number; divisor: number; periodsPerTick: number }[];
  };
  loop: { tick: number; totalTicks: number; introSeconds: number; loopSeconds: number };
  echo: { delay: number; bufferBytes: number; initial: { delay: number; feedback: number; volumeL: number; volumeR: number; fir: number[] } | null };
  preview: { sampleRate: number; intro: string | null; loop: string };
  spc: string | null;
  diagnostics: { severity: string; kind: string; message: string; tick?: number }[];
}

const FILES = {
  manifest: 'manifest.json',
  driver: 'driver.bin',
  song: 'song.bin',
  directory: 'directory.bin',
  samples: 'samples.bin',
  intro: 'intro.wav',
  loop: 'loop.wav',
  spc: 'song.spc',
};

/** How long a .spc player plays before it fades: the song once, and the loop once more. */
const SPC_FADE_MS = 5000;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function exportSong(project: Project): SongExport {
  const ir = compileSong(project);
  const samples: DspSample[] = project.samples.map((s) => {
    const b = buildSample(s);
    return { brr: b.brr, loopBlock: b.loopBlock };
  });
  const diagnostics = ir.diagnostics.filter((d) => d.category === 'hardware' && d.severity !== 'info');

  let song: DriverSong | null = null;
  let image: AramImage | null = null;
  try {
    song = driverSong(ir);
    image = aramImage(song, samples);
  } catch (e) {
    if (!diagnostics.some((d) => d.kind === 'driverLimit' || d.kind === 'aramOverBudget')) {
      diagnostics.push({ kind: 'driverLimit', severity: 'error', category: 'hardware', message: `The sound driver cannot play this song: ${(e as Error).message}.` });
    }
    image = null;
  }

  const files: ZipEntry[] = [];
  const preview = renderPreview(ir, samples);
  const spc = image && song ? snapshot(image, project, preview.introSeconds + 2 * preview.loopSeconds) : null;
  const manifest = buildManifest(project, ir, song, image, samples, preview, spc !== null, diagnostics);

  files.push({ name: FILES.manifest, bytes: new TextEncoder().encode(JSON.stringify(manifest, null, 2) + '\n') });
  if (image) {
    const l = image.layout;
    files.push({ name: FILES.driver, bytes: driver().code });
    files.push({ name: FILES.song, bytes: image.ram.slice(l.song[0], l.song[1]) });
    files.push({ name: FILES.directory, bytes: image.ram.slice(l.directory[0], l.directory[0] + (song?.directory.length ?? 0) * DIRECTORY_ENTRY_BYTES) });
    files.push({ name: FILES.samples, bytes: image.ram.slice(l.samples[0], l.samples[1]) });
  }
  if (preview.intro) files.push({ name: FILES.intro, bytes: preview.intro });
  files.push({ name: FILES.loop, bytes: preview.loop });
  if (spc) files.push({ name: FILES.spc, bytes: spc });
  return { zip: zip(files), files, manifest, diagnostics };
}

interface Preview {
  intro: Uint8Array | null;
  loop: Uint8Array;
  introSeconds: number;
  loopSeconds: number;
}

/**
 * The preview as two WAVs: the intro once, and the loop as it plays the second time, so the
 * tails of the song's end lead into its start and the loop repeats without a seam.
 */
function renderPreview(ir: IR, samples: DspSample[]): Preview {
  const starts = tickStartSamples(ir);
  const introEnd = starts[ir.loopTick] ?? 0;
  const songEnd = starts[ir.totalTicks] ?? 0;
  const loopLength = songEnd - introEnd;
  const dsp = new SDsp();
  dsp.setSamples(samples);
  const seq = new Sequencer(dsp);
  seq.load(ir);
  seq.play(0, null, true);
  const total = songEnd + loopLength;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  seq.render(left, right, 0, total);
  return {
    intro: introEnd > 0 ? encodeWav16(left.subarray(0, introEnd), right.subarray(0, introEnd), DSP_RATE) : null,
    loop: encodeWav16(left.subarray(songEnd), right.subarray(songEnd), DSP_RATE),
    introSeconds: introEnd / DSP_RATE,
    loopSeconds: loopLength / DSP_RATE,
  };
}

/**
 * The .spc: the driver started on the emulated APU until it is ready, then a snapshot with the
 * CPU at `autoplay`, so a player starts the song without a command from a game.
 */
function snapshot(image: AramImage, project: Project, seconds: number): Uint8Array {
  const apu = new Apu();
  apu.ram.set(image.ram);
  apu.cpu.pc = DRIVER_ADDRESS;
  new PortHost(apu).ready();
  const ram = apu.ram.slice();
  // The ports as a game would leave them after the driver said ready: nothing new on port 0.
  ram.set([0, 0, 0, 0], 0xf4);
  ram[0xf1] = 0;
  const dsp = Uint8Array.from({ length: 128 }, (_, r) => apu.dspRegisters.read(r));
  return spcFile({ pc: driver().symbols.get('autoplay')!, a: 0, x: 0, y: 0, psw: 0, sp: 0xef }, ram, dsp, {
    title: project.title,
    game: '',
    artist: project.author,
    comment: `Krautrecker ${KRAUTRECKER_VERSION}`,
    seconds,
    fadeMs: SPC_FADE_MS,
  });
}

function buildManifest(
  project: Project,
  ir: IR,
  song: DriverSong | null,
  image: AramImage | null,
  samples: DspSample[],
  preview: Preview,
  hasSpc: boolean,
  diagnostics: Diagnostic[],
): Manifest {
  const l = image?.layout;
  const t = ir.timing;
  const base = tempoOp(t.bpm, t);
  const firstEcho = ir.global.find((g) => g.type === 'echo' && g.tick === 0);
  const effects = ir.reservedVoices;
  return {
    krautrecker: KRAUTRECKER_VERSION,
    title: project.title,
    author: project.author,
    songFormat: SONG_FORMAT_VERSION,
    portInterface: PORT_INTERFACE_VERSION,
    aram:
      l && song
        ? {
            driver: { file: FILES.driver, address: l.driver[0], bytes: l.driver[1] - l.driver[0] },
            song: { file: FILES.song, address: l.song[0], bytes: l.song[1] - l.song[0] },
            directory: {
              file: FILES.directory,
              address: l.directory[0],
              bytes: song.directory.length * DIRECTORY_ENTRY_BYTES,
              entries: song.directory.length,
              capacity: DIRECTORY_ENTRIES,
              firstFree: song.directory.length,
            },
            samples: { file: FILES.samples, address: l.samples[0], bytes: l.samples[1] - l.samples[0] },
            free: { address: l.free[0], bytes: l.free[1] - l.free[0] },
            echo: { address: l.echo[0], bytes: l.echo[1] - l.echo[0] },
            effectsReserve: project.hardware.effectsReserve,
          }
        : null,
    samples: project.samples.map((s, slot) => {
      const address = l?.sampleAt[slot] ?? 0;
      const loopBlock = samples[slot]?.loopBlock ?? -1;
      return { slot, name: s.name, address, bytes: samples[slot]?.brr.length ?? 0, loopAddress: loopBlock >= 0 ? address + loopBlock * 9 : null };
    }),
    directory:
      l && song && image
        ? song.directory.map((d, entry) => {
            const at = l.directory[0] + entry * DIRECTORY_ENTRY_BYTES;
            const word = (a: number) => image.ram[a] | (image.ram[a + 1] << 8);
            return { entry, slot: d.slot, startBlock: d.startBlock, start: word(at), loop: word(at + 2) };
          })
        : [],
    voices: { song: ir.voices.flatMap((lane, v) => (lane.length ? [v] : [])), effects },
    timing: {
      bpm: t.bpm,
      linesPerBeat: t.linesPerBeat,
      ticksPerLine: t.ticksPerLine,
      divisor: base.divisor || 256,
      periodsPerTick: base.count,
      tempoChanges: ir.global.flatMap((g) => {
        if (g.type !== 'tempo') return [];
        const o = tempoOp(g.bpm, t);
        return [{ tick: g.tick, bpm: g.bpm, divisor: o.divisor || 256, periodsPerTick: o.count }];
      }),
    },
    loop: { tick: ir.loopTick, totalTicks: ir.totalTicks, introSeconds: round3(preview.introSeconds), loopSeconds: round3(preview.loopSeconds) },
    echo: {
      delay: song?.maxEchoDelay ?? 0,
      bufferBytes: l ? l.echo[1] - l.echo[0] : 0,
      initial: firstEcho && firstEcho.type === 'echo' ? { ...firstEcho.params, fir: firstEcho.params.fir.slice(0, 8) } : null,
    },
    preview: { sampleRate: DSP_RATE, intro: preview.intro ? FILES.intro : null, loop: FILES.loop },
    spc: hasSpc ? FILES.spc : null,
    diagnostics: diagnostics.map((d) => ({ severity: d.severity, kind: d.kind, message: d.message, ...(d.tick !== undefined ? { tick: d.tick } : {}) })),
  };
}
