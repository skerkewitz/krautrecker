import { Fragment, useMemo, type DragEvent, type KeyboardEvent } from 'react';
import { hex } from '../model/notes';
import { clipFor, clipUses, slotFor } from '../model/song';
import type { Clip, Project, Scene, Track } from '../model/types';
import { playScene } from './actions';
import { ClipPreview } from './ClipPreview';
import { lengthLabel } from './clipNotes';
import { openInRoll, openInTracker, selectSlot } from './navigate';
import {
  addTrack,
  assignClip,
  clipsOfTrack,
  createScene,
  deleteUnusedClip,
  dropClip,
  makeClipUnique,
  newClipInSlot,
  renameClip,
  renameTrack,
  setClipLines,
  setSceneLines,
  setSlotMix,
  setTrackDevice,
  updateScene,
} from './sceneEdit';
import { MuteSolo, useSilent } from './MuteSolo';
import { store, useStore } from './store';
import { LinkMark, NumberInput, Section, Tag, TrackChip, ValueField } from './kit';
import { trackColor } from './theme';

/**
 * The scene grid, after NI Maschine's: tracks down, scenes across, one clip per cell. A cell shows
 * what its track plays in that scene; a clip used in several scenes is linked and carries ⛓ with the
 * number of scenes. Click selects (the tracker and the device list follow), double-click opens the
 * cell in the tracker, and dragging a clip onto another cell of its track links it there (with Alt
 * or Ctrl it copies). The panel on the right edits the selected cell.
 */

/** Drag data: the ID of the dragged clip. */
const CLIP_MIME = 'application/x-krautrecker-clip';

export function SceneGrid() {
  const project = useStore((s) => s.project);
  const ui = useStore((s) => s.ui);
  const uses = useMemo(() => clipUses(project), [project]);
  const ir = useMemo(() => store.songIR(), [project]);
  const linesPerBar = Math.max(1, project.timing.linesPerBeat * 4);
  const loopIndex = Math.max(0, Math.min(project.order.length - 1, Math.round(project.loopOrderIndex) || 0));
  const loopScene = project.order[loopIndex];

  let playingScene: string | null = null;
  if (ui.playing) {
    if (ui.playMode === 'scene') playingScene = ui.currentSceneId;
    else playingScene = ir.lines[Math.floor(ui.playTick / project.timing.ticksPerLine)]?.sceneId ?? null;
  }

  const scenes = project.scenes;
  const addScene = () => {
    const cur = scenes.find((s) => s.id === ui.currentSceneId);
    const made = createScene(project, `Scene ${scenes.length + 1}`, cur?.lines ?? 64);
    store.update(() => made.project);
    selectSlot(made.scene.id);
  };

  return (
    <div className="scene-grid">
      <div className="sg-scroll">
        <div className="sg-table" style={{ gridTemplateColumns: `184px repeat(${scenes.length}, 132px) 40px` }}>
          <div className="sg-corner">Tracks · Scenes</div>
          {scenes.map((scene, i) => (
            <SceneHeader
              key={scene.id}
              scene={scene}
              index={i}
              current={scene.id === ui.currentSceneId}
              playing={scene.id === playingScene}
              loop={scene.id === loopScene}
              inSong={project.order.filter((id) => id === scene.id).length}
              linesPerBar={linesPerBar}
            />
          ))}
          <button className="sg-add" title="Add an empty scene (it is not in the song until you insert it in the order list)" onClick={addScene}>
            +
          </button>
          {project.tracks.map((track, ti) => (
            <Fragment key={track.id}>
              <TrackLabel project={project} track={track} index={ti} current={ti === ui.cursor.track} />
              {scenes.map((scene) => (
                <SlotCell
                  key={scene.id}
                  project={project}
                  scene={scene}
                  track={track}
                  index={ti}
                  uses={uses}
                  linesPerBar={linesPerBar}
                  selected={scene.id === ui.currentSceneId && ti === ui.cursor.track}
                  inCurrentScene={scene.id === ui.currentSceneId}
                />
              ))}
              <div />
            </Fragment>
          ))}
          <button className="sg-add-track" title="Add a track to the song, playing the selected device" onClick={() => store.update((p) => addTrack(p, ui.selectedDeviceId))}>
            + Track
          </button>
        </div>
        <p className="sg-legend dim">
          Click selects · double-click or Enter opens the tracker · drag a clip onto a cell of its track to link it, with Alt or Ctrl to copy it · Delete
          empties the cell
        </p>
      </div>
      <SlotDetail project={project} uses={uses} linesPerBar={linesPerBar} />
    </div>
  );
}

