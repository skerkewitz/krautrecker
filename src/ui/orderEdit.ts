import type { Project } from '../model/types';

/**
 * Keeps the song loop point (`Project.loopOrderIndex`) on the same order entry while the order
 * list is edited. Loop point 0 means "loop the whole song" and stays 0 whatever the edit.
 */

/** An entry was inserted at index `at`. */
export function loopAfterInsert(loop: number, at: number): number {
  return loop > 0 && at <= loop ? loop + 1 : loop;
}

/**
 * Entries were removed; `kept[i]` says whether old entry i survived. If the loop entry itself
 * was removed, the loop point moves to the entry that took its place.
 */
export function loopAfterRemove(loop: number, kept: readonly boolean[]): number {
  if (loop <= 0) return 0;
  let before = 0;
  for (let i = 0; i < loop && i < kept.length; i++) if (kept[i]) before++;
  const remaining = kept.filter(Boolean).length;
  return Math.max(0, Math.min(before, remaining - 1));
}

/** Entries `i` and `j` swapped places. */
export function loopAfterSwap(loop: number, i: number, j: number): number {
  if (loop <= 0) return loop;
  return loop === i ? j : loop === j ? i : loop;
}

// ------------------------------------------------------------------ order list edits

/** The loop point as the compiler reads it: clamped into the order list. */
export function loopIndex(p: Project): number {
  return Math.max(0, Math.min(p.order.length - 1, Math.round(p.loopOrderIndex) || 0));
}

/** Inserts a scene at order position `at`; the loop point stays on its entry. */
export function insertEntry(p: Project, at: number, sceneId: string): Project {
  const i = Math.max(0, Math.min(p.order.length, at));
  return { ...p, order: [...p.order.slice(0, i), sceneId, ...p.order.slice(i)], loopOrderIndex: loopAfterInsert(loopIndex(p), i) };
}

/** Removes the entry at `index`; the loop point stays on its entry, or moves to the one that took its place. */
export function removeEntry(p: Project, index: number): Project {
  if (index < 0 || index >= p.order.length) return p;
  return { ...p, order: p.order.filter((_, i) => i !== index), loopOrderIndex: loopAfterRemove(loopIndex(p), p.order.map((_, i) => i !== index)) };
}

/** Swaps the entry at `index` with its neighbour `delta` (-1 or 1) away; the loop point moves with its entry. */
export function moveEntry(p: Project, index: number, delta: number): Project {
  const j = index + delta;
  if (index < 0 || j < 0 || index >= p.order.length || j >= p.order.length) return p;
  const order = p.order.slice();
  [order[index], order[j]] = [order[j], order[index]];
  return { ...p, order, loopOrderIndex: loopAfterSwap(loopIndex(p), index, j) };
}
