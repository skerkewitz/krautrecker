import { noteName } from '../model/notes';
import { ChipVoices, markPitchModPairs, pitchModRank, pitchModVoice } from './chip';
import type { LogicalNote } from './expand';
import type { Diagnostic, GlobalEvent, KeyOnEvent, VoiceEvent } from './ir';
import { VOICE_COUNT } from './ir';

/**
 * Stage 3: deterministic voice allocation.
 *
 * Ticks are processed in order. Within a tick, events of notes that already own a voice go
 * first, then new notes, sorted by (device priority desc, track asc, column asc). Each new note:
 *   1. follows device rules: it takes over its group's voice (mono, legato, arp, one poly
 *      column), cuts its choke group, or steals its own device's oldest voice at `maxVoices`;
 *   2. otherwise takes the lowest free voice;
 *   3. otherwise steals: lowest priority first, then voices in release, then the oldest note.
 *      It never steals from a higher-priority device. If nothing qualifies, the note is dropped.
 *
 * A PWM note (`LogicalNote.pair`) wants two voices. Its second voice is the other voice of the
 * note it replaced, when that note was a pair too; otherwise the voice limit and rules 2 and 3
 * find it. Without a second voice the note plays on one. A pair that loses one of its voices
 * loses both, because half a pair sounds as a plain saw: its other voice is keyed off.
 *
 * `VoiceAllocator` holds these rules and is used incrementally both by the compiler (whole song)
 * and by live play in the worklet, so a live note gets its voice exactly as in playback.
 */

interface VoiceState {
  note: LogicalNote | null;
  /** Assignment order; lower = older. Breaks ties between notes started on the same tick. */
  seq: number;
  /** Tick the note's release began: its key-off, or the GAIN switch of a long release. */
  keyOffTick: number;
  freeAt: number;
}

export interface Assignment {
  /** The voice the note got, or -1 if it was dropped. */
  voice: number;
  /** A PWM note's second voice, or -1 (no pair, or no second voice was available). */
  pairVoice: number;
  /** Notes that were still held and lost a voice to this one (real steals), with that voice. */
  stolen: { note: LogicalNote; voice: number }[];
  /** True when a steal happened because of the device's own voice limit. */
  byLimit: boolean;
  /** Voices to key off now: what a PWM pair still holds after losing its other voice. */
  cut: { note: LogicalNote; voice: number }[];
}

type Reason = 'group' | 'choke' | 'limit' | 'free' | 'steal';
type Pick = { v: number; reason: Reason };

export class VoiceAllocator {
  private state: VoiceState[] = Array.from({ length: VOICE_COUNT }, () => ({ note: null, seq: -1, keyOffTick: Infinity, freeAt: 0 }));
  /** Note ID -> its voices: one, or two for a PWM pair (first voice first). */
  private voicesOf = new Map<number, number[]>();
  private groupLast = new Map<string, LogicalNote>();
  private seq = 0;

  constructor(
    private readonly usable: number[],
    /** Ticks a hardware key-off takes to silence a voice, from the tick it starts on. */
    private readonly releaseTicks: (tick: number) => number,
  ) {}

  isFree(v: number, tick: number): boolean {
    return this.state[v].note === null || tick >= this.state[v].freeAt;
  }

  /** The voice a note currently owns, or -1. */
  owns(n: LogicalNote): number {
    return this.ownsHalf(n, 0);
  }

  /** The voice a note owns as its first voice (0) or as its PWM pair's second (1), or -1. */
  ownsHalf(n: LogicalNote, half: 0 | 1): number {
    const v = this.voicesOf.get(n.id)?.[half];
    return v !== undefined && this.state[v].note === n ? v : -1;
  }

  /** The note sounding on a voice (held or releasing), or null when the voice is free. */
  noteAt(v: number, tick: number): LogicalNote | null {
    return this.isFree(v, tick) ? null : this.state[v].note;
  }

