import { silentTracks } from '../model/song';
import { toggleMute, toggleSolo, unmuteAll, unsoloAll } from './sceneEdit';
import { store, useStore } from './store';

/**
 * Mute and solo buttons of one track. They hold for the whole song, so the same buttons appear in
 * the scene grid, the song view and the tracker, and all show the same state.
 */
export function MuteSolo({ index }: { index: number }) {
  const track = useStore((s) => s.project.tracks[index]);
  if (!track) return null;
  return (
    <span className="ms" onMouseDown={(e) => e.stopPropagation()}>
      <button
        className={`ms-mute${track.mute ? ' on' : ''}`}
        aria-pressed={track.mute}
        title="Mute this track in the whole song"
        onClick={(e) => {
          e.stopPropagation();
          store.update((p) => toggleMute(p, index));
        }}
      >
        M
      </button>
      <button
        className={`ms-solo${track.solo ? ' on' : ''}`}
        aria-pressed={track.solo}
        title="Solo: while any track is soloed, only soloed tracks play. Ctrl-click solos this track alone."
        onClick={(e) => {
          e.stopPropagation();
          store.update((p) => toggleSolo(p, index, e.ctrlKey || e.metaKey));
        }}
      >
        S
      </button>
    </span>
  );
}

/** Whether the player silences a track (muted, or not soloed while others are). */
export function useSilent(index: number): boolean {
  return useStore((s) => silentTracks(s.project).includes(index));
}

/** Toolbar buttons that clear every mute or every solo; lit while there is one to clear. */
export function MuteSoloClear() {
  const muted = useStore((s) => s.project.tracks.filter((t) => t.mute).length);
  const soloed = useStore((s) => s.project.tracks.filter((t) => t.solo).length);
  return (
    <div className="group">
      <button className={muted ? 'ms-clear mute' : 'ms-clear'} disabled={!muted} title="Unmute all tracks" onClick={() => store.update(unmuteAll)}>
        Unmute all{muted ? ` (${muted})` : ''}
      </button>
      <button className={soloed ? 'ms-clear solo' : 'ms-clear'} disabled={!soloed} title="Unsolo all tracks" onClick={() => store.update(unsoloAll)}>
        Unsolo all{soloed ? ` (${soloed})` : ''}
      </button>
    </div>
  );
}
