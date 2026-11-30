import { Reg } from '../dsp/registers';
import { assemble, type AssembleResult } from '../spc700/assembler';
import { Command, PORT_INTERFACE_VERSION, READY } from './ports';
import { ECHO_REGISTERS, FLG_PLAY, FLG_START, INIT_TABLE } from './reference';
import { DRIVER_ADDRESS, HEADER, OPERATIONS, SONG_ADDRESS, SONG_FORMAT_VERSION } from './songData';

/**
 * The sound driver: SPC700 code that plays the song format (songData.ts) from ARAM and takes
 * commands from the game over the four ports (ports.ts). It starts idle; PLAY sets the DSP to the
 * S-DSP model's starting state and runs one tick per `count` periods of timer 0, playing each
 * stream's operations of that tick. reference.ts is its twin in TypeScript; the driver test requires
 * both to make the same DSP writes.
 *
 * Direct page use: per stream (X = stream * 2) a pointer, a return address, a wait counter and its
 * arp; the working variables of the tick, all cleared by PLAY; then the port interface's own.
 */

const hex = (v: number) => '$' + v.toString(16).toUpperCase();
const bytes = (list: number[]) => list.map(hex).join(', ');

/** Periods of 32 ms the driver waits for EDL 0 to take effect, at its start and on LOAD: 256 ms. */
export const ECHO_SETTLE_PERIODS = 8;

