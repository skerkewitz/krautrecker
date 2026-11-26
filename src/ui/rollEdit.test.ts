import { describe, expect, it } from 'vitest';
import { newClip } from '../model/defaults';
import { demoProject } from '../model/demoSong';
import { NOTE_OFF, type Cell, type Clip } from '../model/types';
import { addNote, deleteNote, effectiveVolumes, moveNote, resizeNote, rollNotes, setNoteValue } from './rollEdit';

function clip(cells: [number, number, Cell][], columns = 1, lines = 16): Clip {
  const c = newClip('t', 'c', lines, columns, 'c');
  for (const [l, col, cell] of cells) c.cells[l][col] = cell;
  return c;
}

/** Notes as [line, column, pitch, length]. */
const shape = (c: Clip, mode: Parameters<typeof rollNotes>[1] = 'poly') => rollNotes(c, mode).map((n) => [n.line, n.column, n.pitch, n.length]);

describe('reading notes from cells', () => {
  it('holds a note until the next event in its column, and records the OFF that ends it', () => {
    const c = clip(
      [
        [0, 0, { note: 60 }],
        [4, 0, { note: NOTE_OFF }],
        [2, 1, { note: 64 }],
        [8, 1, { note: 67 }],
      ],
      2,
    );
    expect(shape(c)).toEqual([
      [0, 0, 60, 4],
      [2, 1, 64, 6],
      [8, 1, 67, 8],
    ]);
    expect(rollNotes(c, 'poly')[0].off).toEqual({ line: 4, column: 0 });
  });

  it('ends a mono note at a note in any column; drum hits are one line', () => {
    const c = clip(
      [
        [0, 0, { note: 60 }],
        [3, 1, { note: 62 }],
      ],
      2,
    );
    expect(shape(c, 'mono')).toEqual([
      [0, 0, 60, 3],
      [3, 1, 62, 13],
    ]);
    expect(shape(c, 'drum').map((n) => n[3])).toEqual([1, 1]);
  });

  it('reads the demo lead as the melody it is', () => {
    const p = demoProject();
    const lead = p.clips.find((c) => c.id === 'clp_lead_berholspur')!;
    const notes = rollNotes(lead, 'legato');
    expect(notes.length).toBe(18);
    expect(notes[notes.length - 1]).toMatchObject({ line: 56, length: 6, off: { line: 62, column: 0 } });
    // Only the first note has a volume; legato carries it over to every note that follows without a gap.
    expect(effectiveVolumes(notes, 'legato').every((v) => v === 0x70)).toBe(true);
    expect(effectiveVolumes(notes, 'poly').slice(0, 2)).toEqual([0x70, 127]);
  });
});

describe('adding notes', () => {
  it('writes the note and an OFF at its end', () => {
    const r = addNote(clip([]), 'poly', 2, 60, 4)!;
    expect(r.note).toEqual({ line: 2, column: 0 });
    expect(r.clip.cells[2][0]).toEqual({ note: 60 });
    expect(r.clip.cells[6][0]).toEqual({ note: NOTE_OFF });
  });

  it('needs no OFF where the next note or the clip end ends it anyway', () => {
    const c = clip([[4, 0, { note: 62 }]]);
    const r = addNote(c, 'mono', 0, 60, 8)!;
    expect(shape(r.clip, 'mono')).toEqual([
      [0, 0, 60, 4],
      [4, 0, 62, 12],
    ]);
    expect(addNote(clip([]), 'poly', 14, 60, 4)!.clip.cells.flat().filter((x) => x).length).toBe(1);
  });

  it('puts an overlapping note in a free column, adding one when needed', () => {
    const c = clip([[0, 0, { note: 60 }], [8, 0, { note: NOTE_OFF }]]);
    const r = addNote(c, 'poly', 2, 64, 2)!;
    expect(r.note.column).toBe(1);
    expect(r.clip.noteColumns).toBe(2);
    expect(shape(r.clip)).toEqual([
      [0, 0, 60, 8],
      [2, 1, 64, 2],
    ]);
  });

  it('writes drum hits without an OFF and keeps an effect already on the cell', () => {
    const c = clip([[0, 0, { fx: [{ type: 'tempo', value: 0x80 }] }]]);
    const r = addNote(c, 'drum', 0, 36, 4, { volume: 100 })!;
    expect(r.clip.cells[0][0]).toEqual({ fx: [{ type: 'tempo', value: 0x80 }], volume: 100, note: 36 });
    expect(r.clip.cells.flat().filter((x) => x).length).toBe(1);
  });
});

describe('changing notes', () => {
  const base = () =>
    clip([
      [0, 0, { note: 60, volume: 90, fx: [{ type: 'vibrato', value: 0x23 }, { type: 'trackVolume', value: 0x40 }] }],
      [4, 0, { note: 62 }],
      [8, 0, { note: NOTE_OFF }],
    ]);

  it('deletes a note with its OFF; the note it ended keeps its length', () => {
    const c = deleteNote(base(), 'poly', { line: 4, column: 0 });
    expect(shape(c)).toEqual([[0, 0, 60, 4]]);
    expect(c.cells[4][0]).toEqual({ note: NOTE_OFF });
    expect(c.cells[8][0]).toBeNull();
  });

  it('deletes the note and its note effects, but keeps track effects on the cell', () => {
    const c = deleteNote(base(), 'poly', { line: 0, column: 0 });
    expect(c.cells[0][0]).toEqual({ fx: [null, { type: 'trackVolume', value: 0x40 }] });
    expect(shape(c)).toEqual([[4, 0, 62, 4]]);
  });

  it('moves a note with its length, volume and note effects', () => {
    const r = moveNote(base(), 'poly', { line: 0, column: 0 }, 10, 65)!;
    expect(shape(r.clip)).toEqual([
      [4, 0, 62, 4],
      [10, 0, 65, 4],
    ]);
    expect(r.clip.cells[10][0]).toEqual({ volume: 90, fx: [{ type: 'vibrato', value: 0x23 }], note: 65 });
    expect(r.note).toEqual({ line: 10, column: 0 });
  });

  it('resizes up to the next note, and not for drum hits', () => {
    let c = resizeNote(base(), 'poly', { line: 4, column: 0 }, 2);
    expect(shape(c)).toEqual([
      [0, 0, 60, 4],
      [4, 0, 62, 2],
    ]);
    c = resizeNote(c, 'poly', { line: 0, column: 0 }, 9);
    expect(shape(c)[0]).toEqual([0, 0, 60, 4]);
    expect(resizeNote(base(), 'drum', { line: 0, column: 0 }, 9)).toEqual(base());
  });

  it('sets and clears volume and pan', () => {
    let c = setNoteValue(base(), { line: 4, column: 0 }, 'volume', 50);
    expect(c.cells[4][0]).toEqual({ note: 62, volume: 50 });
    c = setNoteValue(c, { line: 0, column: 0 }, 'volume', undefined);
    expect(c.cells[0][0]?.volume).toBeUndefined();
    expect(setNoteValue(c, { line: 8, column: 0 }, 'pan', 10)).toBe(c);
  });
});
