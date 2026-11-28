import { describe, expect, it } from 'vitest';
import { emptyProject } from '../model/defaults';
import { insertEntry, loopAfterInsert, loopAfterRemove, loopAfterSwap, moveEntry, removeEntry } from './orderEdit';

describe('loop point follows order list edits', () => {
  it('inserting before or at the loop entry shifts it', () => {
    expect(loopAfterInsert(2, 1)).toBe(3);
    expect(loopAfterInsert(2, 2)).toBe(3);
    expect(loopAfterInsert(2, 3)).toBe(2);
  });

  it('removing entries before the loop entry shifts it back', () => {
    expect(loopAfterRemove(3, [true, false, true, true, true])).toBe(2);
    expect(loopAfterRemove(3, [true, true, true, true, false])).toBe(3);
  });

  it('removing the loop entry moves the loop point to the entry that took its place', () => {
    expect(loopAfterRemove(2, [true, true, false, true])).toBe(2);
    expect(loopAfterRemove(3, [true, true, true, false])).toBe(2);
  });

  it('swapping entries carries the loop point along', () => {
    expect(loopAfterSwap(2, 2, 3)).toBe(3);
    expect(loopAfterSwap(3, 2, 3)).toBe(2);
    expect(loopAfterSwap(1, 2, 3)).toBe(1);
  });

  it('loop point 0 (the whole song) stays 0', () => {
    expect(loopAfterInsert(0, 0)).toBe(0);
    expect(loopAfterRemove(0, [false, true])).toBe(0);
    expect(loopAfterSwap(0, 0, 1)).toBe(0);
  });
});

describe('order list edits', () => {
  const song = () => ({ ...emptyProject(), order: ['a', 'b', 'c', 'd'], loopOrderIndex: 2 });

  it('inserts, removes and moves entries, keeping the loop point on its entry', () => {
    expect(insertEntry(song(), 1, 'x')).toMatchObject({ order: ['a', 'x', 'b', 'c', 'd'], loopOrderIndex: 3 });
    expect(removeEntry(song(), 0)).toMatchObject({ order: ['b', 'c', 'd'], loopOrderIndex: 1 });
    expect(moveEntry(song(), 2, 1)).toMatchObject({ order: ['a', 'b', 'd', 'c'], loopOrderIndex: 3 });
  });

  it('ignores moves and removals outside the list', () => {
    const p = song();
    expect(moveEntry(p, 0, -1)).toBe(p);
    expect(removeEntry(p, 9)).toBe(p);
  });
});