  /** The note still holding a voice (not released or replaced), or null. */
  heldNoteAt(v: number, tick: number): LogicalNote | null {
    const n = this.noteAt(v, tick);
    return n && !this.inRelease(v, tick) && n.heldEnd > tick ? n : null;
  }

  private inRelease(v: number, tick: number): boolean {
    return this.state[v].keyOffTick <= tick;
  }

  usedAt(tick: number): number {
    let used = 0;
    for (const v of this.usable) if (!this.isFree(v, tick)) used++;
    return used;
  }

  /**
   * Routes one of a note's own events, or with `half` 1 one of its PWM pair's. Returns the voice
   * it applies to, or -1 if the note lost that voice.
   */
  applyEvent(note: LogicalNote, event: VoiceEvent, tick: number, half: 0 | 1 = 0): number {
    const v = this.ownsHalf(note, half);
    if (v < 0) return -1;
    const s = this.state[v];
    if (event.type === 'setEnvelope' && event.release) {
      // A GAIN release: the voice is releasing from now on; its key-off follows once it is silent.
      s.keyOffTick = Math.min(s.keyOffTick, tick);
    } else if (event.type === 'keyOff') {
      // After a GAIN release the envelope is already at zero, so the voice is free at once.
      const silent = s.keyOffTick < tick;
      s.keyOffTick = Math.min(s.keyOffTick, tick);
      s.freeAt = Math.min(s.freeAt, silent ? tick : tick + this.releaseTicks(tick));
    }
    return v;
  }

  /** Finds a voice for a new note (two for a PWM pair) by the rules above and assigns it. */
  assign(note: LogicalNote, tick: number): Assignment {
    const first = this.pick(note, tick, -1);
    if (!first) return { voice: -1, pairVoice: -1, stolen: [], byLimit: false, cut: [] };
    const picks = [first];
    if (note.pair) {
      const second = this.partnerOf(first.v, tick) ?? this.pick(note, tick, first.v);
      if (second) picks.push(second);
    }

    const { state } = this;
    const stolen: Assignment['stolen'] = [];
    const losers = new Set<LogicalNote>();
    let byLimit = false;
    for (const { v, reason } of picks) {
      const old = state[v].note;
      if (!old || old === note) continue;
      losers.add(old);
      const held = !this.isFree(v, tick) && !this.inRelease(v, tick) && old.heldEnd > tick;
      if ((reason === 'steal' || reason === 'limit') && held && !stolen.some((s) => s.note === old)) {
        stolen.push({ note: old, voice: v });
        byLimit ||= reason === 'limit';
      }
    }
    for (const { v } of picks) state[v] = { note, seq: this.seq++, keyOffTick: Infinity, freeAt: note.naturalEnd };
    this.voicesOf.set(note.id, picks.map((p) => p.v));
    this.groupLast.set(note.group, note);

    // A pair that lost one voice must not go on as half a pair: key off what it still holds.
    const cut: Assignment['cut'] = [];
    for (const old of losers) {
      for (const u of this.voicesOf.get(old.id) ?? []) {
        const s = state[u];
        if (s.note !== old || this.isFree(u, tick)) continue;
        s.keyOffTick = Math.min(s.keyOffTick, tick);
        s.freeAt = Math.min(s.freeAt, tick + this.releaseTicks(tick));
        cut.push({ note: old, voice: u });
      }
      this.voicesOf.delete(old.id);
    }
    return { voice: first.v, pairVoice: picks[1]?.v ?? -1, stolen, byLimit, cut };
  }

  /**
   * The other voice of the PWM pair sounding on voice `v`: a pair that takes over from a pair, or
   * steals from one, takes both of its voices.
   */
  private partnerOf(v: number, tick: number): Pick | null {
    const old = this.state[v].note;
    const voices = old ? this.voicesOf.get(old.id) : undefined;
    const u = voices?.find((x) => x !== v && this.state[x].note === old);
    return u === undefined || this.isFree(u, tick) ? null : { v: u, reason: 'group' };
  }

