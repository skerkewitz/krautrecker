import { NOTE_CUT, NOTE_OFF, type Clip, type DeviceMode } from '../model/types';

/**
 * What a clip looks like in the scene grid and the song view: its notes as bars. This is a picture
 * of the written cells, not of the sound, so it ignores envelopes, effects and voice limits.
 */

export interface PreviewNote {
  line: number;
  /** Lines the note is held. */
  length: number;
  pitch: number;
}

/**
 * The notes of a clip. A note holds until the next note, OFF or CUT in its column, or the clip
 * end. Mono and legato devices play one note at a time, so there a note in any column ends it. A
 * drum hit is drawn one line long, because a drum rings out on its own.
 */
export function clipNotes(clip: Clip, mode: DeviceMode | null): PreviewNote[] {
  const solo = mode === 'mono' || mode === 'legato';
  const notes: PreviewNote[] = [];
  const open = new Map<number, PreviewNote>();
  const close = (slot: number, line: number) => {
    const n = open.get(slot);
    if (n) n.length = Math.max(1, line - n.line);
    open.delete(slot);
  };
  for (let line = 0; line < clip.lines; line++) {
    const row = clip.cells[line];
    if (!row) continue;
    for (let c = 0; c < clip.noteColumns; c++) {
      const note = row[c]?.note;
      if (note === undefined) continue;
      const slot = solo ? -1 : c;
      close(slot, line);
      if (note === NOTE_OFF || note === NOTE_CUT) continue;
      const n = { line, length: 1, pitch: note };
      notes.push(n);
      if (mode !== 'drum') open.set(slot, n);
    }
  }
  for (const slot of [...open.keys()]) close(slot, clip.lines);
  return notes;
}

/** Lines that hold an effect but no note: what a clip of only automation (tempo, echo) shows. */
export function effectLines(clip: Clip): number[] {
  const lines: number[] = [];
  for (let line = 0; line < clip.lines; line++) {
    const row = clip.cells[line];
    if (row?.some((cell) => cell?.fx?.some((e) => e) && cell.note === undefined)) lines.push(line);
  }
  return lines;
}

/** "1 bar", "4 bars", or "24 lines" when the length is not whole bars. */
export function lengthLabel(lines: number, linesPerBar: number): string {
  if (linesPerBar > 0 && lines % linesPerBar === 0) {
    const bars = lines / linesPerBar;
    return bars === 1 ? '1 bar' : `${bars} bars`;
  }
  return `${lines} lines`;
}
