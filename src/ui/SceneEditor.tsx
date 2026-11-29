import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { IR } from '../compiler/ir';
import { FX_LETTERS, hex, noteName } from '../model/notes';
import { FX_COLUMNS, NOTE_CUT, NOTE_OFF, type Cell, type ChordMarker } from '../model/types';
import { auditionOff, auditionOn, playFromCursor, playScene, togglePlay } from './actions';
import { CHORD_LANE_CHARS, drawAnnotations, LINE_NUMBER_CHARS } from './annotationCanvas';
import { openChordEditor, openCommentEditor } from './annotationEditor';
import { AnnotationOverlay, type HoverTarget } from './AnnotationOverlay';
import { FX_LETTER_SUMMARY, fxHelpText } from './fxHelp';
import {
  backspaceLine,
  clearAtCursor,
  copySelection,
  cutSelection,
  enterChar,
  enterNote,
  insertLine,
  jumpTrack,
  keyToNote,
  moveCursor,
  paste,
  selectAllInTrack,
  selectionRect,
  setCursor,
} from './trackerEdit';
import { CursorComment, KeyPicker, NoteInfo } from './HarmonyBar';
import { chordInForce } from './harmonyEdit';
import {
  addTrack,
  isRepeat,
  makeClipUnique,
  removeTrack,
  sceneGrid,
  setClipColumns,
  setSceneLines,
  setSlotMix,
  setTrackDevice,
  updateScene,
  type SceneGrid,
} from './sceneEdit';
import { MuteSolo, useSilent } from './MuteSolo';
import { Field, FIELD_COUNT, fxField, store, useStore } from './store';
import { measureChar, prepareCanvas, theme, trackColor } from './theme';
import { IslandToolbar, NumberInput, ValueField } from './kit';

/** Characters per note column: "C-4 7F 40 0 U08 V23" plus a gap. */
const COL_CHARS = 20;
/** Line numbers, then the chord lane. */
const GUTTER_CHARS = LINE_NUMBER_CHARS + CHORD_LANE_CHARS;
const HEADER_H = 66;
/** Character offset of each field inside a note column. */
const FIELD_X = [0, 4, 5, 7, 8, 10, 12, 13, 14, 16, 17, 18];
const FIELD_W = [3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];

function trackChars(cols: number): number {
  return cols * COL_CHARS + 1;
}

/** Start of each track in chars, after the gutter. */
function trackStarts(grid: SceneGrid): number[] {
  let x = GUTTER_CHARS;
  return grid.tracks.map((t) => {
    const start = x;
    x += trackChars(t.noteColumns);
    return start;
  });
}

/** Cells the compiler flagged (stolen voice, clamped pitch...), keyed "scene:track:line:col". */
function diagnosticMarks(ir: IR): Map<string, 'warn' | 'error'> {
  const marks = new Map<string, 'warn' | 'error'>();
  const key = (s: { sceneId: string; track: number; line: number; column: number }) => `${s.sceneId}:${s.track}:${s.line}:${s.column}`;
  for (const d of ir.diagnostics) {
    if (!d.source || d.severity === 'info') continue;
    const k = key(d.source);
    if (d.severity === 'error' || !marks.has(k)) marks.set(k, d.severity === 'error' ? 'error' : 'warn');
  }
  for (const lane of ir.voices) for (const e of lane) if (e.type === 'keyOn' && e.stolen) marks.set(key(e.source), 'error');
  return marks;
}

