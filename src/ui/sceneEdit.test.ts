import { describe, expect, it } from 'vitest';
import { addScene, clipOf, device, fixture, slotOf } from '../compiler/fixtures';
import { compileSong } from '../compiler/compile';
import type { Project } from '../model/types';
import {
  addTrack,
  deleteLine,
  deleteScene,
  duplicateScene,
  insertLine,
  isRepeat,
  makeClipUnique,
  removeTrack,
  sceneGrid,
  setCell,
  setCells,
  setClipColumns,
  setSceneLines,
  setSlotMix,
  setTrackDevice,
} from './sceneEdit';

/**
 * Two 16-line scenes on two tracks. Track 0 (drums) plays a one-bar (4-line) clip linked into both
 * scenes; track 1 (bass) has its own clip in scene 1 and none in scene 2.
 */
function song(): Project {
  return fixture(
    [
      { device: device('drums', 'drum'), cells: [] },
      { device: device('bass', 'mono'), cells: [[0, 0, { note: 40 }]] },
    ],
    (p) => {
      p.clips[0] = { ...p.clips[0], lines: 4, cells: [[{ note: 36 }], [null], [{ note: 38 }], [null]] };
      const b = addScene(p, 'scn_2', 16, []);
      b.slots.push({ trackId: 'trk_1', clipId: 'clp_1' });
      p.order = ['scn_1', 'scn_2'];
    },
  );
}

describe('scene grid', () => {
  it('shows each track clip looped to the scene length, with its use count', () => {
    const p = song();
    const g = sceneGrid(p, p.scenes[0]);
    expect(g.tracks.map((t) => t.uses)).toEqual([2, 1]);
    expect(g.tracks[0].cells.map((r) => r[0]?.note ?? null)).toEqual([36, null, 38, null, 36, null, 38, null, 36, null, 38, null, 36, null, 38, null]);
    expect(isRepeat(g.tracks[0], 3)).toBe(false);
    expect(isRepeat(g.tracks[0], 4)).toBe(true);
    // A track without a clip shows one empty column.
    const empty = sceneGrid(p, p.scenes[1]).tracks[1];
    expect([empty.clip, empty.noteColumns, empty.cells[0]]).toEqual([null, 1, [null]]);
  });

  it('shows the slot mix over the track mix', () => {
    const p = song();
    p.tracks[1].volume = 100;
    slotOf(p, 1).transpose = 5;
    const t = sceneGrid(p, p.scenes[0]).tracks[1];
    expect([t.volume, t.pan, t.transpose]).toEqual([100, 0, 5]);
  });
});

describe('editing cells', () => {
  it('writes a repeated line into the clip line it repeats, so every repeat and linked scene changes', () => {
    const p = setCell(song(), 'scn_1', 0, 9, 0, () => ({ note: 42 }));
    expect(clipOf(p, 0).cells[1][0]).toEqual({ note: 42 });
    expect(sceneGrid(p, p.scenes[1]).tracks[0].cells[13][0]).toEqual({ note: 42 });
    expect(p.clips.length).toBe(song().clips.length);
  });

  it('starts a clip of the scene length when a note is typed on a track without one', () => {
    const before = song();
    const p = setCell(before, 'scn_2', 1, 3, 0, () => ({ note: 45 }));
    const clip = clipOf(p, 1, 1);
    expect([clip.trackId, clip.lines, clip.noteColumns, clip.cells[3][0]]).toEqual(['trk_2', 16, 1, { note: 45 }]);
    // Clearing an empty cell on such a track creates nothing.
    expect(setCell(before, 'scn_2', 1, 3, 0, () => null)).toBe(before);
  });

  it('applies several changes at once, the last one winning on a shared clip line', () => {
    const p = setCells(song(), 'scn_1', [
      { track: 0, line: 0, column: 0, cell: { note: 50 } },
      { track: 0, line: 4, column: 0, cell: { note: 51 } },
      { track: 1, line: 2, column: 0, cell: { note: 41 } },
    ]);
    expect(clipOf(p, 0).cells[0][0]).toEqual({ note: 51 });
    expect(clipOf(p, 1).cells[2][0]).toEqual({ note: 41 });
  });

  it('inserts and deletes lines inside the clip, which keeps its length', () => {
    let p = insertLine(song(), 'scn_1', 0, 5);
    expect(clipOf(p, 0).cells.map((r) => r[0]?.note ?? null)).toEqual([36, null, null, 38]);
    p = deleteLine(p, 'scn_1', 0, 1);
    expect(clipOf(p, 0).cells.map((r) => r[0]?.note ?? null)).toEqual([36, null, 38, null]);
  });

  it('changes the note columns of the clip', () => {
    const p = setClipColumns(song(), 'scn_1', 1, 3);
    expect(clipOf(p, 1).noteColumns).toBe(3);
    expect(clipOf(p, 1).cells[0]).toEqual([{ note: 40 }, null, null]);
  });

  it('gives a scene its own copy of a linked clip', () => {
    let p = makeClipUnique(song(), 'scn_2', 0);
    expect(slotOf(p, 0, 1).clipId).not.toBe('clp_1');
    p = setCell(p, 'scn_2', 0, 0, 0, () => ({ note: 49 }));
    expect(clipOf(p, 0, 0).cells[0][0]).toEqual({ note: 36 });
    expect(clipOf(p, 0, 1).cells[0][0]).toEqual({ note: 49 });
  });
});

