import { OPCODES, type Operand } from './opcodes';

/**
 * The SPC700, the SNES sound CPU, at instruction level: each `step` runs one instruction and
 * returns its cycles. Operands are decoded from the same opcode table the assembler encodes with.
 *
 * Every read and write the instruction makes on purpose goes through the bus, in the order the
 * hardware makes them, so a driver's DSP writes come out in the right order. The dummy reads some
 * instructions make in between are not modelled: on the SPC700 a read has a side effect only on the
 * timer counters ($FD-$FF), which no instruction a driver uses reads by accident. Checked opcode by
 * opcode against the SingleStepTests suite (src/spc700/singleStep.ts).
 */

export interface Bus {
  read(address: number): number;
  write(address: number, value: number): void;
}

/** PSW flags. */
export const Flag = { C: 0x01, Z: 0x02, I: 0x04, H: 0x08, B: 0x10, P: 0x20, V: 0x40, N: 0x80 } as const;

export interface CpuState {
  pc: number;
  a: number;
  x: number;
  y: number;
  sp: number;
  psw: number;
}

const BRANCH_FLAG: Record<string, [number, boolean]> = {
  BPL: [Flag.N, false],
  BMI: [Flag.N, true],
  BVC: [Flag.V, false],
  BVS: [Flag.V, true],
  BCC: [Flag.C, false],
  BCS: [Flag.C, true],
  BNE: [Flag.Z, false],
  BEQ: [Flag.Z, true],
};

export class Spc700 implements CpuState {
  pc = 0xffc0;
  a = 0;
  x = 0;
  y = 0;
  sp = 0xef;
  psw = 0x02;
  /** Set by SLEEP and STOP: the CPU does nothing more until it is reset. */
  halted = false;

  // The decoded operands of the current instruction: an address, an immediate value or a branch
  // offset per operand, and the bit of a bit operand.
  private ea = [0, 0];
  private bit = [0, 0];

  constructor(private readonly bus: Bus) {}

  get state(): CpuState {
    return { pc: this.pc, a: this.a, x: this.x, y: this.y, sp: this.sp, psw: this.psw };
  }

  set state(s: CpuState) {
    ({ pc: this.pc, a: this.a, x: this.x, y: this.y, sp: this.sp, psw: this.psw } = s);
  }

  // ------------------------------------------------------------ memory

  private read(address: number): number {
    return this.bus.read(address & 0xffff) & 0xff;
  }

  private write(address: number, value: number): void {
    this.bus.write(address & 0xffff, value & 0xff);
  }

  private fetch(): number {
    const v = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }

  private fetch16(): number {
    const lo = this.fetch();
    return lo | (this.fetch() << 8);
  }

  /** The direct page: $0000 or, with the P flag, $0100. */
  private get page(): number {
    return this.psw & Flag.P ? 0x100 : 0;
  }

  /** The direct-page address of `offset`, wrapping inside the page. */
  private dp(offset: number): number {
    return this.page | (offset & 0xff);
  }

  /** A 16-bit word at a direct-page address; the high byte wraps inside the page. */
  private readWordDp(address: number): number {
    const lo = this.read(address);
    return lo | (this.read((address & 0xff00) | ((address + 1) & 0xff)) << 8);
  }

  private push(v: number): void {
    this.write(0x100 | this.sp, v);
    this.sp = (this.sp - 1) & 0xff;
  }

  private pop(): number {
    this.sp = (this.sp + 1) & 0xff;
    return this.read(0x100 | this.sp);
  }

  private pushPc(): void {
    this.push(this.pc >> 8);
    this.push(this.pc & 0xff);
  }

  // ------------------------------------------------------------ flags

  private setFlag(flag: number, on: boolean): void {
    this.psw = on ? this.psw | flag : this.psw & ~flag;
  }

  private nz(v: number): number {
    this.setFlag(Flag.N, (v & 0x80) !== 0);
    this.setFlag(Flag.Z, (v & 0xff) === 0);
    return v & 0xff;
  }

  private adc(a: number, b: number): number {
    const c = this.psw & Flag.C ? 1 : 0;
    const r = a + b + c;
    this.setFlag(Flag.V, (~(a ^ b) & (a ^ r) & 0x80) !== 0);
    this.setFlag(Flag.H, (a & 0x0f) + (b & 0x0f) + c > 0x0f);
    this.setFlag(Flag.C, r > 0xff);
    return this.nz(r);
  }

  private sbc(a: number, b: number): number {
    return this.adc(a, ~b & 0xff);
  }

  private cmp(a: number, b: number): void {
    const r = a - b;
    this.setFlag(Flag.C, r >= 0);
    this.nz(r);
  }

  // ------------------------------------------------------------ operands

