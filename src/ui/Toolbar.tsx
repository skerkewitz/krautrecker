import { playFromCursor, playScene, playSong, stop } from './actions';
import { LayoutIcon } from './icons';
import { MuteSoloClear } from './MuteSolo';
import { setLayout, store, useStore } from './store';
import { Divider, IconButton, Island, NumberInput, ToggleButton, ValueField } from './kit';

/** The top bar: song title, transport, timing and entry settings, and the layout toggles. */
export function Toolbar() {
  const project = useStore((s) => s.project);
  const ui = useStore((s) => s.ui);
  const layout = ui.layout;
  const setTiming = (patch: Partial<typeof project.timing>, key: string) => store.update((p) => ({ ...p, timing: { ...p.timing, ...patch } }), key);

  return (
    <Island row className="toolbar" label="Toolbar">
      <div className="brand" title="SNES music tracker">
        Krautrecker
      </div>
      <input className="title" value={project.title} onChange={(e) => store.update((p) => ({ ...p, title: e.target.value }), 'title')} title="Song title" aria-label="Song title" />
      <Divider />
      <div className="group transport">
        <ToggleButton pressed={ui.playing && ui.playMode === 'song'} onClick={() => void playSong(0)} title="Play song (Space)">
          ▶ Song
        </ToggleButton>
        <ToggleButton pressed={ui.playing && ui.playMode === 'scene'} onClick={() => void playScene(0)} title="Play scene, looped (Shift+Space)">
          ▶ Scene
        </ToggleButton>
        <button onClick={() => void playFromCursor()} title="Play from the cursor line (Enter)">
          ▶ Cursor
        </button>
        <button onClick={stop} title="Stop (Space)" aria-label="Stop">
          ■
        </button>
        <ToggleButton pressed={ui.loop} onClick={() => store.setUi({ loop: !ui.loop })} title="Loop the song">
          ↻ Loop
        </ToggleButton>
        <ToggleButton pressed={ui.follow} onClick={() => store.setUi({ follow: !ui.follow })} title="Scroll the editor with the play position">
          Follow
        </ToggleButton>
      </div>
      <Divider />
      <MuteSoloClear />
      <Divider />
      <div className="group">
        <ValueField label="BPM" title="Beats per minute">
          <NumberInput value={project.timing.bpm} min={32} max={300} onChange={(v) => setTiming({ bpm: v }, 'bpm')} width={56} />
        </ValueField>
        <ValueField label="LPB" title="Lines per beat">
          <NumberInput value={project.timing.linesPerBeat} min={1} max={16} onChange={(v) => setTiming({ linesPerBeat: v }, 'lpb')} width={44} />
        </ValueField>
        <ValueField label="TPL" title="Ticks per line: the time resolution of effects, arps and note delay">
          <NumberInput value={project.timing.ticksPerLine} min={1} max={16} onChange={(v) => setTiming({ ticksPerLine: v }, 'tpl')} width={44} />
        </ValueField>
      </div>
      <Divider />
      <div className="group">
        <ValueField label="Oct" title="Keyboard octave (Num +/−)">
          <NumberInput value={ui.octave} min={0} max={8} onChange={(v) => store.setUi({ octave: v })} width={44} />
        </ValueField>
        <ValueField label="Step" title="Lines the cursor moves after each entry">
          <NumberInput value={ui.editStep} min={0} max={16} onChange={(v) => store.setUi({ editStep: v })} width={44} />
        </ValueField>
        <ToggleButton
          pressed={ui.editMode}
          tone="danger"
          onClick={() => store.setUi({ editMode: !ui.editMode })}
          title="Edit mode (Esc): keys write notes. Off: keys only play the device."
        >
          ● Edit
        </ToggleButton>
      </div>
      <div className="group layout-toggles">
        <IconButton label="Toggle left sidebar (Ctrl+B)" aria-pressed={layout.leftOpen} onClick={() => setLayout({ leftOpen: !layout.leftOpen })}>
          <LayoutIcon part="left" on={layout.leftOpen} />
        </IconButton>
        <IconButton label="Toggle panel (Ctrl+J)" aria-pressed={layout.bottomOpen} onClick={() => setLayout({ bottomOpen: !layout.bottomOpen })}>
          <LayoutIcon part="bottom" on={layout.bottomOpen} />
        </IconButton>
        <IconButton label="Toggle IR view (Ctrl+Alt+B)" aria-pressed={layout.rightOpen} onClick={() => setLayout({ rightOpen: !layout.rightOpen })}>
          <LayoutIcon part="right" on={layout.rightOpen} />
        </IconButton>
      </div>
    </Island>
  );
}