function SceneHeader(props: { scene: Scene; index: number; current: boolean; playing: boolean; loop: boolean; inSong: number; linesPerBar: number }) {
  const { scene, index, current, playing, loop, inSong, linesPerBar } = props;
  return (
    <div className={`sg-scene${current ? ' current' : ''}${playing ? ' playing' : ''}`}>
      <button className="sg-scene-select" title="Select this scene; double-click opens it in the tracker" onClick={() => selectSlot(scene.id)} onDoubleClick={() => openInTracker(scene.id)}>
        <span className="sg-scene-top">
          <span className="sg-num">{hex(index, 2)}</span>
          {loop && <Tag tone="success" title="The song loops back to this scene">LOOP</Tag>}
        </span>
        <span className="sg-scene-name">{scene.name || '(unnamed)'}</span>
        <span className="sg-dim">
          {lengthLabel(scene.lines, linesPerBar)}
          {inSong === 0 ? ' · not in song' : inSong > 1 ? ` · ${inSong}× in song` : ''}
        </span>
      </button>
      <button
        className="icon-button sg-play"
        title="Play this scene, looped"
        aria-label={`Play scene ${scene.name}`}
        onClick={() => {
          selectSlot(scene.id);
          void playScene(0);
        }}
      >
        ▶
      </button>
    </div>
  );
}

function TrackLabel({ project, track, index, current }: { project: Project; track: Track; index: number; current: boolean }) {
  const device = project.devices.find((d) => d.id === track.deviceId);
  const silent = useSilent(index);
  return (
    <div className={`sg-track${current ? ' current' : ''}${silent ? ' silent' : ''}`}>
      <button className="sg-track-select" title={`Select track ${index + 1} in the current scene`} onClick={() => selectSlot(store.getState().ui.currentSceneId, index)}>
        <TrackChip index={index} />
        <span className="sg-track-text">
          <span className="sg-track-name">{track.name}</span>
          <span className="sg-dim">{device ? `${device.name !== track.name ? `${device.name}, ` : ''}${device.mode}` : 'no device'}</span>
        </span>
      </button>
      <MuteSolo index={index} />
    </div>
  );
}

function SlotCell(props: { project: Project; scene: Scene; track: Track; index: number; uses: Map<string, number>; linesPerBar: number; selected: boolean; inCurrentScene: boolean }) {
  const { project, scene, track, index, uses, linesPerBar, selected, inCurrentScene } = props;
  const slot = slotFor(scene, track.id);
  const clip = clipFor(project, scene, track.id);
  const color = trackColor(index);
  const mode = project.devices.find((d) => d.id === track.deviceId)?.mode ?? null;
  const n = clip ? (uses.get(clip.id) ?? 0) : 0;
  const silent = useSilent(index);
  const mods = [
    slot?.volume !== undefined ? `V${slot.volume}` : null,
    slot?.pan !== undefined ? `P${slot.pan}` : null,
    slot?.transpose ? `${slot.transpose > 0 ? '+' : ''}${slot.transpose} st` : null,
  ].filter(Boolean);

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(CLIP_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.altKey || e.ctrlKey ? 'copy' : 'link';
  };
  const onDrop = (e: DragEvent) => {
    const clipId = e.dataTransfer.getData(CLIP_MIME);
    if (!clipId) return;
    e.preventDefault();
    store.update((p) => dropClip(p, clipId, scene.id, index, e.altKey || e.ctrlKey));
    selectSlot(scene.id, index);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      openInTracker(scene.id, index);
      e.preventDefault();
    } else if (e.key === 'Delete' && clip) {
      store.update((p) => assignClip(p, scene.id, index, null));
      e.preventDefault();
    }
  };
  const label = clip
    ? `${track.name} in ${scene.name}: clip ${clip.name}, ${lengthLabel(clip.lines, linesPerBar)}${n > 1 ? `, linked in ${n} scenes` : ''}`
    : `${track.name} in ${scene.name}: no clip`;

  return (
    <button
      className={`sg-cell${clip ? '' : ' empty'}${selected ? ' selected' : ''}${inCurrentScene ? ' in-scene' : ''}${silent ? ' silent' : ''}`}
      style={clip ? { background: `${color}${inCurrentScene ? '30' : '1c'}`, borderColor: selected ? undefined : `${color}${inCurrentScene ? 'aa' : '55'}` } : undefined}
      aria-label={label}
      title={label}
      draggable={!!clip}
      onDragStart={(e) => {
        if (!clip) return;
        e.dataTransfer.setData(CLIP_MIME, clip.id);
        e.dataTransfer.effectAllowed = 'copyLink';
      }}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onClick={() => selectSlot(scene.id, index)}
      onDoubleClick={() => openInTracker(scene.id, index)}
      onKeyDown={onKeyDown}
    >
      {clip && (
        <>
          <span className="sg-cell-top">
            <span className="sg-cell-name">{clip.name || '(clip)'}</span>
            {n > 1 && <LinkMark count={n} />}
          </span>
          <ClipPreview className="sg-preview" clip={clip} mode={mode} color={color} />
          <span className="sg-cell-foot">
            <span>
              {clip.lines < scene.lines && <span title="Shorter than the scene: it loops">↻ </span>}
              {lengthLabel(clip.lines, linesPerBar)}
            </span>
            {mods.length > 0 && <Tag title="Mix that differs from the track's own in this scene">{mods.join(' ')}</Tag>}
          </span>
        </>
      )}
      {!clip && mods.length > 0 && <Tag title="Mix that differs from the track's own in this scene">{mods.join(' ')}</Tag>}
    </button>
  );
}

