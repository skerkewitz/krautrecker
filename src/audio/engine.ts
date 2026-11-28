import type { BuiltSample } from '../brr/sampleBuild';
import type { IR, KeyOnData } from '../compiler/ir';
import type { LiveSetup } from '../dsp/live';
import type { DspSample } from '../dsp/sdsp';
import { PROCESSOR_NAME, type FromWorklet, type ToWorklet } from '../dsp/protocol';
import { DSP_RATE } from '../dsp/tables';
import { encodeWav16 } from '../io/wav';
import workletUrl from '../dsp/worklet.ts?worker&url';

export interface PlayPosition {
  tick: number;
  playing: boolean;
  levels: number[];
}

/**
 * Main-thread side of audio: owns the AudioContext and the worklet node, and forwards samples,
 * IR and transport commands. Browsers only allow audio after a user gesture, so the context is
 * created lazily on the first play or preview.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private starting: Promise<void> | null = null;
  private lastSamples: BuiltSample[] | null = null;
  private lastIR: IR | null = null;
  private listeners = new Set<(p: PlayPosition) => void>();
  private lastLive: LiveSetup | null = null;
  private lastSilent = '';

  get contextRate(): number | null {
    return this.ctx?.sampleRate ?? null;
  }

  onPosition(fn: (p: PlayPosition) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Starts audio (needs a user gesture). Safe to call repeatedly. Everything a gesture unlocks
   * happens before the first `await`: iOS only honours the gesture until then.
   */
  ensureStarted(): Promise<void> {
    if (this.starting) {
      // A suspended context, or on iOS one 'interrupted' by a call or another app, resumes on the next gesture.
      if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume();
      return this.starting;
    }
    preferPlaybackSession();
    let ctx: AudioContext;
    try {
      // Run the context at the S-DSP's native rate so samples pass through unchanged.
      ctx = new AudioContext({ sampleRate: DSP_RATE, latencyHint: 'interactive' });
    } catch {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    void ctx.resume();
    this.ctx = ctx;
    this.starting = (async () => {
      await ctx.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, { numberOfInputs: 0, outputChannelCount: [2] });
      node.connect(ctx.destination);
      node.port.onmessage = (e: MessageEvent<FromWorklet>) => {
        if (e.data.type === 'position') for (const fn of this.listeners) fn(e.data);
      };
      this.node = node;
      if (this.lastSamples) this.send({ type: 'samples', samples: toDsp(this.lastSamples) });
      if (this.lastIR) this.send({ type: 'ir', ir: this.lastIR });
      if (this.lastLive) this.send({ type: 'liveSetup', setup: this.lastLive });
      if (this.lastSilent) this.send({ type: 'silent', tracks: this.lastSilent.split(',').map(Number) });
      // Not awaited: outside a gesture iOS may leave this pending for good, and play() would wait
      // with it. The messages above are queued, so the song starts as soon as the context runs.
      if (ctx.state !== 'running') void ctx.resume();
    })();
    return this.starting;
  }

  private send(m: ToWorklet): void {
    this.node?.port.postMessage(m);
  }

  /** Sends the sample bank if it changed (BuiltSample objects are cached, so identity works). */
  setSamples(samples: BuiltSample[]): void {
    const same = this.lastSamples && this.lastSamples.length === samples.length && this.lastSamples.every((s, i) => s === samples[i]);
    if (same) return;
    this.lastSamples = samples;
    this.send({ type: 'samples', samples: toDsp(samples) });
  }

  /** Tracks the player silences (mute and solo); sent only when the set changes. */
  setSilent(tracks: number[]): void {
    const key = tracks.join(',');
    if (key === this.lastSilent) return;
    this.lastSilent = key;
    this.send({ type: 'silent', tracks });
  }

  setIR(ir: IR): void {
    if (ir === this.lastIR) return;
    this.lastIR = ir;
    this.send({ type: 'ir', ir });
  }

  /** `loopStart` null loops to the IR's loop point, also after the IR is recompiled. */
  async play(ir: IR, from: number, loopStart: number | null, loop: boolean): Promise<void> {
    await this.ensureStarted();
    this.lastIR = ir;
    this.send({ type: 'ir', ir });
    this.send({ type: 'play', from, loopStart, loop });
  }

  stop(): void {
    this.send({ type: 'stop' });
  }

  /** Device and sample data live play needs; sent whenever it changes. */
  setLive(setup: LiveSetup): void {
    this.lastLive = setup;
    this.send({ type: 'liveSetup', setup });
  }

  /** Plays a note live on a device, with the device's mode rules. */
  async liveOn(deviceId: string, note: number, velocity: number): Promise<void> {
    await this.ensureStarted();
    this.send({ type: 'liveOn', deviceId, note, velocity });
  }

  liveOff(deviceId: string, note: number): void {
    this.send({ type: 'liveOff', deviceId, note });
  }

  liveAllOff(): void {
    this.send({ type: 'liveAllOff' });
  }

  /** Auditions a raw sample (outside any device) until `sampleOff`. */
  async sampleOn(keyOn: KeyOnData): Promise<void> {
    await this.ensureStarted();
    this.send({ type: 'sampleOn', keyOn });
  }

  sampleOff(): void {
    this.send({ type: 'sampleOff' });
  }
}

/** The silent element that holds older iOS in the playback session (see preferPlaybackSession). */
let silentLoop: HTMLAudioElement | null = null;

/**
 * iOS plays Web Audio in the "ambient" audio session, which the ring/silent switch mutes: the song
 * plays, but nothing is heard. A music app asks for the "playback" session, which sounds in silent
 * mode too. Safari 17 offers that through the Audio Session API. Older iOS switches to playback only
 * while an HTML media element plays, so it gets a silent looping one, started within the gesture.
 */
function preferPlaybackSession(): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) {
    session.type = 'playback';
    return;
  }
  // iPadOS reports itself as a Mac; its touch screen gives it away.
  const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (!iOS || silentLoop) return;
  const silence = new Float32Array(800);
  const wav = encodeWav16(silence, silence, 8000);
  silentLoop = new Audio(URL.createObjectURL(new Blob([wav.slice().buffer], { type: 'audio/wav' })));
  silentLoop.loop = true;
  silentLoop.setAttribute('playsinline', '');
  void silentLoop.play().catch(() => {});
}

function toDsp(samples: BuiltSample[]): DspSample[] {
  return samples.map((s) => ({ brr: s.brr, loopBlock: s.loopBlock }));
}

export const engine = new AudioEngine();