  /** Reads an operand's bytes and works out where it points. */
  private decode(kind: Operand, i: number, fixed: number | undefined): void {
    switch (kind) {
      case '(X)':
      case '(X)+':
        this.ea[i] = this.dp(this.x);
        return;
      case '(Y)':
        this.ea[i] = this.dp(this.y);
        return;
      case '#imm':
      case 'rel':
        this.ea[i] = this.fetch();
        return;
      case 'dp':
        this.ea[i] = this.dp(this.fetch());
        return;
      case 'dp+X':
        this.ea[i] = this.dp(this.fetch() + this.x);
        return;
      case 'dp+Y':
        this.ea[i] = this.dp(this.fetch() + this.y);
        return;
      case 'abs':
        this.ea[i] = this.fetch16();
        return;
      case 'abs+X':
        this.ea[i] = (this.fetch16() + this.x) & 0xffff;
        return;
      case 'abs+Y':
        this.ea[i] = (this.fetch16() + this.y) & 0xffff;
        return;
      case '[dp+X]':
        this.ea[i] = this.readWordDp(this.dp(this.fetch() + this.x));
        return;
      case '[dp]+Y':
        this.ea[i] = (this.readWordDp(this.dp(this.fetch())) + this.y) & 0xffff;
        return;
      case '[abs+X]': {
        const p = (this.fetch16() + this.x) & 0xffff;
        this.ea[i] = this.read(p) | (this.read((p + 1) & 0xffff) << 8);
        return;
      }
      case 'dp.bit':
        this.ea[i] = this.dp(this.fetch());
        this.bit[i] = fixed!;
        return;
      case 'mem.bit':
      case '/mem.bit': {
        const w = this.fetch16();
        this.ea[i] = w & 0x1fff;
        this.bit[i] = w >> 13;
        return;
      }
      case 'up':
        this.ea[i] = 0xff00 | this.fetch();
        return;
      case 'n':
        this.ea[i] = fixed!;
        return;
      default:
        return;
    }
  }

  private get(kind: Operand, i: number): number {
    switch (kind) {
      case 'A':
        return this.a;
      case 'X':
        return this.x;
      case 'Y':
        return this.y;
      case 'SP':
        return this.sp;
      case 'PSW':
        return this.psw;
      case '#imm':
        return this.ea[i];
      default:
        return this.read(this.ea[i]);
    }
  }

  private set(kind: Operand, i: number, v: number): void {
    switch (kind) {
      case 'A':
        this.a = v & 0xff;
        return;
      case 'X':
        this.x = v & 0xff;
        return;
      case 'Y':
        this.y = v & 0xff;
        return;
      case 'SP':
        this.sp = v & 0xff;
        return;
      case 'PSW':
        this.psw = v & 0xff;
        return;
      default:
        this.write(this.ea[i], v);
    }
  }

  /** Branches by the signed offset of operand `i`; returns the 2 extra cycles of a taken branch. */
  private branch(i: number, taken: boolean): number {
    if (!taken) return 0;
    this.pc = (this.pc + ((this.ea[i] << 24) >> 24)) & 0xffff;
    return 2;
  }

  // ------------------------------------------------------------ execution

  /** Runs one instruction and returns the cycles it took (0 once halted). */
  step(): number {
    if (this.halted) return 0;
    const op = OPCODES[this.fetch()];
    const ops = op.operands;
    if (op.reversed) {
      this.decode(ops[1], 1, op.fixed);
      this.decode(ops[0], 0, op.fixed);
    } else {
      for (let i = 0; i < ops.length; i++) this.decode(ops[i], i, op.fixed);
    }
    return op.cycles + this.execute(op.mnemonic, ops);
  }

