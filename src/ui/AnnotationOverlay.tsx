import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { parseChord } from '../model/harmony';
import { hex } from '../model/notes';
import type { ChordMarker } from '../model/types';
import { LINE_NUMBER_CHARS } from './annotationCanvas';
import { closeAnnotationEditor, commitAnnotation, focusTrackerGrid, useAnnotationEdit, type AnnotationEdit } from './annotationEditor';
import { chordMarkerAt, commentsAt } from './harmonyEdit';
import type { SceneGrid } from './sceneEdit';
import { theme } from './theme';

/** What the mouse is over in the tracker grid: the line numbers, the chord lane, or a track. */
export interface HoverTarget {
  line: number;
  area: 'gutter' | 'lane' | 'track';
  track: number;
}

interface Props {
  grid: SceneGrid;
  first: number;
  rows: number;
  cw: number;
  /** Track start positions in chars. */
  trackX: number[];
  /** Height of the track headers above the grid canvas. */
  top: number;
  hover: HoverTarget | null;
  /** Marker carried into this scene from earlier scenes in song order. */
  carried: ChordMarker | null;
}

/**
 * HTML on top of the tracker canvas: the inline editor for a chord marker or a comment, and the
 * tooltip that shows comments and chords under the mouse.
 */
export function AnnotationOverlay({ grid, first, rows, cw, trackX, top, hover, carried }: Props) {
  const edit = useAnnotationEdit();
  const LH = theme.lineHeight;
  const rowTop = (line: number) => top + Math.max(0, Math.min(rows - 1, line - first)) * LH;
  const areaLeft = (area: HoverTarget['area'], track: number | null) =>
    area === 'gutter' ? 2 : area === 'lane' || track === null ? LINE_NUMBER_CHARS * cw : trackX[track] * cw;

  if (edit && edit.sceneId === grid.scene.id) {
    const left = edit.kind === 'chord' ? areaLeft('lane', null) : areaLeft('track', trackIndex(grid, edit.trackId));
    return (
      <Floating className="annotation-edit" top={rowTop(edit.line) - 1} left={left}>
        <AnnotationInput key={`${edit.kind}:${edit.line}:${edit.kind === 'comment' ? edit.trackId : ''}`} edit={edit} grid={grid} />
      </Floating>
    );
  }

  if (!hover || hover.line < first || hover.line >= first + rows) return null;
  const text = tipText(grid, hover, carried);
  if (!text) return null;
  // Below the row in the upper half of the grid, above it in the lower half.
  const below = hover.line - first < rows / 2;
  const y = below ? rowTop(hover.line) + LH + 2 : rowTop(hover.line) - 2;
  return (
    <Floating className={`annotation-tip${below ? '' : ' above'}`} top={y} left={areaLeft(hover.area, hover.track)}>
      {text}
    </Floating>
  );
}

/**
 * An absolutely placed box in the scrolling grid, kept inside the part that is scrolled into view,
 * so an editor or tooltip near the right edge never forces a horizontal scroll.
 */
function Floating({ className, top, left, children }: { className: string; top: number; left: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const view = el?.parentElement;
    if (!el || !view) return;
    const right = view.scrollLeft + view.clientWidth - 4;
    el.style.left = `${Math.max(view.scrollLeft + 4, Math.min(left, right - el.offsetWidth))}px`;
  });
  return (
    <div ref={ref} className={className} style={{ top }}>
      {children}
    </div>
  );
}

/** The position of a track in the grid, or null for the whole line (and for a track that is gone). */
function trackIndex(grid: SceneGrid, trackId: string | null): number | null {
  const i = trackId === null ? -1 : grid.tracks.findIndex((t) => t.track.id === trackId);
  return i >= 0 ? i : null;
}

function tipText(grid: SceneGrid, h: HoverTarget, carried: ChordMarker | null): string | null {
  const scene = grid.scene;
  if (h.area === 'lane') {
    let marker: ChordMarker | null = null;
    for (const m of scene.chords) if (m.line <= h.line && m.line < scene.lines) marker = m;
    const shown = marker ?? carried;
    if (!shown) return null;
    const from = marker ? `from line ${hex(marker.line, 2)}` : 'carried over from the previous scene';
    const valid = parseChord(shown.symbol) !== null;
    return `${shown.symbol} · ${from}${valid ? '' : ' · not a chord symbol Krautrecker knows'}`;
  }
  const list = commentsAt(scene, h.line, h.area === 'gutter' ? null : (grid.tracks[h.track]?.track.id ?? null));
  return list.length ? list.map((c) => c.text).join('\n') : null;
}

function AnnotationInput({ edit, grid }: { edit: AnnotationEdit; grid: SceneGrid }) {
  const scene = grid.scene;
  const initial =
    edit.kind === 'chord' ? (chordMarkerAt(scene, edit.line)?.symbol ?? '') : (scene.comments.find((c) => c.id === edit.commentId)?.text ?? '');
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // No scrolling on focus: Floating already placed the editor where it can be seen.
    ref.current?.focus({ preventScroll: true });
    ref.current?.select();
  }, []);

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) commitAnnotation(edit, text);
    else closeAnnotationEditor();
    focusTrackerGrid();
  };

  const track = edit.kind === 'comment' ? trackIndex(grid, edit.trackId) : null;
  const where = `${hex(edit.line, 2)}${edit.kind === 'comment' ? (track === null ? ' line' : ` T${track + 1}`) : ''}`;
  const invalid = edit.kind === 'chord' && text.trim() !== '' && !parseChord(text);
  return (
    <>
      <span className="annotation-label">
        {edit.kind === 'chord' ? 'Chord' : 'Comment'} {where}
      </span>
      <input
        ref={ref}
        className={`${edit.kind}${invalid ? ' invalid' : ''}`}
        value={text}
        placeholder={edit.kind === 'chord' ? 'Em, D/E, Cmaj7' : 'e.g. sounds off'}
        title={invalid ? 'Not a chord symbol Krautrecker knows; it is kept, but marked.' : 'Enter saves, Esc cancels, empty removes'}
        spellCheck={edit.kind === 'comment'}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            finish(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
          }
        }}
      />
    </>
  );
}
