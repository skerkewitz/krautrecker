import { useEffect } from 'react';
import { engine } from '../audio/engine';
import { saveAutosave } from '../io/autosave';
import { startMidi } from '../midi/midi';
import { auditionOff, auditionOn, stop, syncEngine, togglePlay } from './actions';
import { IRView } from './IRView';
import { saveLayout, type MainView } from './layout';
import { enterNote } from './trackerEdit';
import { SceneEditor } from './SceneEditor';
import { SceneGrid } from './SceneGrid';
import { SongView } from './SongView';
import { showRoll } from './navigate';
import { Field, setLayout, store, useStore } from './store';
import { Toolbar } from './Toolbar';
import { ActivityBar, BottomPanel, LeftSidebar, Sash, StatusBar } from './Workbench';
import { Island, IslandHeader, Tab, TabBar } from './kit';
import './kit.css';
import './App.css';

function isTextInput(el: EventTarget | null): boolean {
  return el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
}

const VIEWS: { id: MainView; label: string; key: string }[] = [
  { id: 'song', label: 'Song', key: 'Alt+1' },
  { id: 'scenes', label: 'Scenes', key: 'Alt+2' },
  { id: 'tracker', label: 'Tracker', key: 'Alt+3' },
];
const VIEW_KEYS: Record<string, MainView> = { Digit1: 'song', Digit2: 'scenes', Digit3: 'tracker' };

/** Tabs above the editor area: the song timeline, the scene grid and the tracker. */
function ViewTabs({ view }: { view: MainView }) {
  return (
    <TabBar label="Editor view">
      {VIEWS.map((v) => (
        <Tab key={v.id} active={view === v.id} title={`${v.label} (${v.key})`} onClick={() => setLayout({ mainView: v.id })}>
          {v.label}
        </Tab>
      ))}
    </TabBar>
  );
}

export function App() {
  const layout = useStore((s) => s.ui.layout);
  const message = useStore((s) => s.ui.message);

  useEffect(() => {
    // Global shortcuts that work outside the tracker too.
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      // Layout toggles work everywhere, as in VS Code.
      if (ctrl && e.code === 'KeyB') {
        setLayout((l) => (e.altKey ? { rightOpen: !l.rightOpen } : { leftOpen: !l.leftOpen }));
        e.preventDefault();
        return;
      }
      // Alt+1..3 switch the editor area between the song, the scene grid and the tracker. Alt+4
      // shows the piano roll in the panel, or hides the panel when the roll is already showing.
      const view = e.altKey && !ctrl ? VIEW_KEYS[e.code] : undefined;
      if (view) {
        setLayout({ mainView: view });
        e.preventDefault();
        return;
      }
      if (e.altKey && !ctrl && e.code === 'Digit4') {
        const l = store.getState().ui.layout;
        if (l.bottomOpen && l.bottomTab === 'roll') setLayout({ bottomOpen: false });
        else showRoll();
        e.preventDefault();
        return;
      }
      if (ctrl && e.code === 'KeyJ') {
        setLayout((l) => ({ bottomOpen: !l.bottomOpen }));
        e.preventDefault();
        return;
      }
      if (isTextInput(e.target)) return;
      if (ctrl && e.code === 'KeyZ' && !e.shiftKey) {
        store.undo();
        e.preventDefault();
      } else if (ctrl && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
        store.redo();
        e.preventDefault();
      } else if (e.code === 'Space' && !(e.target instanceof HTMLCanvasElement)) {
        togglePlay();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);

    // Playback position from the worklet; with "follow" the editor tracks the playing scene.
    const offPos = engine.onPosition((p) => {
      const s = store.getState();
      const patch: Parameters<typeof store.setUi>[0] = { playTick: p.tick, levels: p.levels };
      if (!p.playing && s.ui.playing) patch.playing = false;
      if (p.playing && s.ui.playing && s.ui.follow && s.ui.playMode === 'song') {
        const info = store.songIR().lines[Math.floor(p.tick / s.project.timing.ticksPerLine)];
        if (info && (info.orderIndex !== s.ui.orderIndex || info.sceneId !== s.ui.currentSceneId)) {
          patch.orderIndex = info.orderIndex;
          patch.currentSceneId = info.sceneId;
        }
      }
      store.setUi(patch);
    });

    // Every project change: push samples and the fresh IR to the player, and autosave.
    // Layout changes are remembered as a preference, separately from the project.
    let lastProject = store.getState().project;
    let lastLayout = store.getState().ui.layout;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const unsub = store.subscribe(() => {
      const { project: p, ui } = store.getState();
      if (ui.layout !== lastLayout) {
        lastLayout = ui.layout;
        saveLayout(ui.layout);
      }
      if (p === lastProject) return;
      lastProject = p;
      syncEngine();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => void saveAutosave(p).catch((e) => console.warn('Autosave failed', e)), 1000);
    });

    void startMidi({
      noteOn: (note, velocity) => {
        auditionOn(`midi:${note}`, note, velocity);
        const s = store.getState();
        if (s.ui.editMode && s.ui.layout.mainView === 'tracker' && s.ui.cursor.field === Field.Note) enterNote(note);
      },
      noteOff: (note) => auditionOff(`midi:${note}`),
      status: (text) => store.setUi({ midiStatus: text }),
    });

    return () => {
      window.removeEventListener('keydown', onKey);
      offPos();
      unsub();
      stop();
    };
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => store.setUi({ message: null }), 6000);
    return () => clearTimeout(t);
  }, [message]);

  return (
    <div className="app">
      <Toolbar />
      <div className="workbench">
        <ActivityBar />
        {layout.leftOpen && (
          <>
            <div style={{ width: layout.leftWidth }} className="sidebar-slot">
              <LeftSidebar />
            </div>
            <Sash side="left" />
          </>
        )}
        <div className="editor-column">
          <Island
            className="editor-area"
            label="Editor"
            header={
              <IslandHeader>
                <ViewTabs view={layout.mainView} />
              </IslandHeader>
            }
          >
            {layout.mainView === 'scenes' ? <SceneGrid /> : layout.mainView === 'song' ? <SongView /> : <SceneEditor />}
          </Island>
          {layout.bottomOpen && (
            <>
              <Sash side="bottom" />
              <div style={{ height: layout.bottomHeight }} className="panel-slot">
                <BottomPanel />
              </div>
            </>
          )}
        </div>
        {layout.rightOpen && (
          <>
            <Sash side="right" />
            <div style={{ width: layout.rightWidth }} className="sidebar-slot">
              <Island label="IR view" header={<IslandHeader title="IR view" />}>
                <IRView />
              </Island>
            </div>
          </>
        )}
      </div>
      <StatusBar />
      {message && (
        <div className="toast" onClick={() => store.setUi({ message: null })}>
          {message}
        </div>
      )}
    </div>
  );
}