export function SceneEditor() {
  const project = useStore((s) => s.project);
  const ui = useStore((s) => s.ui);
  const scene = project.scenes.find((p) => p.id === ui.currentSceneId);
  const grid = scene ? sceneGrid(project, scene) : undefined;
  const ir = useMemo(() => store.songIR(), [project]);
  const marks = useMemo(() => diagnosticMarks(ir), [ir]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const [cw, setCw] = useState(8);
  const dragging = useRef(false);
  const [hover, setHover] = useState<HoverTarget | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const ctx = canvasRef.current!.getContext('2d')!;
    setCw(measureChar(ctx));
  }, []);

  // The line shown at the centre: the play position when following, otherwise the cursor.
  const tpl = project.timing.ticksPerLine;
  let playLine = -1;
  if (ui.playing && scene) {
    if (ui.playMode === 'scene') playLine = Math.floor(ui.playTick / tpl) % scene.lines;
    else {
      const info = ir.lines[Math.floor(ui.playTick / tpl)];
      if (info && info.sceneId === scene.id && (ui.orderIndex < 0 || info.orderIndex === ui.orderIndex)) playLine = info.line;
    }
  }
  const centerLine = ui.follow && playLine >= 0 ? playLine : ui.cursor.line;

  const totalChars = GUTTER_CHARS + (grid?.tracks.reduce((a, t) => a + trackChars(t.noteColumns), 0) ?? 0);
  const canvasW = Math.max(size.w, totalChars * cw + 8);
  const canvasH = Math.max(50, size.h - HEADER_H - 14);
  const rows = Math.floor(canvasH / theme.lineHeight);
  const first = centerLine - Math.floor(rows / 2);
  const carried = scene ? chordInForce(project, scene, ui.orderIndex, -1) : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !grid) return;
    const ctx = prepareCanvas(canvas, canvasW, canvasH);
    drawScene(ctx, canvasW, canvasH, cw, grid, ui, centerLine, playLine, marks, project.timing.linesPerBeat, carried);
  });

  // Keep the cursor's track scrolled into view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !grid) return;
    let x = GUTTER_CHARS * cw;
    for (let t = 0; t < ui.cursor.track; t++) x += trackChars(grid.tracks[t].noteColumns) * cw;
    const w = trackChars(grid.tracks[ui.cursor.track]?.noteColumns ?? 1) * cw;
    if (x < el.scrollLeft) el.scrollLeft = x - GUTTER_CHARS * cw;
    else if (x + w > el.scrollLeft + el.clientWidth) el.scrollLeft = x + w - el.clientWidth + 10;
  }, [ui.cursor.track, grid, cw]);

  if (!grid) return <div className="panel-empty">No scene. Create one in the order list.</div>;

  const hit = (e: React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const line = first + Math.floor(y / theme.lineHeight);
    let c = Math.floor(x / cw) - GUTTER_CHARS;
    for (let t = 0; t < grid.tracks.length; t++) {
      const tc = trackChars(grid.tracks[t].noteColumns);
      if (c < tc) {
        const column = Math.max(0, Math.min(grid.tracks[t].noteColumns - 1, Math.floor(c / COL_CHARS)));
        const off = c - column * COL_CHARS;
        let field = 0;
        for (let f = 0; f < FIELD_COUNT; f++) if (off >= FIELD_X[f]) field = f;
        return { track: t, column, field, line: Math.max(0, Math.min(grid.scene.lines - 1, line)) };
      }
      c -= tc;
    }
    return null;
  };

  const onMouseDown = (e: React.MouseEvent) => {
    canvasRef.current!.focus();
    const h = hit(e);
    if (!h) return;
    setCursor(h, e.shiftKey);
    dragging.current = true;
  };
  const onMouseMove = (e: React.MouseEvent) => {
    trackHover(e);
    if (!dragging.current || !(e.buttons & 1)) return;
    const h = hit(e);
    if (h) setCursor(h, true);
  };
  // What the mouse is over (line numbers, chord lane or a track), for the comment and chord tooltip.
  const trackHover = (e: React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const line = first + Math.floor((e.clientY - rect.top) / theme.lineHeight);
    const h = hit(e);
    const area: HoverTarget['area'] = x < LINE_NUMBER_CHARS * cw ? 'gutter' : x < GUTTER_CHARS * cw ? 'lane' : 'track';
    const next = h && h.line === line ? { line, area, track: h.track } : null;
    if (next?.line !== hover?.line || next?.area !== hover?.area || next?.track !== hover?.track) setHover(next);
  };
  // Double-clicking the chord lane edits the marker at that line.
  const onDoubleClick = (e: React.MouseEvent) => {
    const h = hit(e);
    const x = e.clientX - canvasRef.current!.getBoundingClientRect().left;
    if (h && x >= LINE_NUMBER_CHARS * cw && x < GUTTER_CHARS * cw) openChordEditor(h.line);
  };
  const onWheel = (e: React.WheelEvent) => {
    moveCursor(Math.sign(e.deltaY) * (e.shiftKey ? 8 : 2), 0);
  };

  return (
    <div className="pattern-editor">
      <SceneBar grid={grid} />
      <div className="pe-scroll" ref={scrollRef}>
        <div className="pe-headers" style={{ width: canvasW, height: HEADER_H }}>
          <div className="pe-gutter-head" style={{ width: GUTTER_CHARS * cw, paddingLeft: LINE_NUMBER_CHARS * cw }} title="Chord markers (Ctrl+K)">
            chord
          </div>
          {grid.tracks.map((t, i) => (
            <TrackHeader key={t.track.id} grid={grid} index={i} width={trackChars(t.noteColumns) * cw} active={i === ui.cursor.track} />
          ))}
        </div>
        <canvas
          ref={canvasRef}
          className="pe-canvas"
          tabIndex={0}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={() => (dragging.current = false)}
          onMouseLeave={() => setHover(null)}
          onDoubleClick={onDoubleClick}
          onWheel={onWheel}
        />
        <AnnotationOverlay grid={grid} first={first} rows={rows} cw={cw} trackX={trackStarts(grid)} top={HEADER_H} hover={hover} carried={carried} />
      </div>
    </div>
  );
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cw: number,
  grid: SceneGrid,
  ui: ReturnType<typeof store.getState>['ui'],
  centerLine: number,
  playLine: number,
  marks: Map<string, 'warn' | 'error'>,
  lpb: number,
  carried: ChordMarker | null,
) {
  const LH = theme.lineHeight;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, w, h);
  const rows = Math.floor(h / LH);
  const first = centerLine - Math.floor(rows / 2);
  const sel = ui.selection ? selectionRect(grid, ui.selection) : null;

  // Track x positions (in chars).
  const trackX: number[] = [];
  let x = GUTTER_CHARS;
  for (const t of grid.tracks) {
    trackX.push(x);
    x += trackChars(t.noteColumns);
  }

  let flatBase = 0;
  const flatStart = grid.tracks.map((t) => {
    const b = flatBase;
    flatBase += t.noteColumns;
    return b;
  });

  for (let r = 0; r < rows; r++) {
    const line = first + r;
    if (line < 0 || line >= grid.scene.lines) continue;
    const y = r * LH;
    const cy = y + LH / 2 + 1;
    // Row background: bars, beats, cursor and play rows.
    let bg = line % (lpb * 4) === 0 ? theme.bgBar : line % lpb === 0 ? theme.bgBeat : null;
    if (line === playLine) bg = theme.rowPlay;
    if (line === ui.cursor.line) bg = ui.editMode ? theme.rowCursorEdit : theme.rowCursor;
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, y, w, LH);
    }
    ctx.fillStyle = line % lpb === 0 ? theme.gutterBeat : theme.gutter;
    ctx.fillText(hex(line, 2).padStart(3, ' '), 2, cy);

    grid.tracks.forEach((t, ti) => {
      const row = t.cells[line] ?? [];
      // A line that repeats a shorter clip is drawn dimmed: editing it changes the clip line it repeats.
      ctx.globalAlpha = isRepeat(t, line) ? 0.45 : 1;
      for (let c = 0; c < t.noteColumns; c++) {
        const cx = (trackX[ti] + c * COL_CHARS) * cw;
        const fc = flatStart[ti] + c;
        if (sel && line >= sel.line0 && line <= sel.line1 && fc >= sel.col0 && fc <= sel.col1) {
          ctx.fillStyle = theme.selection;
          ctx.fillRect(cx - 2, y, (COL_CHARS - 0.5) * cw, LH);
        }
        const mark = marks.get(`${grid.scene.id}:${ti}:${line}:${c}`);
        if (mark) {
          ctx.fillStyle = mark === 'error' ? theme.error : theme.warn;
          ctx.fillRect(cx - 2, y + 1, 3 * cw + 4, LH - 2);
        }
        drawCell(ctx, cx, cy, cw, row[c] ?? null);
      }
      ctx.globalAlpha = 1;
      // Track separator.
      ctx.fillStyle = theme.separator;
      ctx.fillRect((trackX[ti] + trackChars(t.noteColumns)) * cw - cw / 2, y, 1, LH);
    });
  }

  const trackEnd = grid.tracks.map((t, i) => trackX[i] + trackChars(t.noteColumns));
  drawAnnotations(ctx, { grid, first, rows, cw, trackX, trackEnd, carried });

  // Cursor box.
  const cr = ui.cursor.line - first;
  if (cr >= 0 && cr < rows && grid.tracks[ui.cursor.track]) {
    const cx = (trackX[ui.cursor.track] + ui.cursor.column * COL_CHARS + FIELD_X[ui.cursor.field]) * cw;
    ctx.strokeStyle = theme.cursorBox;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - 1.5, cr * LH + 1, FIELD_W[ui.cursor.field] * cw + 3, LH - 2);
  }
}

