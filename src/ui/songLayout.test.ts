import { describe, expect, it } from 'vitest';
import { compileSong } from '../compiler/compile';
import { demoProject } from '../model/demoSong';
import { newClip } from '../model/defaults';
import { NOTE_CUT, NOTE_OFF } from '../model/types';
import { clipNotes, effectLines, lengthLabel } from './clipNotes';
import { chordMarks, keySpans, laneBlocks, loopLine, songLines, songSections, tempoSteps } from './songLayout';

describe('clip preview', () => {
  const clip = (cells: [number, number, object][], columns = 2, lines = 8) => {
    const c = newClip('t', 'c', lines, columns, 'c');
    for (const [l, col, cell] of cells) c.cells[l][col] = cell;
    return c;
  };

  it('holds a note until the next event in its column, or the clip end', () => {
    const c = clip([
      [0, 0, { note: 60 }],
      [2, 1, { note: 64 }],
      [4, 0, { note: NOTE_OFF }],
      [6, 0, { note: 62 }],
    ]);
    expect(clipNotes(c, 'poly')).toEqual([
      { line: 0, length: 4, pitch: 60 },
      { line: 2, length: 6, pitch: 64 },
      { line: 6, length: 2, pitch: 62 },
    ]);
  });

  it('ends a note at a note in any column for mono and legato, and draws drum hits one line long', () => {
    const c = clip([
      [0, 0, { note: 60 }],
      [3, 1, { note: 64 }],
      [5, 1, { note: NOTE_CUT }],
    ]);
    expect(clipNotes(c, 'mono')).toEqual([
      { line: 0, length: 3, pitch: 60 },
      { line: 3, length: 2, pitch: 64 },
    ]);
    expect(clipNotes(c, 'drum').map((n) => n.length)).toEqual([1, 1]);
  });

  it('finds lines with effects but no note, and names lengths in bars', () => {
    const c = clip([
      [0, 0, { note: 60, fx: [{ type: 'vibrato', value: 0x23 }] }],
      [3, 0, { fx: [{ type: 'tempo', value: 0x80 }] }],
    ]);
    expect(effectLines(c)).toEqual([3]);
    expect([lengthLabel(16, 16), lengthLabel(64, 16), lengthLabel(24, 16)]).toEqual(['1 bar', '4 bars', '24 lines']);
  });
});

describe('song layout', () => {
  const p = demoProject();
  const sections = songSections(p);

  it('places every order entry on the line axis', () => {
    expect(sections.map((s) => [s.scene.name, s.start, s.lines])).toEqual([
      ['Dämmerung', 0, 64],
      ['Motor', 64, 64],
      ['Autobahn', 128, 64],
      ['Überholspur', 192, 64],
      ['Ausfahrt', 256, 64],
      ['Talfahrt', 320, 64],
      ['Funkstille', 384, 64],
    ]);
    expect(songLines(sections)).toBe(448);
    expect(loopLine(p, sections)).toBe(128);
  });

  it('repeats a short clip to fill its section', () => {
    const drums = laneBlocks(p, sections)[0].filter((b) => b.orderIndex === 2);
    expect(drums.map((b) => [b.clip.name, b.start, b.lines, b.repeat])).toEqual([
      ['Motorik', 128, 16, false],
      ['Motorik', 144, 16, true],
      ['Motorik', 160, 16, true],
      ['Motorik', 176, 16, true],
    ]);
    // The lead plays only in Überholspur.
    expect(laneBlocks(p, sections)[5].map((b) => b.orderIndex)).toEqual([3]);
  });

  it('lists chords and merges neighbouring sections in the same key', () => {
    expect(chordMarks(sections).slice(0, 4)).toEqual([
      { line: 0, symbol: 'Em' },
      { line: 32, symbol: 'D/E' },
      { line: 48, symbol: 'C/E' },
      { line: 64, symbol: 'Em' },
    ]);
    expect(keySpans(p, sections).map((k) => [k.start, k.lines, k.key?.root])).toEqual([
      [0, 320, 4],
      [320, 64, 9],
      [384, 64, 4],
    ]);
  });

  it('reads the tempo changes from the IR', () => {
    expect(tempoSteps(compileSong(p)).slice(0, 6)).toEqual([
      { line: 0, bpm: 100 },
      { line: 16, bpm: 108 },
      { line: 32, bpm: 116 },
      { line: 48, bpm: 124 },
      { line: 64, bpm: 130 },
      { line: 96, bpm: 132 },
    ]);
  });
});
