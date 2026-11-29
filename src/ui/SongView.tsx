import { useMemo, useState, type MouseEvent } from 'react';
import { keyName } from '../model/harmony';
import { hex } from '../model/notes';
import { playSong } from './actions';
import { ClipPreview } from './ClipPreview';
import { lengthLabel } from './clipNotes';
import { openInTracker, selectSlot } from './navigate';
import { insertEntry, loopIndex, moveEntry, removeEntry } from './orderEdit';
import { chordMarks, keySpans, laneBlocks, loopLine, songLines, songSections, tempoSteps } from './songLayout';
import { silentTracks } from '../model/song';
import { MuteSolo } from './MuteSolo';
import { setLayout, store, useStore } from './store';
import { Divider, IslandToolbar, TrackChip } from './kit';
import { trackColor } from './theme';

/**
 * The song as a timeline: the order list as sections side by side, and under them what every track
 * plays, clip by clip. A clip shorter than its section shows once as written and then as dashed
 * repeats. Above the lanes sit the chords and keys, below them the tempo. Clicking the ruler plays
 * from that bar; clicking a section or a clip selects it, and double-clicking opens it in the tracker.
 */

const LABEL_W = 150;
const ZOOMS = [1, 1.5, 2, 3, 4, 6];

export function SongView() {
  const project = useStore((s) => s.project);
  const ui = useStore((s) => s.ui);
  const [zoom, setZoom] = useState(3);
  const ir = useMemo(() => store.songIR(), [project]);
  const sections = useMemo(() => songSections(project), [project]);
  const lanes = useMemo(() => laneBlocks(project, sections), [project, sections]);
  const silent = useMemo(() => silentTracks(project), [project]);
  const chords = useMemo(() => chordMarks(sections), [sections]);
  const keys = useMemo(() => keySpans(project, sections), [project, sections]);
  const tempo = useMemo(() => tempoSteps(ir), [ir]);
  const lw = ZOOMS[zoom];
  const total = songLines(sections);
  const width = total * lw;
  const linesPerBar = Math.max(1, project.timing.linesPerBeat * 4);
  const tpl = project.timing.ticksPerLine;
  const loopAt = loopLine(project, sections);
  const selected = ui.orderIndex;
  const playLine = ui.playing && ui.playMode === 'song' ? ui.playTick / tpl : -1;

  if (sections.length === 0) {
    return (
      <div className="panel-empty">
        The order list is empty. Insert a scene from the <button onClick={() => setLayout({ mainView: 'scenes' })}>scene grid</button> or the Song view in the sidebar.
      </div>
    );
  }

  const bars = Math.ceil(total / linesPerBar);
  const playFromRuler = (e: MouseEvent<HTMLDivElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const line = Math.max(0, Math.min(total - 1, Math.floor(x / lw / linesPerBar) * linesPerBar));
    const info = ir.lines[line];
    if (info) selectSlot(info.sceneId, undefined, info.orderIndex);
    void playSong(line * tpl);
  };
  const sceneIds = project.scenes;
  const sel = sections.find((s) => s.orderIndex === selected);
  const edit = (fn: (p: typeof project) => typeof project, nextIndex: number) => {
    store.update(fn);
    const order = store.getState().project.order;
    if (order[nextIndex]) selectSlot(order[nextIndex], undefined, nextIndex);
  };

  const tempoMin = Math.min(...tempo.map((t) => t.bpm));
  const tempoMax = Math.max(...tempo.map((t) => t.bpm));
  const tempoY = (bpm: number) => (tempoMax === tempoMin ? 20 : 34 - ((bpm - tempoMin) / (tempoMax - tempoMin)) * 28);
  const tempoPoints = tempo.flatMap((t, i) => {
    const end = i + 1 < tempo.length ? tempo[i + 1].line : total;
    return [`${t.line * lw},${tempoY(t.bpm)}`, `${end * lw},${tempoY(t.bpm)}`];
  });

  return (
    <div className="song-view">
      <IslandToolbar className="sv-bar">
        <span className="dim">
          {sections.length} sections · {lengthLabel(total, linesPerBar)} · loop from {hex(loopIndex(project), 2)}
        </span>
        <Divider />
        <button title="Move the selected section earlier" disabled={!sel || selected <= 0} onClick={() => edit((p) => moveEntry(p, selected, -1), selected - 1)}>
          ← Move
        </button>
        <button title="Move the selected section later" disabled={!sel || selected >= project.order.length - 1} onClick={() => edit((p) => moveEntry(p, selected, 1), selected + 1)}>
          Move →
        </button>
        <button title="Remove the selected section from the song (the scene stays)" disabled={!sel} onClick={() => edit((p) => removeEntry(p, selected), Math.max(0, selected - 1))}>
          Remove
        </button>
        <label title="Insert a scene after the selected section">
          Insert
          <select
            value=""
            onChange={(e) => {
              const id = e.target.value;
              if (id) edit((p) => insertEntry(p, selected + 1, id), selected + 1);
            }}
          >
            <option value="">scene…</option>
            {sceneIds.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button
          title="After the last section, the song continues at the selected one"
          disabled={!sel || selected === loopIndex(project)}
          onClick={() => store.update((p) => ({ ...p, loopOrderIndex: selected }))}
        >
          ↻ Loop here
        </button>
        <Divider />
        <button className="icon-button" title="Zoom out" aria-label="Zoom out" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}>
          −
        </button>
        <button className="icon-button" title="Zoom in" aria-label="Zoom in" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}>
          +
        </button>
      </IslandToolbar>

      <div className="sv-scroll">
        <div className="sv-body" style={{ width: LABEL_W + width + 24 }}>
          <Row label="" className="sv-ruler-row">
            <div className="sv-ruler" style={{ width }} onClick={playFromRuler} title="Click to play from this bar">
              {Array.from({ length: bars }, (_, b) => (
                <span key={b} className={`sv-bar-num${b % 4 === 0 ? ' strong' : ''}`} style={{ left: b * linesPerBar * lw }}>
                  {b + 1}
                </span>
              ))}
            </div>
          </Row>

          <Row label="Sections">
            {sections.map((s) => (
              <button
                key={s.orderIndex}
                className={`sv-section${s.orderIndex === selected ? ' selected' : ''}${s.start === loopAt ? ' loop-start' : ''}`}
                style={{ left: s.start * lw, width: s.lines * lw - 2 }}
                title={`${hex(s.orderIndex, 2)} ${s.scene.name}, ${lengthLabel(s.lines, linesPerBar)}. Double-click opens it in the tracker.`}
                onClick={() => selectSlot(s.scene.id, undefined, s.orderIndex)}
                onDoubleClick={() => openInTracker(s.scene.id, undefined, s.orderIndex)}
              >
                <span className="sg-num">{hex(s.orderIndex, 2)}</span> {s.scene.name}
              </button>
            ))}
            <div className="sv-loop" style={{ left: loopAt * lw, width: (total - loopAt) * lw }} title="The loop: after the end, the song continues here" />
          </Row>

          <Row label="Chords" className="sv-thin">
            {chords.map((c, i) => (
              <span key={i} className="sv-chord" style={{ left: c.line * lw }}>
                {c.symbol}
              </span>
            ))}
          </Row>
          <Row label="Key" className="sv-thin">
            {keys.map((k, i) => (
              <span key={i} className="sv-key" style={{ left: k.start * lw, width: k.lines * lw - 2 }}>
                {k.key ? keyName(k.key) : 'no key'}
              </span>
            ))}
          </Row>

          {project.tracks.map((track, ti) => {
            const color = trackColor(ti);
            const mode = project.devices.find((d) => d.id === track.deviceId)?.mode ?? null;
            return (
              <Row
                key={track.id}
                label={
                  <>
                    <TrackChip index={ti} size="sm" /> <span className="sv-label-name">{track.name}</span>
                    <MuteSolo index={ti} />
                  </>
                }
                className={`sv-lane${ti === ui.cursor.track ? ' current' : ''}${silent.includes(ti) ? ' silent' : ''}`}
              >
                {lanes[ti].map((b, i) => (
                  <button
                    key={i}
                    className={`sv-block${b.repeat ? ' repeat' : ''}`}
                    style={{ left: b.start * lw, width: b.lines * lw - 2, borderColor: b.repeat ? `${color}88` : color, background: `${color}${b.repeat ? '12' : '33'}` }}
                    title={`${b.clip.name}${b.repeat ? ' (repeat)' : ''} in ${sections.find((s) => s.orderIndex === b.orderIndex)?.scene.name ?? ''}. Double-click opens it in the tracker.`}
                    onClick={() => selectSlot(project.order[b.orderIndex], ti, b.orderIndex)}
                    onDoubleClick={() => openInTracker(project.order[b.orderIndex], ti, b.orderIndex)}
                  >
                    <ClipPreview className="sv-preview" clip={b.clip} mode={mode} color={color} />
                    {!b.repeat && b.lines * lw > 40 && <span className="sv-block-name">{b.clip.name}</span>}
                  </button>
                ))}
              </Row>
            );
          })}

          <Row label={`Tempo ${tempoMin === tempoMax ? tempoMin : `${tempoMin}–${tempoMax}`}`} className="sv-tempo">
            <svg width={width} height={40} role="img" aria-label="Tempo over the song">
              <polyline points={tempoPoints.join(' ')} fill="none" stroke="var(--text)" strokeWidth={1.5} />
            </svg>
          </Row>

          {playLine >= 0 && <div className="sv-playhead" style={{ left: LABEL_W + playLine * lw }} />}
        </div>
      </div>
    </div>
  );
}

function Row({ label, className, children }: { label: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <div className={`sv-row ${className ?? ''}`}>
      <div className="sv-label" style={{ width: LABEL_W }}>
        {label}
      </div>
      <div className="sv-track">{children}</div>
    </div>
  );
}
