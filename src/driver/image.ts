import { BRR_BLOCK_BYTES } from '../brr/brr';
import type { DspSample } from '../dsp/sdsp';
import { driver } from './driver';
import type { DriverSong } from './ops';
import { DRIVER_ADDRESS, encodeSong, HEADER, SONG_ADDRESS, type SongData } from './songData';

/**
 * The ARAM image the driver plays from: the driver at $0200, the song data at $0800, the sample
 * directory on the next page after it, the samples, and the echo buffer at the top of ARAM. The
 * stack is page 1, the driver's variables are at the bottom of page 0.
 */

const DIRECTORY_ENTRY_BYTES = 4;
/** Bytes per unit of echo delay (EDL): 16 ms of stereo 16-bit frames. */
const ECHO_BYTES_PER_DELAY = 2048;
/** A sample that is empty plays this one silent block, which ends without a loop. */
const SILENT_BLOCK = Uint8Array.of(0x01, 0, 0, 0, 0, 0, 0, 0, 0);

export interface AramImage {
  ram: Uint8Array;
  song: SongData;
  /** Address ranges [start, end) of each part. */
  layout: { driver: [number, number]; song: [number, number]; directory: [number, number]; samples: [number, number]; echo: [number, number] };
  dirPage: number;
  esaPage: number;
}

export function aramImage(song: DriverSong, samples: DspSample[]): AramImage {
  const code = driver().code;
  const data = encodeSong(song);
  const songEnd = SONG_ADDRESS + data.bytes.length;
  const dirPage = (songEnd + 0xff) >> 8;
  const dirStart = dirPage << 8;
  const sampleStart = dirStart + song.directory.length * DIRECTORY_ENTRY_BYTES;
  const echoBytes = song.maxEchoDelay * ECHO_BYTES_PER_DELAY;
  // Even a delay of 0 writes 4 bytes at ESA, so the buffer always takes the top page at least.
  const esaPage = echoBytes ? (0x10000 - echoBytes) >> 8 : 0xff;

  const ram = new Uint8Array(0x10000);
  ram.set(code, DRIVER_ADDRESS);
  ram.set(data.bytes, SONG_ADDRESS);
  ram[SONG_ADDRESS + HEADER.dirPage] = dirPage;
  ram[SONG_ADDRESS + HEADER.esaPage] = esaPage;

  const at: number[] = [];
  let address = sampleStart;
  for (const s of samples) {
    const brr = s.brr.length ? s.brr : SILENT_BLOCK;
    at.push(address);
    if (address + brr.length <= 0x10000) ram.set(brr, address);
    address += brr.length;
  }
  const echoStart = esaPage << 8;
  if (address > echoStart) {
    throw new Error(`The song does not fit in ARAM: it needs ${address - echoStart} bytes more (song data ${data.bytes.length}, samples ${address - sampleStart}, echo ${0x10000 - echoStart})`);
  }

  song.directory.forEach((entry, i) => {
    const s = samples[entry.slot];
    const base = at[entry.slot];
    const start = base + entry.startBlock * BRR_BLOCK_BYTES;
    const loop = s && s.loopBlock >= 0 ? base + s.loopBlock * BRR_BLOCK_BYTES : start;
    ram.set([start & 0xff, start >> 8, loop & 0xff, loop >> 8], dirStart + i * DIRECTORY_ENTRY_BYTES);
  });

  return {
    ram,
    song: data,
    layout: {
      driver: [DRIVER_ADDRESS, DRIVER_ADDRESS + code.length],
      song: [SONG_ADDRESS, songEnd],
      directory: [dirStart, sampleStart],
      samples: [sampleStart, address],
      echo: [echoStart, 0x10000],
    },
    dirPage,
    esaPage,
  };
}
