import type { IR } from '../compiler/ir';
import { sceneKey } from '../model/harmony';
import { clipFor, songIndex } from '../model/song';
import type { Clip, MusicalKey, Project, Scene } from '../model/types';

/**
 * The song laid out on one line axis, for the song view: where each order entry (a section) starts,
 * which clip blocks every track plays, and the chords, keys, tempo and loop point along the way.
 * All positions are song lines, so the view only has to scale them.
 */

export interface SongSection {
  orderIndex: number;
  scene: Scene;
  /** Song line of the section's first line. */
  start: number;
  lines: number;
}

/** The sections of the order list. Missing scenes are skipped, as the compiler skips them. */
export function songSections(project: Project): SongSection[] {
  const scenes = songIndex(project).scenes;
  const out: SongSection[] = [];
  let start = 0;
  project.order.forEach((id, orderIndex) => {
    const scene = scenes.get(id);
    if (!scene) return;
    out.push({ orderIndex, scene, start, lines: scene.lines });
    start += scene.lines;
  });
  return out;
}

export function songLines(sections: SongSection[]): number {
  const last = sections[sections.length - 1];
  return last ? last.start + last.lines : 0;
}

/** One stretch of a lane: a clip as written (`repeat` false) or one of its repeats in a longer scene. */
export interface LaneBlock {
  orderIndex: number;
  clip: Clip;
  start: number;
  lines: number;
  repeat: boolean;
}

/** The blocks each track plays, by track index. */
export function laneBlocks(project: Project, sections: SongSection[]): LaneBlock[][] {
  return project.tracks.map((track) => {
    const blocks: LaneBlock[] = [];
    for (const s of sections) {
      const clip = clipFor(project, s.scene, track.id);
      if (!clip || clip.lines <= 0) continue;
      for (let at = 0; at < s.lines; at += clip.lines) {
        blocks.push({ orderIndex: s.orderIndex, clip, start: s.start + at, lines: Math.min(clip.lines, s.lines - at), repeat: at > 0 });
      }
    }
    return blocks;
  });
}

/** Chord markers at their song lines (only those inside their scene). */
export function chordMarks(sections: SongSection[]): { line: number; symbol: string }[] {
  return sections.flatMap((s) => s.scene.chords.filter((m) => m.line < s.lines).map((m) => ({ line: s.start + m.line, symbol: m.symbol })));
}

/** Stretches of one key in force; neighbouring sections with the same key merge. */
export function keySpans(project: Project, sections: SongSection[]): { start: number; lines: number; key: MusicalKey | null }[] {
  const out: { start: number; lines: number; key: MusicalKey | null }[] = [];
  for (const s of sections) {
    const key = sceneKey(project, s.scene);
    const last = out[out.length - 1];
    if (last && last.key?.root === key?.root && last.key?.mode === key?.mode) last.lines += s.lines;
    else out.push({ start: s.start, lines: s.lines, key });
  }
  return out;
}

/** The tempo from each change on, in song lines (a tempo event may sit between lines). */
export function tempoSteps(ir: IR): { line: number; bpm: number }[] {
  const tpl = ir.timing.ticksPerLine;
  const steps: { line: number; bpm: number }[] = [];
  for (const e of ir.global) {
    if (e.type !== 'tempo') continue;
    const line = e.tick / tpl;
    const last = steps[steps.length - 1];
    if (last && last.line === line) last.bpm = e.bpm;
    else if (!last || last.bpm !== e.bpm) steps.push({ line, bpm: e.bpm });
  }
  return steps;
}

/**
 * The song line playback continues at after the end: the start of the loop entry, clamped into
 * the order list like the compiler does, or of the next section that exists.
 */
export function loopLine(project: Project, sections: SongSection[]): number {
  const raw = Math.round(project.loopOrderIndex);
  const index = Number.isFinite(raw) ? Math.max(0, Math.min(project.order.length - 1, raw)) : 0;
  return sections.find((s) => s.orderIndex >= index)?.start ?? 0;
}