// ------------------------------------------------------------------ detail panel

function SlotDetail({ project, uses, linesPerBar }: { project: Project; uses: Map<string, number>; linesPerBar: number }) {
  const ui = useStore((s) => s.ui);
  const scene = project.scenes.find((s) => s.id === ui.currentSceneId);
  const index = ui.cursor.track;
  const track = project.tracks[index];
  if (!scene || !track) return <aside className="sg-detail dim">Select a cell.</aside>;
  const slot = slotFor(scene, track.id);
  const clip = clipFor(project, scene, track.id);
  const own = clipsOfTrack(project, track.id);
  const unused = own.filter((c) => (uses.get(c.id) ?? 0) === 0);
  const playsIn = clip ? project.scenes.filter((s) => s.slots.some((x) => x.clipId === clip.id)).map((s) => s.name) : [];
  const n = clip ? (uses.get(clip.id) ?? 0) : 0;
  const setMix = (patch: { volume?: number; pan?: number; transpose?: number }, key: string) =>
    store.update((p) => setSlotMix(p, scene.id, index, patch), `smix:${key}:${scene.id}:${index}`);
  const override = (k: 'volume' | 'pan' | 'transpose') => (slot?.[k] !== undefined ? 'override' : '');
  const clipOption = (c: Clip) => {
    const u = uses.get(c.id) ?? 0;
    return `${c.name || '(clip)'} · ${lengthLabel(c.lines, linesPerBar)} · ${u === 0 ? 'unused' : u === 1 ? '1 scene' : `${u} scenes`}`;
  };

  return (
    <aside className="sg-detail" aria-label="Selected cell">
      <Section
        title={
          <>
            <TrackChip index={index} size="sm" /> Track {index + 1}
          </>
        }
      >
        <label className="sg-field">
          <span>Name</span>
          <input value={track.name} onChange={(e) => store.update((p) => renameTrack(p, index, e.target.value), `tname:${track.id}`)} />
        </label>
        <label className="sg-field">
          <span>Device</span>
          <select value={track.deviceId ?? ''} onChange={(e) => store.update((p) => setTrackDevice(p, index, e.target.value || null))}>
            <option value="">(no device)</option>
            {project.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </Section>

      <Section title="Scene">
        <label className="sg-field">
          <span>Name</span>
          <input value={scene.name} onChange={(e) => store.update((p) => updateScene(p, scene.id, (s) => ({ ...s, name: e.target.value })), `sname:${scene.id}`)} />
        </label>
        <label className="sg-field" title="Clips that fill the scene and play nowhere else follow its length; shorter or linked clips loop or are cut.">
          <span>Lines</span>
          <NumberInput value={scene.lines} min={1} max={256} onChange={(v) => store.update((p) => setSceneLines(p, scene.id, v), `slines:${scene.id}`)} width={64} />
          <span className="dim">{lengthLabel(scene.lines, linesPerBar)}</span>
        </label>
      </Section>

      <Section title="Clip in this cell">
        <label className="sg-field">
          <span>Plays</span>
          <select
            value={clip?.id ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              store.update((p) => (v === '+new' ? newClipInSlot(p, scene.id, index) : assignClip(p, scene.id, index, v || null)));
            }}
          >
            <option value="">(no clip)</option>
            {own.map((c) => (
              <option key={c.id} value={c.id}>
                {clipOption(c)}
              </option>
            ))}
            <option value="+new">+ New empty clip</option>
          </select>
        </label>
        {clip ? (
          <>
            <label className="sg-field">
              <span>Clip name</span>
              <input value={clip.name} onChange={(e) => store.update((p) => renameClip(p, clip.id, e.target.value), `cname:${clip.id}`)} />
            </label>
            <label className="sg-field" title="A clip shorter than its scene loops; a longer one is cut.">
              <span>Length</span>
              <NumberInput value={clip.lines} min={1} max={256} onChange={(v) => store.update((p) => setClipLines(p, clip.id, v), `clines:${clip.id}`)} width={64} />
              <span className="dim">{lengthLabel(clip.lines, linesPerBar)}</span>
            </label>
            <p className="sg-note">
              {n > 1 ? (
                <>
                  <b>Linked:</b> plays in {playsIn.join(', ')}. Editing it changes all of them.
                </>
              ) : (
                <>Plays only in this scene.</>
              )}
            </p>
            <div className="sg-buttons">
              <button onClick={() => openInRoll(scene.id, index)}>Open in piano roll</button>
              <button onClick={() => openInTracker(scene.id, index)}>Open in tracker</button>
              {n > 1 && (
                <button title="Give this scene its own copy, so edits here no longer reach the other scenes" onClick={() => store.update((p) => makeClipUnique(p, scene.id, index))}>
                  Make unique
                </button>
              )}
              <button title="This scene plays no clip on this track; the clip itself stays" onClick={() => store.update((p) => assignClip(p, scene.id, index, null))}>
                Empty cell
              </button>
            </div>
          </>
        ) : (
          <div className="sg-buttons">
            <button onClick={() => store.update((p) => newClipInSlot(p, scene.id, index, linesPerBar))}>New 1-bar clip</button>
            <button onClick={() => openInTracker(scene.id, index)}>Open in tracker</button>
          </div>
        )}
      </Section>

      <Section title="Mix in this scene">
        <div className="sg-mix">
          <ValueField label="V" highlight={override('volume') !== ''} title={`Volume this scene starts the track with. The track's own is ${track.volume}.`}>
            <NumberInput value={slot?.volume ?? track.volume} min={0} max={127} onChange={(v) => setMix({ volume: v }, 'vol')} width={52} />
          </ValueField>
          <ValueField label="P" highlight={override('pan') !== ''} title={`Pan this scene starts the track with. The track's own is ${track.pan}.`}>
            <NumberInput value={slot?.pan ?? track.pan} min={-64} max={63} onChange={(v) => setMix({ pan: v }, 'pan')} width={52} />
          </ValueField>
          <ValueField label="T" highlight={override('transpose') !== ''} title="Transpose in semitones for this scene.">
            <NumberInput value={slot?.transpose ?? 0} min={-48} max={48} onChange={(v) => setMix({ transpose: v }, 'tr')} width={48} />
          </ValueField>
        </div>
        <p className="sg-note dim">Highlighted values differ from the track's own and apply to this scene only.</p>
      </Section>

      {unused.length > 0 && (
        <Section title="Unused clips on this track">
          {unused.map((c) => (
            <div key={c.id} className="sg-unused">
              <span>{clipOption(c)}</span>
              <button className="icon-button danger" title="Delete this clip" aria-label={`Delete clip ${c.name}`} onClick={() => store.update((p) => deleteUnusedClip(p, c.id))}>
                ×
              </button>
            </div>
          ))}
        </Section>
      )}
    </aside>
  );
}