export const DRIVER_SOURCE = `
DSPADDR = $F2
DSPDATA = $F3
CONTROL = $F1
PORT0   = $F4
PORT1   = $F5
PORT2   = $F6
PORT3   = $F7
T0DIV   = $FA
T1DIV   = $FB
T0OUT   = $FD
T1OUT   = $FE
SONG    = ${hex(SONG_ADDRESS)}

ptr     = $00               ; stream pointers, voices 0-7 then global
retAt   = $12               ; return addresses
wait    = $24               ; ticks to wait
p       = $36               ; the stream being played, a word
vbase   = $38               ; its voice's first register
vbit    = $39               ; its voice's bit
sx      = $3A               ; its index * 2
ons     = $3B               ; voices keyed on this tick
offs    = $3C               ; voices whose last key event this tick is a key-off
non     = $3D               ; NON, PMON and EON as they should be, and as last written
nonOut  = $3E
pmon    = $3F
pmonOut = $40
eon     = $41
eonOut  = $42
kofOut  = $43               ; the song's part of KOF as last written
flg     = $44               ; FLG without the soft reset bit
count   = $45               ; timer periods per tick
periods = $46               ; periods left until the next tick, signed
tmp     = $47
tick    = $48               ; ticks played, a word
q       = $4A               ; an arp step being played, a word
arpList = $4C               ; per stream: its arp's list of steps
arpLeft = $5E               ; steps left to play, a word
arpRate = $70               ; ticks per step
arpWait = $82               ; ticks until the next step
arpLen  = $94               ; steps in the list
arpNext = $A6               ; the next step
SONG_VARS_END = $B8

kick    = $B8               ; port 0 as last answered
playing = $B9               ; a song is playing
effects = $BA               ; the effect voices, one bit each; all of them until the first PLAY
effKof  = $BB               ; the effect voices' part of KOF
loadAt  = $BC               ; where the loader writes next, a word
loadLeft = $BE              ; bytes the loader still takes, a word
VARS_END = $C0

        .org ${hex(DRIVER_ADDRESS)}
start:  MOV X, #$EF
        MOV SP, X
        CLRP
        MOV A, #0
        MOV X, #VARS_END
@clear: DEC X
        MOV (X), A
        BNE @clear
        MOV effects, #$FF
        MOV CONTROL, #$00   ; timers off, boot ROM off
        CALL initDsp
        MOV DSPADDR, #${hex(Reg.FLG)}
        MOV DSPDATA, #${hex(FLG_START)}  ; echo writes off: ESA is not set yet
        MOV DSPADDR, #${hex(Reg.KOF)}
        MOV DSPDATA, #0
        CALL settleEcho
        ; Ready. Port 0 holds the game's last kick; the next exchange changes it.
        MOV A, PORT0
        MOV kick, A
        MOV PORT2, #${hex(PORT_INTERFACE_VERSION)}
        MOV PORT3, #${hex(SONG_FORMAT_VERSION)}
        MOV PORT1, #${hex(READY)}

; Serves the ports, and plays a tick whenever its timer periods have passed. A late tick keeps its
; debt in \`periods\`, so the next ticks catch up and the song keeps its tempo.
main:   CALL serve
        MOV A, playing
        BEQ main
        MOV A, T0OUT
        BEQ main
        MOV tmp, A
        MOV A, periods
        SETC
        SBC A, tmp
        MOV periods, A
        BEQ @tick
        BPL main
@tick:  CALL nextTick
        BRA main

; Where a .spc snapshot starts (export/spc.ts): PLAY at once, then the main loop.
autoplay: CALL play
        JMP !main

nextTick: CALL playTick
        CLRC
        MOV A, periods
        ADC A, count
        MOV periods, A
        RET

; The table of starting values.
initDsp: MOV X, #0
@init:  MOV A, !initTable+X
        BMI @done
        MOV DSPADDR, A
        MOV A, !initTable+1+X
        MOV DSPDATA, A
        INC X
        INC X
        BRA @init
@done:  RET

; One exchange, if the game has changed port 0: a DSP write for an effect voice, or a command.
; Each is answered by echoing port 0 once it is done.
serve:  MOV A, PORT0
        CMP A, kick
        BNE @new
        RET
@new:   MOV kick, A
        MOV A, PORT1
        BMI command
        CALL effectWrite
answer: MOV A, kick
        MOV PORT0, A
        RET
command: CMP A, #${hex(Command.play)}
        BNE @stop
        JMP !play
@stop:  CMP A, #${hex(Command.stop)}
        BNE @address
        CALL stopSong
        BRA answer
@address: CMP A, #${hex(Command.address)}
        BNE @load
        MOV A, PORT2
        MOV loadAt, A
        MOV A, PORT3
        MOV loadAt+1, A
        BRA answer
@load:  CMP A, #${hex(Command.load)}
        BNE answer          ; an unknown command is answered and does nothing
        JMP !load

; The pass-through: the register on port 1, the value on port 2. Only an effect voice's registers
; and its bits of KON and KOF go through.
effectWrite: CMP A, #${hex(Reg.KON)}
        BNE @kof
        MOV A, PORT2
        AND A, effects
        BEQ @drop
        JMP !writeKon
@kof:   CMP A, #${hex(Reg.KOF)}
        BNE @voice
        MOV A, PORT2
        AND A, effects
        MOV effKof, A
        JMP !writeKof
@voice: MOV tmp, A
        AND A, #$0F
        CMP A, #${hex(Reg.OUTX + 1)}
        BCS @drop           ; $xA-$xF hold global registers
        MOV A, tmp
        XCN A
        AND A, #$07
        MOV X, A
        MOV A, !voiceBits+X
        AND A, effects
        BEQ @drop
        MOV DSPADDR, tmp
        MOV A, PORT2
        MOV DSPDATA, A
@drop:  RET

; KON with A's bits. Two KON writes less than two samples apart can lose the first on the SNES, so
; every KON write waits 2 samples (64 cycles) before anything else can follow.
writeKon: MOV DSPADDR, #${hex(Reg.KON)}
        MOV DSPDATA, A
        MOV A, #12
@wait:  DEC A
        BNE @wait
        RET

; KOF: the song's bits and the effect voices' bits together.
writeKof: MOV A, kofOut
        OR A, effKof
        MOV DSPADDR, #${hex(Reg.KOF)}
        MOV DSPDATA, A
        RET

; Ends the song: its voices are keyed off, the effect voices keep playing.
stopSong: MOV A, playing
        BEQ @done
        MOV playing, #0
        MOV A, effects
        EOR A, #$FF
        MOV kofOut, A
        CALL writeKof
@done:  RET

; Starts the song in ARAM from its first tick: cuts what the last song left sounding, reads the
; header, sets the DSP to its starting state, starts timer 0 and plays tick 0 at once.
play:   MOV A, playing
        BEQ @fresh
        CALL cutSong
@fresh: MOV A, #0
        MOV X, #SONG_VARS_END
@clear: DEC X
        MOV (X), A
        BNE @clear
        MOV A, !SONG+${HEADER.effectVoices}
        MOV effects, A
        AND effKof, effects
        MOV DSPADDR, #${hex(Reg.DIR)}
        MOV A, !SONG+${HEADER.dirPage}
        MOV DSPDATA, A
        MOV DSPADDR, #${hex(Reg.ESA)}
        MOV A, !SONG+${HEADER.esaPage}
        MOV DSPDATA, A
        CALL initDsp
        MOV DSPADDR, #${hex(Reg.FLG)}
        MOV DSPDATA, #${hex(FLG_PLAY)}
        CALL writeKof
        MOV X, #0
@copy:  MOV A, !SONG+${HEADER.streams}+X
        MOV ptr+X, A
        INC X
        CMP X, #${2 * 9}
        BNE @copy
        MOV A, !SONG+${HEADER.divisor}
        MOV T0DIV, A
        MOV A, !SONG+${HEADER.count}
        MOV count, A
        MOV CONTROL, #$00
        MOV CONTROL, #$01   ; timer 0 from zero
        MOV playing, #1
        CALL nextTick
        JMP !answer

; The loader: the byte count on ports 2-3, then each exchange brings 3 bytes on ports 1-3 (the
; last one fewer), to the address the ADDRESS command set. The song stops first, because the loader
; plays no ticks, and echo writes stay off until the next PLAY.
load:   CALL stopSong
        ; The echo unit would write over what the loader brings, if that reaches into the last song's
        ; echo buffer. Echo volume first, so effects that still sound don't repeat the frozen buffer.
        MOV DSPADDR, #${hex(Reg.EVOLL)}
        MOV DSPDATA, #0
        MOV DSPADDR, #${hex(Reg.EVOLR)}
        MOV DSPDATA, #0
        OR flg, #$20
        MOV DSPADDR, #${hex(Reg.FLG)}
        MOV A, flg
        MOV DSPDATA, A
        CALL settleEcho
        MOV A, PORT2
        MOV loadLeft, A
        MOV A, PORT3
        MOV loadLeft+1, A
@next:  MOV A, kick         ; answer the last exchange
        MOV PORT0, A
        MOVW YA, loadLeft
        BEQ @done
@wait:  MOV A, PORT0
        CMP A, kick
        BEQ @wait
        MOV kick, A
        MOV A, PORT1
        CALL store
        MOV A, PORT2
        CALL store
        MOV A, PORT3
        CALL store
        BRA @next
@done:  RET

; Sets EDL to 0 and waits until the S-DSP has taken it, with echo writes off and no song playing.
; The chip takes a new EDL only when its buffer position wraps, so the old length, up to 240 ms at
; EDL 15, holds until then; PLAY would otherwise turn echo writes on over a buffer that long and
; overrun the new song's. Timer 1, 8 periods of 32 ms: 256 ms.
settleEcho: MOV DSPADDR, #${hex(Reg.EDL)}
        MOV DSPDATA, #0
        MOV T1DIV, #0       ; 256 steps of 8 kHz
        MOV CONTROL, #$02   ; timer 1 from zero; timer 0 off, no song plays
        MOV X, #${hex(ECHO_SETTLE_PERIODS)}
@wait:  MOV A, T1OUT
        BEQ @wait
        MOV tmp, A
        MOV A, X
        SETC
        SBC A, tmp
        MOV X, A
        BEQ @done
        BPL @wait
@done:  MOV CONTROL, #$00
        RET

; Stores A at the loader's address, if the count has bytes left.
store:  MOV tmp, A
        MOVW YA, loadLeft
        BEQ @full
        MOV A, tmp
        MOV Y, #0
        MOV [loadAt]+Y, A
        INCW loadAt
        DECW loadLeft
@full:  RET

; Cuts the song's voices at once (GAIN direct 0) and turns noise and pitch modulation off; the
; effect voices are left alone.
cutSong: MOV X, #0
@voice: MOV A, !voiceBits+X
        AND A, effects
        BNE @skip
        MOV A, X
        XCN A
        OR A, #${hex(Reg.ADSR1)}
        MOV DSPADDR, A
        MOV DSPDATA, #0
        OR DSPADDR, #${hex(Reg.GAIN)}
        MOV DSPDATA, #0
@skip:  INC X
        CMP X, #8
        BNE @voice
        MOV A, #0
        MOV non, A
        MOV nonOut, A
        MOV pmon, A
        MOV pmonOut, A
        MOV DSPADDR, #${hex(Reg.NON)}
        MOV DSPDATA, A
        MOV DSPADDR, #${hex(Reg.PMON)}
        MOV DSPDATA, A
        RET

playTick: MOV ons, #0
        MOV offs, #0
        MOV X, #16          ; the global stream first
        CALL stream
        MOV X, #0
@voice: CALL stream
        INC X
        INC X
        CMP X, #16
        BNE @voice
        MOV A, non
        CMP A, nonOut
        BEQ @pmon
        MOV nonOut, A
        MOV DSPADDR, #${hex(Reg.NON)}
        MOV DSPDATA, A
@pmon:  MOV A, pmon
        CMP A, pmonOut
        BEQ @eon
        MOV pmonOut, A
        MOV DSPADDR, #${hex(Reg.PMON)}
        MOV DSPDATA, A
@eon:   MOV A, eon
        CMP A, eonOut
        BEQ @kof
        MOV eonOut, A
        MOV DSPADDR, #${hex(Reg.EON)}
        MOV DSPDATA, A
@kof:   MOV A, offs
        CMP A, kofOut
        BEQ @kon
        MOV kofOut, A
        CALL writeKof
@kon:   MOV A, ons
        BEQ @done
        CALL writeKon
@done:  INCW tick
        RET

; Plays stream X / 2 for this tick: first its arp's step if one is due, then its operations up to
; the next wait, or a tick of the wait.
stream: MOV sx, X
        MOV A, X
        ASL A
        ASL A
        ASL A
        MOV vbase, A
        MOV A, !bits+X
        MOV vbit, A
        MOV A, arpLeft+X
        OR A, arpLeft+1+X
        BEQ @noArp
        MOV A, arpWait+X
        BEQ @step
        DEC arpWait+X
        BRA @noArp
@step:  CALL arpStep
@noArp: MOV A, wait+X
        BEQ @run
        DEC wait+X
        RET
@run:   MOV A, ptr+X
        MOV p, A
        MOV A, ptr+1+X
        MOV p+1, A
        MOV Y, #0
next:   MOV A, [p]+Y
        INC Y
        ASL A               ; C: an operation; A: its jump table offset
        BCS @op
        LSR A
        MOV X, sx
        MOV wait+X, A
        MOV A, Y            ; keep where the stream goes on
        CLRC
        ADC A, p
        MOV ptr+X, A
        MOV A, p+1
        ADC A, #0
        MOV ptr+1+X, A
        RET
@op:    MOV X, A
        JMP [!operations+X]

; Writes the next stream byte to the DSP register selected, and selects the one after it.
put:    MOV A, [p]+Y
        INC Y
        MOV DSPDATA, A
        INC DSPADDR
        RET

op_keyOnAdsr: CALL keyOn
        CALL put            ; ADSR1
        CALL put            ; ADSR2
        BRA echoOff
op_keyOnAdsrEcho: CALL keyOn
        CALL put
        CALL put
        BRA echoOn
op_keyOnGain: CALL keyOn
        CALL gainPut
        BRA echoOff
op_keyOnGainEcho: CALL keyOn
        CALL gainPut
echoOn: OR eon, vbit
        JMP !next
echoOff: MOV A, vbit
        EOR A, #$FF
        AND A, eon
        MOV eon, A
        JMP !next

; VOLL, VOLR, PL, PH and SRCN from the stream; the voice is keyed on at the end of the tick.
keyOn:  MOV A, vbase
        MOV DSPADDR, A
        CALL put
        CALL put
        CALL put
        CALL put
        CALL put
keyedOn: OR ons, vbit
        MOV A, vbit
        EOR A, #$FF
        AND A, offs
        MOV offs, A
        RET

; Plays the next step of stream X's arp, and counts it.
arpStep: MOV A, arpList+X
        MOV q, A
        MOV A, arpList+1+X
        MOV q+1, A
        MOV A, arpNext+X
        MOV Y, #8
        MUL YA
        ADDW YA, q
        MOVW q, YA
        MOV Y, #0
        MOV A, [q]+Y        ; bit 0: GAIN, bit 1: echo
        INC Y
        MOV tmp, A
        MOV A, vbase
        MOV DSPADDR, A
@put:   MOV A, [q]+Y        ; VOLL, VOLR, PL, PH, SRCN, ADSR1
        INC Y
        MOV DSPDATA, A
        INC DSPADDR
        CMP Y, #7
        BNE @put
        MOV A, vbase
        OR A, #${hex(Reg.ADSR2)}
        BBC tmp.0, @adsr
        OR A, #${hex(Reg.GAIN)}
@adsr:  MOV DSPADDR, A
        MOV A, [q]+Y
        MOV DSPDATA, A
        CALL keyedOn
        MOV A, vbit
        BBS tmp.1, @echo
        EOR A, #$FF
        AND A, eon
        BRA @eon
@echo:  OR A, eon
@eon:   MOV eon, A
        MOV A, arpNext+X
        INC A
        CMP A, arpLen+X
        BNE @next
        MOV A, #0
@next:  MOV arpNext+X, A
        MOV A, arpLeft+X
        SETC
        SBC A, #1
        MOV arpLeft+X, A
        MOV A, arpLeft+1+X
        SBC A, #0
        MOV arpLeft+1+X, A
        MOV A, arpRate+X
        DEC A
        MOV arpWait+X, A
        RET

; GAIN mode: ADSR1 (selected) to 0, then GAIN from the stream.
gainPut: MOV DSPDATA, #0
        MOV A, vbase
        OR A, #${hex(Reg.GAIN)}
        MOV DSPADDR, A
        MOV A, [p]+Y
        INC Y
        MOV DSPDATA, A
        RET

op_keyOff: OR offs, vbit
        JMP !next

op_pitch:  MOV A, vbase
        OR A, #${hex(Reg.PL)}
        MOV DSPADDR, A
        CALL put
        CALL put
        JMP !next

op_volume: MOV A, vbase
        MOV DSPADDR, A
        CALL put
        CALL put
        JMP !next

op_adsr:   MOV A, vbase
        OR A, #${hex(Reg.ADSR1)}
        MOV DSPADDR, A
        CALL put
        CALL put
        JMP !next

op_gain:   MOV A, vbase
        OR A, #${hex(Reg.ADSR1)}
        MOV DSPADDR, A
        CALL gainPut
        JMP !next

op_noiseOn: OR non, vbit
        JMP !next

op_noiseOff: MOV A, vbit
        EOR A, #$FF
        AND A, non
        MOV non, A
        JMP !next

op_pitchModOn: OR pmon, vbit
        JMP !next

op_pitchModOff: MOV A, vbit
        EOR A, #$FF
        AND A, pmon
        MOV pmon, A
        JMP !next

op_call:   MOV A, [p]+Y
        INC Y
        MOV tmp, A
        MOV A, [p]+Y
        INC Y
        PUSH A
        MOV X, sx
        MOV A, Y
        CLRC
        ADC A, p
        MOV retAt+X, A
        MOV A, p+1
        ADC A, #0
        MOV retAt+1+X, A
        POP A
        MOV p+1, A
        MOV A, tmp
        MOV p, A
        MOV Y, #0
        JMP !next

op_ret:    MOV X, sx
        MOV A, retAt+X
        MOV p, A
        MOV A, retAt+1+X
        MOV p+1, A
        MOV Y, #0
        JMP !next

op_jump:   MOV A, [p]+Y
        INC Y
        MOV tmp, A
        MOV A, [p]+Y
        MOV p+1, A
        MOV A, tmp
        MOV p, A
        MOV Y, #0
        JMP !next

op_tempo:  MOV A, [p]+Y
        INC Y
        MOV T0DIV, A
        MOV A, [p]+Y
        INC Y
        MOV count, A
        JMP !next

op_echo:   MOV X, #0
@reg:   MOV A, !echoRegisters+X
        MOV DSPADDR, A
        MOV A, [p]+Y
        INC Y
        MOV DSPDATA, A
        INC X
        CMP X, #${ECHO_REGISTERS.length}
        BNE @reg
        JMP !next

op_mainVolume: MOV DSPADDR, #${hex(Reg.MVOLL)}
        MOV A, [p]+Y
        INC Y
        MOV DSPDATA, A
        MOV DSPADDR, #${hex(Reg.MVOLR)}
        MOV A, [p]+Y
        INC Y
        MOV DSPDATA, A
        JMP !next

op_noiseClock: MOV A, flg
        AND A, #$E0
        OR A, [p]+Y
        INC Y
        MOV flg, A
        BRA writeFlg

op_echoWriteOn: AND flg, #$DF
        BRA writeFlg

op_echoWriteOff: OR flg, #$20
writeFlg: MOV DSPADDR, #${hex(Reg.FLG)}
        MOV A, flg
        MOV DSPDATA, A
        JMP !next

; Every voice off at once through FLG's soft reset bit; noise and pitch modulation off.
op_silence: CALL cutSong
        JMP !next

; An arp: its step count, rate and list length, then the list. Plays the first step now and moves
; the stream past the list.
op_arp: MOV X, sx
        MOV A, [p]+Y
        INC Y
        MOV arpLeft+X, A
        MOV A, [p]+Y
        INC Y
        MOV arpLeft+1+X, A
        MOV A, [p]+Y
        INC Y
        MOV arpRate+X, A
        MOV A, [p]+Y
        INC Y
        MOV arpLen+X, A
        MOV A, Y
        CLRC
        ADC A, p
        MOV arpList+X, A
        MOV A, p+1
        ADC A, #0
        MOV arpList+1+X, A
        MOV A, #0
        MOV arpNext+X, A
        CALL arpStep
        MOV A, arpList+X
        MOV p, A
        MOV A, arpList+1+X
        MOV p+1, A
        MOV A, arpLen+X
        MOV Y, #8
        MUL YA
        ADDW YA, p
        MOVW p, YA
        MOV Y, #0
        JMP !next

operations: .word ${OPERATIONS.map((o) => `op_${o}`).join(', ')}
bits:   .byte 1, 0, 2, 0, 4, 0, 8, 0, 16, 0, 32, 0, 64, 0, 128, 0, 0, 0
voiceBits: .byte 1, 2, 4, 8, 16, 32, 64, 128
echoRegisters: .byte ${bytes(ECHO_REGISTERS)}
initTable: .byte ${bytes(INIT_TABLE.flat())}, $FF
driverEnd:
`;

let assembled: AssembleResult | undefined;

/** The driver, assembled on first use. */
export function driver(): AssembleResult & { code: Uint8Array } {
  if (!assembled) {
    const r = assemble(DRIVER_SOURCE);
    if (!r.ok) throw new Error(`Driver: ${r.errors.map((e) => `line ${e.line}: ${e.message}`).join('; ')}`);
    const end = r.symbols.get('driverEnd')!;
    if (end > SONG_ADDRESS) throw new Error(`The driver ends at $${end.toString(16)}, past the song data at $${SONG_ADDRESS.toString(16)}`);
    assembled = r;
  }
  const end = assembled.symbols.get('driverEnd')!;
  const code = new Uint8Array(end - DRIVER_ADDRESS);
  for (const s of assembled.segments) code.set(s.bytes, s.address - DRIVER_ADDRESS);
  return { ...assembled, code };
}
