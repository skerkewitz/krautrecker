import { useMemo } from 'react';
import type { Clip, DeviceMode } from '../model/types';
import { clipNotes, effectLines } from './clipNotes';

/**
 * A clip drawn as note bars, scaled to whatever box it sits in: one path in a viewBox of clip lines
 * by pitch rows. A clip with only effects (tempo, echo) shows a tick per effect line instead.
 */
export function ClipPreview({ clip, mode, color, className }: { clip: Clip; mode: DeviceMode | null; color: string; className?: string }) {
  const { d, rows, ticks } = useMemo(() => {
    const notes = clipNotes(clip, mode);
    if (notes.length === 0) return { d: '', rows: 1, ticks: effectLines(clip) };
    let lo = 127;
    let hi = 0;
    for (const n of notes) {
      lo = Math.min(lo, n.pitch);
      hi = Math.max(hi, n.pitch);
    }
    // A little air above and below, and at least a few rows, so one pitch does not fill the box.
    const span = Math.max(hi - lo + 1, 5);
    const top = hi + Math.floor((span - (hi - lo + 1)) / 2);
    const gap = Math.min(0.15, clip.lines / 400);
    const path = notes.map((n) => `M${n.line} ${top - n.pitch}h${Math.max(0.6, n.length - gap)}v0.8h${-Math.max(0.6, n.length - gap)}z`).join('');
    return { d: path, rows: span, ticks: [] as number[] };
  }, [clip, mode]);
  return (
    <svg className={className} viewBox={`0 0 ${clip.lines} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
      {d && <path d={d} fill={color} />}
      {ticks.map((l) => (
        <rect key={l} x={l} y={0.2} width={Math.max(0.5, clip.lines / 80)} height={0.6} fill={color} />
      ))}
    </svg>
  );
}