function drawCell(ctx: CanvasRenderingContext2D, x: number, cy: number, cw: number, cell: Cell | null) {
  const put = (text: string, color: string, at: number) => {
    ctx.fillStyle = color;
    ctx.fillText(text, x + at * cw, cy);
  };
  const n = cell?.note;
  if (n === NOTE_OFF) put('OFF', theme.noteOff, 0);
  else if (n === NOTE_CUT) put('^^^', theme.noteOff, 0);
  else if (typeof n === 'number') put(noteName(n), theme.note, 0);
  else put('---', theme.empty, 0);
  if (cell?.volume !== undefined) put(hex(cell.volume, 2), theme.vol, 4);
  else put('..', theme.empty, 4);
  if (cell?.pan !== undefined) put(hex(cell.pan + 64, 2), theme.pan, 7);
  else put('..', theme.empty, 7);
  if (cell?.delay !== undefined && cell.delay > 0) put(hex(cell.delay, 1), theme.delay, 10);
  else put('.', theme.empty, 10);
  for (let i = 0; i < FX_COLUMNS; i++) {
    const fx = cell?.fx?.[i];
    if (fx) put(FX_LETTERS[fx.type] + hex(fx.value, 2), theme.fx, 12 + i * 4);
    else put('...', theme.empty, 12 + i * 4);
  }
}

