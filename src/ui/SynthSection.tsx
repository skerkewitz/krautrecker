import { buildSample } from '../brr/sampleBuild';
import { PWM_STARTS } from '../brr/synth';
import { pwmLoop, pwmRateAsPlayed } from '../compiler/pwm';
import type { Device, Oscillator, Oscillator2, Pwm, SynthWave, Waveform as Wave } from '../model/types';
import { Waveform } from './SamplePanel';
import { store, useStore } from './store';
import { DEFAULT_PWM, deviceSynth, setDevicePwm, setDeviceSynth, synthSamplesOf, withPwm } from './synthEdit';
import { Row, Slider } from './widgets';

const WAVES: { value: Wave; label: string }[] = [
  { value: 'sine', label: 'Sine' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'saw', label: 'Saw' },
  { value: 'square', label: 'Square' },
  { value: 'pulse', label: 'Pulse' },
];

const OCTAVES = [-1, 0, 1, 2];

/** Narrowest gap between a bounded PWM's two widths, in percent. */
const MIN_RANGE = 5;

/**
 * The oscillator of a synth device. Its settings are baked into one looped waveform per octave,
 * because the S-DSP plays only samples: what changes during a note comes from the device's
 * envelope, vibrato and tremolo, not from here. The one exception is PWM, which plays each note on
 * two voices so the pulse width can move (see compiler/pwm.ts).
 */
