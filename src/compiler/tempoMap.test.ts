import { describe, expect, it } from 'vitest';
import { demoProject } from '../model/demoSong';
import type { Project } from '../model/types';
import { compileSong } from './compile';
import { songScenes, tempoCommands } from './expand';
import { device, fixture } from './fixtures';
import { resolveGlobalFx } from './globalFx';
import { songTempoMap, steadyTempo } from './tempoMap';

describe('the tempo map', () => {
  it('at one tempo, rounds a length up to whole ticks', () => {
    const t = steadyTempo(640);
    expect(t.ticksSpanning(0, 1280)).toBe(2);
    expect(t.ticksSpanning(5, 1281)).toBe(3);
    expect(t.ticksSpanning(5, 0)).toBe(0);
  });

  it('follows a tempo change: a length that crosses it is counted in both tick lengths', () => {
    // 125 BPM is 640 samples per tick, 250 BPM from tick 4 is 320. Eight ticks in all.
    const t = songTempoMap(125, 4, 6, [{ tick: 4, bpm: 250 }], 8);
    expect(t.samplesPerTick(3)).toBe(640);
    expect(t.samplesPerTick(4)).toBe(320);
    expect(t.ticksSpanning(2, 1280)).toBe(2);
    expect(t.ticksSpanning(2, 1281)).toBe(3);
    expect(t.ticksSpanning(4, 640)).toBe(2);
  });

  it('goes on at the last tempo past the end of the song', () => {
    const t = songTempoMap(125, 4, 6, [{ tick: 4, bpm: 250 }], 8);
    // Ticks 6 and 7 give 640 samples, the remaining 1360 take 5 more ticks of 320.
    expect(t.ticksSpanning(6, 2000)).toBe(7);
    expect(t.samplesPerTick(20)).toBe(320);
  });
});

describe('tempo before stage 2', () => {
  // The map is built from the tempo effects before stage 2 runs; it must agree with the tempo
  // events that the full resolution after stage 2 puts into the IR (all but the base tempo).
  const tempoOf = (project: Project) => {
    const tpl = project.timing.ticksPerLine;
    const early = resolveGlobalFx(tempoCommands(songScenes(project, tpl), project.tracks.length, tpl), tpl, project.timing, project.hardware);
    const ir = compileSong(project);
    return { early, inIr: ir.global.filter((e) => e.type === 'tempo').slice(1) };
  };

  it('finds the same tempo changes as the compiled demo song', () => {
    const { early, inIr } = tempoOf(demoProject());
    expect(inIr.length).toBeGreaterThan(2);
    expect(early).toEqual(inIr);
  });

  it('resolves two tracks setting the tempo on one line as the compiler does: the later track wins', () => {
    const project = fixture([
      { device: device('a', 'poly'), cells: [[2, 0, { fx: [{ type: 'tempo', value: 100 }] }]] },
      { device: device('b', 'poly'), cells: [[2, 0, { fx: [{ type: 'tempo', value: 150 }] }]] },
    ]);
    const { early, inIr } = tempoOf(project);
    expect(inIr).toEqual([{ tick: 12, type: 'tempo', bpm: 150 }]);
    expect(early).toEqual(inIr);
  });
});