// ------------------------------------------------------------------ keyboard

const heldKeys = new Set<string>();

function onKeyDown(e: React.KeyboardEvent) {
  const s = store.getState();
  const ctrl = e.ctrlKey || e.metaKey;
  const handled = () => {
    e.preventDefault();
    e.stopPropagation();
  };

  if (ctrl) {
    switch (e.code) {
      case 'KeyC':
        copySelection();
        return handled();
      case 'KeyX':
        cutSelection();
        return handled();
      case 'KeyV':
        paste();
        return handled();
      case 'KeyA':
        selectAllInTrack();
        return handled();
      case 'KeyK':
        openChordEditor();
        return handled();
      case 'KeyM':
        openCommentEditor(e.altKey);
        return handled();
    }
    return; // Ctrl+Z / Ctrl+Y are global.
  }

  switch (e.code) {
    case 'ArrowUp':
      moveCursor(-1, 0, e.shiftKey);
      return handled();
    case 'ArrowDown':
      moveCursor(1, 0, e.shiftKey);
      return handled();
    case 'ArrowLeft':
      moveCursor(0, e.shiftKey ? -FIELD_COUNT : -1, e.shiftKey);
      return handled();
    case 'ArrowRight':
      moveCursor(0, e.shiftKey ? FIELD_COUNT : 1, e.shiftKey);
      return handled();
    case 'PageUp':
      moveCursor(-16, 0, e.shiftKey);
      return handled();
    case 'PageDown':
      moveCursor(16, 0, e.shiftKey);
      return handled();
    case 'Home':
      setCursor({ ...s.ui.cursor, line: 0 }, e.shiftKey);
      return handled();
    case 'End': {
      const scene = s.project.scenes.find((p) => p.id === s.ui.currentSceneId);
      setCursor({ ...s.ui.cursor, line: (scene?.lines ?? 1) - 1 }, e.shiftKey);
      return handled();
    }
    case 'Tab':
      jumpTrack(e.shiftKey ? -1 : 1);
      return handled();
    case 'Escape':
      store.setUi({ editMode: !s.ui.editMode, selection: null });
      return handled();
    case 'Space':
      if (e.shiftKey) void playScene(0);
      else togglePlay();
      return handled();
    case 'Enter':
    case 'NumpadEnter':
      void playFromCursor();
      return handled();
    case 'NumpadAdd':
      store.setUi({ octave: Math.min(8, s.ui.octave + 1) });
      return handled();
    case 'NumpadSubtract':
      store.setUi({ octave: Math.max(0, s.ui.octave - 1) });
      return handled();
    case 'Delete':
      if (s.ui.editMode) clearAtCursor();
      return handled();
    case 'Backspace':
      if (s.ui.editMode) backspaceLine();
      return handled();
    case 'Insert':
      if (s.ui.editMode) insertLine();
      return handled();
  }

  if (s.ui.cursor.field === Field.Note) {
    if (e.code === 'Digit1' || e.code === 'Backquote') {
      if (s.ui.editMode) enterNote(e.code === 'Digit1' ? NOTE_OFF : NOTE_CUT);
      return handled();
    }
    const note = keyToNote(e.code, s.ui.octave);
    if (note !== null) {
      if (!e.repeat) {
        auditionOn(`key:${e.code}`, note);
        heldKeys.add(e.code);
        if (s.ui.editMode) enterNote(note);
      }
      return handled();
    }
    return;
  }
  if (s.ui.editMode && e.key.length === 1 && !e.altKey) {
    if (enterChar(e.key)) handled();
  }
}