export function SynthSection({ device }: { device: Device }) {
  const project = useStore((s) => s.project);
  const wave = deviceSynth(project, device);
  if (!wave) return null;
  const samples = synthSamplesOf(project, device);
  const preview = samples.find((s) => s.rootNote === 60) ?? samples[Math.floor(samples.length / 2)];
  const bytes = samples.reduce((n, s) => n + buildSample(s).brr.length, 0);
  const notes = buildSample(preview).notes;
  const pwm = device.pwm;

  const set = (patch: Partial<SynthWave>, key: string) => store.update((p) => setDeviceSynth(p, device.id, { ...wave, ...patch }), `synth-${key}:${device.id}`);
  const setOsc1 = (patch: Partial<Oscillator>) => {
    const osc1 = withPulseWidth(wave.osc1, patch);
    // PWM makes a pulse; any other wave plays on one voice again.
    if (pwm && osc1.wave !== 'pulse') {
      store.update((p) => setDeviceSynth(setDevicePwm(p, device.id, null), device.id, { ...withPwm(wave, false), osc1 }), `synth-osc1:${device.id}`);
    } else set({ osc1 }, 'osc1');
  };
  const setOsc2 = (patch: Partial<Oscillator2>) => wave.osc2 && set({ osc2: withPulseWidth(wave.osc2, patch) }, 'osc2');
  const setPwm = (next: Pwm | null, key: string) => store.update((p) => setDevicePwm(p, device.id, next), `pwm-${key}:${device.id}`);
  const patchPwm = (patch: Partial<Pwm>, key: string) => pwm && setPwm({ ...pwm, ...patch }, key);

  return (
    <fieldset>
      <legend>Oscillator</legend>
      <Waveform sample={preview} />
      {pwm && <div className="dim small">The saw both voices play; together they make the pulse.</div>}
      <Row label="Wave">
        <WaveSelect value={wave.osc1.wave} onChange={(w) => setOsc1({ wave: w })} />
      </Row>
      {wave.osc1.wave === 'pulse' && (
        <Row label="PWM" title="Pulse-width modulation. Each note plays on two voices: the same saw twice, one inverted and started later in the cycle. Their sum is a pulse whose width moves.">
          <select value={pwm?.mode ?? 'off'} onChange={(e) => setPwm(e.target.value === 'off' ? null : { ...(pwm ?? DEFAULT_PWM), mode: e.target.value as Pwm['mode'] }, 'mode')}>
            <option value="off">Off (static)</option>
            <option value="free">Free</option>
            <option value="bounded">Bounded</option>
          </select>
        </Row>
      )}
      {wave.osc1.wave === 'pulse' && !pwm && (
        <Row label="Width" title="Pulse width. 50 % is a square; narrower pulses sound thinner and more nasal.">
          <Slider value={wave.osc1.width} min={1} max={50} onChange={(v) => setOsc1({ width: v })} format={(v) => `${v} %`} />
        </Row>
      )}
      {pwm && (
        <>
          <Row label="Start width" title="The width at note-on: where in the cycle the second voice starts.">
            <select value={pwm.start} onChange={(e) => patchPwm({ start: Number(e.target.value) }, 'start')}>
              {PWM_STARTS.map((w) => (
                <option key={w} value={w}>
                  {w} %
                </option>
              ))}
            </select>
          </Row>
          <Row
            label="Rate"
            title={pwm.mode === 'free' ? 'Full sweeps of the width per second, the same on every key.' : 'Sweeps from one width to the other and back per second, the same on every key.'}
          >
            <Slider value={pwm.rate} min={0.25} max={8} step={0.25} onChange={(v) => patchPwm({ rate: v }, 'rate')} format={(v) => `${v.toFixed(2)} Hz`} />
          </Row>
          {pwm.mode === 'bounded' && (
            <>
              <Row label="Min width">
                <Slider value={pwm.min} min={5} max={95 - MIN_RANGE} onChange={(v) => patchPwm({ min: v, max: Math.max(pwm.max, v + MIN_RANGE) }, 'min')} format={(v) => `${v} %`} />
              </Row>
              <Row label="Max width">
                <Slider value={pwm.max} min={5 + MIN_RANGE} max={95} onChange={(v) => patchPwm({ max: v, min: Math.min(pwm.min, v - MIN_RANGE) }, 'max')} format={(v) => `${v} %`} />
              </Row>
            </>
          )}
          <PwmFacts pwm={pwm} loop={pwmLoop(buildSample(preview))} />
        </>
      )}
      <Row label="Brightness" title="How many harmonics pass: a fixed low-pass, the same on every key. The S-DSP has no filter, so it cannot move during a note.">
        <Slider value={wave.brightness} min={0} max={100} onChange={(v) => set({ brightness: v }, 'bright')} />
      </Row>
      {!pwm && (
        <Row label="Osc 2" title="A second oscillator mixed into the first.">
          <input
            type="checkbox"
            checked={!!wave.osc2}
            onChange={(e) => set({ osc2: e.target.checked ? { wave: 'saw', width: 50, octave: 0, level: 60, detune: 0 } : null }, 'osc2on')}
          />
          {wave.osc2 && <WaveSelect value={wave.osc2.wave} onChange={(w) => setOsc2({ wave: w })} />}
        </Row>
      )}
      {wave.osc2 && !pwm && (
        <>
          {wave.osc2.wave === 'pulse' && (
            <Row label="Width">
              <Slider value={wave.osc2.width} min={1} max={50} onChange={(v) => setOsc2({ width: v })} format={(v) => `${v} %`} />
            </Row>
          )}
          <Row label="Octave">
            <select value={wave.osc2.octave} onChange={(e) => setOsc2({ octave: Number(e.target.value) })}>
              {OCTAVES.map((o) => (
                <option key={o} value={o}>
                  {o > 0 ? `+${o}` : o}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Level">
            <Slider value={wave.osc2.level} min={0} max={100} onChange={(v) => setOsc2({ level: v })} />
          </Row>
          <Row label="Detune" title="Detuning makes the two oscillators beat. The beat must fit into the loop, so detune makes the loop longer (up to 4.6 KB per octave) and low octaves a little darker.">
            <Slider value={wave.osc2.detune} min={0} max={50} onChange={(v) => setOsc2({ detune: v })} format={(v) => (v === 0 ? 'off' : `${v} ct`)} />
          </Row>
        </>
      )}
      {notes.map((n, i) => (
        <div key={i} className="dim small">
          {n}
        </div>
      ))}
      <div className="dim small">
        {samples.length} waveforms (one per octave), {(bytes / 1024).toFixed(1)} KB of BRR in total.
      </div>
    </fieldset>
  );
}

/** What the PWM costs and how it really plays: the register offset rounds the rate. */
function PwmFacts({ pwm, loop }: { pwm: Pwm; loop: number }) {
  return (
    <div className="dim small">
      Each note uses 2 of the 8 voices.
      {loop > 0 && ` Rate as played: ${pwmRateAsPlayed(pwm, loop).toFixed(2)} Hz.`}
      {pwm.mode === 'free' && ' Free PWM passes 0 % and 100 % once per cycle, where the note dips to silence.'}
    </div>
  );
}

/** Switching to pulse from a width of 50 % (a square) starts at 25 %, so the change is audible. */
function withPulseWidth<T extends Oscillator>(osc: T, patch: Partial<T>): T {
  const next = { ...osc, ...patch };
  return patch.wave === 'pulse' && osc.wave !== 'pulse' && next.width >= 50 ? { ...next, width: 25 } : next;
}

function WaveSelect({ value, onChange }: { value: Wave; onChange: (w: Wave) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Wave)}>
      {WAVES.map((w) => (
        <option key={w.value} value={w.value}>
          {w.label}
        </option>
      ))}
    </select>
  );
}
