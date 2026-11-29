import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { scalePitchClasses, sceneKey } from '../model/harmony';
import { FX_LETTERS, hex, noteName } from '../model/notes';
import { clipFor, clipLine, clipUses } from '../model/song';
import type { Clip, DeviceMode } from '../model/types';
import { auditionOff, auditionOn } from './actions';
import { lengthLabel } from './clipNotes';
import { fxHelpText } from './fxHelp';
import { openInTracker, selectSlot } from './navigate';
import { addNote, deleteNote, effectiveVolumes, moveNote, noteAt, resizeNote, rollNotes, setNoteValue, type NotePos } from './rollEdit';
import { editClip, newClipInSlot } from './sceneEdit';
import { Field, store, useStore } from './store';
import { Divider, IslandToolbar, LinkMark, TrackChip } from './kit';
import { palette } from './palette';
import { trackColor } from './theme';

/**
 * The piano roll: the selected clip (the current scene's clip on the cursor track) as notes on a
 * keyboard, with an effect strip and velocity and pan lanes below. It edits the clip's tracker
 * cells through `rollEdit`, so the tracker and the roll always show the same notes.
 *
 * Click on empty space draws a note of the chosen length (drag to stretch it), drag a note to move
 * it, drag its right edge to change its length, double-click or Delete removes it, and the arrow
 * keys nudge the selected note. In the lanes, click or drag sets the value; Alt-click clears it.
 */

/** Row height: a keyboard row, and a folded row (a drum zone or a pitch in use), which has room to spare. */
const RH = 14;
const RH_FOLDED = 26;
const KEYS_W = 84;
const LANE_H = 84;
const ZOOMS = [6, 9, 12, 16, 22, 30];
const BLACK = new Set([1, 3, 6, 8, 10]);

/**
 * A note drag. Every step is computed from `base`, the clip as it was when the drag began, and the
 * note's position there (`origin`), so a note dragged across others leaves them as they were: only
 * where it is let go counts, and one undo step takes the whole drag back.
 */
type Drag = { kind: 'move' | 'resize'; base: Clip; origin: NotePos; at: NotePos; grab: number; pitch: number; key: string; x: number; y: number; started: boolean };

export function PianoRoll() {
  const project = useStore((s) => s.project);
  const ui = useStore((s) => s.ui);
  const scene = project.scenes.find((s) => s.id === ui.currentSceneId);
  const index = ui.cursor.track;
  const track = project.tracks[index];
  const clip = scene && track ? clipFor(project, scene, track.id) : null;

  if (!scene || !track) return <div className="panel-empty">Select a cell in the scene grid to edit its clip.</div>;
  if (!clip) {
    const lpBar = Math.max(1, project.timing.linesPerBeat * 4);
    return (
      <div className="piano-roll">
        <RollBar project={project} sceneId={scene.id} index={index} clip={null} />
        <div className="panel-empty">
          {track.name} plays no clip in {scene.name}.{' '}
          <button onClick={() => store.update((p) => newClipInSlot(p, scene.id, index, lpBar))}>New 1-bar clip</button>{' '}
          <button onClick={() => store.update((p) => newClipInSlot(p, scene.id, index))}>New clip of the scene's length</button>
        </div>
      </div>
    );
  }
  return <RollEditor key={clip.id} clip={clip} />;
}

