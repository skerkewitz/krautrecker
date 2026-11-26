import { NOTE_CUT, NOTE_OFF, type Cell, type Clip, type DeviceMode, type EffectType } from '../model/types';

/**
 * The piano roll's view of a clip, and its note edits. The roll keeps no notes of its own: it reads
 * them from the tracker cells and writes cells back. A note starts at its cell and holds until the
 * next note, OFF or CUT that ends it: in its own column, or in any column on a mono or legato
 * device, which plays one note at a time. A drum hit has no length; it rings out on its own.
 *
 * Every edit keeps the notes it does not touch exactly as they were: deleting or moving a note
 * that ended the note before it writes an OFF in its place, so that note keeps its length.
 */

export interface NotePos {
  line: number;
  column: number;
}

export interface RollNote extends NotePos {
  pitch: number;
  /** Lines held: up to the event that ends it, or the clip end. 1 for a drum hit. */
  length: number;
  /** The OFF or CUT that ends it, if one does (rather than the next note or the clip end). */
  off: NotePos | null;
  cell: Cell;
}

/** The cell fields that travel with a note when it moves. */
export type NoteCell = Omit<Cell, 'note'>;

const isSolo = (mode: DeviceMode | null) => mode === 'mono' || mode === 'legato';

/** Effects that act on a note (as opposed to the track or the song): they go with the note when it moves or is deleted. */
const NOTE_FX = new Set<EffectType>(['slideUp', 'slideDown', 'porta', 'vibrato', 'tremolo', 'volSlide', 'panSlide', 'cut', 'retrig', 'gain', 'noise']);

export function rollNotes(clip: Clip, mode: DeviceMode | null): RollNote[] {
  const solo = isSolo(mode);
  const notes: RollNote[] = [];
  const open = new Map<number, RollNote>();
  for (let line = 0; line < clip.lines; line++) {
    const row = clip.cells[line];
    if (!row) continue;
    for (let column = 0; column < clip.noteColumns; column++) {
      const cell = row[column];
      const note = cell?.note;
      if (note === undefined || !cell) continue;
      const slot = solo ? -1 : column;
      const prev = open.get(slot);
      if (prev) {
        prev.length = line - prev.line;
        if (note === NOTE_OFF || note === NOTE_CUT) prev.off = { line, column };
        open.delete(slot);
      }
      if (typeof note !== 'number') continue;
      const n: RollNote = { line, column, pitch: note, length: 1, off: null, cell };
      notes.push(n);
      if (mode !== 'drum') open.set(slot, n);
    }
  }
  for (const n of open.values()) n.length = clip.lines - n.line;
  return notes;
}

export function noteAt(clip: Clip, mode: DeviceMode | null, at: NotePos): RollNote | undefined {
  return rollNotes(clip, mode).find((n) => n.line === at.line && n.column === at.column);
}

// ------------------------------------------------------------------ cell helpers

function cloneCells(clip: Clip, columns = clip.noteColumns): (Cell | null)[][] {
  return Array.from({ length: clip.lines }, (_, l) => Array.from({ length: columns }, (_, c) => clip.cells[l]?.[c] ?? null));
}

function clean(cell: Cell): Cell | null {
  const out: Cell = {};
  for (const [k, v] of Object.entries(cell) as [keyof Cell, unknown][]) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  if (out.fx && !out.fx.some((e) => e)) delete out.fx;
  return Object.keys(out).length ? out : null;
}

/** The first line after `line` where an event ends a note in this slot (column, or any column when solo). */
function nextEvent(cells: (Cell | null)[][], solo: boolean, column: number, line: number): number {
  for (let l = line + 1; l < cells.length; l++) {
    const row = cells[l];
    if (solo ? row.some((c) => c?.note !== undefined) : row[column]?.note !== undefined) return l;
  }
  return cells.length;
}

/** Removes the note from a cell, with what belongs to it; track and song effects stay. */
function withoutNote(cell: Cell | null): Cell | null {
  if (!cell) return null;
  const fx = cell.fx?.map((e) => (e && NOTE_FX.has(e.type) ? null : e));
  return clean({ ...cell, note: undefined, volume: undefined, pan: undefined, delay: undefined, fx });
}

function noteCellOf(cell: Cell): NoteCell {
  const fx = cell.fx?.filter((e) => e && NOTE_FX.has(e.type));
  return clean({ volume: cell.volume, pan: cell.pan, delay: cell.delay, fx: fx?.length ? fx : undefined }) ?? {};
}

/** A column where a note from `line` for `length` lines meets nothing, or a new column (up to 8), or null. */
function freeColumn(clip: Clip, cells: (Cell | null)[][], notes: RollNote[], mode: DeviceMode | null, line: number, length: number): number | null {
  if (isSolo(mode)) return 0;
  for (let c = 0; c < clip.noteColumns; c++) {
    if (cells[line][c]?.note !== undefined) continue;
    const covered = notes.some((n) => n.column === c && n.line <= line && line < n.line + n.length);
    if (covered) continue;
    if (mode === 'drum') return c;
    let clear = true;
    for (let l = line + 1; l < Math.min(clip.lines, line + length); l++) if (cells[l][c]?.note !== undefined) clear = false;
    if (clear) return c;
  }
  return clip.noteColumns < 8 ? clip.noteColumns : null;
}

