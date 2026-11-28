import { MODES, parseChord, scaleDegree, type Chord } from '../model/harmony';
import type { ChordMarker, LineComment, Mode, MusicalKey, Project, Scene, TrackId } from '../model/types';

/**
 * Pure edit operations for the harmonic intent (keys, chord markers) and line comments of a
 * scene. None of this reaches the compiler: markers and comments never change the sound.
 */

export const MODE_NAMES = Object.keys(MODES) as Mode[];

// ------------------------------------------------------------------ keys

export function setSongKey(p: Project, key: MusicalKey | null): Project {
  return { ...p, key };
}

export function setSceneKey(scene: Scene, key: MusicalKey | null): Scene {
  return { ...scene, key };
}

// ------------------------------------------------------------------ chord markers

function byLine(a: ChordMarker, b: ChordMarker): number {
  return a.line - b.line;
}

/** The marker written at exactly this line, if any. */
export function chordMarkerAt(scene: Scene, line: number): ChordMarker | null {
  return scene.chords.find((m) => m.line === line) ?? null;
}

/**
 * Sets the marker at a line (adds or replaces it); an empty symbol removes it. Symbols that
 * `parseChord` does not understand are kept as typed, so the composer can fix them later.
 */
export function setChordMarker(scene: Scene, line: number, symbol: string): Scene {
  const text = symbol.trim();
  if (text && chordMarkerAt(scene, line)?.symbol === text) return scene;
  const rest = scene.chords.filter((m) => m.line !== line);
  if (!text) return rest.length === scene.chords.length ? scene : { ...scene, chords: rest };
  return { ...scene, chords: [...rest, { line, symbol: text }].sort(byLine) };
}

export function removeChordMarker(scene: Scene, line: number): Scene {
  return setChordMarker(scene, line, '');
}

/**
 * The marker in force at a line of a scene at an order position: the last marker at or before
 * the line, else the last marker of an earlier scene in song order (markers hold across scene
 * boundaries, as in `chordsBySongLine`). A scene outside the song only sees its own markers.
 * Line -1 asks for the marker carried into the scene.
 */
export function chordInForce(p: Project, scene: Scene, orderIndex: number, line: number): ChordMarker | null {
  const own = lastMarker(scene, line);
  if (own) return own;
  if (orderIndex < 0 || p.order[orderIndex] !== scene.id) return null;
  const scenes = new Map(p.scenes.map((x) => [x.id, x]));
  for (let i = orderIndex - 1; i >= 0; i--) {
    const prev = scenes.get(p.order[i]);
    const m = prev && lastMarker(prev, prev.lines - 1);
    if (m) return m;
  }
  return null;
}

function lastMarker(scene: Scene, line: number): ChordMarker | null {
  let found: ChordMarker | null = null;
  for (const m of scene.chords) if (m.line <= line && m.line < scene.lines && (!found || m.line >= found.line)) found = m;
  return found;
}

// ------------------------------------------------------------------ comments

/** By line; on one line, comments on the whole line first, then in the order they were added. */
function byPosition(a: LineComment, b: LineComment): number {
  return a.line - b.line || (a.trackId === null ? 0 : 1) - (b.trackId === null ? 0 : 1);
}

/** Comments at a position; `trackId` null means comments on the whole line. */
export function commentsAt(scene: Scene, line: number, trackId: TrackId | null): LineComment[] {
  return scene.comments.filter((c) => c.line === line && c.trackId === trackId);
}

/** Adds a comment, keeping the list sorted by line and track. Empty text adds nothing. */
export function addComment(scene: Scene, comment: LineComment): Scene {
  const text = comment.text.trim();
  if (!text) return scene;
  return { ...scene, comments: [...scene.comments, { ...comment, text }].sort(byPosition) };
}

/** Changes a comment's text; empty text deletes it. */
export function editComment(scene: Scene, id: string, text: string): Scene {
  const t = text.trim();
  if (!t) return removeComment(scene, id);
  if (!scene.comments.some((c) => c.id === id && c.text !== t)) return scene;
  return { ...scene, comments: scene.comments.map((c) => (c.id === id ? { ...c, text: t } : c)) };
}

export function removeComment(scene: Scene, id: string): Scene {
  const comments = scene.comments.filter((c) => c.id !== id);
  return comments.length === scene.comments.length ? scene : { ...scene, comments };
}

// ------------------------------------------------------------------ line and track operations

/**
 * After an empty line was inserted at `line` in one track: that track's comments at or below it
 * move down with their cells, and those pushed past the end are dropped like the cells. Chord
 * markers belong to the scene, not to a track, so they stay.
 */
