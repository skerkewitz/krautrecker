import { describe, expect, it } from 'vitest';
import { emptyProject } from '../model/defaults';
import {
  createSynthDevice,
  DEFAULT_PWM,
  deleteDevice,
  deviceSynth,
  duplicateDevice,
  removeZone,
  setDevicePwm,
  setDeviceSynth,
  SYNTH_PRESETS,
  SYNTH_ROOTS,
  synthSamplesOf,
} from './synthEdit';

const saw = SYNTH_PRESETS.find((p) => p.name === 'Saw')!.wave;
const square = SYNTH_PRESETS.find((p) => p.name === 'Square')!.wave;

function withSynth() {
  const ids = { device: 'dev_s', samples: SYNTH_ROOTS.map((r) => `smp_${r}`) };
  return createSynthDevice(emptyProject(), 'Saw', saw, ids).project;
}

describe('synth devices', () => {
  it('cover the keyboard with one synth sample per octave', () => {
    const p = withSynth();
    const d = p.devices.find((x) => x.id === 'dev_s')!;
    expect(d.zones.map((z) => z.keyRange)).toEqual([
      [0, 35],
      [36, 47],
      [48, 59],
      [60, 71],
      [72, 83],
      [84, 95],
      [96, 127],
    ]);
    expect(synthSamplesOf(p, d).map((s) => s.rootNote)).toEqual(SYNTH_ROOTS);
    expect(synthSamplesOf(p, d).every((s) => s.pcm === '')).toBe(true);
  });

  it('edit the oscillator on every synth sample of the device', () => {
    const p = setDeviceSynth(withSynth(), 'dev_s', square);
    const d = p.devices[p.devices.length - 1];
    expect(synthSamplesOf(p, d).every((s) => s.synth!.osc1.wave === 'square')).toBe(true);
    expect(deviceSynth(p, d)).toEqual(square);
  });

  it('copy their synth samples when duplicated, so the copies are independent', () => {
    let n = 0;
    const { project, deviceId } = duplicateDevice(withSynth(), 'dev_s', () => `smp_copy_${n++}`, 'dev_copy');
    const after = setDeviceSynth(project, deviceId, square);
    const original = after.devices.find((d) => d.id === 'dev_s')!;
    expect(deviceSynth(after, original)!.osc1.wave).toBe('saw');
    expect(deviceSynth(after, after.devices.find((d) => d.id === 'dev_copy')!)!.osc1.wave).toBe('square');
    expect(after.samples.length).toBe(SYNTH_ROOTS.length * 2);
  });

  it('free a waveform when its zone is removed', () => {
    const after = removeZone(withSynth(), 'dev_s', 6);
    expect(after.devices.find((d) => d.id === 'dev_s')!.zones.length).toBe(6);
    expect(after.samples.some((s) => s.id === 'smp_96')).toBe(false);
    expect(after.samples.some((s) => s.id === 'smp_84')).toBe(true);
  });

  it('switch PWM on and off together with their waveforms', () => {
    const pulse = SYNTH_PRESETS.find((p) => p.name === 'Pulse')!.wave;
    const p = setDeviceSynth(withSynth(), 'dev_s', pulse);
    const on = setDevicePwm(p, 'dev_s', DEFAULT_PWM);
    const device = (q: typeof p) => q.devices.find((d) => d.id === 'dev_s')!;
    expect(device(on).pwm).toEqual(DEFAULT_PWM);
    expect(synthSamplesOf(on, device(on)).every((s) => s.synth!.pwm === true)).toBe(true);
    const off = setDevicePwm(on, 'dev_s', null);
    expect(device(off).pwm).toBeNull();
    // Off again, the waveforms are the static pulse they were.
    expect(synthSamplesOf(off, device(off)).map((s) => s.synth)).toEqual(synthSamplesOf(p, device(p)).map((s) => s.synth));
  });

  it('take their synth samples with them when deleted', () => {
    const p = withSynth();
    p.tracks[0] = { ...p.tracks[0], deviceId: 'dev_s' };
    const after = deleteDevice(p, 'dev_s');
    expect(after.samples.some((s) => s.synth)).toBe(false);
    expect(after.tracks[0].deviceId).toBeNull();
  });
});