  /**
   * One voice for a note by the rules above, or null. `taken` is the voice the note already got
   * when this looks for a PWM pair's second voice (-1 otherwise); group, choke and pitch
   * modulation only place the first voice.
   */
  private pick(note: LogicalNote, tick: number, taken: number): Pick | null {
    const { state } = this;
    const usable = taken < 0 ? this.usable : this.usable.filter((u) => u !== taken);
    const firstVoice = taken < 0;

    // 1. Device rules.
    if (firstVoice) {
      const prev = this.groupLast.get(note.group);
      const pv = prev ? this.owns(prev) : -1;
      if (pv >= 0) return { v: pv, reason: 'group' };
      if (note.chokeKey) {
        for (const u of usable) {
          const owner = state[u].note;
          if (owner && owner.chokeKey === note.chokeKey && !this.isFree(u, tick)) return { v: u, reason: 'choke' };
        }
      }
    }
    if (note.limitKey && Number.isFinite(note.maxVoices)) {
      // The voice a pair already got counts towards its device's limit.
      const own = usable.filter((u) => state[u].note?.limitKey === note.limitKey && !this.isFree(u, tick));
      if (own.length > 0 && own.length + (firstVoice ? 0 : 1) >= note.maxVoices) {
        own.sort((x, y) => Number(this.inRelease(y, tick)) - Number(this.inRelease(x, tick)) || state[x].seq - state[y].seq || x - y);
        return { v: own[0], reason: 'limit' };
      }
    }
    if (firstVoice) {
      // Pitch modulation: the voice just above a voice playing the source device (see chip.ts).
      if (note.pitchModSource) {
        const v = pitchModVoice(this, usable, note, tick);
        if (v >= 0) return { v, reason: 'free' };
      }
      // 2. Lowest free voice; a modulator whose partner starts now wants a free voice above it too.
      if (note.pairAbove) {
        for (const u of usable) {
          if (this.isFree(u, tick) && usable.includes(u + 1) && this.isFree(u + 1, tick)) return { v: u, reason: 'free' };
        }
      }
    }
    for (const u of usable) if (this.isFree(u, tick)) return { v: u, reason: 'free' };
    // 3. Steal.
    const candidates = usable.filter((u) => state[u].note!.priority <= note.priority);
    candidates.sort(
      (x, y) =>
        state[x].note!.priority - state[y].note!.priority ||
        Number(this.inRelease(y, tick)) - Number(this.inRelease(x, tick)) ||
        state[x].seq - state[y].seq ||
        x - y,
    );
    return candidates.length > 0 ? { v: candidates[0], reason: 'steal' } : null;
  }

  /** Forgets notes that no longer own a voice. Live play calls this so memory stays bounded. */
  prune(): void {
    for (const [group, n] of this.groupLast) if (this.owns(n) < 0) this.groupLast.delete(group);
    for (const [id, vs] of this.voicesOf) if (!vs.some((v) => this.state[v].note?.id === id)) this.voicesOf.delete(id);
  }
}

export interface AllocationResult {
  lanes: VoiceEvent[][];
  /** Voices in use at each tick. */
  usedPerTick: Uint8Array;
  /** Global events from voice allocation (noise clock writes of the notes that got a voice). */
  global: GlobalEvent[];
}

