import { describe, expect, it } from 'vitest';
import { compileSong } from '../compiler/compile';
import { device, fixture } from '../compiler/fixtures';
import type { IR, KeyOnEvent, SourceRef, VoiceEvent } from '../compiler/ir';
import { NOTE_OFF } from '../model/types';
import { measureSongSize } from './songSize';

const src = (line: number, orderIndex = 0): SourceRef => ({ orderIndex, sceneId: 'scn_1', track: 0, line, column: 0, clipId: null, clipLine: line });

const keyOn = (tick: number, line: number, patch: Partial<KeyOnEvent> = {}, orderIndex = 0): KeyOnEvent => ({
  type: 'keyOn',
  tick,
  source: src(line, orderIndex),
  sampleSlot: 0,
  pitch: 0x1000,
  volL: 100,
  volR: 100,
  envelope: { mode: 'gain', gain: 0x7f },
  echo: false,
  note: 60,
  deviceId: 'a',
  ...patch,
});

/** A minimal IR: 16 ticks, the given lanes on voices 0.., one order entry unless `starts` says more. */
function ir(lanes: VoiceEvent[][], starts: number[] = [0]): Parameters<typeof measureSongSize>[0] {
  const voices: VoiceEvent[][] = Array.from({ length: 8 }, (_, v) => lanes[v] ?? []);
  return {
    voices,
    global: [],
    lines: starts.map((tick, orderIndex) => ({ orderIndex, sceneId: 'scn_1', line: 0, tick })),
    loopTick: 0,
    totalTicks: 16,
    timing: { bpm: 125, linesPerBeat: 4, ticksPerLine: 6 },
    aram: { driver: 8192, song: 0, directory: 4, samples: [], samplesTotal: 1000, effects: 0, echo: 4, total: 0, capacity: 65536 } satisfies IR['aram'],
  };
}

const variant = (size: ReturnType<typeof measureSongSize>, id: string) => size.variants.find((v) => v.id === id)!;

describe('song size', () => {
  it('encodes a stream with waits and a loop jump, and drops what the driver computes', () => {
    const size = measureSongSize(
      ir([[keyOn(0, 0), { tick: 1, type: 'setPitch', pitch: 0x1100, source: src(0), auto: true }, { tick: 4, type: 'keyOff', source: src(0) }]]),
    );
    expect(size.events.voices[0]).toEqual({ composer: 2, modulation: 1, repeat: 0, pair: 0 });
    // key-on 8, wait 1 + pitch 3, wait 1 + key-off 1, wait to the end 1, jump 3.
    expect(variant(size, 'stream').voices[0]).toBe(18);
    // key-on 8, wait 1 + key-off 1, wait 1, jump 3.
    expect(variant(size, 'computesModulation').voices[0]).toBe(14);
    expect(variant(size, 'stream').voices.slice(1)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(size.aram.free).toBe(65536 - 8192 - 4 - 1000 - 4);
  });

  it('classes every event after a pair key-on as pair, until the next key-on', () => {
    const size = measureSongSize(
      ir([
        [keyOn(0, 0)],
        [keyOn(0, 0, { pairVoice: true, auto: true }), { tick: 2, type: 'setPitch', pitch: 0x1010, source: src(0), auto: true }, keyOn(8, 4)],
      ]),
    );
    expect(size.events.voices[1]).toEqual({ composer: 1, modulation: 0, repeat: 0, pair: 2 });
  });

  it('classes arp steps after the first key-on of each cell as repeats', () => {
    const project = fixture([
      {
        device: device('a', 'arp', { arp: { rate: 2, direction: 'up', octaves: 1 } }),
        columns: 3,
        cells: [[0, 0, { note: 64 }], [0, 1, { note: 60 }], [0, 2, { note: 67 }], [2, 0, { note: NOTE_OFF }], [2, 1, { note: NOTE_OFF }], [2, 2, { note: NOTE_OFF }]],
      },
    ]);
    const size = measureSongSize(compileSong(project));
    expect(size.events.voices[0].repeat).toBe(3);
  });

  it('stores identical order entries once when they are calls', () => {
    const size = measureSongSize(ir([[keyOn(0, 0), keyOn(8, 0, {}, 1)]], [0, 8]));
    const stream = variant(size, 'stream');
    // Two key-ons with an 8-tick wait each, then the jump.
    expect(stream.total).toBe(8 + 1 + 8 + 1 + 3);
    // Two calls, one stored entry (key-on, wait, return), the jump.
    expect(stream.withCalls).toBe(3 + 3 + (8 + 1 + 1) + 3);
  });
});