function RollEditor({ clip }: { clip: Clip }) {
  const project = useStore((s) => s.project);
  const ui = useStore((s) => s.ui);
  const scene = project.scenes.find((s) => s.id === ui.currentSceneId)!;
  const index = ui.cursor.track;
  const track = project.tracks[index];
  const device = project.devices.find((d) => d.id === track.deviceId);
  const mode: DeviceMode | null = device?.mode ?? null;
  const color = trackColor(index);
  const lpb = Math.max(1, project.timing.linesPerBeat);
  const tpl = project.timing.ticksPerLine;

  /** Index into ZOOMS, or null to fit the clip into the visible width. */
  const [zoom, setZoom] = useState<number | null>(null);
  const [viewW, setViewW] = useState(1000);
  const [foldChoice, setFold] = useState<boolean | null>(null);
  const [noteLen, setNoteLen] = useState(mode === 'drum' ? 1 : lpb);
  const [selected, setSelected] = useState<NotePos | null>(null);
  const [lane, setLane] = useState<'volume' | 'pan'>('volume');
  const [scrollLeft, setScrollLeft] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const fitLw = Math.max(6, Math.min(48, Math.floor((viewW - KEYS_W - 12) / Math.max(1, clip.lines))));
  const lw = zoom === null ? fitLw : ZOOMS[zoom];
  // From fit, a zoom step starts at the fixed zoom nearest to the fitted one.
  const zoomIndex = zoom ?? ZOOMS.reduce((best, z, i) => (Math.abs(z - fitLw) < Math.abs(ZOOMS[best] - fitLw) ? i : best), 0);

  const notes = useMemo(() => rollNotes(clip, mode), [clip, mode]);
  const volumes = useMemo(() => effectiveVolumes(notes, mode), [notes, mode]);

  // Rows: the whole keyboard, or folded to the pitches in use (and a drum kit's zones).
  const zoneKeys = mode === 'drum' && device ? device.zones.filter((z) => z.keyRange[0] === z.keyRange[1]).map((z) => z.keyRange[0]) : [];
  const usedKeys = [...new Set([...notes.map((n) => n.pitch), ...zoneKeys])].sort((a, b) => b - a);
  const fold = (foldChoice ?? mode === 'drum') && usedKeys.length > 0;
  const pitches = fold ? usedKeys : Array.from({ length: 128 }, (_, i) => 127 - i);
  const rh = fold ? RH_FOLDED : RH;
  const rowOf = (pitch: number) => pitches.indexOf(pitch);
  const key = sceneKey(project, scene);
  const inKey = key ? scalePitchClasses(key) : null;
  const zoneName = (pitch: number) => {
    const z = device?.zones.find((x) => pitch >= x.keyRange[0] && pitch <= x.keyRange[1]);
    return z ? (project.samples.find((s) => s.id === z.sampleId)?.name ?? '') : '';
  };

  // Fit follows the width of the view.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scroll to the notes when the clip or the folding changes.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const rows = notes.map((n) => rowOf(n.pitch)).filter((r) => r >= 0);
    const mid = rows.length ? (Math.min(...rows) + Math.max(...rows)) / 2 : rowOf(60);
    el.scrollTop = Math.max(0, mid * rh - el.clientHeight / 2);
  }, [clip.id, fold]);

  const latest = () => store.getState().project.clips.find((c) => c.id === clip.id) ?? clip;
  const apply = (next: Clip, coalesce?: string) => store.update((p) => editClip(p, clip.id, () => next), coalesce);
  const audition = (pitch: number) => {
    auditionOff('roll');
    if (track.deviceId) auditionOn('roll', pitch, 110, track.deviceId);
  };

  const pos = (e: { clientX: number; clientY: number }) => {
    const r = gridRef.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return {
      x,
      line: Math.max(0, Math.min(clip.lines - 1, Math.floor(x / lw))),
      pitch: pitches[Math.max(0, Math.min(pitches.length - 1, Math.floor(y / rh)))],
    };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    gridRef.current!.focus();
    const p = pos(e);
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-note]');
    const k = `roll:${Date.now()}`;
    if (el) {
      const [line, column] = el.dataset.note!.split(':').map(Number);
      const n = noteAt(latest(), mode, { line, column });
      if (!n) return;
      setSelected({ line, column });
      const edge = mode !== 'drum' && p.x >= (n.line + n.length) * lw - 6;
      const at = { line, column };
      drag.current = { kind: edge ? 'resize' : 'move', base: latest(), origin: at, at, grab: p.line - n.line, pitch: n.pitch, key: k, x: e.clientX, y: e.clientY, started: false };
      if (!edge) audition(n.pitch);
    } else {
      const r = addNote(latest(), mode, p.line, p.pitch, noteLen);
      if (!r) return;
      apply(r.clip, k);
      setSelected(r.note);
      drag.current = { kind: mode === 'drum' ? 'move' : 'resize', base: r.clip, origin: r.note, at: r.note, grab: 0, pitch: p.pitch, key: k, x: e.clientX, y: e.clientY, started: false };
      audition(p.pitch);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.started && Math.abs(e.clientX - d.x) < 4 && Math.abs(e.clientY - d.y) < 4) return;
    d.started = true;
    const p = pos(e);
    const n = noteAt(d.base, mode, d.origin);
    if (!n) return;
    if (d.kind === 'resize') {
      const len = Math.max(1, Math.round(p.x / lw) - n.line);
      apply(resizeNote(d.base, mode, d.origin, len), d.key);
      return;
    }
    const line = Math.max(0, Math.min(clip.lines - 1, p.line - d.grab));
    if (line === d.at.line && p.pitch === d.pitch) return;
    const r = moveNote(d.base, mode, d.origin, line, p.pitch);
    if (!r) return;
    apply(r.clip, d.key);
    d.at = r.note;
    setSelected(r.note);
    if (p.pitch !== d.pitch) {
      d.pitch = p.pitch;
      audition(p.pitch);
    }
  };

  const onPointerUp = () => {
    drag.current = null;
    auditionOff('roll');
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-note]');
    if (!el) return;
    const [line, column] = el.dataset.note!.split(':').map(Number);
    apply(deleteNote(latest(), mode, { line, column }));
    setSelected(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!selected) return;
    const n = noteAt(latest(), mode, selected);
    if (!n) return;
    const nudge = (line: number, pitch: number) => {
      const r = moveNote(latest(), mode, selected, Math.max(0, Math.min(clip.lines - 1, line)), Math.max(0, Math.min(127, pitch)));
      if (r) {
        apply(r.clip, `roll-nudge:${clip.id}`);
        setSelected(r.note);
      }
    };
    switch (e.key) {
      case 'Delete':
      case 'Backspace':
        apply(deleteNote(latest(), mode, selected));
        setSelected(null);
        break;
      case 'ArrowUp':
        nudge(n.line, n.pitch + (e.shiftKey ? 12 : 1));
        break;
      case 'ArrowDown':
        nudge(n.line, n.pitch - (e.shiftKey ? 12 : 1));
        break;
      case 'ArrowLeft':
        nudge(n.line - (e.shiftKey ? noteLen : 1), n.pitch);
        break;
      case 'ArrowRight':
        nudge(n.line + (e.shiftKey ? noteLen : 1), n.pitch);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  // Where the song or scene is playing, as a line of this clip.
  let playLine = -1;
  if (ui.playing) {
    let sceneLine = -1;
    const line = Math.floor(ui.playTick / tpl);
    if (ui.playMode === 'scene') sceneLine = line % scene.lines;
    else {
      const info = store.songIR().lines[line];
      if (info?.sceneId === scene.id) sceneLine = info.line;
    }
    if (sceneLine >= 0) playLine = clipLine(clip, sceneLine);
  }

  const width = clip.lines * lw;
  const height = pitches.length * rh;
  // Bar, beat and step lines in three clearly different weights, so a note's step can be counted.
  const gridBg = `repeating-linear-gradient(90deg, ${palette.dividerStrong} 0 1px, transparent 1px ${lw * lpb * 4}px), repeating-linear-gradient(90deg, ${palette.divider} 0 1px, transparent 1px ${lw * lpb}px), repeating-linear-gradient(90deg, ${palette.border} 0 1px, transparent 1px ${lw}px)`;
  const fxOnly = clip.cells.flatMap((row, line) => row.map((cell, column) => ({ cell, line, column })).filter((x) => x.cell?.fx?.some((f) => f) && typeof x.cell.note !== 'number'));
  const openCell = (line: number, column: number) => {
    openInTracker(scene.id, index);
    store.setUi({ cursor: { track: index, column, field: Field.FxType, line: Math.min(line, scene.lines - 1) } });
  };

  return (
    <div className="piano-roll">
      <RollBar project={project} sceneId={scene.id} index={index} clip={clip}>
        <label title="Show only the pitches in use (a drum kit shows its zones)">
          <input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} /> fold
        </label>
        <label title="Length of a newly drawn note">
          Draw
          <select value={noteLen} onChange={(e) => setNoteLen(Number(e.target.value))}>
            {[1, 2, lpb, lpb * 2, lpb * 4]
              .filter((v, i, a) => a.indexOf(v) === i)
              .map((v) => (
                <option key={v} value={v}>
                  {v === 1 ? '1 line' : `${v} lines`}
                </option>
              ))}
          </select>
        </label>
        <button className={zoom === null ? 'on' : ''} title="Fit the clip into the visible width" onClick={() => setZoom(null)}>
          Fit
        </button>
        <button className="icon-button" title="Zoom out" aria-label="Zoom out" disabled={zoomIndex === 0} onClick={() => setZoom(Math.max(0, zoomIndex - 1))}>
          −
        </button>
        <button className="icon-button" title="Zoom in" aria-label="Zoom in" disabled={zoomIndex === ZOOMS.length - 1} onClick={() => setZoom(Math.min(ZOOMS.length - 1, zoomIndex + 1))}>
          +
        </button>
      </RollBar>

      <div className="pr-scroll" ref={scrollRef} onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}>
        <div className="pr-content" style={{ width: KEYS_W + width, height }}>
          <div className="pr-keys" style={{ width: KEYS_W, height }}>
            {pitches.map((p) => (
              <div
                key={p}
                className={`pr-key${BLACK.has(p % 12) ? ' black' : ''}${p % 12 === 0 ? ' c' : ''}`}
                style={{ height: rh }}
                onPointerDown={() => audition(p)}
                onPointerUp={() => auditionOff('roll')}
                onPointerLeave={() => auditionOff('roll')}
              >
                {mode === 'drum' ? zoneName(p) || noteName(p) : p % 12 === 0 || fold ? noteName(p) : ''}
              </div>
            ))}
          </div>
          <div
            ref={gridRef}
            className="pr-grid"
            data-lw={lw}
            tabIndex={0}
            aria-label={`Piano roll of clip ${clip.name}`}
            style={{ left: KEYS_W, width, height }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={onDoubleClick}
            onKeyDown={onKeyDown}
          >
            {pitches.map((p, r) => (
              <div key={p} className={`pr-row${BLACK.has(p % 12) ? ' black' : ''}${inKey?.has(p % 12) ? ' in-key' : ''}`} style={{ top: r * rh, height: rh }} />
            ))}
            <div className="pr-lines" style={{ backgroundImage: gridBg }} />
            {notes.map((n, i) => {
              const r = rowOf(n.pitch);
              if (r < 0) return null;
              const sel = selected?.line === n.line && selected.column === n.column;
              const w = mode === 'drum' ? Math.max(6, lw - 1) : Math.max(4, n.length * lw - 1);
              const fx = n.cell.fx?.filter((f) => f) ?? [];
              return (
                <div
                  key={`${n.line}:${n.column}`}
                  data-note={`${n.line}:${n.column}`}
                  className={`pr-note${sel ? ' selected' : ''}${mode === 'drum' ? ' hit' : ''}`}
                  style={{ left: n.line * lw + ((n.cell.delay ?? 0) / tpl) * lw, top: r * rh + 1, width: w, height: rh - 2, background: color, opacity: 0.45 + (0.55 * volumes[i]) / 127 }}
                  title={`${noteName(n.pitch)} · line ${hex(n.line, 2)} · ${n.length} ${n.length === 1 ? 'line' : 'lines'} · volume ${n.cell.volume ?? `${volumes[i]} (unset)`}${fx.map((f) => `\n${FX_LETTERS[f!.type]}${hex(f!.value, 2)}: ${fxHelpText(f!.type)}`).join('')}`}
                >
                  {w > 34 && <span className="pr-note-name">{noteName(n.pitch)}</span>}
                  {fx.length > 0 && w > 20 && <span className="pr-note-fx">{fx.map((f) => `${FX_LETTERS[f!.type]}${hex(f!.value, 2)}`).join(' ')}</span>}
                </div>
              );
            })}
            {playLine >= 0 && <div className="pr-playhead" style={{ left: playLine * lw }} />}
          </div>
        </div>
      </div>

      <div className="pr-lanes">
        <div className="pr-lane-row pr-fx-row">
          <div className="pr-lane-label" style={{ width: KEYS_W }} title="Effects on lines without a note. Double-click one to edit it in the tracker.">
            Effects
          </div>
          <div className="pr-lane-view">
            <div className="pr-lane-inner" style={{ width, transform: `translateX(${-scrollLeft}px)` }}>
              {fxOnly.map(({ cell, line, column }) =>
                cell!.fx!.filter((f) => f).map((f, k) => (
                  <button
                    key={`${line}:${column}:${k}`}
                    className="pr-fx"
                    style={{ left: line * lw }}
                    title={`${FX_LETTERS[f!.type]}${hex(f!.value, 2)}: ${fxHelpText(f!.type)} (line ${hex(line, 2)}). Double-click to edit in the tracker.`}
                    onDoubleClick={() => openCell(line, column)}
                  >
                    {FX_LETTERS[f!.type]}
                  </button>
                )),
              )}
            </div>
          </div>
        </div>
        <div className="pr-lane-row">
          <div className="pr-lane-label" style={{ width: KEYS_W }}>
            <div role="tablist" aria-label="Lane" className="pr-lane-tabs">
              <button role="tab" aria-selected={lane === 'volume'} className={lane === 'volume' ? 'active' : ''} onClick={() => setLane('volume')}>
                Velocity
              </button>
              <button role="tab" aria-selected={lane === 'pan'} className={lane === 'pan' ? 'active' : ''} onClick={() => setLane('pan')}>
                Pan
              </button>
            </div>
          </div>
          <div className="pr-lane-view" style={{ height: LANE_H }}>
            <ValueLane
              clip={clip}
              notes={notes}
              volumes={volumes}
              field={lane}
              lw={lw}
              width={width}
              scrollLeft={scrollLeft}
              color={color}
              selected={selected}
              onChange={(next) => apply(next, `roll-lane:${clip.id}`)}
              latest={latest}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The velocity or pan lane: a stem per note. Hollow stems are unset values, drawn where they play
 * (full volume, or the carried legato volume; centre pan). Click or drag sets the notes on that
 * line (only the selected one if it is there); Alt-click clears them.
 */
function ValueLane(props: {
  clip: Clip;
  notes: ReturnType<typeof rollNotes>;
  volumes: number[];
  field: 'volume' | 'pan';
  lw: number;
  width: number;
  scrollLeft: number;
  color: string;
  selected: NotePos | null;
  onChange: (c: Clip) => void;
  latest: () => Clip;
}) {
  const { notes, volumes, field, lw, width, scrollLeft, color, selected, onChange, latest } = props;
  const ref = useRef<HTMLDivElement>(null);
  const down = useRef(false);
  const H = LANE_H;
  const yOf = (i: number) => {
    const n = notes[i];
    if (field === 'volume') return H - 4 - ((H - 8) * volumes[i]) / 127;
    return H / 2 - ((n.cell.pan ?? 0) / 64) * (H / 2 - 4);
  };
  const set = (e: PointerEvent<HTMLDivElement>) => {
    const r = ref.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = Math.max(0, Math.min(H, e.clientY - r.top));
    const line = Math.round((x - 2) / lw);
    const at = notes.filter((n) => Math.abs(n.line * lw + 2 - x) <= Math.max(lw / 2, 5));
    if (at.length === 0) return;
    const own = selected && at.find((n) => n.line === selected.line && n.column === selected.column);
    const targets = own ? [own] : at.filter((n) => n.line === (at[0]?.line ?? line));
    const value = e.altKey
      ? undefined
      : field === 'volume'
        ? Math.round(Math.max(0, Math.min(127, ((H - 4 - y) / (H - 8)) * 127)))
        : Math.round(Math.max(-64, Math.min(63, ((H / 2 - y) / (H / 2 - 4)) * 64)));
    let c = latest();
    for (const n of targets) c = setNoteValue(c, n, field, value);
    onChange(c);
  };
  return (
    <div
      ref={ref}
      className="pr-lane-inner pr-value-lane"
      style={{ width, height: H, transform: `translateX(${-scrollLeft}px)` }}
      onPointerDown={(e) => {
        down.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        set(e);
      }}
      onPointerMove={(e) => down.current && set(e)}
      onPointerUp={() => (down.current = false)}
    >
      {field === 'pan' && <div className="pr-center" style={{ top: H / 2 }} />}
      {notes.map((n, i) => {
        const y = yOf(i);
        const base = field === 'volume' ? H - 4 : H / 2;
        const unset = n.cell[field] === undefined;
        const sel = selected?.line === n.line && selected.column === n.column;
        return (
          <div key={`${n.line}:${n.column}`}>
            <div className="pr-stem" style={{ left: n.line * lw + 2, top: Math.min(y, base), height: Math.abs(base - y), background: unset ? `${color}66` : color }} />
            <div className={`pr-dot${unset ? ' unset' : ''}${sel ? ' selected' : ''}`} style={{ left: n.line * lw - 1, top: y - 4, borderColor: color, background: unset ? undefined : color }} />
          </div>
        );
      })}
    </div>
  );
}

/** The roll's header: which track and scene, the clip, and the view controls passed in as children. */
function RollBar({ project, sceneId, index, clip, children }: { project: ReturnType<typeof store.getState>['project']; sceneId: string; index: number; clip: Clip | null; children?: React.ReactNode }) {
  const uses = clip ? (clipUses(project).get(clip.id) ?? 0) : 0;
  const lpBar = Math.max(1, project.timing.linesPerBeat * 4);
  return (
    <IslandToolbar className="pr-bar">
      <label>
        Track
        <select value={index} onChange={(e) => selectSlot(sceneId, Number(e.target.value))}>
          {project.tracks.map((t, i) => (
            <option key={t.id} value={i}>
              {i + 1} {t.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Scene
        <select value={sceneId} onChange={(e) => selectSlot(e.target.value, index)}>
          {project.scenes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {clip && (
        <span className="pr-clip" title={uses > 1 ? `Linked: this clip plays in ${uses} scenes, and edits change all of them` : 'Plays only in this scene'}>
          <TrackChip index={index} size="sm" /> <b>{clip.name || '(clip)'}</b> · {lengthLabel(clip.lines, lpBar)}
          {uses > 1 && <> <LinkMark count={uses} /></>}
        </span>
      )}
      <Divider />
      {children}
      {clip && <button onClick={() => openInTracker(sceneId, index)}>Open in tracker</button>}
    </IslandToolbar>
  );
}