/** Allocates voices for a whole song and writes the voice lanes of the IR. */
export function allocateVoices(
  notes: LogicalNote[],
  usable: number[],
  releaseTicks: (tick: number) => number,
  totalTicks: number,
  diagnostics: Diagnostic[],
  describe: (n: LogicalNote) => string,
): AllocationResult {
  const lanes: VoiceEvent[][] = Array.from({ length: VOICE_COUNT }, () => []);
  const alloc = new VoiceAllocator(usable, releaseTicks);
  const keyOnOut = new Map<number, KeyOnEvent[]>();
  const usedPerTick = new Uint8Array(Math.max(0, totalTicks));
  const global: GlobalEvent[] = [];
  const chip = new ChipVoices({ voice: (v, ev) => lanes[v].push(ev), global: (ev) => global.push(ev), diagnostic: (d) => diagnostics.push(d) }, describe);

  // Bucket work by tick. A note's own events come before its pair's, so both voices of a tick
  // change in the same order on every run.
  type Item = { note: LogicalNote; event: VoiceEvent; half: 0 | 1 };
  const buckets = new Map<number, { events: Item[]; requests: LogicalNote[] }>();
  const bucket = (t: number) => {
    let b = buckets.get(t);
    if (!b) buckets.set(t, (b = { events: [], requests: [] }));
    return b;
  };
  for (const n of notes) {
    bucket(n.startTick).requests.push(n);
    for (const e of n.events) bucket(e.tick).events.push({ note: n, event: e, half: 0 });
    for (const e of n.pair?.events ?? []) bucket(e.tick).events.push({ note: n, event: e, half: 1 });
  }
  const ticks = [...buckets.keys()].sort((a, b) => a - b);

  let usageTick = 0;
  const recordUsageUntil = (tick: number) => {
    for (; usageTick < Math.min(tick, totalTicks); usageTick++) usedPerTick[usageTick] = alloc.usedAt(usageTick);
  };

  for (const tick of ticks) {
    recordUsageUntil(tick);
    const b = buckets.get(tick)!;
    b.events.sort((x, y) => x.note.id - y.note.id || x.half - y.half);
    for (const { note, event, half } of b.events) {
      const v = alloc.applyEvent(note, event, tick, half);
      if (v >= 0) {
        lanes[v].push(event);
        chip.routed(alloc, note, v, event, tick);
      }
    }

    markPitchModPairs(b.requests);
    b.requests.sort((x, y) => pitchModRank(x) - pitchModRank(y) || y.priority - x.priority || x.track - y.track || x.column - y.column || x.id - y.id);
    for (const note of b.requests) {
      const a = alloc.assign(note, tick);
      if (a.voice < 0) {
        diagnostics.push({
          kind: 'noteDropped',
          severity: 'error',
          category: 'hardware',
          message: `${describe(note)} was dropped: all voices are busy with higher-priority notes.`,
          source: note.keyOn.source,
          tick,
        });
        continue;
      }
      for (const s of a.stolen) {
        diagnostics.push({
          kind: 'voiceStolen',
          severity: 'warning',
          category: 'hardware',
          message: `Voice ${s.voice} taken from ${describe(s.note)} by ${describe(note)}${a.byLimit ? ' (device voice limit)' : ''}.`,
          source: s.note.keyOn.source,
          tick,
          voice: s.voice,
        });
        for (const k of keyOnOut.get(s.note.id) ?? []) k.stolen = true;
      }
      for (const c of a.cut) lanes[c.voice].push({ tick, type: 'keyOff', source: c.note.keyOn.source });
      const keyOn: KeyOnEvent = { ...note.keyOn };
      keyOnOut.set(note.id, [keyOn]);
      lanes[a.voice].push(keyOn);
      chip.assigned(alloc, note, a.voice, tick);
      if (note.pair && a.pairVoice >= 0) {
        const second: KeyOnEvent = { ...note.pair.keyOn };
        keyOnOut.get(note.id)!.push(second);
        lanes[a.pairVoice].push(second);
        chip.assigned(alloc, note, a.pairVoice, tick, true);
      } else if (note.pair) {
        diagnostics.push({
          kind: 'pwmVoiceUnavailable',
          severity: 'warning',
          category: 'hardware',
          message: `${describe(note)} plays as a plain saw: no second voice was free for its PWM pulse.`,
          source: note.keyOn.source,
          tick,
          voice: a.voice,
        });
      }
    }
  }
  recordUsageUntil(totalTicks);
  return { lanes, usedPerTick, global };
}

export function describeNote(n: LogicalNote, deviceName: string): string {
  return `${noteName(n.keyOn.note)} (${deviceName}, track ${n.track + 1})`;
}
