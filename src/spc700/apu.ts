import { DspRegisters } from '../dsp/registers';
import { SDsp } from '../dsp/sdsp';
import { Spc700, type Bus } from './cpu';
import { iplRom } from './ipl';

/**
 * The SNES audio unit around the SPC700: 64 KB of ARAM, the I/O registers at $F0-$FF, the three
 * timers, the four ports to the main CPU, the boot ROM, and the S-DSP behind $F2/$F3.
 *
 * Everything runs from one clock. The CPU takes 32 cycles per DSP sample (1.024 MHz against
 * 32 kHz), timers 0 and 1 step every 128 cycles (8 kHz) and timer 2 every 16 (64 kHz). The CPU
 * runs an instruction at a time, so a timer step or a port write from outside lands between two
 * instructions, never inside one.
 */

/** CPU cycles per DSP sample. */
export const CYCLES_PER_SAMPLE = 32;
/** CPU cycles per step of timers 0 and 1, and of timer 2. */
const TIMER_PERIODS = [128, 128, 16];
/** CONTROL at power-on: boot ROM mapped, both pairs of input ports cleared. */
const CONTROL_RESET = 0xb0;
const ROM_START = 0xffc0;

class Timer {
  enabled = false;
  /** $FA-$FC: steps per count, 0 meaning 256. */
  target = 0;
  /** Steps since the last count. */
  stage = 0;
  /** $FD-$FF: a 4-bit count that reading clears. */
  counter = 0;

  step(): void {
    if (!this.enabled) return;
    if (++this.stage === (this.target || 256)) {
      this.stage = 0;
      this.counter = (this.counter + 1) & 0x0f;
    }
  }
}

export class Apu implements Bus {
  readonly ram = new Uint8Array(0x10000);
  readonly dsp = new SDsp();
  readonly dspRegisters = new DspRegisters(this.dsp, this.ram);
  readonly cpu = new Spc700(this);
  /** CPU cycles since reset. A bus access during an instruction sees the cycle it started on. */
  cycles = 0;
  /** Called on every write to a DSP register, after the write. */
  onDspWrite?: (register: number, value: number) => void;

  private control = CONTROL_RESET;
  private dspAddress = 0;
  /** What the main CPU last wrote to each port, read by the SPC700 at $F4-$F7. */
  private readonly portsIn = new Uint8Array(4);
  /** What the SPC700 last wrote to each port, read by the main CPU. */
  private readonly portsOut = new Uint8Array(4);
  private readonly timers = [new Timer(), new Timer(), new Timer()];

  constructor() {
    this.cpu.pc = this.read(0xfffe) | (this.read(0xffff) << 8);
  }

  // ------------------------------------------------------------ main CPU side

  /** The main CPU writes a port ($2140-$2143 on its side). */
  writePort(port: number, value: number): void {
    this.portsIn[port & 3] = value & 0xff;
  }

  /** The main CPU reads a port. */
  readPort(port: number): number {
    return this.portsOut[port & 3];
  }

  // ------------------------------------------------------------ running

  /** Runs the CPU until `cycles` has reached `until`, stepping the timers as it goes. */
  runUntil(until: number): void {
    const cpu = this.cpu;
    while (this.cycles < until) {
      const before = this.cycles;
      this.cycles = cpu.halted ? until : before + cpu.step();
      for (let t = 0; t < 3; t++) {
        const period = TIMER_PERIODS[t];
        for (let n = Math.floor(this.cycles / period) - Math.floor(before / period); n > 0; n--) this.timers[t].step();
      }
    }
  }

  /** Runs the CPU and the DSP for `count` samples, rendering into the buffers as `SDsp.render` does. */
  render(outL: Float32Array, outR: Float32Array, offset: number, count: number): void {
    for (let n = 0; n < count; n++) {
      this.runUntil(this.cycles - (this.cycles % CYCLES_PER_SAMPLE) + CYCLES_PER_SAMPLE);
      this.dsp.render(outL, outR, offset + n, 1);
    }
  }

  // ------------------------------------------------------------ the SPC700's bus

  read(address: number): number {
    if (address >= ROM_START && this.control & 0x80) return iplRom()[address - ROM_START];
    if (address < 0xf0 || address > 0xff) return this.ram[address];
    switch (address) {
      case 0xf2:
        return this.dspAddress;
      case 0xf3:
        return this.dspRegisters.read(this.dspAddress);
      case 0xf4:
      case 0xf5:
      case 0xf6:
      case 0xf7:
        return this.portsIn[address - 0xf4];
      case 0xf8:
      case 0xf9:
        return this.ram[address];
      case 0xfd:
      case 0xfe:
      case 0xff: {
        const timer = this.timers[address - 0xfd];
        const v = timer.counter;
        timer.counter = 0;
        return v;
      }
      default:
        // TEST, CONTROL and the timer targets are write-only.
        return 0;
    }
  }

  write(address: number, value: number): void {
    // Every write reaches the RAM, even one to an I/O register or under the boot ROM.
    this.ram[address] = value;
    if (address < 0xf0 || address > 0xff) return;
    switch (address) {
      case 0xf1:
        this.writeControl(value);
        return;
      case 0xf2:
        this.dspAddress = value;
        return;
      case 0xf3:
        // $80-$FF mirror $00-$7F for reading only.
        if (this.dspAddress < 0x80) {
          this.dspRegisters.write(this.dspAddress, value);
          this.onDspWrite?.(this.dspAddress, value);
        }
        return;
      case 0xf4:
      case 0xf5:
      case 0xf6:
      case 0xf7:
        this.portsOut[address - 0xf4] = value;
        return;
      case 0xfa:
      case 0xfb:
      case 0xfc:
        this.timers[address - 0xfa].target = value;
        return;
    }
  }

  private writeControl(value: number): void {
    for (let t = 0; t < 3; t++) {
      const timer = this.timers[t];
      const on = (value & (1 << t)) !== 0;
      // Switching a timer on starts it from zero; switching it off keeps its counter readable.
      if (on && !timer.enabled) {
        timer.stage = 0;
        timer.counter = 0;
      }
      timer.enabled = on;
    }
    if (value & 0x10) this.portsIn[0] = this.portsIn[1] = 0;
    if (value & 0x20) this.portsIn[2] = this.portsIn[3] = 0;
    this.control = value;
  }
}
