import { focusTrackerGrid } from './annotationEditor';
import { ROLL_HEIGHT } from './layout';
import { setLayout, store } from './store';

/**
 * Moving between the views. The selection the scene grid and the song view show is the tracker's
 * own position: the current scene, the order entry and the cursor track. So whatever is selected
 * in one view is where the others open.
 */

/** Selects a scene (and the order entry playing it) and, optionally, a track. */
export function selectSlot(sceneId: string, track?: number, orderIndex?: number): void {
  const s = store.getState();
  const order = s.project.order;
  const keep = s.ui.orderIndex >= 0 && order[s.ui.orderIndex] === sceneId;
  const index = orderIndex ?? (keep ? s.ui.orderIndex : order.indexOf(sceneId));
  const cursor = track === undefined || track === s.ui.cursor.track ? s.ui.cursor : { ...s.ui.cursor, track, column: 0, field: 0 };
  store.setUi({ currentSceneId: sceneId, orderIndex: index, cursor, selection: null });
}

/** Shows the piano roll in the bottom panel, tall enough for its keyboard and lanes. */
export function showRoll(): void {
  setLayout((l) => ({ bottomOpen: true, bottomTab: 'roll', bottomHeight: Math.max(l.bottomHeight, ROLL_HEIGHT) }));
}

/** Opens the clip a track plays in a scene in the piano roll. */
export function openInRoll(sceneId: string, track: number, orderIndex?: number): void {
  selectSlot(sceneId, track, orderIndex);
  showRoll();
}

/** Opens a scene (and a track) in the tracker and gives it the keyboard. */
export function openInTracker(sceneId: string, track?: number, orderIndex?: number): void {
  selectSlot(sceneId, track, orderIndex);
  setLayout({ mainView: 'tracker' });
  // The tracker canvas mounts with the next render.
  setTimeout(focusTrackerGrid, 0);
}