function onKeyUp(e: React.KeyboardEvent) {
  if (heldKeys.has(e.code)) {
    heldKeys.delete(e.code);
    auditionOff(`key:${e.code}`);
  }
}

// ------------------------------------------------------------------ header bars

function TrackHeader({ grid, index, width, active }: { grid: SceneGrid; index: number; width: number; active: boolean }) {
  const devices = useStore((s) => s.project.devices);
  const t = grid.tracks[index];
  const sceneId = grid.scene.id;
  const dev = devices.find((d) => d.id === t.track.deviceId);
  const silent = useSilent(index);
  const clipTitle = t.clip
    ? `Clip "${t.clip.name}", ${t.clip.lines} lines${t.clip.lines < grid.scene.lines ? ' (loops in this scene)' : ''}${t.uses > 1 ? `, linked: plays in ${t.uses} scenes` : ''}`
    : 'No clip: type a note to start one';
  return (
    <div className={`track-header${active ? ' active' : ''}${silent ? ' silent' : ''}`} style={{ width }} onMouseDown={() => t.track.deviceId && store.setUi({ selectedDeviceId: t.track.deviceId })}>
      <div className="th-row">
        <span className="th-num" title={t.track.name} style={{ background: trackColor(index) }}>
          {index + 1}
        </span>
        <select
          value={t.track.deviceId ?? ''}
          title={`Device played by this track in the whole song${dev ? ` (${dev.mode})` : ''}`}
          onChange={(e) => store.update((p) => setTrackDevice(p, index, e.target.value || null))}
        >
          <option value="">(no device)</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <MuteSolo index={index} />
      </div>
      <div className="th-row">
        <span className={`th-clip${t.clip ? '' : ' none'}`} title={clipTitle}>
          {t.clip ? t.clip.name || '(clip)' : '(no clip)'}
        </span>
        {t.uses > 1 && (
          <button
            className="th-linked"
            title={`Linked: this clip plays in ${t.uses} scenes, and edits change all of them. Click to give this scene its own copy.`}
            onClick={() => store.update((p) => makeClipUnique(p, sceneId, index))}
          >
            ⛓{t.uses}
          </button>
        )}
        <button title="Fewer note columns" onClick={() => store.update((p) => setClipColumns(p, sceneId, index, t.noteColumns - 1))}>
          −
        </button>
        <span title="Note columns">{t.noteColumns}</span>
        <button title="More note columns (chords)" onClick={() => store.update((p) => setClipColumns(p, sceneId, index, t.noteColumns + 1))}>
          +
        </button>
        <button
          title="Delete this track from the whole song (undo with Ctrl+Z)"
          className="danger"
          onClick={() => store.update((p) => removeTrack(p, index))}
        >
          ×
        </button>
      </div>
      <TrackMixRow grid={grid} index={index} />
    </div>
  );
}

