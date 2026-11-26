import { buildSample } from '../brr/sampleBuild';
import type { Device, Oscillator, Oscillator2, SynthWave, Waveform as Wave } from '../model/types';
import { Waveform } from './SamplePanel';
import { store, useStore } from './store';
import { deviceSynth, setDeviceSynth, synthSamplesOf } from './synthEdit';
import { Row, Slider } from './widgets';

const WAVES: { value: Wave; label: string }[] = [
  { value: 'sine', label: 'Sine' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'saw', label: 'Saw' },
  { value: 'square', label: 'Square' },
  { value: 'pulse', label: 'Pulse' },
];

const OCTAVES = [-1, 0, 1, 2];

/**
 * The oscillator of a synth device. Its settings are baked into one looped waveform per octave,
 * because the S-DSP plays only samples: what changes during a note comes from the device's
 * envelope, vibrato and tremolo, not from here.
 */
export function SynthSection({ device }: { device: Device }) {
  const project = useStore((s) => s.project);
  const wave = deviceSynth(project, device);
  if (!wave) return null;
  const samples = synthSamplesOf(project, device);
  const preview = samples.find((s) => s.rootNote === 60) ?? samples[Math.floor(samples.length / 2)];
  const bytes = samples.reduce((n, s) => n + buildSample(s).brr.length, 0);
  const notes = buildSample(preview).notes;

  const set = (patch: Partial<SynthWave>, key: string) => store.update((p) => setDeviceSynth(p, device.id, { ...wave, ...patch }), `synth-${key}:${device.id}`);
  const setOsc1 = (patch: Partial<Oscillator>) => set({ osc1: withPulseWidth(wave.osc1, patch) }, 'osc1');
  const setOsc2 = (patch: Partial<Oscillator2>) => wave.osc2 && set({ osc2: withPulseWidth(wave.osc2, patch) }, 'osc2');

  return (
    <fieldset>
      <legend>Oscillator</legend>
      <Waveform sample={preview} />
      <Row label="Wave">
        <WaveSelect value={wave.osc1.wave} onChange={(w) => setOsc1({ wave: w })} />
      </Row>
      {wave.osc1.wave === 'pulse' && (
        <Row label="Width" title="Pulse width. 50 % is a square; narrower pulses sound thinner and more nasal.">
          <Slider value={wave.osc1.width} min={1} max={50} onChange={(v) => setOsc1({ width: v })} format={(v) => `${v} %`} />
        </Row>
      )}
      <Row label="Brightness" title="How many harmonics pass: a fixed low-pass, the same on every key. The S-DSP has no filter, so it cannot move during a note.">
        <Slider value={wave.brightness} min={0} max={100} onChange={(v) => set({ brightness: v }, 'bright')} />
      </Row>
      <Row label="Osc 2" title="A second oscillator mixed into the first.">
        <input
          type="checkbox"
          checked={!!wave.osc2}
          onChange={(e) => set({ osc2: e.target.checked ? { wave: 'saw', width: 50, octave: 0, level: 60, detune: 0 } : null }, 'osc2on')}
        />
        {wave.osc2 && <WaveSelect value={wave.osc2.wave} onChange={(w) => setOsc2({ wave: w })} />}
      </Row>
      {wave.osc2 && (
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