  /** Executes a decoded instruction; returns extra cycles (a taken branch). */
  private execute(m: string, ops: readonly Operand[]): number {
    const flag = BRANCH_FLAG[m];
    if (flag) return this.branch(0, ((this.psw & flag[0]) !== 0) === flag[1]);

    switch (m) {
      case 'NOP':
        return 0;
      case 'MOV': {
        const v = this.get(ops[1], 1);
        this.set(ops[0], 0, v);
        if (ops[0] === 'A' || ops[0] === 'X' || ops[0] === 'Y') this.nz(v);
        if (ops[0] === '(X)+' || ops[1] === '(X)+') this.x = (this.x + 1) & 0xff;
        return 0;
      }
      case 'OR':
      case 'AND':
      case 'EOR': {
        const b = this.get(ops[1], 1);
        const a = this.get(ops[0], 0);
        const r = m === 'OR' ? a | b : m === 'AND' ? a & b : a ^ b;
        this.set(ops[0], 0, this.nz(r));
        return 0;
      }
      case 'ADC':
      case 'SBC': {
        const b = this.get(ops[1], 1);
        const a = this.get(ops[0], 0);
        this.set(ops[0], 0, m === 'ADC' ? this.adc(a, b) : this.sbc(a, b));
        return 0;
      }
      case 'CMP': {
        const b = this.get(ops[1], 1);
        this.cmp(this.get(ops[0], 0), b);
        return 0;
      }
      case 'ASL':
      case 'ROL':
      case 'LSR':
      case 'ROR': {
        const v = this.get(ops[0], 0);
        const c = this.psw & Flag.C ? 1 : 0;
        let r: number;
        if (m === 'ASL' || m === 'ROL') {
          this.setFlag(Flag.C, (v & 0x80) !== 0);
          r = (v << 1) | (m === 'ROL' ? c : 0);
        } else {
          this.setFlag(Flag.C, (v & 1) !== 0);
          r = (v >> 1) | (m === 'ROR' ? c << 7 : 0);
        }
        this.set(ops[0], 0, this.nz(r));
        return 0;
      }
      case 'INC':
      case 'DEC':
        this.set(ops[0], 0, this.nz(this.get(ops[0], 0) + (m === 'INC' ? 1 : -1)));
        return 0;

      // 16-bit operations on YA and a direct-page word.
      case 'INCW':
      case 'DECW': {
        const lo = this.read(this.ea[0]);
        const hiAddr = (this.ea[0] & 0xff00) | ((this.ea[0] + 1) & 0xff);
        const w = ((lo | (this.read(hiAddr) << 8)) + (m === 'INCW' ? 1 : -1)) & 0xffff;
        this.write(this.ea[0], w & 0xff);
        this.write(hiAddr, w >> 8);
        this.setFlag(Flag.N, (w & 0x8000) !== 0);
        this.setFlag(Flag.Z, w === 0);
        return 0;
      }
      case 'MOVW': {
        if (ops[0] === 'YA') {
          const w = this.readWordDp(this.ea[1]);
          this.a = w & 0xff;
          this.y = w >> 8;
          this.setFlag(Flag.N, (w & 0x8000) !== 0);
          this.setFlag(Flag.Z, w === 0);
        } else {
          this.write(this.ea[0], this.a);
          this.write((this.ea[0] & 0xff00) | ((this.ea[0] + 1) & 0xff), this.y);
        }
        return 0;
      }
      case 'ADDW':
      case 'SUBW': {
        // Two 8-bit additions with the carry between them, as the hardware does: H and V come
        // from the high byte.
        const w = this.readWordDp(this.ea[1]);
        if (m === 'ADDW') {
          this.setFlag(Flag.C, false);
          this.a = this.adc(this.a, w & 0xff);
          this.y = this.adc(this.y, w >> 8);
        } else {
          this.setFlag(Flag.C, true);
          this.a = this.sbc(this.a, w & 0xff);
          this.y = this.sbc(this.y, w >> 8);
        }
        this.setFlag(Flag.Z, this.a === 0 && this.y === 0);
        return 0;
      }
      case 'CMPW': {
        const w = this.readWordDp(this.ea[1]);
        const r = ((this.y << 8) | this.a) - w;
        this.setFlag(Flag.C, r >= 0);
        this.setFlag(Flag.N, (r & 0x8000) !== 0);
        this.setFlag(Flag.Z, (r & 0xffff) === 0);
        return 0;
      }
      case 'MUL': {
        const r = this.y * this.a;
        this.a = r & 0xff;
        this.y = r >> 8;
        // N and Z follow the high byte only.
        this.nz(this.y);
        return 0;
      }
      case 'DIV': {
        // The hardware divides with a 9-bit quotient; past that the result follows its own
        // algorithm, reproduced here as bsnes/higan document it.
        const ya = (this.y << 8) | this.a;
        const x = this.x;
        this.setFlag(Flag.V, this.y >= x);
        this.setFlag(Flag.H, (this.y & 0x0f) >= (x & 0x0f));
        if (this.y < x << 1) {
          this.a = Math.floor(ya / x) & 0xff;
          this.y = ya % x & 0xff;
        } else {
          this.a = (255 - Math.floor((ya - (x << 9)) / (256 - x))) & 0xff;
          this.y = (x + ((ya - (x << 9)) % (256 - x))) & 0xff;
        }
        this.nz(this.a);
        return 0;
      }
      case 'DAA': {
        let a = this.a;
        if (this.psw & Flag.C || a > 0x99) {
          a += 0x60;
          this.setFlag(Flag.C, true);
        }
        if (this.psw & Flag.H || (a & 0x0f) > 0x09) a += 0x06;
        this.a = this.nz(a);
        return 0;
      }
      case 'DAS': {
        let a = this.a;
        if (!(this.psw & Flag.C) || a > 0x99) {
          a -= 0x60;
          this.setFlag(Flag.C, false);
        }
        if (!(this.psw & Flag.H) || (a & 0x0f) > 0x09) a -= 0x06;
        this.a = this.nz(a);
        return 0;
      }
      case 'XCN':
        this.a = this.nz((this.a >> 4) | (this.a << 4));
        return 0;

      // Bits.
      case 'SET1':
      case 'CLR1': {
        const v = this.read(this.ea[0]);
        const mask = 1 << this.bit[0];
        this.write(this.ea[0], m === 'SET1' ? v | mask : v & ~mask);
        return 0;
      }
      case 'BBS':
      case 'BBC': {
        const set = (this.read(this.ea[0]) & (1 << this.bit[0])) !== 0;
        return this.branch(1, set === (m === 'BBS'));
      }
      case 'TSET1':
      case 'TCLR1': {
        const v = this.read(this.ea[0]);
        this.nz(this.a - v);
        this.write(this.ea[0], m === 'TSET1' ? v | this.a : v & ~this.a);
        return 0;
      }
      case 'MOV1': {
        if (ops[0] === 'C') {
          this.setFlag(Flag.C, ((this.read(this.ea[1]) >> this.bit[1]) & 1) !== 0);
        } else {
          const v = this.read(this.ea[0]);
          const mask = 1 << this.bit[0];
          this.write(this.ea[0], this.psw & Flag.C ? v | mask : v & ~mask);
        }
        return 0;
      }
      case 'AND1':
      case 'OR1':
      case 'EOR1': {
        let b = ((this.read(this.ea[1]) >> this.bit[1]) & 1) !== 0;
        if (ops[1] === '/mem.bit') b = !b;
        const c = (this.psw & Flag.C) !== 0;
        this.setFlag(Flag.C, m === 'AND1' ? c && b : m === 'OR1' ? c || b : c !== b);
        return 0;
      }
      case 'NOT1': {
        this.write(this.ea[0], this.read(this.ea[0]) ^ (1 << this.bit[0]));
        return 0;
      }

      // Compare-and-branch loops.
      case 'CBNE':
        return this.branch(1, this.read(this.ea[0]) !== this.a);
      case 'DBNZ': {
        if (ops[0] === 'Y') {
          this.y = (this.y - 1) & 0xff;
          return this.branch(1, this.y !== 0);
        }
        const v = (this.read(this.ea[0]) - 1) & 0xff;
        this.write(this.ea[0], v);
        return this.branch(1, v !== 0);
      }

      // Jumps, calls and the stack.
      case 'BRA':
        return this.branch(0, true) - 2;
      case 'JMP':
        this.pc = this.ea[0];
        return 0;
      case 'CALL':
      case 'PCALL':
        this.pushPc();
        this.pc = this.ea[0];
        return 0;
      case 'TCALL': {
        this.pushPc();
        const vector = 0xffde - 2 * this.ea[0];
        this.pc = this.read(vector) | (this.read(vector + 1) << 8);
        return 0;
      }
      case 'BRK':
        this.pushPc();
        this.push(this.psw);
        this.setFlag(Flag.B, true);
        this.setFlag(Flag.I, false);
        this.pc = this.read(0xffde) | (this.read(0xffdf) << 8);
        return 0;
      case 'RET': {
        const lo = this.pop();
        this.pc = lo | (this.pop() << 8);
        return 0;
      }
      case 'RETI': {
        this.psw = this.pop();
        const lo = this.pop();
        this.pc = lo | (this.pop() << 8);
        return 0;
      }
      case 'PUSH':
        this.push(this.get(ops[0], 0));
        return 0;
      case 'POP':
        this.set(ops[0], 0, this.pop());
        return 0;

      // Flags.
      case 'CLRC':
        this.setFlag(Flag.C, false);
        return 0;
      case 'SETC':
        this.setFlag(Flag.C, true);
        return 0;
      case 'NOTC':
        this.psw ^= Flag.C;
        return 0;
      case 'CLRV':
        this.setFlag(Flag.V | Flag.H, false);
        return 0;
      case 'CLRP':
        this.setFlag(Flag.P, false);
        return 0;
      case 'SETP':
        this.setFlag(Flag.P, true);
        return 0;
      case 'EI':
        this.setFlag(Flag.I, true);
        return 0;
      case 'DI':
        this.setFlag(Flag.I, false);
        return 0;
      case 'SLEEP':
      case 'STOP':
        this.halted = true;
        return 0;
    }
    throw new Error(`SPC700: no implementation for ${m}`);
  }
}
