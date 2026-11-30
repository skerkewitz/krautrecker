import type { Apu } from '../spc700/apu';

/**
 * The port interface: how a game's 65816 code talks to the driver over the four APU ports
 * ($2140-$2143 on the main CPU, $F4-$F7 on the SPC700). It has its own version, apart from the song
 * format's, because games depend on it and it should rarely change (docs/driver.md).
 *
 * Every exchange is the same: the game writes ports 1-3, then a new value on port 0 (the kick); the
 * driver acts and answers by echoing port 0. Port 1 says what the exchange is:
 *
 * - $00-$7F: a DSP write of port 2 to that register, for the voices kept for sound effects. This is
 *   the protocol of superdevkit's forwarding driver, so its effect code stays as it is. A write
 *   to an effect voice's registers goes through; its KON bits are written at once, its KOF bits are
 *   kept beside the song's; anything else (a song voice, a global register) is dropped.
 * - $80-$FF: a command (`Command`), with its argument on ports 2-3.
 *
 * When the driver runs, it answers READY on port 1, the port interface version on port 2 and the
 * song format version on port 3.
 */

export const PORT_INTERFACE_VERSION = 1;

/** Port 1 once the driver runs, as superdevkit's forwarding driver answers. */
export const READY = 0x5d;

export const Command = {
  /** Start the song in ARAM from its first tick, or restart it. */
  play: 0x80,
  /** Key the song's voices off and stop; effect voices keep playing. */
  stop: 0x81,
  /** Ports 2-3: the address the next LOAD writes to. */
  address: 0x82,
  /**
   * Ports 2-3: a byte count. The song stops; then each exchange brings 3 bytes on ports 1-3 (the
   * last one fewer) until the count is reached.
   */
  load: 0x83,
} as const;

/**
 * CPU cycles the host waits for an answer before it gives up, about 390 ms: the start and LOAD wait
 * 256 ms for the echo to settle before they answer.
 */
const ANSWER_TIMEOUT = 400_000;

/**
 * The game's side of the port interface, for tests and as a reference for a game's own code: each
 * call is one or more exchanges, and runs the APU until the driver answers.
 */
export class PortHost {
  private kick = 0;

  constructor(private readonly apu: Apu) {}

  /**
   * Waits for the driver to say it runs, and returns the versions it reports. `lastKick` is what
   * the game last wrote to port 0, such as the boot ROM's jump command.
   */
  ready(lastKick = 0): { portInterface: number; songFormat: number } {
    this.until(() => this.apu.readPort(1) === READY, 'the ready answer');
    this.kick = lastKick;
    return { portInterface: this.apu.readPort(2), songFormat: this.apu.readPort(3) };
  }

  /** A DSP write for an effect voice. */
  dsp(register: number, value: number): void {
    this.exchange(register & 0x7f, value);
  }

  play(): void {
    this.exchange(Command.play);
  }

  stop(): void {
    this.exchange(Command.stop);
  }

  /** Loads bytes into ARAM through the driver's loader, 3 per exchange; stops the song. */
  load(address: number, bytes: Uint8Array): void {
    this.exchange(Command.address, address & 0xff, address >> 8);
    this.exchange(Command.load, bytes.length & 0xff, bytes.length >> 8);
    for (let i = 0; i < bytes.length; i += 3) this.exchange(bytes[i], bytes[i + 1] ?? 0, bytes[i + 2] ?? 0);
  }

  /** Exchanges made so far, for counting the loader's speed. */
  exchanges = 0;

  private exchange(port1: number, port2 = 0, port3 = 0): void {
    const apu = this.apu;
    apu.writePort(1, port1);
    apu.writePort(2, port2);
    apu.writePort(3, port3);
    this.kick = (this.kick + 1) & 0xff;
    apu.writePort(0, this.kick);
    const k = this.kick;
    this.until(() => apu.readPort(0) === k, `the answer to ${port1.toString(16)}`);
    this.exchanges++;
  }

  private until(done: () => boolean, what: string): void {
    const apu = this.apu;
    const limit = apu.cycles + ANSWER_TIMEOUT;
    while (!done()) {
      if (apu.cycles >= limit) throw new Error(`Port interface: no ${what}`);
      apu.runUntil(apu.cycles + 1);
    }
  }
}
