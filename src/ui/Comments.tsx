import { useMemo } from 'react';
import { hex } from '../model/notes';
import { focusTrackerGrid, openCommentEditor } from './annotationEditor';
import { commentsInSongOrder, removeComment, type CommentEntry } from './harmonyEdit';
import { updateScene } from './sceneEdit';
import { store, useStore } from './store';

/**
 * The bottom panel's comment list: every comment in song order with its position. Clicking one
 * moves the cursor to its cell, like a diagnostic.
 */
export function CommentsPanel() {
  const project = useStore((s) => s.project);
  const entries = useMemo(() => commentsInSongOrder(project), [project]);

  const trackOf = (e: CommentEntry) => (e.comment.trackId === null ? null : project.tracks.findIndex((t) => t.id === e.comment.trackId));
  const jump = (e: CommentEntry) => {
    const cursor = store.getState().ui.cursor;
    const own = trackOf(e);
    const track = own !== null && own >= 0 ? own : cursor.track;
    store.setUi({
      currentSceneId: e.scene.id,
      orderIndex: e.orderIndex,
      cursor: { track, column: own === null && track === cursor.track ? cursor.column : 0, field: 0, line: e.comment.line },
      selection: null,
    });
    focusTrackerGrid();
  };

  return (
    <div className="pane comments">
      <div className="pane-summary">
        <span className="dim">
          {entries.length} {entries.length === 1 ? 'comment' : 'comments'} · Ctrl+M comments the cursor cell, Ctrl+Alt+M the whole line
        </span>
      </div>
      <div className="diag-list">
        {entries.length === 0 && <div className="dim">No comments yet.</div>}
        {entries.map((e) => (
          <div key={`${e.scene.id}:${e.comment.id}`} className="diag comment link" onClick={() => jump(e)}>
            <span className="where">
              {`${e.orderIndex >= 0 ? hex(e.orderIndex, 2) : '--'}:${hex(e.comment.line, 2)} ${e.comment.trackId === null ? 'line' : `T${(trackOf(e) ?? 0) + 1}`}`}
            </span>
            <span className="cmt-pattern">{e.scene.name}</span>
            <span className="cmt-text">{e.comment.text}</span>
            <button
              className="icon-button"
              title="Edit this comment"
              aria-label="Edit comment"
              onClick={(ev) => {
                ev.stopPropagation();
                jump(e);
                openCommentEditor(e.comment.trackId === null, e.comment.id);
              }}
            >
              ✎
            </button>
            <button
              className="icon-button danger"
              title="Delete this comment"
              aria-label="Delete comment"
              onClick={(ev) => {
                ev.stopPropagation();
                store.update((p) => updateScene(p, e.scene.id, (scene) => removeComment(scene, e.comment.id)));
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