describe('mix, devices and tracks', () => {
  it('stores only slot values that differ from the track', () => {
    let p = setSlotMix(song(), 'scn_1', 1, { volume: 90, transpose: 7 });
    expect(slotOf(p, 1)).toEqual({ trackId: 'trk_2', clipId: 'clp_2', volume: 90, transpose: 7 });
    p = setSlotMix(p, 'scn_1', 1, { volume: 127, transpose: 0 });
    expect(slotOf(p, 1)).toEqual({ trackId: 'trk_2', clipId: 'clp_2' });
    // A slot without a clip keeps only overrides, and disappears without them.
    p = setSlotMix(p, 'scn_2', 1, { pan: -10 });
    expect(slotOf(p, 1, 1)).toEqual({ trackId: 'trk_2', clipId: null, pan: -10 });
    p = setSlotMix(p, 'scn_2', 1, { pan: 0 });
    expect(p.scenes[1].slots.some((s) => s.trackId === 'trk_2')).toBe(false);
  });

  it('plays a slot override in that scene only', () => {
    const p = setSlotMix(song(), 'scn_1', 1, { transpose: 12 });
    const notes = compileSong(p).voices.flat().filter((e) => e.type === 'keyOn' && e.deviceId === 'bass');
    expect(notes.map((e) => e.type === 'keyOn' && e.note)).toEqual([52]);
  });

  it('sets the device for the whole song; a track named after its device follows it', () => {
    const p = setTrackDevice(song(), 1, 'drums');
    expect(p.tracks[1]).toMatchObject({ deviceId: 'drums', name: 'drums' });
  });

  it('adds a track and removes one with its clips, slots and comments', () => {
    let p = song();
    p.scenes[0].comments = [
      { id: 'a', line: 0, trackId: 'trk_1', text: 'drums' },
      { id: 'b', line: 0, trackId: null, text: 'all' },
    ];
    p = addTrack(p, 'bass');
    expect(p.tracks.map((t) => t.deviceId)).toEqual(['drums', 'bass', 'bass']);
    p = removeTrack(p, 0);
    expect(p.tracks.map((t) => t.id)).not.toContain('trk_1');
    expect(p.clips.some((c) => c.trackId === 'trk_1')).toBe(false);
    expect(p.scenes.every((s) => s.slots.every((x) => x.trackId !== 'trk_1'))).toBe(true);
    expect(p.scenes[0].comments.map((c) => c.id)).toEqual(['b']);
  });
});

describe('scenes', () => {
  it('resizes the clips that fill the scene and play nowhere else; linked clips keep their length', () => {
    const p = setSceneLines(song(), 'scn_1', 32);
    expect(p.scenes[0].lines).toBe(32);
    expect(clipOf(p, 1).lines).toBe(32);
    expect(clipOf(p, 0).lines).toBe(4);
  });

  it('duplicates a scene with linked or with copied clips', () => {
    const p = song();
    const linked = duplicateScene(p, 'scn_1', 'A linked', true)!;
    expect(linked.scene.slots.map((s) => s.clipId)).toEqual(p.scenes[0].slots.map((s) => s.clipId));
    const copy = duplicateScene(p, 'scn_1', 'A copy', false)!;
    expect(copy.scene.slots.map((s) => s.clipId)).not.toContain('clp_1');
    expect(copy.project.clips.length).toBe(p.clips.length + 2);
  });

  it('deletes a scene with the clips no other scene plays', () => {
    const p = deleteScene(song(), 'scn_1');
    expect(p.scenes.map((s) => s.id)).toEqual(['scn_2']);
    expect(p.order).toEqual(['scn_2']);
    expect(p.clips.map((c) => c.id)).toEqual(['clp_1']);
  });
});