export function commentsAfterLineInsert(scene: Scene, trackId: TrackId, line: number): Scene {
  return shiftTrackComments(scene, trackId, (c) => (c.line >= line ? c.line + 1 : c.line));
}

/** After the line `line` was deleted in one track: its comments go with it, later ones move up. */
export function commentsAfterLineDelete(scene: Scene, trackId: TrackId, line: number): Scene {
  return shiftTrackComments(scene, trackId, (c) => (c.line === line ? -1 : c.line > line ? c.line - 1 : c.line));
}

function shiftTrackComments(scene: Scene, trackId: TrackId, newLine: (c: LineComment) => number): Scene {
  if (!scene.comments.some((c) => c.trackId === trackId)) return scene;
  const comments = scene.comments
    .map((c) => (c.trackId === trackId ? { ...c, line: newLine(c) } : c))
    .filter((c) => c.line >= 0 && c.line < scene.lines)
    .sort(byPosition);
  return { ...scene, comments };
}

/** After a track was deleted: its comments go. */
export function commentsAfterTrackDelete(scene: Scene, trackId: TrackId): Scene {
  if (!scene.comments.some((c) => c.trackId === trackId)) return scene;
  return { ...scene, comments: scene.comments.filter((c) => c.trackId !== trackId) };
}

/** Drops chord markers and comments at or past `lines`, for a scene that got shorter. */
export function dropAnnotationsPast(scene: Scene, lines: number): Scene {
  const chords = scene.chords.filter((m) => m.line < lines);
  const comments = scene.comments.filter((c) => c.line < lines);
  if (chords.length === scene.chords.length && comments.length === scene.comments.length) return scene;
  return { ...scene, chords, comments };
}

/**
 * A copy of a scene with a new ID: the same slots (so its clips are linked), copies of its
 * markers, and comments with new IDs, so every comment ID stays unique.
 */
export function cloneScene(scene: Scene, id: string, name: string, commentId: () => string): Scene {
  const copy = structuredClone(scene);
  return { ...copy, id, name, comments: copy.comments.map((c) => ({ ...c, id: commentId() })) };
}

// ------------------------------------------------------------------ song-order listing

export interface CommentEntry {
  comment: LineComment;
  scene: Scene;
  /** First order position that plays the scene, or -1 when the scene is not in the song. */
  orderIndex: number;
}

/**
 * All comments in song order. A scene played several times lists its comments once, at its
 * first order position; scenes outside the song come last.
 */
export function commentsInSongOrder(p: Project): CommentEntry[] {
  const out: CommentEntry[] = [];
  const seen = new Set<string>();
  const scenes = new Map(p.scenes.map((x) => [x.id, x]));
  const add = (scene: Scene, orderIndex: number) => {
    seen.add(scene.id);
    for (const comment of [...scene.comments].sort(byPosition)) out.push({ comment, scene, orderIndex });
  };
  p.order.forEach((id, i) => {
    const scene = scenes.get(id);
    if (scene && !seen.has(id)) add(scene, i);
  });
  for (const scene of p.scenes) if (!seen.has(scene.id)) add(scene, -1);
  return out;
}

// ------------------------------------------------------------------ note relations

/** Interval names above a chord root, in semitones. */
const INTERVALS = ['R', 'b2', '2', 'b3', '3', '4', 'b5', '5', '#5', '6', 'b7', '7'];

export interface NoteHarmony {
  /** Scale degree in the key in force ("1".."7", or with b/# outside the scale); null without a key. */
  degree: string | null;
  inKey: boolean;
  chord: { symbol: string; valid: false } | { symbol: string; valid: true; chordTone: boolean; interval: string } | null;
}

/** How a sounding note relates to the key and the chord in force. */
export function noteHarmony(note: number, key: MusicalKey | null, marker: ChordMarker | null): NoteHarmony {
  const degree = key ? scaleDegree(note, key) : null;
  const inKey = degree !== null && /^\d$/.test(degree);
  let chord: NoteHarmony['chord'] = null;
  if (marker) {
    const parsed: Chord | null = parseChord(marker.symbol);
    if (!parsed) chord = { symbol: marker.symbol, valid: false };
    else {
      const pc = ((note % 12) + 12) % 12;
      chord = { symbol: marker.symbol, valid: true, chordTone: parsed.tones.has(pc), interval: INTERVALS[(pc - parsed.root + 12) % 12] };
    }
  }
  return { degree, inKey, chord };
}
