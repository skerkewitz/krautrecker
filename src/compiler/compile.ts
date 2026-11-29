import { buildSample, type BuiltSample } from '../brr/sampleBuild';
import { tickTimer } from '../dsp/timer';
import type { Project, SceneId } from '../model/types';
import { allocateVoices, describeNote } from './allocate';
import { runChecks } from './checks';
import { expandTrack, songScenes, tempoCommands, type ExpandContext, type SongScene } from './expand';
import { isAutoGlobal, resolveGlobalFx, type GlobalFxCommand } from './globalFx';
import { songTempoMap } from './tempoMap';
import { ARAM_CAPACITY, VOICE_COUNT, type AramEstimate, type Diagnostic, type IR, type LineInfo } from './ir';

export interface CompileOptions {
  /** Compile this arrangement instead of the project's order list (e.g. a single scene). */
  order?: SceneId[];
}

/** Bytes per song event in the song-data estimate (command byte + ~2 argument bytes). */
const BYTES_PER_EVENT = 3;
/** A tempo the timer plays this far off (as a fraction) gets an info diagnostic. */
const TEMPO_ROUNDING_SHOWN = 0.01;
/** Each sample directory entry holds a start and a loop address: 2 x 16 bits. */
const DIRECTORY_ENTRY_BYTES = 4;

/**
 * Compiles the high-level project to the IR. Pure and deterministic: the same project always
 * yields the same IR, byte for byte. Nothing here reads the clock, the locale or Math.random().
 */
export function compileSong(project: Project, options: CompileOptions = {}): IR {
  const { timing, hardware } = project;
  const tpl = Math.max(1, Math.round(timing.ticksPerLine));
  const diagnostics: Diagnostic[] = [];

  // Samples: build BRR (cached per sample) and assign directory slots in project order.
  const samples = new Map(project.samples.map((s) => [s.id, s]));
  const built = new Map<string, BuiltSample>();
  const slots = new Map<string, number>();
  project.samples.forEach((s, i) => {
    const b = buildSample(s);
    built.set(s.id, b);
    slots.set(s.id, i);
    for (const note of b.notes) {
      diagnostics.push({ kind: 'loopRealigned', severity: 'info', category: 'hardware', message: `Sample "${s.name}": ${note}` });
    }
  });

  // Arrangement.
  const song = songScenes(project, tpl, options.order);
  const lines: LineInfo[] = [];
  for (const ss of song) {
    for (let l = 0; l < ss.scene.lines; l++) lines.push({ orderIndex: ss.orderIndex, sceneId: ss.scene.id, line: l, tick: ss.startTick + l * tpl });
  }
  const last = song[song.length - 1];
  const totalTicks = last ? last.startTick + last.scene.lines * tpl : 0;
  const loopTick = options.order ? 0 : loopTickFor(project, song);

  // The tempo map comes first, from the tempo effects alone, because stage 2 turns sample lengths
  // into ticks at the tempo where each note plays. Tick lengths are the driver's rounded ones.
  const tempoEvents = resolveGlobalFx(tempoCommands(song, project.tracks.length, tpl), tpl, timing, hardware).filter((e) => e.type === 'tempo');
  const tempo = songTempoMap(timing.bpm, timing.linesPerBeat, tpl, tempoEvents, totalTicks);

  // Stage 1 + 2: device logic per track.
  const globalFx: GlobalFxCommand[] = [];
  const ctx: ExpandContext = {
    tpl,
    tempo,
    devices: new Map(project.devices.map((d) => [d.id, d])),
    samples,
    built,
    slots,
    notes: [],
    globalEvents: [],
    globalFx,
    diagnostics,
    diagKeys: new Set(),
    nextId: 0,
  };
  for (let t = 0; t < project.tracks.length; t++) expandTrack(ctx, t, song);
  ctx.globalEvents.push(...resolveGlobalFx(globalFx, tpl, timing, hardware));

  // Stage 3: voices. Reserved SFX voices are taken from the top (7, 6, ...).
  const reserved = Math.max(0, Math.min(VOICE_COUNT, Math.round(hardware.reservedSfxVoices)));
  const usable = Array.from({ length: VOICE_COUNT - reserved }, (_, i) => i);
  const reservedVoices = Array.from({ length: reserved }, (_, i) => VOICE_COUNT - reserved + i);
  // Hardware release drops the envelope by 8 per sample from at most 0x7FF: 256 samples.
  const releaseTicks = (tick: number) => Math.max(1, tempo.ticksSpanning(tick, 256));
  const deviceName = (id: string) => ctx.devices.get(id)?.name ?? '?';
  const alloc = allocateVoices(ctx.notes, usable, releaseTicks, totalTicks, diagnostics, (n) => describeNote(n, deviceName(n.deviceId)));
  ctx.globalEvents.push(...alloc.global);

  // Voice demand: voices the notes want at each tick, whether or not they got them. A PWM pair wants two.
  const demandDiff = new Int32Array(totalTicks + 1);
  for (const n of ctx.notes) {
    const end = Math.min(n.heldEnd, n.naturalEnd, totalTicks);
    if (end <= n.startTick || n.startTick >= totalTicks) continue;
    const voices = n.pair ? 2 : 1;
    demandDiff[n.startTick] += voices;
    demandDiff[end] -= voices;
  }
  const voiceUsage = lines.map(() => ({ used: 0, demand: 0 }));
  let demand = 0;
  for (let t = 0; t < totalTicks; t++) {
    demand += demandDiff[t];
    const li = Math.floor(t / tpl);
    const u = voiceUsage[li];
    if (!u) continue;
    u.used = Math.max(u.used, alloc.usedPerTick[t]);
    u.demand = Math.max(u.demand, demand);
  }

  const echo = hardware.echo;
  const global: IR['global'] = [
    { tick: 0, type: 'tempo', bpm: timing.bpm },
    {
      tick: 0,
      type: 'echo',
      params: { delay: echo.delay, feedback: echo.feedback, volumeL: echo.volumeL, volumeR: echo.volumeR, fir: echo.fir.slice(0, 8) },
    },
    { tick: 0, type: 'mainVolume', volL: hardware.mainVolumeL, volR: hardware.mainVolumeR },
  ];
  if (!echo.writeEnabled) global.push({ tick: 0, type: 'echoWrite', enabled: false });
  // Events from global effects, in tick order (stable: same-tick events keep their track order).
  global.push(...ctx.globalEvents.map((e, i) => ({ e, i })).sort((a, b) => a.e.tick - b.e.tick || a.i - b.i).map((x) => x.e));

  // The timer plays each tempo at a whole number of 125 µs steps per tick; say so where that is
  // far enough off to notice.
  const roundedBpm = new Set<number>();
  for (const e of global) {
    if (e.type !== 'tempo' || roundedBpm.has(e.bpm)) continue;
    roundedBpm.add(e.bpm);
    const played = tickTimer(e.bpm, timing.linesPerBeat, tpl).bpm;
    if (Math.abs(played - e.bpm) / e.bpm < TEMPO_ROUNDING_SHOWN) continue;
    diagnostics.push({
      kind: 'tempoRounded',
      severity: 'info',
      category: 'hardware',
      message: `${e.bpm} BPM plays at ${played.toFixed(1)} BPM: the SPC700 timer counts a tick in steps of 125 µs. Fewer lines per beat or ticks per line make the steps finer.`,
      tick: e.tick,
    });
  }

  const aram = estimateAram(project, built, alloc.lanes, global.filter((e) => !isAutoGlobal(e)).length);
  if (aram.total > aram.capacity) {
    diagnostics.push({
      kind: 'aramOverBudget',
      severity: 'error',
      category: 'hardware',
      message: `ARAM estimate is ${aram.total} bytes, over the 64 KB budget by ${aram.total - aram.capacity} bytes. Lower sample rates, shorten samples or reduce the echo delay.`,
    });
  }

  // Aliasing and the musical hints read the finished notes and the written score.
  runChecks({ project, song, devices: ctx.devices, samples, built, notes: ctx.notes, tpl, tempo }, diagnostics);

  // Stable order for display: by tick (diagnostics without a tick first).
  const ordered = diagnostics.map((d, i) => ({ d, i })).sort((a, b) => (a.d.tick ?? -1) - (b.d.tick ?? -1) || a.i - b.i);

  return {
    timing: { bpm: timing.bpm, linesPerBeat: timing.linesPerBeat, ticksPerLine: tpl },
    totalTicks,
    loopTick,
    voices: alloc.lanes,
    global,
    reservedVoices,
    sampleSlots: project.samples.map((s) => s.id),
    lines,
    voiceUsage,
    diagnostics: ordered.map((o) => o.d),
    aram,
  };
}

