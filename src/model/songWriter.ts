import { newClip, newScene } from './defaults';
import { FX_BY_LETTER } from './notes';
import type { Cell, CellNote, Clip, Effect, Scene, Slot } from './types';
import { NOTE_OFF } from './types';

/**
 * Helpers for writing demo songs in code: note names, effects by letter, a writer for clip cells
 * and an arrangement that collects clips and scenes with stable IDs. Everything is deterministic,
 * so a song built with them compiles to the same IR on every run.
 */

const PITCH: Record<string, number> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };

/** Note name to MIDI number: 'E2' = 40, 'C4' = 60. Flats are not accepted; write the sharp. */
export function n(name: string): number {
  const m = /^([A-G]#?)(\d)$/.exec(name);
  if (!m) throw new Error(`bad note ${name}`);
  return (Number(m[2]) + 1) * 12 + PITCH[m[1]];
}

/** Effect from its letter, e.g. fx('H', 0x10). */
export function fx(letter: string, value: number): Effect {
  const type = FX_BY_LETTER[letter];
  if (!type) throw new Error(`bad effect ${letter}`);
  return { type, value };
}

/** Writes the cells of one clip. */
export class ClipWriter {
  constructor(readonly clip: Clip) {}

  /** Writes into a cell, keeping what is there; effects fill the free effect columns. */
  put(line: number, col: number, cell: { note?: CellNote; volume?: number }, ...effects: Effect[]): this {
    if (line < 0 || line >= this.clip.lines) throw new Error(`line ${line} is outside clip ${this.clip.name}`);
    const old: Cell = this.clip.cells[line][col] ?? {};
    const list = [...(old.fx ?? []).filter((e): e is Effect => !!e), ...effects];
    if (list.length > 2) throw new Error(`more than two effects in clip ${this.clip.name} at line ${line}`);
    const next: Cell = { ...old, ...cell };
    if (list.length) next.fx = list;
    this.clip.cells[line][col] = next;
    return this;
  }

  note(line: number, col: number, note: CellNote, volume?: number, ...effects: Effect[]): this {
    return this.put(line, col, volume === undefined ? { note } : { note, volume }, ...effects);
  }

  fx(line: number, col: number, ...effects: Effect[]): this {
    return this.put(line, col, {}, ...effects);
  }

  chord(line: number, notes: number[], volume: number, ...effects: Effect[]): this {
    notes.forEach((note, c) => this.note(line, c, note, volume, ...effects));
    return this;
  }

  off(line: number, cols: number): this {
    for (let c = 0; c < cols; c++) this.note(line, c, NOTE_OFF);
    return this;
  }

  /**
   * Writes a melody into one column from `start`: space-separated `note:lines` tokens, such as
   * `A4:4 C5:2 E5:2`. `r:lines` is a rest (a note-off), `-:lines` holds the previous note, and a
   * note may carry one effect after a slash, `G5:4/P20`. Returns the line after the last token.
   */
  phrase(start: number, col: number, text: string, volume?: number): number {
    let line = start;
    for (const token of text.trim().split(/\s+/)) {
      const m = /^([A-G]#?\d|r|-):(\d+)(?:\/([A-Z])([0-9A-F]{2}))?$/.exec(token);
      if (!m) throw new Error(`bad phrase token ${token}`);
      const [, what, len, letter, value] = m;
      const effects = letter ? [fx(letter, parseInt(value, 16))] : [];
      if (what === 'r') this.note(line, col, NOTE_OFF);
      else if (what !== '-') this.note(line, col, n(what), volume, ...effects);
      else if (effects.length) this.fx(line, col, ...effects);
      line += Number(len);
    }
    return line;
  }
}

/** A song's tracks: key -> [track ID, device ID (null = no device), note columns of its clips]. */
export type TrackTable = Record<string, readonly [string, string | null, number]>;

/** Collects the clips and scenes of a song. */
export class Arrangement<T extends TrackTable> {
  readonly clips: Clip[] = [];
  readonly scenes: Scene[] = [];

  constructor(
    readonly tracks: T,
    /** Lines of a scene, and of a clip unless it says otherwise. */
    readonly lines = 64,
  ) {}

  /** A new clip on a track. Its ID comes from the track and the clip name, so it stays stable. */
  clip(track: keyof T & string, name: string, lines = this.lines): ClipWriter {
    const [trackId, , columns] = this.tracks[track];
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const id = `clp_${track.toLowerCase()}_${slug}`;
    if (this.clips.some((c) => c.id === id)) throw new Error(`clip ${id} exists twice`);
    const clip = newClip(trackId, name, lines, columns, id);
    this.clips.push(clip);
    return new ClipWriter(clip);
  }

  /** A scene; each entry puts a clip on its track, with optional slot overrides. */
  scene(id: string, name: string, slots: [ClipWriter, Partial<Omit<Slot, 'trackId' | 'clipId'>>?][], lines = this.lines): Scene {
    const scene = newScene(
      name,
      lines,
      slots.map(([w, mix]) => ({ trackId: w.clip.trackId, clipId: w.clip.id, ...mix })),
      id,
    );
    this.scenes.push(scene);
    return scene;
  }
}
