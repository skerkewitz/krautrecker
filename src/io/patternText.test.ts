import { describe, expect, it } from 'vitest';
import { demoProject } from '../model/demoSong';
import { NOTE_CUT, NOTE_OFF, type Cell } from '../model/types';
import { blockToText, cellToText, PatternTextError, projectWithSceneBlock, sceneBlock, sceneToText, textToBlock, tryTextToBlock, type CellBlock } from './patternText';

/** Every kind of field: notes at both ends of the range, OFF/CUT, all value fields at their limits, one and two effects. */
const CELLS: (Cell | null)[] = [
  null,
  { note: 60 },
  { note: 0 },
  { note: 127 },
  { note: 61, volume: 0x7f, pan: 63, delay: 15 },
  { note: NOTE_OFF },
  { note: NOTE_CUT, delay: 3 },
  { volume: 0 },
  { pan: -64 },
  { pan: 0 },
  { delay: 0 },
  { fx: [{ type: 'porta', value: 0x20 }] },
  { fx: [null, { type: 'volSlide', value: 0x0f }] },
  { note: 40, volume: 0x50, fx: [{ type: 'retrig', value: 0x03 }, { type: 'echoWrite', value: 0xff }] },
  { fx: [{ type: 'echoFeedback', value: 0x80 }, { type: 'tempo', value: 0x84 }] },
];

function block(): CellBlock {
  // Three lines, four columns in two tracks: every cell kind appears at least once.
  const cells: (Cell | null)[][] = [];
  for (let l = 0; l < 4; l++) cells.push([0, 1, 2, 3].map((c) => CELLS[(l * 4 + c) % CELLS.length]));
  return { cells, tracks: [3, 1] };
}

describe('pattern text round trip', () => {
  it('writes the editor notation for every field kind', () => {
    expect(cellToText(null)).toBe('... .. .. . ... ...');
    expect(cellToText({ note: 60 })).toBe('C-4 .. .. . ... ...');
    expect(cellToText({ note: 0 })).toBe('C-- .. .. . ... ...');
    expect(cellToText({ note: 127 })).toBe('G-9 .. .. . ... ...');
    expect(cellToText({ note: 61, volume: 0x7f, pan: 63, delay: 15 })).toBe('C#4 7F 7F F ... ...');
    expect(cellToText({ note: NOTE_OFF })).toBe('OFF .. .. . ... ...');
    expect(cellToText({ note: NOTE_CUT })).toBe('^^^ .. .. . ... ...');
    expect(cellToText({ pan: -64, delay: 0 })).toBe('... .. 00 0 ... ...');
    expect(cellToText({ fx: [null, { type: 'volSlide', value: 0x0f }] })).toBe('... .. .. . ... A0F');
    expect(cellToText({ fx: [{ type: 'retrig', value: 3 }, { type: 'echoWrite', value: 0xff }] })).toBe('... .. .. . R03 ZFF');
  });

  it('reads back exactly what it wrote, for every cell kind', () => {
    const b = block();
    const text = blockToText(b, { title: 'test', trackNames: ['Pad', 'Lead'] });
    const back = textToBlock(text);
    expect(back).toEqual(b);
    expect(blockToText(back, { title: 'test', trackNames: ['Pad', 'Lead'] })).toBe(text);
  });

  it('round-trips every scene of the demo song, leaving the project as it was', () => {
    const project = demoProject();
    for (const scene of project.scenes) {
      const back = textToBlock(sceneToText(project, scene));
      expect(back).toEqual(sceneBlock(project, scene));
      expect(projectWithSceneBlock(project, scene.id, back)).toEqual(project);
    }
  });

  it('normalizes cells without content to empty cells', () => {
    const text = blockToText({ cells: [[{}, { fx: [null, null] }]], tracks: [2] });
    expect(textToBlock(text).cells).toEqual([[null, null]]);
  });

  it('accepts lower case, extra spaces, comments and blank lines', () => {
    const text = [
      '# copied from somewhere',
      'Krautrecker pattern text 1',
      'lines: 2',
      'tracks: 2',
      '',
      '00 |  c#4 7f ..  .  p20 ...  :  ... .. .. . ... ... |',
      '# a comment between lines',
      '01 | off .. .. . ... ... : ^^^ .. 40 2 a0f v23',
    ].join('\r\n');
    expect(textToBlock(text).cells).toEqual([
      [{ note: 61, volume: 0x7f, fx: [{ type: 'porta', value: 0x20 }] }, null],
      [{ note: NOTE_OFF }, { note: NOTE_CUT, pan: 0, delay: 2, fx: [{ type: 'volSlide', value: 0x0f }, { type: 'vibrato', value: 0x23 }] }],
    ]);
  });
});

