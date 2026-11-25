import { useSyncExternalStore } from 'react';
import { newId } from '../util/base64';
import { addComment, commentsAt, editComment, setChordMarker } from './harmonyEdit';
import { updateScene } from './sceneEdit';
import { currentScene, store } from './store';

/**
 * Which inline editor (chord marker or comment) is open in the tracker. This is transient
 * UI state, like a text field's focus, so it lives here rather than in the project or the store.
 */
export type AnnotationEdit =
  | { kind: 'chord'; sceneId: string; line: number }
  | { kind: 'comment'; sceneId: string; line: number; trackId: string | null; commentId: string | null };

let current: AnnotationEdit | null = null;
const listeners = new Set<() => void>();

function set(next: AnnotationEdit | null): void {
  current = next;
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useAnnotationEdit(): AnnotationEdit | null {
  return useSyncExternalStore(subscribe, () => current);
}

/** Opens the chord marker editor at a line of the current scene (default: the cursor line). */
export function openChordEditor(line?: number): void {
  const s = store.getState();
  if (!currentScene(s)) return;
  set({ kind: 'chord', sceneId: s.ui.currentSceneId, line: line ?? s.ui.cursor.line });
}

/** Opens the comment editor at the cursor: on its cell's track, or on the whole line. */
export function openCommentEditor(wholeLine: boolean, commentId?: string): void {
  const s = store.getState();
  const scene = currentScene(s);
  if (!scene) return;
  const line = s.ui.cursor.line;
  const trackId = wholeLine ? null : (s.project.tracks[s.ui.cursor.track]?.id ?? null);
  const existing = commentId ? scene.comments.find((c) => c.id === commentId) : commentsAt(scene, line, trackId)[0];
  if (existing) set({ kind: 'comment', sceneId: scene.id, line: existing.line, trackId: existing.trackId, commentId: existing.id });
  else set({ kind: 'comment', sceneId: scene.id, line, trackId, commentId: null });
}

export function closeAnnotationEditor(): void {
  set(null);
}

/** Applies the editor's text: sets or removes the marker, or adds, edits or removes the comment. */
export function commitAnnotation(edit: AnnotationEdit, text: string): void {
  set(null);
  store.update((p) =>
    updateScene(p, edit.sceneId, (scene) => {
      if (edit.line >= scene.lines) return scene;
      if (edit.kind === 'chord') return setChordMarker(scene, edit.line, text);
      if (edit.commentId) return editComment(scene, edit.commentId, text);
      return addComment(scene, { id: newId('cmt'), line: edit.line, trackId: edit.trackId, text });
    }),
  );
}

/** Gives the keyboard back to the tracker grid, e.g. after closing an editor or jumping to a comment. */
export function focusTrackerGrid(): void {
  document.querySelector<HTMLCanvasElement>('.pe-canvas')?.focus();
}
