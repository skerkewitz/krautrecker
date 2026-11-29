import { BRR_BLOCK_BYTES } from '../brr/brr';
import type { DspSample } from '../dsp/sdsp';
import { driver } from './driver';
import type { DriverSong } from './ops';
import { DRIVER_ADDRESS, encodeSong, HEADER, SONG_ADDRESS, type SongData } from './songData';

/**
 * The ARAM layout of driver release 1, and the image the driver plays from: the driver's
 * variables and stack below $0200, the driver from $0200, the song data at $0800, the sample
 * directory on the next page, the song's samples, the ARAM left free for the game's sound effects,
 * and the echo buffer at the top.
 *
 * The directory page holds 64 entries: the song's first, then the effects'. The game's build
 * places its effect samples in the free range and their entries after the song's.
 */

export const DIRECTORY_ENTRY_BYTES = 4;
/** Entries the directory page holds, for the song and the effects together. */
export const DIRECTORY_ENTRIES = 64;
/** Bytes per unit of echo delay (EDL): 16 ms of stereo 16-bit frames. */
const ECHO_BYTES_PER_DELAY = 2048;
/** A sample that is empty plays this one silent block, which ends without a loop. */
const SILENT_BLOCK = Uint8Array.of(0x01, 0, 0, 0, 0, 0, 0, 0, 0);

export interface AramLayout {
  /** Address ranges [start, end) of each part. */
  driver: [number, number];
  song: [number, number];
  directory: [number, number];
  samples: [number, number];
  /** What the song leaves for the game's effect samples. */
  free: [number, number];
  echo: [number, number];
  dirPage: number;
  esaPage: number;
  /** Where each sample slot's BRR data starts. */
  sampleAt: number[];
  /** Bytes the song needs beyond ARAM, after the effects reserve; 0 when it fits. */
  over: number;
  /** The song needs more directory entries than the page holds. */
  directoryFull: boolean;
}

/** Bytes a sample takes in ARAM: its BRR data, or one silent block. */
export const sampleBytes = (s: { brr: Uint8Array }) => s.brr.length || SILENT_BLOCK.length;

/**
 * Lays out ARAM for a song of `songBytes` of data and samples of the given sizes. `effectsReserve`
 * is ARAM the game keeps for its effects' samples; the song fits when it leaves that much free.
 */
export function layoutAram(song: Pick<DriverSong, 'directory' | 'maxEchoDelay'>, songBytes: number, sampleSizes: number[], effectsReserve = 0): AramLayout {
  const songEnd = SONG_ADDRESS + songBytes;
  const dirPage = Math.min(0xff, (songEnd + 0xff) >> 8);
  const dirStart = dirPage << 8;
  const sampleStart = dirStart + DIRECTORY_ENTRIES * DIRECTORY_ENTRY_BYTES;
  const sampleAt: number[] = [];
  let address = sampleStart;
  for (const size of sampleSizes) {
    sampleAt.push(address);
    address += size;
  }
  const echoBytes = song.maxEchoDelay * ECHO_BYTES_PER_DELAY;
  // Even a delay of 0 writes 4 bytes at ESA, so the buffer always takes the top page at least.
  const esaPage = echoBytes ? (0x10000 - echoBytes) >> 8 : 0xff;
  const echoStart = esaPage << 8;
  return {
    driver: [DRIVER_ADDRESS, DRIVER_ADDRESS + driver().code.length],
    song: [SONG_ADDRESS, songEnd],
    directory: [dirStart, sampleStart],
    samples: [sampleStart, address],
    free: [Math.min(address, echoStart), echoStart],
    echo: [echoStart, 0x10000],
    dirPage,
    esaPage,
    sampleAt,
    over: Math.max(0, address + effectsReserve - echoStart),
    directoryFull: song.directory.length > DIRECTORY_ENTRIES,
  };
}

export interface AramImage {
  ram: Uint8Array;
  song: SongData;
  layout: AramLayout;
  dirPage: number;
  esaPage: number;
}

/** The ARAM image of a song. Throws when the song does not fit; the export reports that. */
export function aramImage(song: DriverSong, samples: DspSample[]): AramImage {
  const data = encodeSong(song);
  const brr = samples.map((s) => (s.brr.length ? s.brr : SILENT_BLOCK));
  const layout = layoutAram(song, data.bytes.length, brr.map((b) => b.length));
  if (layout.directoryFull) throw new Error(`The song needs ${song.directory.length} directory entries; the directory holds ${DIRECTORY_ENTRIES}`);
  if (layout.over) throw new Error(`The song does not fit in ARAM: it needs ${layout.over} bytes more`);

  const ram = new Uint8Array(0x10000);
  ram.set(driver().code, DRIVER_ADDRESS);
  ram.set(data.bytes, SONG_ADDRESS);
  ram[SONG_ADDRESS + HEADER.dirPage] = layout.dirPage;
  ram[SONG_ADDRESS + HEADER.esaPage] = layout.esaPage;
  brr.forEach((b, i) => ram.set(b, layout.sampleAt[i]));
  song.directory.forEach((entry, i) => {
    const s = samples[entry.slot];
    const base = layout.sampleAt[entry.slot];
    const start = base + entry.startBlock * BRR_BLOCK_BYTES;
    const loop = s && s.loopBlock >= 0 ? base + s.loopBlock * BRR_BLOCK_BYTES : start;
    ram.set([start & 0xff, start >> 8, loop & 0xff, loop >> 8], layout.directory[0] + i * DIRECTORY_ENTRY_BYTES);
  });
  return { ram, song: data, layout, dirPage: layout.dirPage, esaPage: layout.esaPage };
}