describe('pattern text errors', () => {
  const header = 'Krautrecker pattern text 1\nlines: 1\ntracks: 1 1\n';
  const error = (text: string): PatternTextError => {
    try {
      textToBlock(text);
    } catch (e) {
      if (e instanceof PatternTextError) return e;
      throw e;
    }
    throw new Error('expected a parse error');
  };

  it('points at the bad field with line and column', () => {
    const e = error(header + '00 | C-4 .. .. . ... ... | X-4 .. .. . ... ... |');
    expect([e.line, e.column]).toEqual([4, 28]);
    expect(e.message).toMatch(/note must be like C-4/);
  });

  it('reports values out of range', () => {
    expect(error(header + '00 | C-4 80 .. . ... ... | ... .. .. . ... ... |').message).toMatch(/volume 80 is out of range/);
    expect(error(header + '00 | C-4 .. 80 . ... ... | ... .. .. . ... ... |').message).toMatch(/pan 80/);
    expect(error(header + '00 | ... .. .. G ... ... | ... .. .. . ... ... |').message).toMatch(/delay must be 1 hex digit/);
    expect(error(header + '00 | ... .. .. . ... ... | ... .. .. . Q10 ... |')).toMatchObject({ line: 4, column: 40 });
    expect(error(header + '00 | ... .. .. . ... ... | ... .. .. . P1G ... |')).toMatchObject({ line: 4, column: 41 });
  });

  it('checks the structure: magic line, headers, tracks, columns, fields and line numbers', () => {
    expect(error('hello').message).toMatch(/not pattern text/);
    expect(error('Krautrecker pattern text 2\n').message).toMatch(/unsupported pattern text version 2/);
    expect(error('Krautrecker pattern text 1\ntracks: 1\n00 | ... .. .. . ... ... |').message).toMatch(/missing header "lines/);
    expect(error('Krautrecker pattern text 1\nlines: 1\ncolumns: 1\n')).toMatchObject({ line: 3, column: 1 });
    expect(error(header + '00 | ... .. .. . ... ... |').message).toMatch(/expected 2 tracks/);
    expect(error(header + '00 | ... .. .. . ... ... : ... .. .. . ... ... | ... .. .. . ... ... |').message).toMatch(/track 1: expected 1 note column/);
    expect(error(header + '00 | ... .. .. . ... | ... .. .. . ... ... |').message).toMatch(/found 5/);
    expect(error(header + '01 | ... .. .. . ... ... | ... .. .. . ... ... |').message).toMatch(/line number 01 out of sequence/);
    expect(error(header)).toMatchObject({ message: expect.stringMatching(/expected 1 data lines, found 0/) });
    expect(error(header + '00 | ... .. .. . ... ... | ... .. .. . ... ... |\n01 | ... .. .. . ... ... | ... .. .. . ... ... |').line).toBe(5);
  });

  it('tryTextToBlock returns null for anything that is not pattern text', () => {
    expect(tryTextToBlock('some text from another app')).toBeNull();
    expect(tryTextToBlock(blockToText(block()))).toEqual(block());
  });
});

describe('importing a whole scene', () => {
  it('gives a changed track a new clip and leaves linked clips in other scenes alone', () => {
    const project = demoProject();
    const scene = project.scenes.find((x) => x.id === 'scn_valley')!;
    const block = sceneBlock(project, scene);
    block.cells[1][0] = { note: 36, volume: 0x40 };
    const next = projectWithSceneBlock(project, scene.id, block);
    const valley = next.scenes.find((x) => x.id === 'scn_valley')!;
    const drums = valley.slots.find((x) => x.trackId === 'trk_drums')!;
    expect(drums.clipId).not.toBe('clp_drums_motorik');
    const clip = next.clips.find((c) => c.id === drums.clipId)!;
    expect(clip.lines).toBe(64);
    expect(clip.cells[1][0]).toEqual({ note: 36, volume: 0x40 });
    // The linked one-bar clip is unchanged, and the other scenes still play it.
    expect(next.clips.find((c) => c.id === 'clp_drums_motorik')).toEqual(project.clips.find((c) => c.id === 'clp_drums_motorik'));
    expect(next.scenes.find((x) => x.id === 'scn_autobahn')!.slots.find((x) => x.trackId === 'trk_drums')!.clipId).toBe('clp_drums_motorik');
    // Unchanged tracks keep their clips and the slot mix stays.
    expect(valley.slots.find((x) => x.trackId === 'trk_hats')!.clipId).toBe('clp_hats_eighths');
    expect(valley.slots.find((x) => x.trackId === 'trk_bass')).toEqual({ trackId: 'trk_bass', clipId: 'clp_bass_motor', transpose: 5 });
  });

  it('follows the text in lines and note columns; an emptied track plays no clip', () => {
    const project = demoProject();
    const columns = project.tracks.map((_, t) => (t === 4 ? 2 : 1));
    const cells = [columns.flatMap((_, t) => (t === 4 ? [{ note: 64 }, { note: 67 }] : [null]))];
    const next = projectWithSceneBlock(project, 'scn_valley', textToBlock(blockToText({ cells, tracks: columns })));
    const valley = next.scenes.find((x) => x.id === 'scn_valley')!;
    expect(valley.lines).toBe(1);
    const pad = next.clips.find((c) => c.id === valley.slots.find((x) => x.trackId === 'trk_pad')!.clipId)!;
    expect(pad.noteColumns).toBe(2);
    expect(pad.cells).toEqual([[{ note: 64 }, { note: 67 }]]);
    expect(valley.slots.find((x) => x.trackId === 'trk_pad')!.transpose).toBe(5);
    expect(valley.slots.find((x) => x.trackId === 'trk_drums')!.clipId).toBeNull();
  });

  it('refuses a text with a different number of tracks', () => {
    expect(() => projectWithSceneBlock(demoProject(), 'scn_dawn', { cells: [[null]], tracks: [1] })).toThrow(/1 tracks, but the song has 10/);
  });
});