// ------------------------------------------------------------------ edits

export interface NoteEdit {
  clip: Clip;
  note: NotePos;
}

/**
 * Adds a note at `line`, held `length` lines (cut short by the next note of its slot), in a column
 * where it meets nothing. A note that needs an end before the next event gets an OFF there.
 * Returns null when every column is taken and there are already eight.
 */
export function addNote(clip: Clip, mode: DeviceMode | null, line: number, pitch: number, length: number, extra: NoteCell = {}): NoteEdit | null {
  if (line < 0 || line >= clip.lines) return null;
  const notes = rollNotes(clip, mode);
  const column = freeColumn(clip, cloneCells(clip), notes, mode, line, length);
  if (column === null) return null;
  const columns = Math.max(clip.noteColumns, column + 1);
  const cells = cloneCells(clip, columns);
  cells[line][column] = clean({ ...(cells[line][column] ?? {}), ...extra, note: Math.max(0, Math.min(127, pitch)) });
  if (mode !== 'drum') {
    const end = Math.min(line + Math.max(1, length), nextEvent(cells, isSolo(mode), column, line));
    if (end < clip.lines && end < nextEvent(cells, isSolo(mode), column, line)) cells[end][column] = clean({ ...(cells[end][column] ?? {}), note: NOTE_OFF });
  }
  return { clip: { ...clip, noteColumns: columns, cells }, note: { line, column } };
}

/** Deletes a note and its OFF. A note it ended keeps its length through an OFF in its place. */
export function deleteNote(clip: Clip, mode: DeviceMode | null, at: NotePos): Clip {
  const notes = rollNotes(clip, mode);
  const n = notes.find((x) => x.line === at.line && x.column === at.column);
  if (!n) return clip;
  const cells = cloneCells(clip);
  cells[n.line][n.column] = withoutNote(cells[n.line][n.column]);
  if (n.off) {
    const off = cells[n.off.line][n.off.column];
    cells[n.off.line][n.off.column] = off ? clean({ ...off, note: undefined }) : null;
  }
  if (mode !== 'drum') {
    const solo = isSolo(mode);
    const before = notes.find((x) => x !== n && x.off === null && x.line + x.length === n.line && (solo || x.column === n.column));
    if (before && cells[n.line][n.column]?.note === undefined) cells[n.line][n.column] = clean({ ...(cells[n.line][n.column] ?? {}), note: NOTE_OFF });
  }
  return { ...clip, cells };
}

/** Moves a note to another line and pitch, with its length, volume, pan, delay and note effects. */
export function moveNote(clip: Clip, mode: DeviceMode | null, at: NotePos, line: number, pitch: number): NoteEdit | null {
  const n = noteAt(clip, mode, at);
  if (!n) return null;
  if (line === n.line && pitch === n.pitch) return { clip, note: at };
  return addNote(deleteNote(clip, mode, at), mode, line, pitch, n.length, noteCellOf(n.cell));
}

/** Sets how long a note is held, up to the next note of its slot; a drum hit has no length. */
export function resizeNote(clip: Clip, mode: DeviceMode | null, at: NotePos, length: number): Clip {
  if (mode === 'drum') return clip;
  const n = noteAt(clip, mode, at);
  if (!n) return clip;
  const cells = cloneCells(clip);
  if (n.off) {
    const off = cells[n.off.line][n.off.column];
    cells[n.off.line][n.off.column] = off ? clean({ ...off, note: undefined }) : null;
  }
  const limit = nextEvent(cells, isSolo(mode), n.column, n.line);
  const end = Math.min(n.line + Math.max(1, Math.round(length)), limit);
  if (end < limit && end < clip.lines) cells[end][n.column] = clean({ ...(cells[end][n.column] ?? {}), note: NOTE_OFF });
  return { ...clip, cells };
}

/** Sets or clears (undefined) a note's volume or pan. */
export function setNoteValue(clip: Clip, at: NotePos, field: 'volume' | 'pan', value: number | undefined): Clip {
  const cell = clip.cells[at.line]?.[at.column];
  if (!cell || typeof cell.note !== 'number' || cell[field] === value) return clip;
  const cells = cloneCells(clip);
  cells[at.line][at.column] = clean({ ...cell, [field]: value });
  return { ...clip, cells };
}

/**
 * The volume each note plays at, for the velocity lane: its own, else 127. On a legato device a
 * note without its own volume that follows the previous note without a gap keeps that note's
 * volume, as the compiler plays it.
 */
export function effectiveVolumes(notes: RollNote[], mode: DeviceMode | null): number[] {
  let prev: { end: number; volume: number } | null = null;
  return notes.map((n) => {
    const tied = mode === 'legato' && prev !== null && prev.end === n.line;
    const v = n.cell.volume ?? (tied ? prev!.volume : 127);
    prev = { end: n.line + n.length, volume: v };
    return v;
  });
}