/**
 * What the track starts this scene with. A value that differs from the track's own is stored in
 * the scene's slot and shown highlighted; the effects M, K and X change it until the scene ends.
 */
function TrackMixRow({ grid, index }: { grid: SceneGrid; index: number }) {
  const t = grid.tracks[index];
  const sceneId = grid.scene.id;
  const set = (patch: { volume?: number; pan?: number; transpose?: number }, key: string) =>
    store.update((p) => setSlotMix(p, sceneId, index, patch), `tmix:${key}:${sceneId}:${index}`);
  const own = (k: 'volume' | 'pan' | 'transpose') => (t.slot?.[k] !== undefined ? 'override' : '');
  return (
    <div className="th-row th-mix">
      <ValueField label="V" highlight={own('volume') !== ''} title={`Volume this scene starts the track with (0-127), multiplied into every note. The track's own is ${t.track.volume}. M and K change it until the scene ends.`}>
        <NumberInput value={t.volume} min={0} max={127} onChange={(v) => set({ volume: v }, 'vol')} width={34} />
      </ValueField>
      <ValueField label="P" highlight={own('pan') !== ''} title={`Pan this scene starts the track with (-64..63), added to every note's pan. The track's own is ${t.track.pan}. X changes it until the scene ends.`}>
        <NumberInput value={t.pan} min={-64} max={63} onChange={(v) => set({ pan: v }, 'pan')} width={34} />
      </ValueField>
      <ValueField label="T" highlight={own('transpose') !== ''} title="Transpose in this scene, in semitones, added to every note before the zone is chosen.">
        <NumberInput value={t.transpose} min={-48} max={48} onChange={(v) => set({ transpose: v }, 'tr')} width={30} />
      </ValueField>
    </div>
  );
}

function SceneBar({ grid }: { grid: SceneGrid }) {
  const scenes = useStore((s) => s.project.scenes);
  const ui = useStore((s) => s.ui);
  const scene = grid.scene;
  return (
    <IslandToolbar className="pattern-bar">
      <label>
        Scene
        <select value={scene.id} onChange={(e) => store.setUi({ currentSceneId: e.target.value, orderIndex: store.getState().project.order.indexOf(e.target.value) })}>
          {scenes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <input
        className="name"
        value={scene.name}
        onChange={(e) => store.update((p) => updateScene(p, scene.id, (s) => ({ ...s, name: e.target.value })), `sname:${scene.id}`)}
      />
      <label title="Scene length. Clips that fill the scene and play nowhere else follow it; shorter or linked clips loop or are cut.">
        Lines
        <input
          type="number"
          min={1}
          max={256}
          value={scene.lines}
          onChange={(e) => store.update((p) => setSceneLines(p, scene.id, Number(e.target.value) || 1), `slines:${scene.id}`)}
        />
      </label>
      <button title="Add a track to the song, playing the selected device" onClick={() => store.update((p) => addTrack(p, ui.selectedDeviceId))}>
        + Track
      </button>
      <KeyPicker grid={grid} />
      <span className="cursor-info">
        <CursorComment grid={grid} />
        <FxHelp grid={grid} />
        <NoteInfo grid={grid} />
      </span>
      <span className="hint">
        {ui.editMode ? 'EDIT' : 'play'} · oct {ui.octave} · step {ui.editStep}
      </span>
    </IslandToolbar>
  );
}

/** Name and meaning of the effect under the cursor, or the effect letters on an empty effect field. */
function FxHelp({ grid }: { grid: SceneGrid }) {
  const cursor = useStore((s) => s.ui.cursor);
  const fxf = fxField(cursor.field);
  if (!fxf) return null;
  const fx = grid.tracks[cursor.track]?.cells[cursor.line]?.[cursor.column]?.fx?.[fxf.index];
  return <span className="fx-help">{fx ? fxHelpText(fx.type) : FX_LETTER_SUMMARY}</span>;
}