/**
 * The tick where the song continues after its end: the start of the order entry at
 * `loopOrderIndex`. Invalid values are clamped into the order list; if that entry's scene is
 * missing, the next entry that exists is used, and with none the whole song loops.
 */
function loopTickFor(project: Project, song: SongScene[]): number {
  const raw = Math.round(project.loopOrderIndex);
  const index = Number.isFinite(raw) ? Math.max(0, Math.min(project.order.length - 1, raw)) : 0;
  return song.find((sp) => sp.orderIndex >= index)?.startTick ?? 0;
}

/**
 * Estimates ARAM use. Driver size is an assumption until Milestone 2 picks a driver; song data
 * is estimated from the composer-written IR events (per-tick modulation is driver work).
 */
export function estimateAram(project: Project, built: Map<string, BuiltSample>, lanes: IR['voices'], globalEvents: number): AramEstimate {
  const samples = project.samples.map((s) => ({ sampleId: s.id, bytes: built.get(s.id)?.brr.length ?? 0 }));
  const samplesTotal = samples.reduce((a, s) => a + s.bytes, 0);
  const delay = Math.max(0, Math.min(15, project.hardware.echo.delay));
  // Each 16 ms of delay is 512 stereo frames of 4 bytes. Even delay 0 uses 4 bytes.
  const echo = delay === 0 ? 4 : delay * 2048;
  let events = globalEvents;
  for (const lane of lanes) for (const e of lane) if (!e.auto) events++;
  const song = events * BYTES_PER_EVENT;
  // A voice keyed on later in a sample (a PWM pair's second voice) needs a directory entry of its own.
  const starts = new Set<string>();
  for (const lane of lanes) for (const e of lane) if (e.type === 'keyOn' && e.startBlock) starts.add(`${e.sampleSlot}:${e.startBlock}`);
  const directory = (project.samples.length + starts.size) * DIRECTORY_ENTRY_BYTES;
  const driver = project.hardware.driverReserve;
  return {
    driver,
    directory,
    samples,
    samplesTotal,
    echo,
    song,
    total: driver + directory + samplesTotal + echo + song,
    capacity: ARAM_CAPACITY,
  };
}
